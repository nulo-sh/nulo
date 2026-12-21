// Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0.
import { memoizeAsyncBy } from "./async-memo"
import type { PackedPrivateEvent, PXE } from "@aztec-labs/pxe/client/bundle"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { type ContractArtifact, ContractArtifactSchema, EventSelector, FunctionCall } from "@aztec-labs/stdlib/abi"
import { AuthWitness } from "@aztec-labs/stdlib/auth-witness"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import {
	type ContractInstanceWithAddress,
	ContractInstanceWithAddressSchema,
	getContractClassFromArtifact,
	type CompleteAddress,
	type PartialAddress,
	computeContractAddressFromInstance,
} from "@aztec-labs/stdlib/contract"
import { BlockParameterSchema } from "@aztec-labs/stdlib/block"
import type { AztecNode } from "@aztec-labs/stdlib/interfaces/client"
import type { NoteDao } from "@aztec-labs/stdlib/note"
import { deriveKeys } from "@aztec-labs/stdlib/keys"
import type { NotesFilter } from "./spec"
import { ContractUpgradedError, assertNotUpgraded, hydratePreimage } from "./effective-class"
import {
	type BlockHeader,
	SimulationOverrides,
	TxExecutionRequest,
	type TxProvingResult,
	type TxSimulationResult,
	type UtilityExecutionResult,
	type TxProfileResult,
} from "@aztec-labs/stdlib/tx"
import type { SimulateTxOpts, ExecuteUtilityOpts, ProfileTxOpts } from "@aztec-labs/pxe/client/bundle"
import z from "zod"

const AccessScopesSchema = z.array(AztecAddress.schema)
import type { ServiceSpec } from "@nulo/wallet-core/base"
import { Service, defineRpcMethods } from "@nulo/extension-messaging/offscreen"
import type { ILogger } from "@nulo/wallet-core/logger"
import { EventHandler, HEX_32, ReadWriteGuard, array_equals, errorMessageFromUnknown, fromBase64 } from "@nulo/wallet-core/utils"
import type { ChainRuntime, NetworkInfo, ProvePhaseEvent } from "./chain-runtime"
import { ChainRuntimeRegistry, PXE_STORE_KEY_MISSING, type PxeFactory } from "./chain-runtime"
import { PXE_DATA_DIR_ROOT, chainRegistryKey, chainRegistryKeyPrefix } from "./chain-coordinates"
import { listChainStoreDirs, removeChainStoreDir, removeProfileStoreDirs } from "./opfs-store"
import { SqliteCorruptionError } from "@aztec-labs/kv-store/sqlite-opfs"
import { ArtifactRegistry } from "./artifact-registry"
import {
	type ListedArtifacts,
	type ListedClassSet,
	ListedClassSetSchema,
	type ListedClassState,
	listedClassError,
	listedClassId,
	sameExecutedCode,
} from "./listed-artifacts"
import { PxeLifecycleCoordinator, StoreErasedError } from "./lifecycle-coordinator"
import { loadProductionKnownArtifacts } from "./known-artifacts"
import { listedNoteSchemas, loadProductionNoteSchemas, type NoteSchema } from "./note-schemas"
import { type Methods, PXE_SERVICE_NAME, type PxeEvents, type RouteSnapshot } from "./spec"
import type { ProvePhaseSink } from "./prove-phase-sink"
import { type PrivateEventFilter, PrivateEventFilterSchema } from "@aztec-labs/aztec.js/wallet"
import { NotesFilterSchema } from "./schemas"
import { PXE_NOT_SYNCED_DIAGNOSTIC, withStaleAnchorRetry } from "./stale-anchor"
import { assertScopesRegistered } from "./scope-guard"
import { ContractAssertionError, PxeScopeUnregisteredError, UnsupportedContractClassError } from "@nulo/extension-messaging/errors"
import { SimulationError } from "@aztec-labs/stdlib/errors"
import {
	type PublicEventLogger,
	type PublicScanTips,
	type PublicTokenClassStatus,
	type PublicTransferFetchArgs,
	type PublicTransferPage,
	PublicTransferFetchArgsSchema,
	fetchPublicTokenTransferEvents,
	getPublicScanTips,
	resolveTokenClassStatus,
} from "./public-events"

export * from "./spec"

/** One profile id's incarnations in this document: see `PxeService.profileLifecycles`. */
interface ProfileLifecycle {
	current?: { kind: "live" | "deleting"; gen: string }
	dead: Set<string>
	/** The erase in flight, which a same-generation clear joins. */
	clearing?: { gen: string; done: Promise<void> }
}

const ASSERTION_PREFIX = "Assertion failed: "

/** A simulation that failed on a contract's assertion leaves this process typed, with the failing
 *  call path, which no later hop can recover from the message. Any other error is returned as is. */
function typedSimulationError(err: unknown): unknown {
	if (!(err instanceof SimulationError)) return err
	const original = err.getOriginalMessage()
	if (!original.startsWith(ASSERTION_PREFIX)) return err
	return new ContractAssertionError(err.message, {
		assertion: original.slice(ASSERTION_PREFIX.length),
		frames: err.getCallStack().map((f) => ({ contract: f.contractAddress.toString(), selector: f.functionSelector?.toString() })),
	})
}

/**
 * Minimal structural shape of profile-service surface this service uses.
 * Extension's `ProfileServiceClient` satisfies this via structural
 * subtyping.
 */
export interface IProfileReader {
	connect(): Promise<void>
	getProfiles(): Promise<Array<{ id: string }>>
}

const HASH32 = z.string().regex(HEX_32)

/** How long a registration of a listed class waits, for the first class set and its pending file
 *  together: under the 90 s offscreen call. */
const LISTED_REGISTRATION_DEADLINE_MS = 45_000
/** How long a call waits for the host's first class set, outside the PXE locks: the startup read and
 *  its first retries. Two in a row stay under the 60 s popup call. */
const LISTED_SET_DEADLINE_MS = 10_000

const SendPickSchema = z.object({ txHash: HASH32, anchorHash: HASH32 }).strict()

export class PxeService extends Service<Methods, PxeEvents> implements ServiceSpec<Methods, PxeEvents> {
	public static name = PXE_SERVICE_NAME
	public readonly onProvePhase = new EventHandler<ProvePhaseEvent>()
	public readonly onRouteChanged = new EventHandler<PxeEvents["onRouteChanged"]>()

	protected readonly rpcMethods = defineRpcMethods<Methods>()(
		"getContractInstance",
		"getContractArtifact",
		"getNoteSchemas",
		"registerAccount",
		"registerSender",
		"getSenders",
		"removeSender",
		"getRegisteredAccounts",
		"registerContractClass",
		"registerContract",
		"getContracts",
		"getNotes",
		"proveTx",
		"profileTx",
		"simulateTx",
		"executeUtility",
		"getPrivateEvents",
		"getSyncedBlockHeader",
		"getBlockTimestamp",
		"getPublicTokenTransferEvents",
		"getPublicScanTips",
		"getLatestBlockNumber",
		"getPublicTokenClassStatus",
		"pickSendEndpoint",
		"getRouteSnapshot",
		"rebuildRoute",
		"clearChainState",
		"clearProfileState",
		"provisionChainStoreKey",
		"setListedClasses",
		"getListedClassState",
		"retryListedClass",
		"getSignedListedClasses",
	)

	private readonly profiles: IProfileReader
	/**
	 * Two-level concurrency model.
	 *
	 * - `chainGuards` (per-(profileId, chainId)) gates read/write on a
	 *   single chain. Two unrelated chains (different profile or different
	 *   chainId) run fully in parallel — a 10-minute prove on profile A /
	 *   sepolia no longer blocks a `getNotes` on profile B / sandbox.
	 *
	 * - `profileBarriers` (per-profileId) is a write-barrier acquired by
	 *   destructive profile-level ops (delete). Every chain op acquires
	 *   READ on the barrier before touching the chain guard; profile
	 *   delete acquires WRITE, which drains all in-flight chain ops on
	 *   that profile before disposing. No cross-profile contention.
	 *
	 * Guards are allocated lazily (the first op for a given key creates
	 * one) and `profileBarriers` entries are removed on profile delete.
	 * `chainGuards` entries are intentionally NOT removed on clearChainState —
	 * the same chain may be re-added and reusing the guard is harmless.
	 *
	 * Implication: a profile switch no longer disposes the prior profile's
	 * PXE runtimes. Durable jobs require an in-flight prove on
	 * profile A to keep running when the user switches to profile B, so
	 * the result can be journalled when it finishes. The PXE for the
	 * inactive profile stays warm until profile delete; memory pressure
	 * across many profiles is a later concern (resume policy + chain-
	 * scoped clear).
	 */
	private readonly chainGuards = new Map<string, ReadWriteGuard>()
	/** Per-chain purge-epoch fence: owns the epoch counter + the
	 *  capture/assert the op paths share. See {@link PxeLifecycleCoordinator}. */
	private readonly lifecycle = new PxeLifecycleCoordinator()
	private readonly profileBarriers = new Map<string, ReadWriteGuard>()
	private readonly guardLogger: ILogger
	private readonly registry: ChainRuntimeRegistry
	private readonly artifacts: ArtifactRegistry
	/** Per-profile 32-byte store encryption keys, provisioned by the SW after unlock (and
	 *  re-provisioned on demand after an offscreen restart — in-memory only, never persisted).
	 *  Dropped on profile delete. */
	private readonly storeKeys = new Map<string, Uint8Array<ArrayBuffer>>()
	/**
	 * Per-profile incarnation lifecycle, keyed by profileId. Absent = `unseen`; `current` goes
	 * `live(gen)` on provision and `deleting(gen)` SYNCHRONOUSLY when a clear starts, and a
	 * successful erase drops it and adds `gen` to `dead`, which only grows. A record exists while a
	 * profile is live, deleting or has any dead generation.
	 *
	 * `gen` is the profile row's persisted 128-bit `pxeGeneration`, minted fresh
	 * at every row creation (including a same-id re-import) and carried by the
	 * SW on provision/clear/ops. The map is in-memory only: an offscreen restart
	 * resets everything to `unseen`, which is safe because stale DELIVERY dies
	 * with the port and the SW re-validates gen-currency at every SEND — the map
	 * exists to fence SAME-incarnation resurrection: a key provider that captured
	 * the profile master before deletion cannot re-provision after the purge
	 * (its generation is a dead one), so the missing-key retry can no longer
	 * recreate a deleted profile's runtime + OPFS store.
	 */
	private readonly profileLifecycles = new Map<string, ProfileLifecycle>()

	private readonly listed?: ListedArtifacts

	public constructor(
		profiles: IProfileReader,
		logger: ILogger,
		factory: PxeFactory,
		provePhaseSink?: ProvePhaseSink,
		listed?: ListedArtifacts,
	) {
		super(PXE_SERVICE_NAME, logger)
		this.profiles = profiles
		this.guardLogger = logger
		this.listed = listed
		this.artifacts = new ArtifactRegistry(loadProductionKnownArtifacts, { logger, listed })
		this.registry = new ChainRuntimeRegistry(factory, (profileId, chainId) => this.emit("onRouteChanged", { profileId, chainId }))
		// A dead SW loses the event (the transport swallows the rejection); the
		// journal only ever goes stale, never wrong, so no retry.
		provePhaseSink?.subscribe((payload) => this.emit("onProvePhase", payload))
	}

	private chainKey(profileId: string, chainId: number): string {
		return chainRegistryKey({ profileId, chainId })
	}

	/** Monotonically advance a chain's purge epoch. Any operation that captured
	 * the prior value fails its post-await equality check in withPxeWrite/Read,
	 * so it can't recreate the runtime/store for a chain that is being (or was)
	 * purged. Called at both ends of clearChainState's destructive section. */
	private bumpChainPurgeEpoch(profileId: string, chainId: number): void {
		this.lifecycle.bump(this.chainKey(profileId, chainId))
	}

	private getChainGuard(profileId: string, chainId: number): ReadWriteGuard {
		const k = this.chainKey(profileId, chainId)
		let g = this.chainGuards.get(k)
		if (!g) {
			g = new ReadWriteGuard(PXE_SERVICE_NAME, this.guardLogger)
			this.chainGuards.set(k, g)
		}
		return g
	}

	private getProfileBarrier(profileId: string): ReadWriteGuard {
		let g = this.profileBarriers.get(profileId)
		if (!g) {
			g = new ReadWriteGuard(PXE_SERVICE_NAME, this.guardLogger)
			this.profileBarriers.set(profileId, g)
		}
		return g
	}

	protected async init() {
		// Orphan cleanup runs DEFERRED, never on the init path: this init can be triggered by a
		// deletion-driven offscreen boot, where the SW's deletion coordinator is awaiting our RPC
		// while holding the ProfileService lock — an init-time `profiles.getProfiles()` call
		// would deadlock the reset flow. The deferred sweep is race-safe against that in-flight
		// deletion: the profile row still exists while its purge runs (the coordinator deletes
		// the row LAST), so the sweep skips it; every removal is idempotent + NotFound-swallowed.
		void this.sweepOrphanStores().catch((err) => this.logWarn("deferred orphan-store sweep failed", err))

		// NOTE: PXE cleanup on profile deletion is NO LONGER a fire-and-forget
		// `onProfileDeleted` subscriber (it raced the cascade).
		// The deletion coordinator now calls the awaited `clearProfileState`.
		// Runtimes deliberately survive a profile switch, so an in-flight prove on the prior
		// profile finishes and journals its result; they go on profile delete or chain purge.
		await this.profiles.connect()
	}

	/**
	 * Orphan cleanup (deferred from init — see the deadlock note there): the store registry IS the
	 * OPFS tree, so enumerate `pxe/<profileId>/<chainId>` dirs and remove any whose profile no
	 * longer exists. Needs no live runtime (that is the point of the registry).
	 */
	private async sweepOrphanStores(): Promise<void> {
		const opfsDirs = await listChainStoreDirs()
		if (!opfsDirs.length) return
		const profiles = await this.profiles.getProfiles()
		// Remove orphans whole-profile-at-a-time: the profile is POSITIVELY absent
		// from the profiles store (a chain can only open under an existing profile
		// row), so recursively dropping its dir cannot race a sibling-chain open,
		// which a per-chain empty-dir sweep would (a TOCTOU).
		const orphanProfiles = [...new Set(opfsDirs.map((c) => c.profileId))].filter((id) => !profiles.some((x) => x.id === id))
		// The barrier loop stays INLINE: the next orphan's `enterWrite()` must
		// be reserved on the same continuation the previous `leaveWrite()` ran
		// on — a helper-return hop here would let a concurrent reader win the
		// barrier and change removal/warning timing.
		for (const profileId of orphanProfiles) {
			// Serialize against store-opens: dirs are (re)created by
			// `registry.ensure` under this profile's `barrier.read`, so holding
			// WRITE here means a same-id re-import provisioning DURING the sweep
			// either lands its lifecycle entry before the re-check below
			// (removal skipped) or has its store creation queued until the
			// removal finishes (fresh dir after). Without the barrier, the
			// recursive remove could delete a successor store mid-create. The
			// barrier entry is retained (unlike clearProfileState's success
			// path) — deleting it here could split-brain a queued reader onto a
			// stale guard instance.
			const barrier = this.getProfileBarrier(profileId)
			await barrier.enterWrite()
			try {
				// Re-check liveness AFTER acquiring the barrier, not just at the
				// snapshot: a provision that landed while we waited (dir exists ⟹ key
				// provisioned ⟹ lifecycle entry present) must not be swept as orphan.
				if (this.profileLifecycles.has(profileId)) continue
				this.logWarn(`sweep: removing orphan OPFS PXE profile dir ${PXE_DATA_DIR_ROOT}${profileId}`)
				await removeProfileStoreDirs(profileId)
			} finally {
				barrier.leaveWrite()
			}
		}
	}

	public async getContractInstance(
		network: NetworkInfo,
		address: AztecAddress,
		opts?: { pxeOnly?: boolean; nodeBestEffort?: boolean },
	): Promise<ContractInstanceWithAddress | undefined> {
		address = await AztecAddress.schema.parseAsync(address)
		return this.withPxeRead("getContractInstance", network, async (pxe, node) => {
			// 5.0.0: the PXE returns the address PREIMAGE (no currentContractClassId); the node
			// returns the full chain-derived instance. Both funnel through the effective-class
			// helper: node-sourced instances reject upgrades explicitly, PXE preimages hydrate
			// under the documented no-upgrades assumption.
			const preimage = await pxe.getContractInstance(address)
			const instance = preimage ? hydratePreimage(preimage) : undefined
			if (instance || opts?.pxeOnly) return instance
			// Tail-returned so the PXE-hit / pxeOnly fast paths above stay on the
			// monolith's synchronous continuation.
			return this.resolveInstanceFallback(node, address, opts)
		})
	}

	/** The node → known-bundle tail of the contract-instance cascade (runs only
	 *  on a PXE miss without `pxeOnly`). */
	private async resolveInstanceFallback(
		node: AztecNode,
		address: AztecAddress,
		opts: { nodeBestEffort?: boolean } | undefined,
	): Promise<ContractInstanceWithAddress | undefined> {
		let instance: ContractInstanceWithAddress | undefined
		try {
			const nodeInstance = await node.getContract(address)
			instance = nodeInstance ? assertNotUpgraded(nodeInstance) : undefined
		} catch (err) {
			// An upgrade rejection is a DEFINITIVE node answer, not a hiccup — re-throw it even in
			// best-effort mode, or the cascade would silently serve a stale known-bundle instance
			// for a contract the node says is unsupported.
			if (err instanceof ContractUpgradedError) throw err
			if (!opts?.nodeBestEffort) throw err
			// Node hiccup on a best-effort lookup: degrade to "not found"
			// and continue the cascade so the local known-bundle still has a chance.
			this.logWarn(`getContractInstance: node lookup failed for ${address.toString()}, continuing cascade`, err)
			instance = undefined
		}
		if (instance) return instance
		await this.artifacts.ensureKnown()
		return this.artifacts.getKnownInstance(address.toString())
	}

	public async getContractArtifact(network: NetworkInfo, id: Fr, opts?: { pxeOnly?: boolean }): Promise<ContractArtifact | undefined> {
		id = await Fr.schema.parseAsync(id)
		if (!opts?.pxeOnly && !(await this.artifacts.isCompiledIn(id))) await this.listed?.known(LISTED_SET_DEADLINE_MS)
		return this.withPxeRead("getContractArtifact", network, async (pxe) => {
			return this.artifacts.resolve(id, (classId) => pxe.getContractArtifact(classId), opts)
		})
	}

	public async getNoteSchemas(): Promise<Record<string, Record<string, NoteSchema>>> {
		await this.listed?.known(LISTED_SET_DEADLINE_MS)
		const schemas = await loadProductionNoteSchemas()
		const out: Record<string, Record<string, NoteSchema>> = {}
		for (const [classId, slots] of schemas) {
			out[classId] = Object.fromEntries(slots)
		}
		for (const [classId, artifact] of this.listed?.verifiedArtifacts() ?? []) {
			const slots = listedNoteSchemas(artifact)
			if (slots && !out[classId]) out[classId] = Object.fromEntries(slots)
		}
		return out
	}

	public async registerAccount(network: NetworkInfo, secretKey: Fr, partialAddress: PartialAddress): Promise<CompleteAddress> {
		return this.withPxeWrite("registerAccount", network, async (pxe) => {
			// The seam wire carries only the derived privacy SECRET KEY — never the account seed and
			// never the signing key (5.0.0 trust model: the PXE must not hold ownership material, and
			// the signing key is not recoverable from `secretKey`). Upstream now takes the explicit
			// `AccountPrivacyKeys` struct: the four privacy secrets + the message-signing/fallback
			// PUBLIC keys, all derived here from `secretKey`.
			const parsed = await Fr.schema.parseAsync(secretKey)
			const keys = await deriveKeys(parsed)
			const partial = await Fr.schema.parseAsync(partialAddress)
			return pxe.registerAccount(
				{
					masterNullifierHidingSecretKey: keys.masterNullifierHidingSecretKey,
					masterIncomingViewingSecretKey: keys.masterIncomingViewingSecretKey,
					masterOutgoingViewingSecretKey: keys.masterOutgoingViewingSecretKey,
					masterTaggingSecretKey: keys.masterTaggingSecretKey,
					masterMessageSigningPublicKey: keys.masterMessageSigningPublicKey,
					masterFallbackPublicKey: keys.masterFallbackPublicKey,
				},
				partial,
			)
		})
	}

	public async registerSender(network: NetworkInfo, address: AztecAddress): Promise<AztecAddress> {
		// rc.2 folded senders into tagging-secret sources; `address-derived` carries the old sender
		// semantics. The new API returns void, so return the parsed address to keep this service's contract.
		return this.withPxeWrite("registerSender", network, async (pxe) => {
			const sender = await AztecAddress.schema.parseAsync(address)
			await pxe.registerTaggingSecretSource({ kind: "address-derived", sender })
			return sender
		})
	}

	public async getSenders(network: NetworkInfo): Promise<AztecAddress[]> {
		return this.withPxeRead("getSenders", network, async (pxe) =>
			(await pxe.getTaggingSecretSources({ kind: "address-derived" })).map((s) => s.sender),
		)
	}

	public async removeSender(network: NetworkInfo, address: AztecAddress): Promise<void> {
		return this.withPxeWrite("removeSender", network, async (pxe) =>
			pxe.removeTaggingSecretSource({ kind: "address-derived", sender: await AztecAddress.schema.parseAsync(address) }),
		)
	}

	public async getRegisteredAccounts(network: NetworkInfo): Promise<CompleteAddress[]> {
		return this.withPxeRead("getRegisteredAccounts", network, (pxe) => pxe.getRegisteredAccounts())
	}

	public async registerContractClass(network: NetworkInfo, artifact: ContractArtifact): Promise<void> {
		const parsed = await ContractArtifactSchema.parseAsync(artifact)
		const classId = this.listed ? await listedClassId(parsed) : undefined
		if (classId) await this.awaitListed(classId)
		return this.withPxeWrite("registerContractClass", network, async (pxe) => {
			const signed = classId ? this.listedNow(classId) : undefined
			return signed ? this.writeSignedCopy(pxe, signed) : pxe.registerContractClass(parsed)
		})
	}

	/** For a class the current list names, waits until its pending attempt ends or the deadline, and
	 *  refuses with the case's typed error when no verified file results. Awaited outside the write lock,
	 *  where the wait would stall every other write to the chain. */
	private async awaitListed(classId: string): Promise<void> {
		const listed = this.listed
		if (!listed) return
		const started = Date.now()
		if (!(await listed.known(LISTED_SET_DEADLINE_MS))) throw listedClassError("pending")
		if (listed.state(classId) === "unlisted") return
		const state = await listed.settled(classId, LISTED_REGISTRATION_DEADLINE_MS - (Date.now() - started))
		if (!listed.artifact(classId)) throw listedClassError(state)
	}

	/** Inside the write lock, where the state is read again: a list that named the class, or moved it to
	 *  another file, while the registration waited gets the current signed copy or its refusal. */
	private listedNow(classId: string): { classId: Fr; signed: ContractArtifact } | undefined {
		if (this.listed && !this.listed.hasSet()) throw listedClassError("pending")
		const state = this.listed?.state(classId) ?? "unlisted"
		if (state === "unlisted") return undefined
		const signed = this.listed?.artifact(classId)
		if (signed) return { classId: Fr.fromHexString(classId), signed }
		throw listedClassError(state)
	}

	/** Writes the signed copy, never a supplied one; a store that holds another copy keeps the class
	 *  unsupported there. */
	private async writeSignedCopy(pxe: PXE, { classId, signed }: { classId: Fr; signed: ContractArtifact }): Promise<void> {
		const stored = await pxe.getContractArtifact(classId)
		if (stored && !sameExecutedCode(stored, signed)) throw new UnsupportedContractClassError()
		if (!stored) await pxe.registerContractClass(signed)
	}

	public async setListedClasses(set: ListedClassSet): Promise<void> {
		this.listed?.setClasses(await ListedClassSetSchema.parseAsync(set))
	}

	public async retryListedClass(classId: string): Promise<boolean> {
		return this.listed?.retryNow(await z.string().parseAsync(classId)) ?? false
	}

	public async getListedClassState(classId: string): Promise<ListedClassState> {
		const id = await z.string().parseAsync(classId)
		if (!this.listed) return "unlisted"
		// Read after a wait of its caller's (a registration, an artifact lookup), so it never waits again.
		return this.listed.hasSet() ? this.listed.state(id) : "pending"
	}

	/** The verified listed classes this store runs from their signed files: it holds no other copy. */
	public async getSignedListedClasses(network: NetworkInfo): Promise<string[]> {
		const verified = this.listed?.verifiedArtifacts() ?? []
		if (verified.length === 0) return []
		return this.withPxeRead("getSignedListedClasses", network, async (pxe) => {
			const signed: [string, ContractArtifact][] = []
			for (const [classId, artifact] of verified) {
				const stored = await pxe.getContractArtifact(Fr.fromHexString(classId))
				if (!stored || sameExecutedCode(stored, artifact)) signed.push([classId, artifact])
			}
			// A list change during the reads drops a class it removed or moved to another file.
			return signed.flatMap(([classId, artifact]) => (this.listed?.artifact(classId) === artifact ? [classId] : []))
		})
	}

	public async registerContract(
		network: NetworkInfo,
		contract: { instance: ContractInstanceWithAddress; artifact?: ContractArtifact },
	): Promise<void> {
		// 5.0.0 split class and instance registration: our seam keeps the `{instance, artifact?}`
		// wire shape and performs both upstream calls. The upstream `registerContract` takes the
		// address PREIMAGE and returns the address it derived — asserting it against the supplied
		// instance's address makes a malformed preimage/address pair fail loudly at registration
		// instead of surfacing later as a wrong-contract identity.
		await this.awaitListed((await ContractInstanceWithAddressSchema.parseAsync(contract.instance)).originalContractClassId.toString())
		return this.withPxeWrite("registerContract", network, async (pxe) => {
			const instance = await ContractInstanceWithAddressSchema.parseAsync(contract.instance)
			const artifact = await ContractArtifactSchema.optional().parseAsync(contract.artifact)
			// The PXE stores only the preimage, whose class is the original: a different current class
			// would pair the address with code it does not commit to.
			if (!instance.currentContractClassId.equals(instance.originalContractClassId)) {
				throw new Error(
					`registerContract class mismatch: current class ${instance.currentContractClassId.toString()} is not the original ${instance.originalContractClassId.toString()}`,
				)
			}
			// Derive before any write: the upstream `registerContract` call itself persists the
			// instance, so a preimage/address mismatch must be rejected while the store is untouched.
			const derived = await computeContractAddressFromInstance(instance)
			if (!derived.equals(instance.address)) {
				throw new Error(
					`registerContract address mismatch: PXE derived ${derived.toString()} from the preimage, expected ${instance.address.toString()}`,
				)
			}
			// Every caller passes an artifact of the instance's own class (the dApp path asserts it), so the
			// instance's class names the copy written.
			const signed = this.listedNow(instance.originalContractClassId.toString())
			if (signed) await this.writeSignedCopy(pxe, signed)
			else if (artifact) {
				// A provided artifact serves only a class the wallet has no copy of: its own copy, compiled-in
				// then stored, is the one written. Resolved on the raw PXE, since the public read would wait
				// on this write.
				const own = await this.artifacts.resolve(instance.originalContractClassId, (id) => pxe.getContractArtifact(id))
				await pxe.registerContractClass(own ?? artifact)
			}
			await pxe.registerContract(instance)
		})
	}

	public async getContracts(network: NetworkInfo): Promise<AztecAddress[]> {
		return this.withPxeRead("getContracts", network, (pxe) => pxe.getContracts())
	}

	public async getNotes(network: NetworkInfo, filter: NotesFilter): Promise<NoteDao[]> {
		return this.withPxeWrite("getNotes", network, async (pxe) => {
			const parsed = await NotesFilterSchema.parseAsync(filter)
			await assertScopesRegistered(pxe, parsed.scopes)
			return pxe.debug.getNotes(parsed)
		})
	}

	public async proveTx(
		network: NetworkInfo,
		txRequest: TxExecutionRequest,
		scopes: AztecAddress[],
		proveId?: string,
	): Promise<TxProvingResult> {
		return this.withPxeWrite("proveTx", network, async (pxe, _node, runtime) => {
			// 5.0 tags private-log messages with the sender; PXE throws "Sender for tags is not set"
			// during private execution (before proving) when it is absent — so any private-note-emitting
			// tx (e.g. public→private shield) fails in witness-gen. The SDK's BaseWallet derives this from
			// `from`; we call proveTx directly, so mirror it: the first scope is the tx sender by our
			// convention (callers build scopes as `[account.address, ...]`).
			// INVARIANT: scopes[0] === the tx sender. Holds for every account-backed path (transfer,
			// dapp-send, view, authwit-discovery). The ONE exception is the NO_FROM discovery path
			// (dapp-send-executor's executeNoFromSendTx), which simulates with dapp-only scopes and no
			// signing account — there senderForTags is not the real sender. That path is public-only
			// today; a private-log-emitting NO_FROM flow must plumb an explicit sender first.
			const provedScopes = await z.array(AztecAddress.schema).parseAsync(scopes)
			await assertScopesRegistered(pxe, provedScopes)
			const parsed = await TxExecutionRequest.schema.parseAsync(txRequest)
			// One attempt at a time per runtime (we hold its write lock), so the prover's
			// phase observer attributes every phase of this call to `proveId`. A JSON
			// round-trip turns an omitted id into `null`; only a string correlates. A stale-anchor
			// resync-and-retry re-runs proveTx under the same `activeProve`, so both attempts stay
			// attributed to this `proveId`.
			runtime.activeProve = typeof proveId === "string" && proveId.length > 0 ? { proveId, seq: 0 } : undefined
			try {
				return await this.retryOnceOnStaleAnchor("proveTx", pxe, () =>
					pxe.proveTx(parsed, { scopes: provedScopes, senderForTags: provedScopes[0] }),
				)
			} finally {
				runtime.activeProve = undefined
			}
		})
	}

	/**
	 * A stale anchor is retried once after a resync, inside the chain write guard the op holds.
	 * Only the four chain-reading ops go through here; the retry re-runs the whole op (a second
	 * full prove for `proveTx`) and never a broadcast — `sendTx` lives on the node client. The
	 * replay is safe because the PXE awaits its job's staged-write abort before rethrowing the
	 * op's error, so the retry starts from the store as it was before the first attempt.
	 */
	private retryOnceOnStaleAnchor<T>(label: string, pxe: PXE, op: () => Promise<T>): Promise<T> {
		return withStaleAnchorRetry(label, pxe, op, (line) => this.logInfo(line))
	}

	public async simulateTx(
		network: NetworkInfo,
		txRequest: TxExecutionRequest,
		opts: SimulateTxOpts,
		stubAccountAddresses?: string[],
	): Promise<TxSimulationResult> {
		return this.withPxeWrite("simulateTx", network, async (pxe) => {
			const simScopes = await AccessScopesSchema.parseAsync(opts.scopes)
			await assertScopesRegistered(pxe, simScopes)
			let overrides = await SimulationOverrides.schema.optional().parseAsync(opts.overrides)

			// Source the stub artifact from `@aztec-labs/accounts/stub/schnorr`
			// (the canonical Aztec accounts package) instead of
			// `@aztec-labs/noir-contracts.js/SimulatedSchnorrAccount`. Both
			// packages load the same `SimulatedSchnorrAccount.json`
			// underneath (verified against upstream source —
			// `@aztec-labs/accounts/src/stub/schnorr/index.ts:7-12` does
			// `loadContractArtifact(SimulatedSchnorrAccountJson)`). ECDSA
			// support comes for free when Nulo grows it (sibling import:
			// `@aztec-labs/accounts/ecdsa/stub`).
			//
			// Override mechanics mirror upstream `EmbeddedWallet.buildAccountOverrides`:
			// the stub CLASS is registered with the PXE (function artifacts are
			// resolved from the class store by `currentContractClassId`, so an
			// unregistered class makes every lookup come back empty), and each
			// entry keeps the account's REAL instance with only the class id
			// swapped — an instance derived from the stub artifact with a random
			// salt would carry an address preimage inconsistent with the map key.
			// The historical shape here (`new SimulationOverrides({...contracts})`,
			// spreading entries at the TOP level) parked the map outside the
			// `contracts` key, so the override never reached the simulator and
			// discovery ran UNSTUBBED — proven live on testnet against an
			// authwit-requiring op.
			if (stubAccountAddresses?.length) {
				const stubClassId = await this.ensureStubClassRegistered(pxe)
				const contracts: Record<string, { instance: ContractInstanceWithAddress }> = {}
				for (const addr of stubAccountAddresses) {
					const address = await AztecAddress.schema.parseAsync(addr)
					const instance = await pxe.getContractInstance(address)
					if (!instance) {
						throw new Error(`stubAccountAddresses: no contract instance registered for ${addr}`)
					}
					contracts[addr] = { instance: { ...instance, currentContractClassId: stubClassId } }
				}
				overrides = new SimulationOverrides({ contracts: { ...(overrides?.contracts ?? {}), ...contracts } })
			}

			// When we pass `overrides`, upstream PXE enforces
			// `skipKernels: true` (`@aztec/pxe@5.0.0` pxe.js:734 —
			// `if (hasOverriddenContracts && !skipKernels) throw`). Today
			// this works because upstream defaults `skipKernels` to true,
			// but riding a default is fragile: a future upstream change
			// could flip it and silently break overrides. Pass it
			// explicitly when we know we need it.
			const request = await TxExecutionRequest.schema.parseAsync(txRequest)
			// Typed outside the stale-anchor retry, so its text matching still reads the simulator's error.
			return this.retryOnceOnStaleAnchor("simulateTx", pxe, () =>
				pxe.simulateTx(request, {
					simulatePublic: opts.simulatePublic,
					skipTxValidation: opts.skipTxValidation,
					skipFeeEnforcement: opts.skipFeeEnforcement,
					overrides,
					...(overrides ? { skipKernels: true } : {}),
					scopes: simScopes,
					// See proveTx: 5.0 requires the private-log sender or PXE throws "Sender for tags is
					// not set" during private execution. First scope is the tx sender by our convention.
					senderForTags: simScopes[0],
				}),
			).catch((err: unknown) => {
				throw typedSimulationError(err)
			})
		})
	}

	/** Per-PXE memo of the stub-class registration: class hashing + the
	 *  registerContractClass round-trip are WASM-heavy and sit on the fee
	 *  estimation hot path — pay them once per PXE incarnation, not per sim.
	 *  Keyed by the PXE instance through an injected WeakMap so a
	 *  chain-runtime teardown/recreate naturally re-registers against the
	 *  fresh store — and the dead PXE is never pinned by its promise. */
	private readonly stubClassRegistrations = memoizeAsyncBy<PXE, Fr>(async (pxe) => {
		const { StubSchnorrAccountContractArtifact } = await import("@aztec-labs/accounts/schnorr/stub")
		await pxe.registerContractClass(StubSchnorrAccountContractArtifact)
		const { id } = await getContractClassFromArtifact(StubSchnorrAccountContractArtifact)
		return id
	}, new WeakMap<PXE, Promise<Fr>>())

	private ensureStubClassRegistered(pxe: PXE): Promise<Fr> {
		return this.stubClassRegistrations.get(pxe)
	}

	public async executeUtility(network: NetworkInfo, call: FunctionCall, opts: ExecuteUtilityOpts): Promise<UtilityExecutionResult> {
		return this.withPxeWrite("executeUtility", network, async (pxe) => {
			const parsedCall = await FunctionCall.schema.parseAsync(call)
			const authwits = await z.array(AuthWitness.schema).optional().parseAsync(opts.authwits)
			const scopes = await AccessScopesSchema.parseAsync(opts.scopes)
			await assertScopesRegistered(pxe, scopes)
			return this.retryOnceOnStaleAnchor("executeUtility", pxe, () => pxe.executeUtility(parsedCall, { authwits, scopes }))
		})
	}

	public async profileTx(network: NetworkInfo, txRequest: TxExecutionRequest, opts: ProfileTxOpts): Promise<TxProfileResult> {
		return this.withPxeWrite("profileTx", network, async (pxe) => {
			const request = await TxExecutionRequest.schema.parseAsync(txRequest)
			const scopes = await AccessScopesSchema.parseAsync(opts.scopes)
			await assertScopesRegistered(pxe, scopes)
			return this.retryOnceOnStaleAnchor("profileTx", pxe, () =>
				pxe.profileTx(request, { profileMode: opts.profileMode, skipProofGeneration: opts.skipProofGeneration, scopes }),
			)
		})
	}

	public async getPrivateEvents(
		network: NetworkInfo,
		eventSelector: EventSelector,
		filter: PrivateEventFilter,
	): Promise<PackedPrivateEvent[]> {
		return this.withPxeWrite("getPrivateEvents", network, async (pxe) => {
			const selector = await EventSelector.schema.parseAsync(eventSelector)
			const parsed = await PrivateEventFilterSchema.parseAsync(filter)
			await assertScopesRegistered(pxe, parsed.scopes)
			return pxe.getPrivateEvents(selector, parsed)
		})
	}

	/** PXE's latest synchronized block header. Used by the fast path as
	 *  the anchor for `simulateViaNode` (mixed-payload merge needs both
	 *  arms to observe the same chain state). Mirrors upstream
	 *  `BaseWallet.simulateTx`. */
	public async getSyncedBlockHeader(network: NetworkInfo): Promise<BlockHeader> {
		return this.withPxeRead("getSyncedBlockHeader", network, (pxe) => pxe.getSyncedBlockHeader())
	}

	/**
	 * Chain-derived block timestamp for `blockNumber`. Falls back to
	 * `undefined` on any failure path so the consumer can degrade to a
	 * wall-clock fallback without crashing. Per-block lookup; callers
	 * should memoize across batches when scanning many notes.
	 */
	public async getBlockTimestamp(network: NetworkInfo, blockNumber: number): Promise<number | undefined> {
		return this.withPxeRead("getBlockTimestamp", network, async (_pxe, node) => {
			try {
				// `node.getBlock` expects BlockParameter which is a Zod-branded
				// union of BlockHash | BlockNumber | "latest". We have a plain
				// number; parse via the schema so the branded BlockNumber gets
				// produced.
				const blockParam = await BlockParameterSchema.parseAsync(blockNumber)
				const block = await node.getBlock(blockParam)
				if (!block) return undefined
				return Number(block.header.globalVariables.timestamp)
			} catch {
				return undefined
			}
		})
	}

	/** An arrow, so it keeps `this` when the public-event readers call it. */
	private readonly logPublicEvent: PublicEventLogger = (level, msg, ...rest) =>
		level === "warn" ? this.logWarn(msg, ...rest) : this.logDebug(msg, ...rest)

	/**
	 * One page of decoded public `Transfer` events for `(network, contract)`. Node-only read
	 * (no PXE store mutation), so `withPxeRead`. Args are zod-parsed here (the offscreen trust
	 * boundary re-validates node input); a `referenceBlock`-reorg throw propagates to the SW caller.
	 */
	public async getPublicTokenTransferEvents(
		network: NetworkInfo,
		contract: string,
		args: PublicTransferFetchArgs,
	): Promise<PublicTransferPage> {
		const parsedArgs = await PublicTransferFetchArgsSchema.parseAsync(args)
		return this.withPxeRead("getPublicTokenTransferEvents", network, (_pxe, node) =>
			fetchPublicTokenTransferEvents(node, contract, parsedArgs, this.logPublicEvent),
		)
	}

	/** Resolve the checkpointed + finalized tips (index bound + rewind floor). Node-only read. */
	public async getPublicScanTips(network: NetworkInfo): Promise<PublicScanTips> {
		return this.withPxeRead("getPublicScanTips", network, (_pxe, node) => getPublicScanTips(node))
	}

	/** The latest proposed block: `getBlockNumber` with no tag. Node-only read. */
	public async getLatestBlockNumber(network: NetworkInfo): Promise<number> {
		return this.withPxeRead("getLatestBlockNumber", network, (_pxe, node) => node.getBlockNumber())
	}

	/** Node-direct contract-class gate. Node-only read. */
	public async getPublicTokenClassStatus(
		network: NetworkInfo,
		contract: string,
		checkpointHash: string,
	): Promise<PublicTokenClassStatus> {
		if (this.listed && !(await this.listed.known(LISTED_SET_DEADLINE_MS))) return "unresolved"
		return this.withPxeRead("getPublicTokenClassStatus", network, (_pxe, node) =>
			resolveTokenClassStatus(node, contract, checkpointHash, this.logPublicEvent, this.listed),
		)
	}

	/** Holds only the profile barrier's read side: a pick must not wait behind another operation's
	 *  proof on the chain guard, and must not rebuild a runtime for an endpoint list. */
	public async pickSendEndpoint(network: NetworkInfo, tx: { txHash: string; anchorHash: string }): Promise<{ rpcUrl: string }> {
		const start = Date.now()
		try {
			const { txHash, anchorHash } = SendPickSchema.parse(tx)
			return await this.getProfileBarrier(network.profileId).read(async () => {
				this.assertGenerationCurrent(network)
				const picked = await this.registry.sendRoute(network).pickForSend(txHash, anchorHash)
				return { rpcUrl: picked.rpcUrl }
			})
		} catch (err) {
			this.logOpFailure("READ", "pickSendEndpoint", start, err)
			throw err
		}
	}

	/** Reads only the registry's in-memory route, no PXE or store state, so the profile barrier's
	 *  read side suffices: a chain's proof never holds it up. */
	public async getRouteSnapshot(network: NetworkInfo): Promise<RouteSnapshot | null> {
		return this.getProfileBarrier(network.profileId).read(async () => {
			this.assertGenerationCurrent(network)
			const route = this.registry.peekMatching(network)?.node.route
			if (!route) return null
			return { activeId: route.active()?.id ?? null, endpoints: route.snapshot().map((entry) => ({ ...entry })) }
		})
	}

	/** What the chain's next operation would do to its runtime, and nothing else: rebinds one built
	 *  for another endpoint list. A chain with no runtime gets none, so no store opens and no PXE
	 *  starts for a chain the wallet is not using. It runs at once on an idle chain or not at all:
	 *  queued behind another operation, it could run after a later edit replaced this list or after
	 *  the page that asked is gone, and the operation in the way rebinds on its own or before the
	 *  next. */
	public async rebuildRoute(network: NetworkInfo): Promise<void> {
		const { profileId, chainId } = network
		if (!this.registry.peek(profileId, chainId) || this.registry.peekMatching(network)) return
		if (!this.getChainGuard(profileId, chainId).idle) return
		const start = Date.now()
		const purgeEpochAtEntry = this.lifecycle.current(this.chainKey(profileId, chainId))
		try {
			await this.underChainWrite(network, "rebuildRoute", purgeEpochAtEntry, async () => {
				if (!this.registry.peek(profileId, chainId)) return
				await this.reopeningCorruptStore(network, { spent: false }, () =>
					this.registry.ensure(network, this.storeKeys.get(profileId)),
				)
			})
		} catch (err) {
			this.logOpFailure("WRITE", "rebuildRoute", start, err)
			throw err
		}
	}

	/**
	 * Dispose the runtime for `(profileId, chainId)` and remove its OPFS
	 * store. Called by the SW-side `NetworkService.purgeChain`
	 * coordinator when a chain is removed.
	 *
	 * Runs under the same per-chain write-lock as proveTx/simulateTx so it
	 * cannot interleave with in-flight work on the same chain. Other
	 * chains (same or different profile) are unaffected.
	 */
	public async clearChainState(profileId: string, chainId: number): Promise<void> {
		const barrier = this.getProfileBarrier(profileId)
		const chainGuard = this.getChainGuard(profileId, chainId)
		// Raised before the drain: an op holding the guard against an unreachable node would
		// otherwise hold this clear for its whole backoff.
		const releaseRetries = this.registry.stopRetries(profileId, chainId)
		try {
			await barrier.read(async () => {
				await chainGuard.write(async () => {
					// Dispose closes the owned store (releasing the SAH-pool lock), then the OPFS
					// directory removal reclaims the encrypted bytes — it needs NO live runtime, so
					// a chain whose PXE never booted this session purges identically. The key stays
					// with the profile (other chains share it); crypto-erase for the profile as a
					// whole happens in clearProfileState.
					// Bump the purge epoch at BOTH ends of the destructive section.
					// The opening bump fences ops that captured before the purge began;
					// the closing bump (right before the guard releases) fences an op that
					// entered DURING the destruction window — it would have read
					// the already-incremented value and otherwise passed the equality
					// check in withPxeWrite/withPxeRead, resurrecting a chain whose row is
					// gone. Only a genuinely-post-purge op captures the stable final value.
					this.bumpChainPurgeEpoch(profileId, chainId)
					await this.registry.dispose(profileId, chainId)
					await removeChainStoreDir({ profileId, chainId })
					this.bumpChainPurgeEpoch(profileId, chainId)
				})
			})
		} finally {
			releaseRetries()
		}
	}

	/**
	 * Profile-wide PXE erase. Removes the profile's whole OPFS tree — a per-chain
	 * `clearChainState` misses a store on a chainId whose network row is gone.
	 * IndexedDB is never touched, so `keyval-store` (idb-keyval's default DB, where
	 * bb.js caches the public CRS, device-wide) survives. AWAITED + rejects on
	 * failure so the deletion coordinator can treat a rejection as a critical,
	 * retryable erasure failure.
	 */
	public async clearProfileState(profileId: string, generation: string): Promise<void> {
		if (!generation) throw new Error("clearProfileState: missing pxe generation")
		const existing = this.profileLifecycles.get(profileId)
		// A second clear of the erase in flight shares its outcome: running its own erase would pass
		// through a barrier the first one drops on success.
		if (existing?.clearing?.gen === generation) return existing.clearing.done
		// A late clear carrying a superseded generation must NEVER erase a live or
		// being-deleted successor (same-id re-import minted a fresh generation).
		const current = existing?.current
		if (current && current.gen !== generation) {
			throw new Error(
				`clearProfileState: generation mismatch for ${profileId} — a ${current.kind} incarnation with a different generation exists; refusing to erase`,
			)
		}
		if (existing?.dead.has(generation)) return
		// Mark `deleting` and publish the erase SYNCHRONOUSLY (before any await): a provision
		// arriving while we wait for the write barrier must already see the fence, and a same-gen
		// clear must find the erase to join.
		const record = existing ?? this.newLifecycle(profileId)
		record.current = { kind: "deleting", gen: generation }
		const releaseRetries = this.registry.stopRetries(profileId)
		const done = this.eraseProfile(profileId, generation, record)
		record.clearing = { gen: generation, done }
		try {
			await done
		} finally {
			releaseRetries()
			// A failed erase leaves `deleting(gen)` for the coordinator's retry, which must start a
			// fresh erase rather than join this rejected one.
			if (record.clearing?.done === done) record.clearing = undefined
		}
	}

	private newLifecycle(profileId: string): ProfileLifecycle {
		const record: ProfileLifecycle = { dead: new Set() }
		this.profileLifecycles.set(profileId, record)
		return record
	}

	private async eraseProfile(profileId: string, generation: string, record: ProfileLifecycle): Promise<void> {
		const barrier = this.getProfileBarrier(profileId)
		await barrier.enterWrite()
		try {
			if (record.current?.kind !== "deleting" || record.current.gen !== generation) {
				throw new Error(`clearProfileState: ${profileId} is no longer being deleted under this generation; refusing to erase`)
			}
			await this.registry.disposeProfile(profileId)
			const guardPrefix = chainRegistryKeyPrefix(profileId)
			for (const k of Array.from(this.chainGuards.keys())) if (k.startsWith(guardPrefix)) this.chainGuards.delete(k)
			// Crypto-erase first (drop the in-memory key — the encrypted stores become
			// unreadable even if the removal below is interrupted), then reclaim the OPFS bytes
			// (registry-driven — covers chains whose network row or runtime is already gone).
			this.storeKeys.delete(profileId)
			await removeProfileStoreDirs(profileId)
			// SUCCESS ONLY: drop the barrier so a re-added profile gets a fresh one. On FAILURE the
			// entry is RETAINED (this line is skipped by the throw) so the profile stays a known
			// being-deleted entity and a same-gen retry reuses the SAME barrier — deleting it on a
			// failed erase would let a read slip past the fence before the coordinator retries.
			this.profileBarriers.delete(profileId)
			// SUCCESS ONLY: `gen` joins `dead` for the document's lifetime, so a stale provision
			// replay of ANY erased generation is rejected, however many deletions follow; a
			// re-imported same-id profile provisions with a fresh generation and goes live.
			record.current = undefined
			record.dead.add(generation)
		} finally {
			// Always release the write lock — retained-but-unlocked lets the retry re-acquire WRITE
			// (an unreleased write lock would deadlock the retry, not fence it).
			barrier.leaveWrite()
		}
	}

	/**
	 * Provision the per-profile 32-byte store encryption key (base64 over the wire; derived
	 * SW-side from the profile master via `derivePxeStoreKey` — the master itself never crosses).
	 * Held in memory only; a chain runtime cannot boot without it (fail-closed — see
	 * `PXE_STORE_KEY_MISSING` in chain-runtime.ts). Idempotent; re-provision after an offscreen
	 * restart is the expected path.
	 */
	public async provisionChainStoreKey(profileId: string, storeKeyBase64: string, generation: string): Promise<void> {
		const key = fromBase64(storeKeyBase64)
		const refuse = (why: string): never => {
			key.fill(0)
			throw new Error(`provisionChainStoreKey: ${why}`)
		}
		if (key.length !== 32) refuse(`expected a 32-byte key, got ${key.length}`)
		if (!generation) refuse("missing pxe generation")
		// The resurrection fence. Atomicity with `clearProfileState` comes from
		// run-to-completion, NOT the profile barrier: the check+install below is one
		// synchronous block, and clear marks `deleting` synchronously before its
		// first await — so this either runs wholly before the marking (the clear
		// then erases the key, orderly) or wholly after (rejected). Taking the
		// WRITE barrier here instead would drain readers, stalling an unlock-time
		// re-provision behind a 30-minute in-flight prove on the same profile.
		//  - deleting(any):        the purge is in flight — no key may (re)install.
		//  - a dead gen:           a stale replay of an erased incarnation — rejected forever.
		//  - live(different gen):  a successor key while the predecessor is live — the SW
		//    must clear first; failing loudly beats silently swapping keys under a runtime.
		//  - live(same gen, different bytes): a derivation that disagrees with the installed
		//    key — never swap a key under a running incarnation; the caller's inputs are wrong.
		//  - unseen / live(same) / no current with a fresh gen: install (fresh incarnation,
		//    idempotent re-provision, or a re-imported profile going live over dead ones).
		const record = this.profileLifecycles.get(profileId)
		const current = record?.current
		if (current?.kind === "deleting") refuse(`profile ${profileId} is being deleted — provision rejected`)
		if (record?.dead.has(generation)) refuse(`profile ${profileId} generation was erased — stale provision rejected`)
		if (current?.kind === "live" && current.gen !== generation)
			refuse(`profile ${profileId} is live under a different generation — clear it first`)
		const installed = this.storeKeys.get(profileId)
		if (current?.kind === "live" && installed) {
			// The decoded copy is secret material either way: wiped when redundant, wiped when refused.
			const same = array_equals(installed, key)
			key.fill(0)
			if (!same) {
				throw new Error(
					`provisionChainStoreKey: profile ${profileId} is live under a different key for this generation — provision rejected`,
				)
			}
			return
		}
		const lifecycle = record ?? this.newLifecycle(profileId)
		lifecycle.current = { kind: "live", gen: generation }
		this.storeKeys.set(profileId, key)
	}

	/** Attempts before giving up on the read path's peek → write-rebind → re-peek
	 *  loop. Each miss means the runtime was (re)bound or torn down between our
	 *  write and re-entering read — more than a couple in a row is a live purge
	 *  or endpoint churn the caller should surface, not spin through. */
	private static readonly MAX_RUNTIME_BIND_ATTEMPTS = 3

	/**
	 * The op-level incarnation fence, checked INSIDE the profile barrier: an op that
	 * carries a `pxeGeneration` capture may only run while its profile is
	 * `live` under that same generation. Absent captures pass — test fakes and
	 * the store-key fail-close cover them — and `unseen` passes so the
	 * missing-key retry can provision-then-retry. The error deliberately does
	 * NOT contain the PXE_STORE_KEY_MISSING marker: re-provisioning cannot
	 * rescue a stale-generation op, so the client must not retry it.
	 *
	 * ONE non-live case passes: no current incarnation and a capture that is not a dead
	 * generation, i.e. a same-id re-imported successor before its first provision. It must
	 * reach the missing-key path, whose retry marker is its only provision trigger.
	 */
	private assertGenerationCurrent(network: NetworkInfo): void {
		const captured = network.pxeGeneration
		if (!captured) return
		const record = this.profileLifecycles.get(network.profileId)
		if (!record) return
		if (record.dead.has(captured)) {
			throw new StoreErasedError(`pxe op rejected: profile ${network.profileId} generation was erased — the capture is stale`)
		}
		const current = record.current
		if (!current) return
		if (current.kind !== "live" || current.gen !== captured) {
			throw new StoreErasedError(
				`pxe op rejected: profile ${network.profileId} is ${current.kind} (generation ${current.gen === captured ? "matches" : "superseded"}) — the capture is stale`,
			)
		}
	}

	private async withPxeRead<T>(label: string, network: NetworkInfo, fn: (pxe: PXE, node: AztecNode) => Promise<T>): Promise<T> {
		const start = Date.now()
		const barrier = this.getProfileBarrier(network.profileId)
		const chainGuard = this.getChainGuard(network.profileId, network.chainId)
		try {
			this.logDebug(`[DEBUG] [READ] ${label} starting`)
			// Peek under READ; on a miss/mismatch, EXIT the read and (re)bind under
			// the chain WRITE guard, then re-enter read and retry. Rebinding (which
			// disposes a live runtime on endpoint switch) under a mere read lock
			// raced concurrent readers + the SAH-pool lock. The read is
			// fully released before the write is requested — no read→write upgrade.
			const missed = Symbol("runtime-miss")
			const chainKey = this.chainKey(network.profileId, network.chainId)
			const purgeEpochAtEntry = this.lifecycle.current(chainKey)
			// One store purge per op, whether the corruption meets the read or the reopen; the runtime
			// whose store read as corrupt under READ is purged under WRITE below.
			const recovery = { spent: false }
			let corrupt: ChainRuntime | undefined
			for (let attempt = 0; attempt < PxeService.MAX_RUNTIME_BIND_ATTEMPTS; attempt++) {
				let used: ChainRuntime | undefined
				let result: T | typeof missed
				try {
					result = await barrier.read(async () => {
						return chainGuard.read(async () => {
							this.assertGenerationCurrent(network)
							const runtime = this.registry.peekMatching(network)
							if (!runtime) return missed
							used = runtime
							return fn(runtime.pxe, runtime.node)
						})
					})
				} catch (err) {
					if (recovery.spent || !isStoreCorruption(err)) throw err
					recovery.spent = true
					corrupt = used
					result = missed
				}
				if (result !== missed) {
					this.logDebug(`[DEBUG] [READ] ${label} completed (${Date.now() - start}ms)`)
					return result as T
				}
				await this.underChainWrite(network, label, purgeEpochAtEntry, async () => {
					// Another op may have purged and reopened the store meanwhile: only a still-bound
					// corrupt runtime is purged, never the fresh one.
					if (corrupt && this.registry.peek(network.profileId, network.chainId) === corrupt) {
						await this.purgeCorruptStore(network)
					}
					await this.reopeningCorruptStore(network, recovery, () =>
						this.registry.ensure(network, this.storeKeys.get(network.profileId)),
					)
				})
			}
			throw new Error(`${label}: chain runtime kept rebinding/vanishing after ${PxeService.MAX_RUNTIME_BIND_ATTEMPTS} attempts`)
		} catch (err) {
			this.logOpFailure("READ", label, start, err)
			throw err
		}
	}

	/**
	 * Designed refusals log at debug; everything else stays error. They are: a
	 * `PXE_STORE_KEY_MISSING` miss (keys live in offscreen memory only, so the
	 * first profile-scoped op after an offscreen boot misses and the SW client
	 * re-provisions and retries once; a retry that also fails surfaces at the
	 * caller), an unregistered scope the client registers and retries, a store
	 * a purge or an erase ended under the op, and a fresh PXE's synced header
	 * asked before its first sync, whose callers fall back to the node or defer
	 * reconciliation to the next scan.
	 */
	private logOpFailure(kind: "READ" | "WRITE", label: string, start: number, err: unknown): void {
		const message = errorMessageFromUnknown(err)
		if (message.includes(PXE_STORE_KEY_MISSING)) {
			this.logDebug(`[${kind}] ${label} pre-provision miss after ${Date.now() - start}ms (client re-provisions + retries)`)
		} else if (err instanceof PxeScopeUnregisteredError) {
			this.logDebug(`[${kind}] ${label} refused an unregistered scope (client registers + retries)`)
		} else if (err instanceof StoreErasedError) {
			this.logDebug(`[${kind}] ${label} refused: a purge or an erase ended the store it captured`, { error: err })
		} else if (label === "getSyncedBlockHeader" && message === PXE_NOT_SYNCED_DIAGNOSTIC) {
			this.logDebug(`[${kind}] ${label} refused before the PXE's first sync`)
		} else {
			this.logError(`[${kind}] ${label} failed after ${Date.now() - start}ms`, { error: err })
		}
	}

	private async withPxeWrite<T>(
		label: string,
		network: NetworkInfo,
		fn: (pxe: PXE, node: AztecNode, runtime: ChainRuntime) => Promise<T>,
	): Promise<T> {
		const start = Date.now()
		const purgeEpochAtEntry = this.lifecycle.current(this.chainKey(network.profileId, network.chainId))
		try {
			this.logDebug(`[DEBUG] [WRITE] ${label} waiting for lock`)
			return await this.underChainWrite(network, label, purgeEpochAtEntry, () =>
				this.reopeningCorruptStore(network, { spent: false }, async () => {
					const runtime = await this.registry.ensure(network, this.storeKeys.get(network.profileId))
					this.logDebug(`[DEBUG] [WRITE] ${label} lock acquired, executing`)
					const result = await fn(runtime.pxe, runtime.node, runtime)
					this.logDebug(`[DEBUG] [WRITE] ${label} completed (${Date.now() - start}ms)`)
					return result
				}),
			)
		} catch (err) {
			this.logOpFailure("WRITE", label, start, err)
			throw err
		}
	}

	/**
	 * Runs `fn` under the profile barrier's read side and the chain's WRITE guard, where `ensure` may
	 * build or rebind a runtime, once the op's incarnation is still live and the chain's purge epoch is
	 * the one captured at its entry. An op parked here can outlive a clearProfileState (which bumps no
	 * chain epoch) or a clearChainState; without both checks `ensure` would recreate the erased
	 * runtime and store, the first under the successor's key.
	 */
	private underChainWrite<T>(network: NetworkInfo, label: string, purgeEpochAtEntry: number, fn: () => Promise<T>): Promise<T> {
		return this.getProfileBarrier(network.profileId).read(() =>
			this.getChainGuard(network.profileId, network.chainId).write(async () => {
				this.assertGenerationCurrent(network)
				this.lifecycle.assertUnchanged(this.chainKey(network.profileId, network.chainId), purgeEpochAtEntry, label)
				return fn()
			}),
		)
	}

	/**
	 * Runs `op` under the chain WRITE guard; a store that reads as corrupt is purged and `op` runs once
	 * more on a fresh one, unless the op's one purge is `spent`. No key recovers a corrupt image, so
	 * the only exit is a fresh store, which the PXE syncs again from the node.
	 */
	private async reopeningCorruptStore<T>(network: NetworkInfo, recovery: { spent: boolean }, op: () => Promise<T>): Promise<T> {
		try {
			return await op()
		} catch (err) {
			if (recovery.spent || !isStoreCorruption(err)) throw err
			recovery.spent = true
			await this.purgeCorruptStore(network)
			return op()
		}
	}

	/** Closes and unlinks `network`'s one chain store; the caller holds that chain's WRITE guard. The
	 *  purge epoch is not bumped: the chain is still wanted, so ops queued behind this one reopen it. */
	private async purgeCorruptStore({ profileId, chainId }: NetworkInfo): Promise<void> {
		await this.registry.dispose(profileId, chainId)
		await removeChainStoreDir({ profileId, chainId })
		this.logWarn("PXE chain store read as corrupt: purged for a fresh sync", { chainId })
	}
}

/** Whether `err` is, or carries through `cause` or `AggregateError.errors`, a store that reads as
 *  corrupt: the PXE re-wraps store errors (a simulation's root cause, its init's concurrent writes). */
function isStoreCorruption(err: unknown, depth = 0): boolean {
	if (err instanceof SqliteCorruptionError) return true
	if (!(err instanceof Error) || depth > 8) return false
	if (err instanceof AggregateError && err.errors.some((inner) => isStoreCorruption(inner, depth + 1))) return true
	return isStoreCorruption(err.cause, depth + 1)
}
