/**
 * Durable journal for in-flight wallet operations.
 *
 * The substrate for durable jobs: every transaction submission becomes
 * an `OperationRecord` with a stage (the job FSM) plus carry fields used
 * for fairness, retries, tombstones, and idempotency.
 *
 * Records live in `chrome.storage.local` — survive SW suspension AND full
 * browser exit (a session-storage home would wipe the failed/cancelled tx
 * history users expect to keep).
 *
 * Record invariants:
 *   - `origin`, `profileId` tagged at create-time
 *   - terminal records kept with `terminalAt` set (never deleted)
 *   - client-side multi-observer via subscribe-with-snapshot pattern
 *   - `progress` is the extensible tagged-union from `@nulo/wallet-core/jobs`
 *   - `error.normalizedRaw` preserves the raw boundary error
 *   - `attempts` is the retry counter (defaults to 0)
 */

import { type JobError, type JobProgress, type JobStage, NORMALIZED_RAW_MAX_CHARS } from "@nulo/wallet-core/jobs"
import { type AuthwitContent, isFieldAddress } from "@nulo/wallet-bridge"
import { z } from "zod"
import { isFeeAmount, PROVE_BACKENDS } from "@nulo/wallet-core/jobs"
import { isObjectLike } from "@nulo/wallet-core/guards"
import { boundedString } from "@/utils/bounded-string"
import { MAX_TRACKED_AUTHWITS_PER_ACCOUNT } from "@/wallet/services/auth-registry/spec"
import { TransferType } from "@/wallet/services/transaction/spec"

export const OPERATION_JOURNAL_SERVICE_NAME = "operation-journal"

/** EntityStorage root for operation records. Frozen: renaming detaches every journal row. */
export const OPERATION_JOURNAL_STORAGE_ROOT = "nulo:journal"

/** Coarse operation category.
 *
 * - `transfer` / `dapp_execute`: on-chain ops (full FSM with prove + submit).
 * - `token_import`: single-shot no-tx op — `pending → simulating
 *   → succeeded`. The kind ↔ `succeeded.txHash` invariant is enforced in
 *   `OperationJournalService.transitionOperation` so non-tx kinds cannot
 *   carry a fake txHash and on-chain kinds cannot succeed without one. */
export type OperationKind = "transfer" | "dapp_execute" | "token_import"

/**
 * Where the operation originated. Used by fairness (per-origin
 * rate limits) and observability.
 *
 * The wallet emits `"popup"` (UI-initiated transfers) and `"dapp"` (wallet-sdk
 * + dApp interactions, which share `DappInteractionService`). `"sdk"` as a
 * separate origin would require a path that bypasses dapp-interaction; it
 * doesn't exist today. Add the enum variant back when one does.
 *
 * `"seed"` marks zero-interaction default-token imports (the built-in seed
 * list) so the activity feed can label them "Default token" instead of
 * implying the user or a dApp requested them.
 */
export type OperationOrigin = "popup" | "dapp" | "seed"

/**
 * Caller-provided context for services that internally journal an operation
 * (`TokenService.addToken`, future graduations). The discriminated
 * shape forces the dapp branch to carry the originating dapp's URL — a
 * defaulted optional `origin` would let future callers forget context
 * silently.
 */
export type OperationContext = { origin: "popup" } | { origin: "dapp"; dappOrigin: string } | { origin: "seed" }

/** The optional fields a record carries verbatim from its creation input. */
export interface JournalMetadata {
	/** Scope metadata — preserved for activity UI + chain purge consumers. */
	accountAddress?: string
	networkId?: string
	tokenId?: number
	/** UI metadata. Short strings intended for activity card rendering. */
	title?: string
	subtitle?: string
	/**
	 * Raw transfer amount in base units, BigInt
	 * serialized as a string (BigInt doesn't JSON round-trip). Suffix
	 * `Raw` matches the convention of `balanceFormatted(rawAmount, decimals, length)`.
	 * Set by `executeTransfer` for UI-initiated transfers; undefined for
	 * other kinds (dApp ops don't carry a wallet-known amount).
	 */
	amountRaw?: string
	/**
	 * Transfer recipient address, shown on the journal-detail page; no card
	 * renders it. Undefined for non-transfer kinds.
	 */
	recipientAddress?: string
	/**
	 * Token contract address for `kind: "token_import"` records.
	 * Identifies the in-flight import in the tokens view (where the journal
	 * record drives the `TokenImportRow` until the token is added to the
	 * watchlist and the normal `TokenCard` takes over). Undefined for
	 * non-import kinds.
	 */
	contractAddress?: string
	/**
	 * `TransferType` enum value for `kind: "transfer"` records, from which the
	 * in-flight and failed cards draw the transfer's sides.
	 * Undefined for non-transfer kinds AND for legacy records persisted
	 * before this field existed; `TransferType.Private` is 0, so a truthy
	 * check would drop a private transfer's sides.
	 */
	transferType?: TransferType
	/** A `dapp_execute` record's primary call, as the settled history will read it. */
	call?: JournalCall
}

/**
 * What the settled rule reads of a call: its contract and argument count from the dApp's request,
 * and the class only the wallet's own build records. One schema at every writer and the reader, so
 * a value a writer stores never makes the row unreadable.
 */
export const JournalCallSchema = z.object({
	contract: z.string().refine(isFieldAddress).describe("0x-hex below the field modulus"),
	argCount: z.number().int().nonnegative().max(65_535),
	classId: z.string().refine(isFieldAddress).describe("0x-hex below the field modulus").optional(),
})

export type JournalCall = z.infer<typeof JournalCallSchema>

/** The stored call for a contract and argument list, or none when the reader would refuse it, so a
 *  dApp's hostile value never blocks the write that carries it. */
export function journalCallOf(contract: unknown, args: unknown, classId?: unknown): JournalCall | undefined {
	const argCount = Array.isArray(args) ? args.length : undefined
	const parsed = JournalCallSchema.safeParse({ contract, argCount, ...(classId !== undefined && { classId }) })
	return parsed.success ? parsed.data : undefined
}

/** A call as a journal creator names it: the method that titles the record and the call it reads by. */
export type JournalCallCarrier = { method?: string; call?: JournalCall }

/** What a failure renames its record to. Its call replaces the record's, absent or not, so the title
 *  and the call never describe two calls. */
export const JournalRetitleSchema = z.object({ title: z.string(), call: JournalCallSchema.optional() })

export type JournalRetitle = z.infer<typeof JournalRetitleSchema>

/** A send's public authwits and the scope the authwit index files them under. Stored by the commit
 *  the broadcast depends on, so a send the network took can still list them after a worker stop. */
export type JournalAuthwits = { chainId: number; account: string; items: { hash: string; content: AuthwitContent }[] }

export const JournalAuthwitsSchema: z.ZodType<JournalAuthwits> = z.object({
	chainId: z.number(),
	account: z.string(),
	items: z
		.array(
			z.object({
				hash: z.string().refine(isFieldAddress).describe("0x-hex below the field modulus"),
				content: z.custom<AuthwitContent>(isObjectLike).describe("any non-null object, kept as stored"),
			}),
		)
		.min(1)
		.max(MAX_TRACKED_AUTHWITS_PER_ACCOUNT),
})

export interface OperationRecord extends JournalMetadata {
	/** Random 16-hex id assigned at `createOperation`. */
	id: string
	kind: OperationKind
	/** Where the operation came from — tagged at create-time. */
	origin: OperationOrigin
	/** Profile id — tagged at create-time for per-profile fairness. */
	profileId: string
	/**
	 * Session id for `dapp_execute` records originating from a wallet-sdk
	 * message. Populated by `tryCreateQueuedJournal` from
	 * `ActiveSession.sessionId`. Used by the per-session queued-record
	 * cap. Undefined for `popup`-origin records (UI-initiated transfers,
	 * token imports).
	 */
	sessionId?: string
	/** Extensible per-stage progress payload (from `@nulo/wallet-core/jobs`). */
	progress: JobProgress
	/** Present iff `progress.stage === "failed"`; raw category preserved. */
	error: JobError | null
	/** Set when the record enters a terminal stage; `null` otherwise. */
	terminalAt: number | null
	/** Written with `submitting`; dropped once the authwit index holds the grants, which `succeeded`
	 *  implies. */
	publicAuthwits?: JournalAuthwits
	/** Attempt counter for the retry policy; starts at 0. */
	attempts: number
	createdAt: number
	updatedAt: number
}

/**
 * Fields a caller supplies at create-time. The journal fills in
 * `id`, `progress` (defaults to `{ stage: "pending" }`), `error: null`,
 * `terminalAt: null`, `attempts: 0`, `createdAt`, `updatedAt`.
 */
export type NewOperationInput = {
	kind: OperationKind
	origin: OperationOrigin
	profileId: string
	/**
	 * Optional session id for dapp_execute records originating from a
	 * wallet-sdk message. Populated by `tryCreateQueuedJournal` from
	 * `ActiveSession.sessionId`. Used by the per-session queued-record
	 * cap and future per-session GC. Undefined for UI-initiated records
	 * (transfers, token imports).
	 */
	sessionId?: string
	/**
	 * The profile deletion epoch the creator captured WHEN it captured
	 * `profileId` (via `ProfileDeletionState.capture`). The journal refuses
	 * creation if the epoch has advanced since — a deletion began or completed
	 * in between. Membership alone cannot catch this: backup re-import
	 * deliberately reuses a freed profile id, so a stale creator would pass a
	 * bare existence check and write into the successor incarnation.
	 */
	profileEpoch?: number
	/**
	 * Optional initial-stage override. Defaults to `{ stage: "pending" }`.
	 * Restricted to non-terminal pre-execution stages so callers can't
	 * mint impossible terminal-stage records by accident. Used by
	 * `wallet-message.ts:onWalletMessage` (via `tryCreateQueuedJournal`) to
	 * surface incoming dApp sendTx requests in the activity feed before
	 * the handler claims them, and by a popup transfer that must wait for
	 * an earlier send.
	 */
	initialStage?: { stage: "queued" } | { stage: "pending" } | { stage: "awaiting_contract"; classId: string }
} & JournalMetadata

// ── Zod schemas ──────────────────────────────────────────────────────

export const OperationKindSchema = z.enum(["transfer", "dapp_execute", "token_import"])
export const OperationOriginSchema = z.enum(["popup", "dapp", "seed"])

const SendExpirySchema = z.object({ timestamp: z.number(), nullifier: z.string() })

const FeeAmountSchema = z.string().refine(isFeeAmount).describe("a positive decimal integer of at most 39 digits")

const QueuedFeeReaskSchema = z.object({
	fee: FeeAmountSchema,
	cap: FeeAmountSchema,
	payer: z.object({
		type: z.enum(["fj", "private_fpc", "fpc"]),
		fpcId: z.string().optional(),
		isProtocol: z.boolean(),
	}),
})

export const JobProgressSchema: z.ZodType<JobProgress> = z.discriminatedUnion("stage", [
	z.object({ stage: z.literal("queued"), reask: QueuedFeeReaskSchema.optional() }),
	z.object({ stage: z.literal("pending") }),
	z.object({
		stage: z.literal("awaiting_contract"),
		classId: z.string().refine(isFieldAddress).describe("0x-hex below the field modulus"),
	}),
	z.object({ stage: z.literal("simulating") }),
	z.object({ stage: z.literal("proving"), enteredProveAt: z.number(), backend: z.enum(PROVE_BACKENDS).optional() }),
	z.object({
		stage: z.literal("submitting"),
		txHash: z.string().optional(),
		submittedEndpointUrl: z.string().optional(),
		expiry: SendExpirySchema.optional(),
	}),
	z.object({ stage: z.literal("succeeded"), txHash: z.string().optional() }),
	z.object({
		stage: z.literal("failed"),
		from: z.enum(["queued", "pending", "simulating", "proving", "submitting"]).optional(),
		txHash: z.string().optional(),
		submittedEndpointUrl: z.string().optional(),
		expiry: SendExpirySchema.optional(),
		check: z.enum(["sent", "reverted", "unconfirmed", "expired", "refused"]).optional(),
		inclusion: z.object({ block: z.number(), hash: z.string() }).optional(),
		checkSince: z.number().optional(),
	}),
	z.object({ stage: z.literal("cancelled") }),
])

type FailedProgress = Extract<JobProgress, { stage: "failed" }>

/** The fields of a failed row that only the send check writes. */
export type SendCheckState = Pick<FailedProgress, "check" | "inclusion" | "checkSince">

/**
 * The answers the send check may record over what a row holds:
 * - none: `sent` or `reverted` (with the block, unless already final), or `unconfirmed`; or
 *   `refused` alone, only on a row never answered before (no `checkSince`): a row once mined
 *   proves its refusal answered a send that had landed;
 * - `refused`: `sent` or `reverted` (with the block, unless already final), or, on a row with a
 *   recorded expiry, `expired`;
 * - `unconfirmed`, on a row with a recorded expiry: `expired`, or `sent` (with the block, unless
 *   already final) once its expiry nullifier is spent and its own receipt is a mined success;
 * - `sent` or `reverted` with a block not yet final: final (the block cleared), included in
 *   another block, or pruned (no answer, its window restarted at `checkSince`).
 * Nothing replaces `expired`, or a `sent` or `reverted` that holds no block.
 */
export function isSendCheckMove(from: FailedProgress, to: SendCheckState): boolean {
	const mined = to.check === "sent" || to.check === "reverted"
	switch (from.check) {
		case undefined:
			return mined || (to.inclusion === undefined && isFirstVerdict(from, to))
		case "refused":
			return mined || (from.expiry !== undefined && to.check === "expired" && to.inclusion === undefined)
		case "unconfirmed":
			return from.expiry !== undefined && (to.check === "sent" || (to.check === "expired" && to.inclusion === undefined))
		case "expired":
			return false
		default:
			if (from.inclusion === undefined) return false
			if (to.check === undefined) return to.inclusion === undefined && to.checkSince !== undefined
			return mined && to.inclusion?.hash !== from.inclusion.hash
	}
}

function isFirstVerdict(from: FailedProgress, to: SendCheckState): boolean {
	if (to.check === "unconfirmed") return true
	return to.check === "refused" && to.checkSince === undefined && from.checkSince === undefined
}

/** May have reached the node: it failed at `submitting` with a hash, and not at the send line's
 *  own liveness check, which throws before `node.sendTx`. */
export function isSendCheckable(op: OperationRecord): boolean {
	const { progress } = op
	return progress.stage === "failed" && progress.from === "submitting" && !!progress.txHash && op.error?.kind !== "session_ended"
}

/** Proven not sent: it failed before `submitting`, or at that liveness check. A row with no
 *  recorded stage proves nothing. */
export function wasNeverSent(op: OperationRecord): boolean {
	const { progress } = op
	if (progress.stage !== "failed" || progress.from === undefined) return false
	return progress.from !== "submitting" || op.error?.kind === "session_ended"
}

/**
 * Narrowed initial-stage schema for `createOperation` callers. Only the
 * pre-execution stages — `queued` and `pending` — are admissible as
 * initial state. Anything past `pending` (e.g. `simulating`, terminal
 * stages) would skip the FSM and is rejected here at the parse boundary.
 */
const InitialStageSchema = z.discriminatedUnion("stage", [
	z.object({ stage: z.literal("queued") }),
	z.object({ stage: z.literal("pending") }),
	z.object({
		stage: z.literal("awaiting_contract"),
		classId: z.string().refine(isFieldAddress).describe("0x-hex below the field modulus"),
	}),
])

export const JobErrorSchema: z.ZodType<JobError> = z.object({
	kind: z.string().min(1),
	message: z.string(),
	normalizedRaw: boundedString(NORMALIZED_RAW_MAX_CHARS).nullable(),
})

const journalMetadataShape = {
	accountAddress: z.string().optional(),
	networkId: z.string().optional(),
	tokenId: z.number().optional(),
	title: z.string().optional(),
	subtitle: z.string().optional(),
	amountRaw: z.string().optional(),
	recipientAddress: z.string().optional(),
	contractAddress: z.string().optional(),
	transferType: z.enum(TransferType).optional(),
	call: JournalCallSchema.optional(),
} as const satisfies Record<keyof JournalMetadata, z.ZodType>

export const OperationRecordSchema: z.ZodType<OperationRecord> = z.object({
	id: z.string(),
	kind: OperationKindSchema,
	origin: OperationOriginSchema,
	profileId: z.string().min(1),
	sessionId: z.string().optional(),
	progress: JobProgressSchema,
	error: JobErrorSchema.nullable(),
	terminalAt: z.number().nullable(),
	publicAuthwits: JournalAuthwitsSchema.optional(),
	attempts: z.number().int().nonnegative(),
	createdAt: z.number(),
	updatedAt: z.number(),
	...journalMetadataShape,
})

/**
 * `NewOperationInput` schema with a discriminated-union refinement:
 * `initialStage: "queued"` is ONLY legal for `dapp_execute` + `dapp` origin
 * + `sessionId` present (the per-session cap counts against the session), or
 * for a `transfer` from the `popup`, which the SW's own executor creates.
 */
export const NewOperationInputSchema: z.ZodType<NewOperationInput> = z
	.object({
		kind: OperationKindSchema,
		origin: OperationOriginSchema,
		profileId: z.string().min(1),
		sessionId: z.string().optional(),
		profileEpoch: z.number().int().nonnegative().optional(),
		...journalMetadataShape,
		initialStage: InitialStageSchema.optional(),
	})
	.refine(
		(v) => {
			if (v.initialStage?.stage !== "queued") return true
			if (v.kind === "transfer") return v.origin === "popup"
			return v.kind === "dapp_execute" && v.origin === "dapp" && typeof v.sessionId === "string" && v.sessionId.length > 0
		},
		{
			message:
				"initialStage='queued' requires kind='dapp_execute' + origin='dapp' + non-empty sessionId, or kind='transfer' + origin='popup'",
		},
	)
	.refine(
		(v) =>
			v.initialStage?.stage !== "awaiting_contract" ||
			(v.kind === "token_import" && v.origin === "popup" && isFieldAddress(v.contractAddress ?? "")),
		{ message: "initialStage='awaiting_contract' requires kind='token_import' + origin='popup' + a contract address" },
	)

export const JobStageSchema: z.ZodType<JobStage> = z.enum([
	"queued",
	"pending",
	"awaiting_contract",
	"simulating",
	"proving",
	"submitting",
	"succeeded",
	"failed",
	"cancelled",
])

export const OperationFilterSchema = z.object({
	accountAddress: z.string().optional(),
	profileId: z.string().optional(),
	stage: JobStageSchema.optional(),
	isTerminal: z.boolean().optional(),
	kind: OperationKindSchema.optional(),
})

export type OperationFilter = z.infer<typeof OperationFilterSchema>

/**
 * Lightweight count-query filter. Used by `tryCreateQueuedJournal`'s
 * per-session and global queued-record caps so the journal doesn't have
 * to materialize full records just to know the count.
 */
export const OperationCountFilterSchema = z.object({
	sessionId: z.string().optional(),
	stage: JobStageSchema.optional(),
})

export type OperationCountFilter = z.infer<typeof OperationCountFilterSchema>

// ── RPC surface ──────────────────────────────────────────────────────

export const OperationJournalMethodSchemas = {
	createOperation: {
		params: z.tuple([NewOperationInputSchema]),
		result: OperationRecordSchema,
	},
	/**
	 * Transition-aware update. The service validates `progress.stage` against the current stage
	 * via `assertCanTransition` and refuses illegal transitions.
	 *
	 * `error` MUST be provided when `progress.stage === "failed"`; for all
	 * other stages it MUST be `null` (or omitted). The service throws on mismatch.
	 */
	transitionOperation: {
		params: z.tuple([
			z.string().min(1),
			JobProgressSchema,
			JobErrorSchema.nullable().optional(),
			JournalRetitleSchema.optional(),
			JournalAuthwitsSchema.optional(),
		]),
		result: OperationRecordSchema,
	},
	/**
	 * Update non-FSM metadata on an existing record (title / subtitle / call). Unlike
	 * `transitionOperation`, this never moves the stage and is safe to call on
	 * terminal records. Used by `tokenService.addToken` to backfill the
	 * resolved symbol as the title once metadata fetch returns — the journal
	 * entry is created up-front (so the tokens-view in-flight row pops in
	 * immediately) and gets its title rewritten when the symbol resolves.
	 */
	setOperationMeta: {
		params: z.tuple([
			z.string().min(1),
			z.object({
				title: z.string().optional(),
				subtitle: z.string().optional(),
				call: JournalCallSchema.optional(),
			}),
		]),
		result: OperationRecordSchema,
	},
	getOperation: {
		params: z.tuple([z.string().min(1)]),
		result: OperationRecordSchema.optional(),
	},
	getOperations: {
		params: z.tuple([OperationFilterSchema.optional()]),
		result: z.array(OperationRecordSchema),
	},
	countOperations: {
		params: z.tuple([OperationCountFilterSchema]),
		result: z.number().int().nonnegative(),
	},
	deleteOperation: {
		params: z.tuple([z.string().min(1)]),
		result: z.void(),
	},
} as const

/** The popup-reachable surface: two READS, both answered for the ACTIVE profile only at the
 *  RPC boundary (`invoke`) — a record owned by another profile reads as absent, and `[]` is the
 *  answer while locked. Every write (`createOperation`, `transitionOperation`, `setOperationMeta`,
 *  `deleteOperation`) and `countOperations` are in-process only: a popup that could create or
 *  transition journal rows could forge its own history. */
export type Methods = {
	getOperation(id: string): OperationRecord | undefined
	getOperations(filter?: OperationFilter): OperationRecord[]
}

export type Events = {
	onOperationAdded: OperationRecord
	onOperationUpdated: OperationRecord
	onOperationDeleted: OperationRecord
}
