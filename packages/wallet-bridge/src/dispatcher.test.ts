import "@nulo/wallet-sdk-schema-patch/register"
import { describe, test, expect, beforeAll } from "vitest"
import {
	AuthRegistryRefusalError,
	CapabilityNotGrantedError,
	ChainNotSupportedError,
	ContractNotRegisteredError,
	OwnAccountIntentRefusalError,
	InvalidWalletArgumentsError,
	JobCancelledError,
	PermissionsFullError,
	PxeStaleAnchorError,
	ScopeViolationError,
	UserRejectedError,
	ValidationError,
} from "@nulo/extension-messaging/errors"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { STANDARD_AUTH_REGISTRY_ADDRESS } from "@aztec-labs/standard-contracts/auth-registry/constants"
import { NoUsableAccountError } from "./account-resolution"
import { applyCapabilityDecisionTo } from "./capability-decision"
import { computeCapabilityDelta, mergeGrantsAndRejections, storedGrantAnswer } from "./capability-negotiation"
import { dataFieldsCovered, projectKnownCapability, ungrantedAccounts, unwrapOperationResult, WalletSdkDispatcher } from "./dispatcher"
import type { Capability, DataCapability, GrantedCapabilityRecord, RejectedCapabilityRecord } from "./capabilities"
import type { CapabilityParams, CapabilityResult } from "./dapp-interaction-protocol"
import { GRANTS_CEILING_BYTES, grantsBytes, grantsChanged, joinGrants } from "./grant-join"
import { authorizationsEffective } from "./method-scope-checkers"
import type { AztecGetContractMetadataOperation, Operation } from "./operation"
import type { OperationResult } from "./operation-result"
import type {
	CapabilityDecision,
	IAccountProvisioner,
	IAccountReader,
	IDappInteractionRunner,
	IDappSessionWriter,
	IExecutionHooks,
	IExecutionRunner,
	INetworkReader,
	ITokenRegistryReader,
} from "./services-contract"

/** The real writer's rule (`applyCapabilityDecisionTo`) over an in-memory row: the decision joins
 *  the LATEST row. Returns the new row. */
function applyDecisionTo(session: IDappSessionRef, decision: CapabilityDecision): IDappSessionRef {
	return { ...session, ...applyCapabilityDecisionTo(session, decision, Date.now()) } as IDappSessionRef
}
import type { IDappSessionRef, INetworkRef } from "./session-types"
import { LogLevel, type ILogger } from "@nulo/wallet-core/logger"
import { DAPP_SELF_PAY_FEATURE, WALLET_FEATURES } from "./wallet-features"
import { onWire, selectAll, wireAddress, wireCall, wireInstance, wirePayload, withHeader } from "./testing/wire"

type AccountFake = IAccountReader & IAccountProvisioner
/** The wallet declining to provision (its no-op branch) — fixtures that list no accounts stay empty. */
const declineProvision: IAccountProvisioner["provisionDefaultAccount"] = async () => {}

// __VERSION__ is a vite define-injected global at build time; provide it for tests.
beforeAll(() => {
	;(globalThis as { __VERSION__?: string }).__VERSION__ = "test"
})

const noopLogger: ILogger = { log: () => {} }

const stubNetwork: INetworkReader = {
	getNetworksRaw: async () => [],
}
/** A chain the wallet serves, for routes that must get past the dispatch-level chain check. */
const servingNetwork: INetworkReader = {
	getNetworksRaw: async () => [{ id: "net-0", chainId: 0 } as INetworkRef],
}
const stubAccount: AccountFake = { provisionDefaultAccount: declineProvision, getAccounts: async () => [] }
const stubExecution: IExecutionRunner = {
	executeOperations: async () => [],
}

function makeSession(overrides: Partial<IDappSessionRef> = {}): IDappSessionRef {
	return {
		id: "test-session-id",
		chainId: "1",
		origin: "https://test.example",
		permissions: [],
		accounts: [],
		confirmationLevel: 5 as never,
		capabilityGrants: [],
		capabilityRejections: [],
		...overrides,
	} as IDappSessionRef
}

type TestSessionWriter = IDappSessionWriter & { getDappSession(id: string): Promise<IDappSessionRef> }

function makeSessionWriter(initial: IDappSessionRef) {
	let session = initial
	const calls: { setRejections: RejectedCapabilityRecord[][]; setGrants: GrantedCapabilityRecord[][] } = {
		setRejections: [],
		setGrants: [],
	}
	const writer: TestSessionWriter = {
		tryGetDappSessionByOriginAndChain: async () => session,
		getDappSession: async () => session,
		applyCapabilityDecision: async (_id, decision) => {
			session = applyDecisionTo(session, decision)
			// Mirror the merged session onto the call trackers the tests assert on. A
			// decision that changes no grants, such as a pure reject, records no grant write.
			if (decision.additions.length > 0) {
				calls.setGrants.push(session.capabilityGrants ?? [])
			}
			calls.setRejections.push(session.capabilityRejections ?? [])
			return session
		},
		keyedRegistrationsOf: async () => [],
	}
	return { writer, calls }
}

/** A wallet holding no row for the origin: every route that needs one must fail closed. */
const noSessionWriter: IDappSessionWriter = {
	tryGetDappSessionByOriginAndChain: async () => null as unknown as IDappSessionRef,
	applyCapabilityDecision: async () => null as unknown as IDappSessionRef,
	keyedRegistrationsOf: async () => [],
}

const stubInteraction: IDappInteractionRunner = {
	execute: async () => ({}) as never,
	requestCapabilities: async () => ({ granted: [] }) as CapabilityResult,
}

type DispatcherOptions = {
	network?: INetworkReader
	account?: AccountFake
	execution?: IExecutionRunner
	/** Merged over `stubInteraction`, so a test names only the methods it observes. */
	interaction?: Partial<IDappInteractionRunner>
	/** Defaults to a writer over a fresh session with no grants. */
	sessionWriter?: IDappSessionWriter
	logger?: ILogger
	tokenRegistryReader?: ITokenRegistryReader
}

function makeDispatcher(opts: DispatcherOptions = {}): WalletSdkDispatcher {
	return new WalletSdkDispatcher(
		opts.network ?? servingNetwork,
		opts.account ?? stubAccount,
		opts.execution ?? stubExecution,
		{ ...stubInteraction, ...opts.interaction },
		opts.sessionWriter ?? makeSessionWriter(makeSession()).writer,
		opts.logger ?? noopLogger,
		opts.tokenRegistryReader,
	)
}

const ctx = {
	chainId: 0,
	profileId: "test-profile",
	origin: "https://test.example",
	sessionId: "test-session-id",
	fence: { profileId: "test-profile", epoch: 0, session: 1 },
}

describe("dispatcher.requestCapabilities reject persistence", () => {
	test("user-reject persists rejection for all delta items, then re-throws", async () => {
		const session = makeSession()
		const { writer, calls } = makeSessionWriter(session)
		// The popup's Reject arrives as this typed instance; the dispatcher must
		// rethrow it unchanged so the wallet-sdk envelope can classify it as 4001.
		const rejection = new UserRejectedError("User rejected")
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					throw rejection
				},
			},
		})

		const manifest = {
			capabilities: [
				{ type: "data", addressBook: true },
				{ type: "contracts", contracts: "*", canGetMetadata: true },
			],
		}

		await expect(dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)).rejects.toBe(rejection)

		expect(calls.setRejections).toHaveLength(1)
		const rejected = calls.setRejections[0]
		expect(rejected.map((r) => r.capabilityType).sort()).toEqual(["contracts", "data"])
		expect(calls.setGrants).toHaveLength(0)
	})

	test("a window its session's end closed records no rejection: nobody declined", async () => {
		const { writer, calls } = makeSessionWriter(makeSession())
		const session = new AbortController()
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					session.abort()
					throw new UserRejectedError("The app was disconnected")
				},
			},
		})

		const manifest = withHeader({ capabilities: [{ type: "data", addressBook: true }] })
		await expect(dispatcher.dispatch("requestCapabilities", [manifest], { ...ctx, sessionEnded: session.signal })).rejects.toThrow()

		expect(calls.setRejections).toHaveLength(0)
		expect(calls.setGrants).toHaveLength(0)
	})

	test("re-request after rejection sets reRequested for previously-rejected types", async () => {
		const session = makeSession({
			capabilityRejections: [{ capabilityType: "data", rejectedAt: 1000 }],
		})
		const { writer } = makeSessionWriter(session)

		let observedReRequested: string[] | undefined
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async (params) => {
					observedReRequested = (params as { reRequested?: string[] }).reRequested
					throw new Error("User rejected")
				},
			},
		})

		const manifest = {
			capabilities: [
				{ type: "data", addressBook: true },
				{ type: "contracts", contracts: "*" },
			],
		}
		await expect(dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)).rejects.toThrow()

		expect(observedReRequested).toEqual(["data"])
	})

	test("user-reject does NOT persist grants", async () => {
		const session = makeSession()
		const { writer, calls } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					throw new Error("User rejected")
				},
			},
		})

		const manifest = { capabilities: [{ type: "data", addressBook: true }] }
		await expect(dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)).rejects.toThrow()

		expect(calls.setGrants).toHaveLength(0)
	})

	test("concurrent approvals of different types both survive (reacquire-latest, no clobber)", async () => {
		const { writer, calls } = makeSessionWriter(makeSession())
		let resolveA!: () => void
		const gateA = new Promise<void>((r) => (resolveA = r))
		let n = 0
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					n += 1
					if (n === 1) {
						await gateA
						return { granted: [{ type: "data", addressBook: true }] } as CapabilityResult
					}
					return { granted: [{ type: "transaction", scope: [{ contract: "*", function: "*" }] }] } as CapabilityResult
				},
			},
		})

		// A snapshots the empty session then parks in its popup.
		const pA = dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [{ type: "data", addressBook: true }] })], ctx)
		await new Promise((r) => setTimeout(r, 0))
		// B snapshots the SAME empty session, approves transaction, and writes.
		await dispatcher.dispatch(
			"requestCapabilities",
			[withHeader({ capabilities: [{ type: "transaction", scope: [{ contract: "*", function: "*" }] }] })],
			ctx,
		)
		// A resumes and writes. The merge against the latest row keeps B's committed grant,
		// rather than clobbering it with a grant list computed from the stale snapshot.
		resolveA()
		await pA

		const finalGrants = calls.setGrants.at(-1) ?? []
		expect(finalGrants.map((g) => g.capability.type).sort()).toEqual(["data", "transaction"])
	})

	test("approving a delta type does NOT clear an UNRELATED type's rejection", async () => {
		// A rejection of an existing type landed concurrently (it's in the latest row).
		const session = makeSession({
			capabilityGrants: [
				{ capability: { type: "transaction", scope: [{ contract: "*", function: "*" }] }, grantedAt: 1 } as GrantedCapabilityRecord,
			],
			capabilityRejections: [{ capabilityType: "transaction", rejectedAt: 100 }],
		})
		const { writer } = makeSessionWriter(session)
		// The popup approves the delta 'data' AND echoes the existing 'transaction' grant.
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () =>
					({
						granted: [
							{ type: "data", addressBook: true },
							{ type: "transaction", scope: [{ contract: "*", function: "*" }] },
						],
					}) as never,
			},
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [{ type: "data", addressBook: true }] })], ctx)
		const stored = await writer.getDappSession("test-session-id")
		// Only delta-approved types clear their rejection — echoing an unrelated existing
		// type must NOT erase its concurrent rejection (the lost-update the fix closes).
		expect((stored.capabilityRejections ?? []).some((r) => r.capabilityType === "transaction")).toBe(true)
	})

	test("merge: keeps unrelated existing rejections", async () => {
		const session = makeSession({
			capabilityRejections: [{ capabilityType: "transaction", rejectedAt: 500 }],
		})
		const { writer, calls } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					throw new Error("User rejected")
				},
			},
		})

		const manifest = { capabilities: [{ type: "data", addressBook: true }] }
		await expect(dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)).rejects.toThrow()

		const rejected = calls.setRejections[0]
		const types = rejected.map((r) => r.capabilityType).sort()
		expect(types).toEqual(["data", "transaction"])
	})

	test("successful approval persists grants AND rejections (regression)", async () => {
		const session = makeSession()
		const { writer, calls } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => ({
					granted: [{ type: "data", addressBook: true }],
				}),
			},
		})

		const manifest = {
			capabilities: [
				{ type: "data", addressBook: true },
				{ type: "contracts", contracts: "*", canGetMetadata: true },
			],
		}
		const result = await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)

		expect(result).toMatchObject({ granted: expect.any(Array) })
		expect(calls.setGrants).toHaveLength(1)
		expect(calls.setRejections).toHaveLength(1)
		expect(calls.setRejections[0].map((r) => r.capabilityType)).toEqual(["contracts"])
	})
})

describe("dispatcher.handleBatch", () => {
	// Programmable executeOperations stub: each call shifts the next pre-loaded
	// result. Underflow throws — silently defaulting would hide a test that
	// expected fewer dispatches than the SUT actually made.
	function mutableExecution(): IExecutionRunner & { calls: Operation["kind"][]; results: OperationResult[] } {
		const stub: IExecutionRunner & { calls: Operation["kind"][]; results: OperationResult[] } = {
			calls: [],
			results: [],
			executeOperations: async (ops: Operation[]) => {
				stub.calls.push(ops[0].kind)
				const next = stub.results.shift()
				if (!next) {
					throw new Error(`mutableExecution: no programmed result for call #${stub.calls.length} (kind=${ops[0].kind})`)
				}
				return [next]
			},
		}
		return stub
	}

	test("happy path — two legs both succeed, returns them in order", async () => {
		const execution = mutableExecution()
		execution.results.push({ status: "ok", result: { chainInfo: "a" } }, { status: "ok", result: { chainInfo: "b" } })
		const dispatcher = makeDispatcher({ execution })

		const result = await dispatcher.dispatch(
			"batch",
			[
				[
					{ name: "getChainInfo", args: [] },
					{ name: "getChainInfo", args: [] },
				],
			],
			ctx,
		)

		expect(result).toEqual([
			{ name: "getChainInfo", result: { chainInfo: "a" } },
			{ name: "getChainInfo", result: { chainInfo: "b" } },
		])
		expect(execution.calls).toEqual(["aztec_getChainInfo", "aztec_getChainInfo"])
	})

	test("first-leg failure aborts — subsequent legs never run", async () => {
		const execution = mutableExecution()
		// Leg 1 fails. Legs 2 and 3 are NOT programmed: if the dispatcher
		// tried to call them, mutableExecution would throw with a distinctive
		// "no programmed result" message — not the leg-1 error we want to
		// assert. Picking up the right error proves the abort.
		execution.results.push({ status: "failed", error: "boom from leg 1" })
		const dispatcher = makeDispatcher({ execution })

		await expect(
			dispatcher.dispatch(
				"batch",
				[
					[
						{ name: "getChainInfo", args: [] },
						{ name: "getChainInfo", args: [] },
						{ name: "getChainInfo", args: [] },
					],
				],
				ctx,
			),
		).rejects.toThrow("boom from leg 1")

		expect(execution.calls).toEqual(["aztec_getChainInfo"])
	})
})

describe("unwrapOperationResult", () => {
	test("ok returns the inner value", () => {
		expect(unwrapOperationResult({ status: "ok", result: 42 })).toBe(42)
	})

	test("cancelled throws JobCancelledError carrying jobId", () => {
		// Pin: ensures the dispatcher emits a structured rejection that the
		// wallet-sdk handler can map to a `{ code: 4001, ... }` dApp response.
		// Regression target: silently downgrading this to `new Error(...)`
		// would re-introduce the misclassification dApps see today.
		try {
			unwrapOperationResult({ status: "cancelled", jobId: "abc-123", reason: "user" })
			expect.unreachable("should have thrown")
		} catch (err) {
			expect(err).toBeInstanceOf(JobCancelledError)
			expect((err as JobCancelledError).code).toBe(JobCancelledError.CODE)
			expect((err as JobCancelledError).details).toMatchObject({ jobId: "abc-123" })
		}
	})

	test("failed throws plain Error with the inner error string", () => {
		expect(() => unwrapOperationResult({ status: "failed", error: "boom" })).toThrowError(/boom/)
	})

	test("failed with a code re-materializes the typed subclass (stale anchor, unregistered contract)", () => {
		const rethrown = (code: string, error: string) => {
			try {
				unwrapOperationResult({ status: "failed", error, code })
				return undefined
			} catch (e) {
				return e
			}
		}
		const stale = rethrown("PXE_STALE_ANCHOR", "proveTx: stale chain anchor persisted after a resync")
		expect(stale).toBeInstanceOf(PxeStaleAnchorError)
		expect((stale as PxeStaleAnchorError).message).toBe("proveTx: stale chain anchor persisted after a resync")
		const unregistered = rethrown("CONTRACT_NOT_REGISTERED", "Contract not found")
		expect(unregistered).toBeInstanceOf(ContractNotRegisteredError)
		expect((unregistered as ContractNotRegisteredError).message).toBe("Contract not found")
	})

	test("skipped throws (batch sibling after a non-ok)", () => {
		expect(() => unwrapOperationResult({ status: "skipped" })).toThrow()
	})
})

// ---------------------------------------------------------------------------
// handleGetAccounts contract rows
// ---------------------------------------------------------------------------

/** Logger-capturing helper for the getAccounts tests below. */
function capturingLogger(): { logger: ILogger; calls: Array<{ level: LogLevel; msg: string }> } {
	const calls: Array<{ level: LogLevel; msg: string }> = []
	return {
		calls,
		logger: {
			log: (_scope, level, msg) => {
				calls.push({ level, msg: String(msg) })
			},
		},
	}
}

/** Dispatcher factory that lets each getAccounts test wire in its own
 *  session, account reader, and logger. The default network has chainId 0 to
 *  match the shared `ctx` constant. */
function makeGetAccountsDispatcher(opts: {
	session: IDappSessionRef
	accounts?: Array<{ address: string; name: string; chainId: number }>
	logger?: ILogger
}): { dispatcher: WalletSdkDispatcher; loggerCalls?: Array<{ level: LogLevel; msg: string }> } {
	const sessionWriter: IDappSessionWriter = {
		tryGetDappSessionByOriginAndChain: async () => opts.session,
		applyCapabilityDecision: async (_id, decision) => applyDecisionTo(opts.session, decision),
		keyedRegistrationsOf: async () => [],
	}
	const account: AccountFake = { provisionDefaultAccount: declineProvision, getAccounts: async () => opts.accounts ?? [] }
	const cap = capturingLogger()
	const logger = opts.logger ?? cap.logger
	return {
		dispatcher: makeDispatcher({ account, sessionWriter, logger }),
		loggerCalls: opts.logger ? undefined : cap.calls,
	}
}

describe("dispatcher.handleGetAccounts contract rows", () => {
	test("no session → throws CapabilityNotGrantedError (fail-closed)", async () => {
		// enforceCapability throws CapabilityNotGrantedError when the session is missing,
		// rather than returning [] and letting network-only methods run unchecked after the
		// user revoked the dApp. The live-transport teardown in wallet-sdk/background.ts
		// is its pair.
		const dispatcher = makeDispatcher({ sessionWriter: noSessionWriter })

		await expect(dispatcher.dispatch("getAccounts", [], ctx)).rejects.toBeInstanceOf(CapabilityNotGrantedError)
	})

	test("no accounts grant → throws CapabilityNotGrantedError with exact stable message + debug log", async () => {
		// Stable-message contract: the literal string is a public
		// contract because substring-matching dApps lock it in. If you change
		// the wording, change it everywhere AND coordinate with downstream.
		const session = makeSession()
		const { dispatcher, loggerCalls } = makeGetAccountsDispatcher({ session })

		await expect(dispatcher.dispatch("getAccounts", [], ctx)).rejects.toBeInstanceOf(CapabilityNotGrantedError)
		await expect(dispatcher.dispatch("getAccounts", [], ctx)).rejects.toMatchObject({
			code: "CAPABILITY_NOT_GRANTED",
			message: "accounts capability not granted. Call requestCapabilities() first.",
			details: { capabilityType: "accounts" },
		})

		// Log noise control: dApps may re-fire getAccounts() per render, so the
		// pre-grant throw must be Debug, not Info.
		const debugCalls = (loggerCalls ?? []).filter((c) => c.level === LogLevel.Debug)
		expect(debugCalls.length).toBeGreaterThan(0)
		expect(debugCalls.some((c) => c.msg.includes("CAPABILITY_NOT_GRANTED"))).toBe(true)
	})

	test("session has 1 account + canGet=true grant → returns formatted Aliased<AztecAddress> (fast path)", async () => {
		// CAIP account for chainId 0 on the address below.
		// The fast path also requires an accounts grant with canGet=true: accounts present
		// without a grant are not returned.
		const addr = "0x1111111111111111111111111111111111111111111111111111111111111111"
		const caip = `aztec:0:${addr}`
		const session = makeSession({
			accounts: [caip],
			accountAliases: { [caip]: "my-app-alias" },
			capabilityGrants: [
				{
					capability: { type: "accounts", canGet: true, accounts: [{ alias: "my-app-alias", item: caip }] } as Capability,
					grantedAt: 1,
				},
			],
		})
		const { dispatcher } = makeGetAccountsDispatcher({
			session,
			accounts: [{ address: addr, name: "Account 1", chainId: 0 }],
		})

		const result = await dispatcher.dispatch("getAccounts", [], ctx)
		expect(result).toEqual([{ alias: "my-app-alias", item: addr }])
	})

	test("desync — accounts grant exists but session.accounts is empty → returns [] + warn log (NO throw)", async () => {
		// Defensive path: if storage shipped a bad write, don't loop the dApp
		// via the 4100 throw. Return [] and warn so an engineer notices.
		const accountsGrant: GrantedCapabilityRecord = {
			capability: { type: "accounts", canGet: true, canCreateAuthWit: false, accounts: [] } as Capability,
			grantedAt: 1,
		}
		const session = makeSession({ accounts: [], capabilityGrants: [accountsGrant] })
		const { dispatcher, loggerCalls } = makeGetAccountsDispatcher({ session })

		const result = await dispatcher.dispatch("getAccounts", [], ctx)
		expect(result).toEqual([])
		const warnCalls = (loggerCalls ?? []).filter((c) => c.level === LogLevel.Warn)
		expect(warnCalls.some((c) => c.msg.includes("Desync"))).toBe(true)
	})
})

// ---------------------------------------------------------------------------
// Field-aware `accounts` delta + enrich uses stored grant
// ---------------------------------------------------------------------------

describe("dispatcher.requestCapabilities — field-aware accounts diff", () => {
	test("granted accounts(canCreateAuthWit:false) + re-requested SAME shape → no popup (same-shape no-op)", async () => {
		// Regression pin: the field-aware filter must not over-trigger. If two
		// requests are shape-equal, the second one short-circuits via the
		// `delta.length === 0` early return and the popup never opens.
		let popupCalls = 0
		const existingAccountsCap: Capability = {
			type: "accounts",
			canGet: true,
			canCreateAuthWit: false,
			accounts: [],
		}
		const session = makeSession({
			capabilityGrants: [{ capability: existingAccountsCap, grantedAt: 1 }],
		})
		const { writer } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					popupCalls++
					return { granted: [{ type: "accounts" }] } as CapabilityResult
				},
			},
		})

		const manifest = { capabilities: [{ type: "accounts", canGet: true, canCreateAuthWit: false }] }
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)

		expect(popupCalls).toBe(0)
	})

	test("granted accounts(canCreateAuthWit:false) + re-requested with canCreateAuthWit:true → popup RE-OPENS (Bug B fix)", async () => {
		// This is the authority-escalation regression pin. Without the
		// field-aware diff (type-only `grantedTypes.has(cap.type)`), the dApp
		// could silently upgrade from `canGet`-only to `canCreateAuthWit:true`.
		let popupCalls = 0
		const existingAccountsCap: Capability = {
			type: "accounts",
			canGet: true,
			canCreateAuthWit: false,
			accounts: [],
		}
		const session = makeSession({
			capabilityGrants: [{ capability: existingAccountsCap, grantedAt: 1 }],
		})
		const { writer } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					popupCalls++
					return { granted: [{ type: "accounts", canGet: true, canCreateAuthWit: true }] } as CapabilityResult
				},
			},
		})

		const manifest = { capabilities: [{ type: "accounts", canGet: true, canCreateAuthWit: true }] }
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)

		expect(popupCalls).toBe(1)
	})

	test("enrichGrantedCapabilities — stored canCreateAuthWit:false, requested true → response shows false (wire can't lie)", async () => {
		// If a dApp later asks for the upgraded shape AND the user denies it,
		// the wire response must reflect what was actually granted (the older
		// `false`), not what was requested (`true`). Otherwise the dApp would
		// think it has canCreateAuthWit until scope-enforcement refuses the
		// next createAuthWit call — confusing UX + protocol-correctness bug.
		const existingAccountsCap: Capability = {
			type: "accounts",
			canGet: true,
			canCreateAuthWit: false,
			accounts: [],
		}
		const session = makeSession({
			capabilityGrants: [{ capability: existingAccountsCap, grantedAt: 1 }],
		})
		const { writer } = makeSessionWriter(session)
		// The person declines the upgrade. The bug pinned here is that the dApp would still see
		// `canCreateAuthWit:true` in the wire response because the OLD code spread the REQUESTED cap
		// shape, not the stored one.
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					return { granted: [] } as CapabilityResult
				},
			},
		})

		const manifest = { capabilities: [{ type: "accounts", canGet: true, canCreateAuthWit: true }] }
		const result = (await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)) as {
			granted: Array<Record<string, unknown>>
		}

		const accountsResult = result.granted.find((c) => c.type === "accounts")
		expect(accountsResult?.canCreateAuthWit).toBe(false)
		expect(accountsResult?.canGet).toBe(true)
	})

	test.each<[string, Capability, Record<string, unknown>]>([
		[
			"a wider class list",
			{ type: "contractClasses", classes: [`0x${"0a".repeat(32)}`], canGetMetadata: true },
			{ type: "contractClasses", classes: [`0x${"0a".repeat(32)}`, `0x${"0b".repeat(32)}`], canGetMetadata: true },
		],
		[
			"a flag upgrade",
			{ type: "contractClasses", classes: [`0x${"0a".repeat(32)}`], canGetMetadata: false },
			{ type: "contractClasses", classes: [`0x${"0a".repeat(32)}`], canGetMetadata: true },
		],
	])("a contractClasses request for %s after a grant re-prompts", async (_label, existing, requested) => {
		let popupCalls = 0
		const session = makeSession({ capabilityGrants: [{ capability: existing, grantedAt: 1 }] })
		const { writer } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					popupCalls++
					return { granted: [requested] } as CapabilityResult
				},
			},
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [requested] })], ctx)
		expect(popupCalls).toBe(1)
	})

	test("an address-book request after a private-events-only data grant re-prompts", async () => {
		let popupCalls = 0
		const existing: Capability = { type: "data", privateEvents: { contracts: "*" } }
		const session = makeSession({ capabilityGrants: [{ capability: existing, grantedAt: 1 }] })
		const { writer } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					popupCalls++
					return { granted: [{ type: "data", addressBook: true, privateEvents: { contracts: "*" } }] } as CapabilityResult
				},
			},
		})
		const manifest = { capabilities: [{ type: "data", addressBook: true }] }
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)
		expect(popupCalls).toBe(1)
	})

	// Q11: the grant-response path projects via the shared `projectSessionAccounts`
	// helper. These pin the `accounts` ARRAY contents on the enrich path (previously
	// only the canGet/canCreateAuthWit flags were tested here), so the helper
	// substitution is verified character-for-character on the wire.
	function makeAccountsEnrichDispatcher(canGet: boolean): { dispatcher: WalletSdkDispatcher } {
		const a1 = `0x${"11".repeat(32)}`
		const a2 = `0x${"22".repeat(32)}`
		const a3 = `0x${"33".repeat(32)}`
		const caip1 = `aztec:0:${a1}`
		const caip2 = `aztec:0:${a2}`
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: a1, name: "Name1", chainId: 0 },
				{ address: a2, name: "Name2", chainId: 0 },
				{ address: a3, name: "Name3", chainId: 0 }, // NOT a session account → filtered out
			],
		}
		const session = makeSession({
			accounts: [caip1, caip2],
			accountAliases: { [caip1]: "alias-1" }, // a1 → alias hit; a2 → name fallback
			capabilityGrants: [
				{ capability: { type: "accounts", canGet, canCreateAuthWit: false, accounts: [] } as Capability, grantedAt: 1 },
			],
		})
		const { writer } = makeSessionWriter(session)
		const requestCapabilities = (async () => ({ granted: [{ type: "accounts", canGet, canCreateAuthWit: false }] })) as never
		return { dispatcher: makeDispatcher({ account, interaction: { requestCapabilities }, sessionWriter: writer }) }
	}

	test("enrichGrantedCapabilities projects the session accounts array (alias hit / name fallback / filtered) — Q11", async () => {
		const { dispatcher } = makeAccountsEnrichDispatcher(true)
		const manifest = { capabilities: [{ type: "accounts", canGet: true, canCreateAuthWit: false }] }
		const result = (await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)) as {
			granted: Array<Record<string, unknown>>
		}
		const accounts = result.granted.find((c) => c.type === "accounts")
		expect(accounts?.accounts).toEqual([
			{ alias: "alias-1", item: `0x${"11".repeat(32)}` },
			{ alias: "Name2", item: `0x${"22".repeat(32)}` },
		])
	})

	test("enrichGrantedCapabilities suppresses the accounts array to [] when canGet is false — Q11", async () => {
		const { dispatcher } = makeAccountsEnrichDispatcher(false)
		const manifest = { capabilities: [{ type: "accounts", canGet: false, canCreateAuthWit: false }] }
		const result = (await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)) as {
			granted: Array<Record<string, unknown>>
		}
		const accounts = result.granted.find((c) => c.type === "accounts")
		expect(accounts?.accounts).toEqual([])
	})

	test("requestCapabilities with canGet:false on an unresolvable chain THROWS, not [] — Q11", async () => {
		const session = makeSession({
			capabilityGrants: [
				{ capability: { type: "accounts", canGet: false, canCreateAuthWit: false, accounts: [] } as Capability, grantedAt: 1 },
			],
		})
		const { writer } = makeSessionWriter(session)
		const requestCapabilities = (async () => ({ granted: [{ type: "accounts", canGet: false, canCreateAuthWit: false }] })) as never
		const dispatcher = makeDispatcher({ network: stubNetwork, interaction: { requestCapabilities }, sessionWriter: writer })
		const manifest = { capabilities: [{ type: "accounts", canGet: false, canCreateAuthWit: false }] }
		await expect(dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)).rejects.toBeInstanceOf(ChainNotSupportedError)
	})

	test('projection alias falls back to "" when an account has neither alias nor name — Q11', async () => {
		const a = `0x${"44".repeat(32)}`
		const caip = `aztec:0:${a}`
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [{ address: a, name: "", chainId: 0 }],
		}
		const session = makeSession({
			accounts: [caip],
			capabilityGrants: [
				{ capability: { type: "accounts", canGet: true, canCreateAuthWit: false, accounts: [] } as Capability, grantedAt: 1 },
			],
		})
		const { writer } = makeSessionWriter(session)
		const requestCapabilities = (async () => ({ granted: [{ type: "accounts", canGet: true, canCreateAuthWit: false }] })) as never
		const dispatcher = makeDispatcher({ account, interaction: { requestCapabilities }, sessionWriter: writer })
		const manifest = { capabilities: [{ type: "accounts", canGet: true, canCreateAuthWit: false }] }
		const result = (await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)) as {
			granted: Array<Record<string, unknown>>
		}
		const accounts = result.granted.find((c) => c.type === "accounts")
		expect(accounts?.accounts).toEqual([{ alias: "", item: a }])
	})
})

/**
 * Hooks invariant for batch dispatch: `dispatch("batch", legs, ctx, hooks)`
 * MUST NOT forward hooks into the recursive per-leg dispatch. Otherwise a
 * batched sendTx leg's `onExecutionEnqueued` would advance the top-level
 * session FIFO baton before later batch legs complete, breaking batch's
 * sequential-completion contract.
 */
describe("dispatcher batch hooks isolation", () => {
	test("batch dispatch does NOT forward hooks into recursive per-leg dispatch", async () => {
		const session = makeSession({
			capabilityGrants: [
				{ capability: { type: "accounts", canGet: true, canCreateAuthWit: false, accounts: [] }, grantedAt: 1 },
				{ capability: { type: "transaction", scope: [] }, grantedAt: 1 },
			],
		})
		const { writer } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({ sessionWriter: writer })

		// Hooks that a top-level caller might supply. We want to verify they
		// don't leak into recursive leg dispatches.
		let fired = 0
		const hooks = {
			onExecutionEnqueued: () => {
				fired++
			},
			queuedJournalId: "top-level-queued-id",
		}

		// Dispatch a batch with two methods that exercise the recursive
		// dispatch path. `getAccounts` is a simple method that completes
		// quickly. If hooks leak into the recursive ctx, this test would
		// observe `fired` being non-zero (no handler calls `onExecutionEnqueued`
		// for non-sendTx ops anyway, but the safety-net would still preserve it).
		const batchLegs = [
			{ name: "getAccounts", args: [] },
			{ name: "getAccounts", args: [] },
		]

		await dispatcher.dispatch("batch", [batchLegs], ctx, hooks).catch(() => {
			// We don't care about success — only that no hook leak occurs.
		})

		// The hooks were forwarded to the OUTER dispatch but should NOT
		// have been forwarded into the recursive per-leg dispatches. Since
		// nothing inside the legs invokes onExecutionEnqueued, fired remains 0.
		expect(fired).toBe(0)
	})
})

/**
 * Positive counterpart to the batch-isolation test: a non-batch `sendTx`
 * MUST forward `onExecutionEnqueued` (the baton release) + `queuedJournalId`
 * through to `DappInteractionService.execute` under the exact field names it
 * reads. Pins the wiring whose field-name drift left the release dead before
 * v3 — if someone renames one side of the hooks bag again, this fails.
 */
describe("dispatcher sendTx hook forwarding", () => {
	test("dispatch('sendTx', ...) forwards onExecutionEnqueued + queuedJournalId to DappInteractionService.execute", async () => {
		const session = makeSession({
			capabilityGrants: [
				{ capability: { type: "accounts", canGet: true, canCreateAuthWit: false, accounts: [] }, grantedAt: 1 },
				{ capability: { type: "transaction", scope: [] }, grantedAt: 1 },
			],
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const { writer } = makeSessionWriter(session)

		let observedHooks: IExecutionHooks | undefined
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async (_params, _cancellationToken, hooks) => {
				observedHooks = hooks
				return [{ status: "ok", result: undefined }] as never
			},
		}
		const network: INetworkReader = {
			getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[],
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
			],
		}
		const dispatcher = makeDispatcher({ network, account, interaction, sessionWriter: writer })

		const release = () => {}
		// Empty exec.calls → scope enforcement is vacuously satisfied.
		await dispatcher.dispatch("sendTx", [wirePayload([]), { from: "NO_FROM" }], ctx, {
			onExecutionEnqueued: release,
			queuedJournalId: "q-1",
		})

		expect(observedHooks?.onExecutionEnqueued).toBe(release)
		expect(observedHooks?.queuedJournalId).toBe("q-1")
		// originKey = canonical ctx.origin (the per-origin backpressure cap principal).
		expect(observedHooks?.originKey).toBe(ctx.origin)
	})

	test("dispatch('sendTx', ...) sets originKey from ctx.origin even when no FIFO hooks are supplied", async () => {
		const session = makeSession({
			capabilityGrants: [
				{ capability: { type: "accounts", canGet: true, canCreateAuthWit: false, accounts: [] }, grantedAt: 1 },
				{ capability: { type: "transaction", scope: [] }, grantedAt: 1 },
			],
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const { writer } = makeSessionWriter(session)
		let observedHooks: IExecutionHooks | undefined
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async (_params, _cancellationToken, hooks) => {
				observedHooks = hooks
				return [{ status: "ok", result: undefined }] as never
			},
		}
		const network: INetworkReader = { getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[] }
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
			],
		}
		const dispatcher = makeDispatcher({ network, account, interaction, sessionWriter: writer })

		// No 4th-arg hooks — the per-origin cap must still receive originKey so a
		// dApp that arrives without the FIFO-baton hooks can't bypass the cap.
		await dispatcher.dispatch("sendTx", [wirePayload([]), { from: "NO_FROM" }], ctx)

		expect(observedHooks?.originKey).toBe(ctx.origin)
		expect(observedHooks?.onExecutionEnqueued).toBeUndefined()
	})
})

describe("dispatcher.handleSendTx — opts.from resolution (multi-account session)", () => {
	// Regression: a dApp connected to MULTIPLE accounts that sends `from: B` must have the
	// tx sent from B — not silently from the first session account (A). Pre-fix, handleSendTx
	// clobbered opts.from to the first session account.
	const grants = [
		{ capability: { type: "accounts", canGet: true, canCreateAuthWit: false, accounts: [] }, grantedAt: 1 },
		{ capability: { type: "transaction", scope: [] }, grantedAt: 1 },
	]
	const accounts = [
		{ address: "0x0000000000000000000000000000000000000000000000000000000000000aaa", name: "A", chainId: 0 },
		{ address: "0x0000000000000000000000000000000000000000000000000000000000000bbb", name: "B", chainId: 0 },
		{ address: "0x000000000000000000000000000000000000000000000000000000000000057a", name: "C", chainId: 0 },
	]
	// Empty exec.calls → scope enforcement is vacuously satisfied (mirrors the hook tests).
	const exec = wirePayload([])

	function makeSendTxDispatcher(): { dispatcher: WalletSdkDispatcher; captured: { account?: string; executionMode?: string } } {
		const session = makeSession({
			capabilityGrants: grants as never,
			accounts: [
				"aztec:0:0x0000000000000000000000000000000000000000000000000000000000000aaa",
				"aztec:0:0x0000000000000000000000000000000000000000000000000000000000000bbb",
			],
		})
		const { writer } = makeSessionWriter(session)
		const captured: { account?: string; executionMode?: string } = {}
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async (params) => {
				const op = (params as { operations: Array<{ account?: string; executionMode?: string }> }).operations?.[0]
				captured.account = op?.account
				captured.executionMode = op?.executionMode
				return [{ status: "ok", result: "0xtx" }] as never
			},
		}
		const account: AccountFake = { provisionDefaultAccount: declineProvision, getAccounts: async () => accounts }
		return {
			dispatcher: makeDispatcher({ account, interaction, sessionWriter: writer }),
			captured,
		}
	}

	test("honors an explicit session-authorized `from` (B), not the first account (A)", async () => {
		const { dispatcher, captured } = makeSendTxDispatcher()
		await dispatcher.dispatch("sendTx", [exec, { from: "0x0000000000000000000000000000000000000000000000000000000000000bbb" }], ctx)
		expect(captured.account).toBe("aztec:0:0x0000000000000000000000000000000000000000000000000000000000000bbb")
	})

	test("honors `from: A` when A is explicitly requested", async () => {
		const { dispatcher, captured } = makeSendTxDispatcher()
		await dispatcher.dispatch("sendTx", [exec, { from: "0x0000000000000000000000000000000000000000000000000000000000000aaa" }], ctx)
		expect(captured.account).toBe("aztec:0:0x0000000000000000000000000000000000000000000000000000000000000aaa")
	})

	test("rejects a wallet account outside the session — no silent fallback to the first account", async () => {
		const { dispatcher, captured } = makeSendTxDispatcher()
		await expect(
			dispatcher.dispatch("sendTx", [exec, { from: "0x000000000000000000000000000000000000000000000000000000000000057a" }], ctx),
		).rejects.toThrow(/not authorized for this dApp session/)
		expect(captured.account).toBeUndefined() // resolution threw BEFORE execute
	})

	test("no `from` is refused by the schema parse before any account resolves", async () => {
		const { dispatcher, captured } = makeSendTxDispatcher()
		await expect(dispatcher.dispatch("sendTx", [exec, {}], ctx)).rejects.toBeInstanceOf(InvalidWalletArgumentsError)
		expect(captured.account).toBeUndefined()
	})

	test("NO_FROM → first account + default_entrypoint (unchanged behavior)", async () => {
		const { dispatcher, captured } = makeSendTxDispatcher()
		await dispatcher.dispatch("sendTx", [exec, { from: "NO_FROM" }], ctx)
		expect(captured.account).toBe("aztec:0:0x0000000000000000000000000000000000000000000000000000000000000aaa")
		expect(captured.executionMode).toBe("default_entrypoint")
	})
})

describe("dispatcher.handleSendTx — logs none of the request's values", () => {
	test("a sendTx a scope in another case admits: no log line at any level carries its account, origin, session accounts, fee payer or scopes", async () => {
		const ACCOUNT = `0x${"0a".repeat(32)}`
		const FEE_PAYER = `0x${"0f".repeat(32)}`
		const TARGET = `0x${"0e1f2a3b".repeat(8)}`
		const sessionAccounts = [`aztec:0:${ACCOUNT}`]
		const additionalScopes = [ACCOUNT]
		const session = makeSession({
			capabilityGrants: [
				{ capability: { type: "accounts", canGet: true, canCreateAuthWit: false }, grantedAt: 1 },
				{
					capability: { type: "transaction", scope: [{ contract: `0x${TARGET.slice(2).toUpperCase()}`, function: "transfer" }] },
					grantedAt: 1,
				},
			] as GrantedCapabilityRecord[],
			accounts: sessionAccounts,
		})
		const { writer } = makeSessionWriter(session)
		const logged: unknown[][] = []
		const logger: ILogger = {
			log: (...entry) => {
				logged.push(entry)
			},
		}
		const sent: unknown[] = []
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async (params) => {
				sent.push(params)
				return [{ status: "ok", result: "0xtx" }] as never
			},
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [{ address: ACCOUNT, name: "A", chainId: 0 }],
		}
		const dispatcher = makeDispatcher({ account, interaction, sessionWriter: writer, logger })
		const exec = wirePayload([wireCall(TARGET, "transfer")], FEE_PAYER)
		await expect(dispatcher.dispatch("sendTx", [exec, { from: ACCOUNT, additionalScopes }], ctx)).resolves.toBe("0xtx")
		expect(sent).toHaveLength(1)
		const text = JSON.stringify(logged, (_key, value) =>
			value instanceof Error ? { message: value.message, stack: value.stack } : value,
		)
		for (const value of [ACCOUNT, ctx.origin, ...sessionAccounts, FEE_PAYER, ...additionalScopes]) expect(text).not.toContain(value)
	})
})

describe("dispatcher.sendTx — a scope refusal is typed and names no request value", () => {
	const ACCOUNT = `0x${"0a".repeat(32)}`
	const TOKEN = `0x${"0b".repeat(32)}`

	function refusedSend(args: unknown[]): Promise<{ refusal: Error; sent: unknown[] }> {
		const session = makeSession({
			capabilityGrants: [
				{ capability: { type: "accounts", canGet: true, canCreateAuthWit: false }, grantedAt: 1 },
				{ capability: { type: "transaction", scope: [{ contract: TOKEN, function: "transfer" }] }, grantedAt: 1 },
			] as GrantedCapabilityRecord[],
			accounts: [`aztec:0:${ACCOUNT}`],
		})
		const { writer } = makeSessionWriter(session)
		const sent: unknown[] = []
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async (params) => {
				sent.push(params)
				return [{ status: "ok", result: "0xtx" }] as never
			},
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [{ address: ACCOUNT, name: "A", chainId: 0 }],
		}
		const dispatcher = makeDispatcher({ account, interaction, sessionWriter: writer })
		return dispatcher.dispatch("sendTx", args, ctx).then(
			() => {
				throw new Error("the send was not refused")
			},
			(error: unknown) => ({ refusal: error as Error, sent }),
		)
	}

	/** Wallet strangers whose digits appear nowhere else, so any trace of them is a leak. */
	const SENTINEL_FROM = `0x${"1e".repeat(32)}`
	const SENTINEL_TO = `0x${"1f".repeat(32)}`
	const facts = (refusal: Error) => {
		const text = JSON.stringify({ ...refusal, message: refusal.message, stack: refusal.stack })
		return {
			typed: refusal instanceof ScopeViolationError,
			message: refusal.message,
			leaks: [SENTINEL_FROM, SENTINEL_TO].some((value) => text.includes(value.slice(2))),
		}
	}

	test("an explicit `from` outside the session", async () => {
		const { refusal, sent } = await refusedSend([wirePayload([wireCall(TOKEN, "transfer")]), { from: SENTINEL_FROM }])
		expect(facts(refusal)).toEqual({
			typed: true,
			message: "Scope violation: requested account not authorized for this dApp session",
			leaks: false,
		})
		expect(sent).toHaveLength(0)
	})

	test("a call outside a listed transaction scope", async () => {
		const { refusal, sent } = await refusedSend([wirePayload([wireCall(SENTINEL_TO, "transfer")]), { from: ACCOUNT }])
		expect(facts(refusal)).toEqual({
			typed: true,
			message: "Scope violation: sendTx call not permitted by granted transaction scope",
			leaks: false,
		})
		expect(sent).toHaveLength(0)
	})
})

describe("dispatcher — simulateTx / profileTx act as the account named in `opts.from`", () => {
	// A dApp connected to A and B that simulates or profiles `from: B` must have the
	// operation built as B. A dApp that simulates each claim before sending it relies
	// on this: a self-paid payload built as A is classified as externally paid, leaves
	// the setup phase open, and the node rejects it. Same contract as sendTx above.
	const grants = [
		{ capability: { type: "accounts", canGet: true, canCreateAuthWit: true }, grantedAt: 1 },
		{ capability: { type: "transaction", scope: "*" }, grantedAt: 1 },
		{ capability: { type: "simulation", transactions: { scope: "*" }, utilities: { scope: "*" } }, grantedAt: 1 },
	]
	// C is a wallet account OUTSIDE the session: the refusal must come from session
	// membership, not from the address being unknown to the wallet.
	const accounts = [
		{ address: "0x0000000000000000000000000000000000000000000000000000000000000aaa", name: "A", chainId: 0 },
		{ address: "0x0000000000000000000000000000000000000000000000000000000000000bbb", name: "B", chainId: 0 },
		{ address: "0x0000000000000000000000000000000000000000000000000000000000000ccc", name: "C", chainId: 0 },
	]
	const exec = wirePayload([])

	function makeAccountOpDispatcher(): { dispatcher: WalletSdkDispatcher; ops: Operation[]; fences: unknown[] } {
		const session = makeSession({
			capabilityGrants: grants as never,
			accounts: [
				"aztec:0:0x0000000000000000000000000000000000000000000000000000000000000aaa",
				"aztec:0:0x0000000000000000000000000000000000000000000000000000000000000bbb",
			],
			authorizationsWithoutAsking: { broad: true },
		})
		const { writer } = makeSessionWriter(session)
		const ops: Operation[] = []
		const fences: unknown[] = []
		const execution: IExecutionRunner = {
			executeOperations: async (batch: Operation[], _origin, _parentOrHooks, _hooks, _approvals, authorizedFence) => {
				ops.push(...batch)
				fences.push(authorizedFence)
				return [{ status: "ok", result: "0xr" }] as OperationResult[]
			},
		}
		const account: AccountFake = { provisionDefaultAccount: declineProvision, getAccounts: async () => accounts }
		return { dispatcher: makeDispatcher({ account, execution, sessionWriter: writer }), ops, fences }
	}

	function accountAndFrom(op: Operation | undefined): { accountAddress?: string; from?: unknown } {
		const o = op as { accountAddress?: string; opts?: { from?: unknown } } | undefined
		return { accountAddress: o?.accountAddress, from: o?.opts?.from }
	}

	/** `profileTx` requires a profile mode beside `from`. */
	const optsFor = (method: "simulateTx" | "profileTx", opts: Record<string, unknown>) =>
		method === "profileTx" ? { profileMode: "gates", ...opts } : opts

	for (const method of ["simulateTx", "profileTx"] as const) {
		test(`${method}: \`from: B\` runs as B (accountAddress and opts.from), not the first account`, async () => {
			const { dispatcher, ops } = makeAccountOpDispatcher()
			await dispatcher.dispatch(
				method,
				[
					exec,
					optsFor(method, {
						from: "0x0000000000000000000000000000000000000000000000000000000000000bbb",
						skipTxValidation: false,
					}),
				],
				ctx,
			)
			expect(accountAndFrom(ops[0])).toEqual({
				accountAddress: "0x0000000000000000000000000000000000000000000000000000000000000bbb",
				from: "0x0000000000000000000000000000000000000000000000000000000000000bbb",
			})
		})

		test(`${method}: \`from: A\` runs as A when A is explicitly requested`, async () => {
			const { dispatcher, ops } = makeAccountOpDispatcher()
			await dispatcher.dispatch(
				method,
				[exec, optsFor(method, { from: "0x0000000000000000000000000000000000000000000000000000000000000aaa" })],
				ctx,
			)
			expect(accountAndFrom(ops[0])).toEqual({
				accountAddress: "0x0000000000000000000000000000000000000000000000000000000000000aaa",
				from: "0x0000000000000000000000000000000000000000000000000000000000000aaa",
			})
		})

		test(`${method}: a wallet account outside the session is refused — never downgraded to the first account`, async () => {
			const { dispatcher, ops } = makeAccountOpDispatcher()
			await expect(
				dispatcher.dispatch(
					method,
					[exec, optsFor(method, { from: "0x0000000000000000000000000000000000000000000000000000000000000ccc" })],
					ctx,
				),
			).rejects.toThrow(/not authorized for this dApp session/)
			expect(ops).toHaveLength(0)
		})

		test(`${method}: no \`from\` is refused by the schema parse before any account resolves`, async () => {
			const { dispatcher, ops } = makeAccountOpDispatcher()
			await expect(dispatcher.dispatch(method, [exec, optsFor(method, {})], ctx)).rejects.toBeInstanceOf(InvalidWalletArgumentsError)
			expect(ops).toHaveLength(0)
		})

		test(`${method}: NO_FROM → first session account (unchanged)`, async () => {
			const { dispatcher, ops } = makeAccountOpDispatcher()
			await dispatcher.dispatch(method, [exec, optsFor(method, { from: "NO_FROM" })], ctx)
			expect(accountAndFrom(ops[0])).toEqual({
				accountAddress: "0x0000000000000000000000000000000000000000000000000000000000000aaa",
				from: "0x0000000000000000000000000000000000000000000000000000000000000aaa",
			})
		})
	}

	test("executeUtility keeps resolving the first session account; its account is `opts.scopes`, not `opts.from`", async () => {
		const { dispatcher, ops } = makeAccountOpDispatcher()
		await dispatcher.dispatch(
			"executeUtility",
			[
				wireCall("0x000000000000000000000000000000000000000000000000000000000000000c", "balance_of"),
				{
					scopes: ["0x0000000000000000000000000000000000000000000000000000000000000bbb"],
					from: "0x0000000000000000000000000000000000000000000000000000000000000bbb",
				},
			],
			ctx,
		)
		expect(accountAndFrom(ops[0])).toEqual({
			accountAddress: "0x0000000000000000000000000000000000000000000000000000000000000aaa",
			from: "0x0000000000000000000000000000000000000000000000000000000000000aaa",
		})
		expect((ops[0] as { opts?: { scopes?: unknown } }).opts?.scopes).toEqual([
			"0x0000000000000000000000000000000000000000000000000000000000000bbb",
		])
	})

	test("createAuthWit keeps signing as `args[0]` through its own handler (On)", async () => {
		const { dispatcher, ops } = makeAccountOpDispatcher()
		await dispatcher.dispatch(
			"createAuthWit",
			[
				"0x0000000000000000000000000000000000000000000000000000000000000bbb",
				{
					caller: "0x000000000000000000000000000000000000000000000000000000000000000c",
					call: wireCall("0x000000000000000000000000000000000000000000000000000000000000000d", "transfer"),
				},
			],
			ctx,
		)
		expect(accountAndFrom(ops[0]).accountAddress).toBe("0x0000000000000000000000000000000000000000000000000000000000000bbb")
	})

	test("createAuthWit (covered) forwards the session fence to executeOperations (On)", async () => {
		const { dispatcher, fences } = makeAccountOpDispatcher()
		await dispatcher.dispatch(
			"createAuthWit",
			[
				"0x0000000000000000000000000000000000000000000000000000000000000bbb",
				{
					caller: "0x000000000000000000000000000000000000000000000000000000000000000c",
					call: wireCall("0x000000000000000000000000000000000000000000000000000000000000000d", "transfer"),
				},
			],
			ctx,
		)
		expect(fences[0]).toBe(ctx.fence)
	})

	test("createAuthWit (covered) is refused without the session's own fence (On)", async () => {
		const { dispatcher, ops } = makeAccountOpDispatcher()
		const authwit = [
			"0x0000000000000000000000000000000000000000000000000000000000000bbb",
			{
				caller: "0x000000000000000000000000000000000000000000000000000000000000000c",
				call: wireCall("0x000000000000000000000000000000000000000000000000000000000000000d", "transfer"),
			},
		]
		await expect(dispatcher.dispatch("createAuthWit", authwit, { ...ctx, fence: undefined })).rejects.toThrow(
			"createAuthWit requires the fence of the session that authorized it",
		)
		await expect(
			dispatcher.dispatch("createAuthWit", authwit, { ...ctx, fence: { profileId: "other", epoch: 0, session: 1 } }),
		).rejects.toThrow("createAuthWit requires the fence of the session that authorized it")
		expect(ops).toHaveLength(0)
	})
})

// ── registerToken (Nulo-custom) — schema-patch reachability + routing ───
//
// These tests pin:
//   - The runtime schema patch must extend WalletSchema with `registerToken`
//     (otherwise the dApp-side Proxy refuses the call before it reaches us).
//   - The dispatcher must route `registerToken` through DappInteractionService.execute()
//     (otherwise the popup gate is bypassed; the previous code path sent it
//     straight to ExecutionService.executeOperations which silenced the confirm).
//   - The capability gate must require the `accounts` capability.
//   - `getCompleteAddress` and `simulateViews` must NOT dispatch — they were
//     dropped from the wire surface. Regression guard against re-introduction
//     without a paired schema entry + test.

describe("dispatcher — registerToken reachability + routing", () => {
	test("schema patch extends WalletSchema with a 2-arg `registerToken` entry", async () => {
		// The file's first import is the production activation, so this is the
		// reachability assertion: if that side-effect import is renamed or
		// moved, this test fails.
		const { WalletSchema } = await import("@aztec-labs/aztec.js/wallet")
		expect("registerToken" in WalletSchema).toBe(true)
		// biome-ignore lint/suspicious/noExplicitAny: WalletSchema entry shape is upstream-typed but per-key access is opaque
		const entry = (WalletSchema as any).registerToken
		// zod v4: entries are `z.function({ input: z.tuple([...]), output })`; the proxy reads `schema.def`.
		expect(entry?.def?.input?.def?.items?.length).toBe(2)
		expect(entry?.def?.output?.def?.type).toBe("void")
	})

	test("dispatch('registerToken', ...) routes through DappInteractionService.execute (NOT executeOperations)", async () => {
		const session = makeSession({
			capabilityGrants: [
				{
					capability: {
						type: "accounts",
						canGet: true,
						canCreateAuthWit: false,
						accounts: [{ alias: "main", item: "0x0000000000000000000000000000000000000000000000000000000000000123" }],
					} as Capability,
					grantedAt: 1,
				},
			],
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const { writer } = makeSessionWriter(session)

		const executeCalls: unknown[] = []
		const executionCalls: unknown[] = []
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async (params: unknown) => {
				executeCalls.push(params)
				return [{ status: "ok", result: undefined }] as never
			},
		}
		const execution: IExecutionRunner = {
			executeOperations: async (ops) => {
				executionCalls.push(ops)
				return [{ status: "ok", result: undefined }] as OperationResult[]
			},
		}
		const network: INetworkReader = {
			getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[],
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
			],
		}
		const dispatcher = makeDispatcher({ network, account, execution, interaction, sessionWriter: writer })

		await dispatcher.dispatch(
			"registerToken",
			[
				"0x0000000000000000000000000000000000000000000000000000000000000acc",
				"0x00000000000000000000000000000000000000000000000000000000deadbeef",
			],
			ctx,
		)

		expect(executeCalls).toHaveLength(1)
		expect(executionCalls).toHaveLength(0)
		const params = executeCalls[0] as { operations: Array<{ kind: string; account: string; address: string }> }
		expect(params.operations[0].kind).toBe("register_token")
		// The dApp-supplied account (args[0]) must be threaded into the
		// request — NOT silently swapped for a different session-authorized
		// account. Storage scoping is profile+chain but the journal records
		// the requested account.
		expect(params.operations[0].account).toBe("aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc")
		expect(params.operations[0].address).toBe("0x00000000000000000000000000000000000000000000000000000000deadbeef")
	})

	test("dispatch('registerToken', ...) rejects when the requested account is not in the session's authorized list", async () => {
		const session = makeSession({
			capabilityGrants: [
				{
					capability: {
						type: "accounts",
						canGet: true,
						canCreateAuthWit: false,
						accounts: [{ alias: "main", item: "0x0000000000000000000000000000000000000000000000000000000000000acc" }],
					} as Capability,
					grantedAt: 1,
				},
			],
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"], // only …acc is authorized
		})
		const { writer } = makeSessionWriter(session)

		const interaction: Partial<IDappInteractionRunner> = {
			execute: async () => [{ status: "ok", result: undefined }] as never,
		}
		const network: INetworkReader = {
			getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[],
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000bad", name: "extra", chainId: 0 },
			],
		}
		const dispatcher = makeDispatcher({ network, account, interaction, sessionWriter: writer })

		// dApp asks the wallet to register a token for …bad — an
		// account that exists on the wallet but is NOT in the session's
		// authorized list. The dispatcher must refuse rather than silently
		// substituting the session's authorized …acc.
		await expect(
			dispatcher.dispatch(
				"registerToken",
				[
					"0x0000000000000000000000000000000000000000000000000000000000000bad",
					"0x00000000000000000000000000000000000000000000000000000000deadbeef",
				],
				ctx,
			),
		).rejects.toThrow(/not authorized/i)
	})

	test("registerToken failure branches use the SHARED resolver's differentiated errors", async () => {
		// The inline resolve-and-validate was replaced by resolveNetworkAndAccount
		// (the helper sendTx/createAuthWit already used). These pins cover the two
		// branches the inline copy could NOT distinguish: no wallet accounts at
		// all, and a session with an empty authorized set.
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async () => [{ status: "ok", result: undefined }] as never,
		}
		const network: INetworkReader = {
			getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[],
		}

		const grants = [
			{
				capability: {
					type: "accounts",
					canGet: true,
					canCreateAuthWit: false,
					accounts: [{ alias: "main", item: "0x0000000000000000000000000000000000000000000000000000000000000acc" }],
				} as Capability,
				grantedAt: 1,
			},
		]

		// Branch 1: NO wallet accounts on this profile/chain.
		const s1 = makeSession({
			capabilityGrants: grants,
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const d1 = makeDispatcher({ network, interaction, sessionWriter: makeSessionWriter(s1).writer })
		const noWalletAccount = await d1
			.dispatch(
				"registerToken",
				[
					"0x0000000000000000000000000000000000000000000000000000000000000acc",
					"0x000000000000000000000000000000000000000000000000000000000000dead",
				],
				ctx,
			)
			.catch((e: unknown) => e)
		// Typed so the wallet's journal can tell it from a fault; its message is unchanged.
		expect(noWalletAccount).toBeInstanceOf(NoUsableAccountError)
		expect((noWalletAccount as Error).message).toMatch(/No accounts found for profile/)

		// Branch 2: wallet has accounts but the session's authorized set is EMPTY.
		const walletAccounts: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
			],
		}
		const s2 = makeSession({ capabilityGrants: grants, accounts: [] })
		const d2 = makeDispatcher({ network, account: walletAccounts, interaction, sessionWriter: makeSessionWriter(s2).writer })
		const noSessionAccount = await d2
			.dispatch(
				"registerToken",
				[
					"0x0000000000000000000000000000000000000000000000000000000000000acc",
					"0x000000000000000000000000000000000000000000000000000000000000dead",
				],
				ctx,
			)
			.catch((e: unknown) => e)
		expect(noSessionAccount).toBeInstanceOf(NoUsableAccountError)
		expect((noSessionAccount as Error).message).toMatch(/must call requestCapabilities/)
	})

	test("grantPublicAuthwit routes through the same shared resolver (unauthorized `from` refused)", async () => {
		const session = makeSession({
			capabilityGrants: [
				{
					capability: {
						type: "accounts",
						canGet: true,
						canCreateAuthWit: true,
						accounts: [{ alias: "main", item: "0x0000000000000000000000000000000000000000000000000000000000000acc" }],
					} as Capability,
					grantedAt: 1,
				},
				{ capability: { type: "transaction", scope: "*" } as Capability, grantedAt: 1 },
			],
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const { writer } = makeSessionWriter(session)
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async () => [{ status: "ok", result: undefined }] as never,
		}
		const network: INetworkReader = {
			getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[],
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000bad", name: "extra", chainId: 0 },
			],
		}
		const dispatcher = makeDispatcher({ network, account, interaction, sessionWriter: writer })
		await expect(
			dispatcher.dispatch(
				"grantPublicAuthwit",
				[
					"0x0000000000000000000000000000000000000000000000000000000000000bad",
					{
						caller: "0x000000000000000000000000000000000000000000000000000000000000000c",
						contract: "0x000000000000000000000000000000000000000000000000000000000000000d",
						method: "m",
						args: [],
					},
				],
				ctx,
			),
		).rejects.toThrow("Scope violation: requested account not authorized for this dApp session")
	})

	test("grantPublicAuthwit failure branches use the SHARED resolver's differentiated errors", async () => {
		// Mirror of the registerToken branch pins — the same two newly-
		// differentiated failures must hold for the second migrated handler.
		const grants = [
			{
				capability: {
					type: "accounts",
					canGet: true,
					canCreateAuthWit: true,
					accounts: [{ alias: "main", item: "0x0000000000000000000000000000000000000000000000000000000000000acc" }],
				} as Capability,
				grantedAt: 1,
			},
			{ capability: { type: "transaction", scope: "*" } as Capability, grantedAt: 1 },
		]
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async () => [{ status: "ok", result: undefined }] as never,
		}
		const network: INetworkReader = {
			getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[],
		}
		const grantArgs = [
			"0x0000000000000000000000000000000000000000000000000000000000000acc",
			{
				caller: "0x000000000000000000000000000000000000000000000000000000000000000c",
				contract: "0x000000000000000000000000000000000000000000000000000000000000000d",
				method: "m",
				args: [],
			},
		]

		// Branch 1: NO wallet accounts on this profile/chain.
		const s1 = makeSession({
			capabilityGrants: grants,
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const d1 = makeDispatcher({ network, interaction, sessionWriter: makeSessionWriter(s1).writer })
		await expect(d1.dispatch("grantPublicAuthwit", grantArgs, ctx)).rejects.toThrow(/No accounts found for profile/)

		// Branch 2: wallet has accounts but the session's authorized set is EMPTY.
		const walletAccounts: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
			],
		}
		const s2 = makeSession({ capabilityGrants: grants, accounts: [] })
		const d2 = makeDispatcher({ network, account: walletAccounts, interaction, sessionWriter: makeSessionWriter(s2).writer })
		await expect(d2.dispatch("grantPublicAuthwit", grantArgs, ctx)).rejects.toThrow(/must call requestCapabilities/)
	})

	test("batch([{name:'registerToken', ...}]) is rejected server-side", async () => {
		// Even if a raw protocol client bypasses the SDK's dApp-side Zod
		// validation (BatchedMethodSchema is built from WalletMethodSchemas,
		// not the runtime-patched WalletSchema), the dispatcher must reject
		// batched registerToken because it requires a popup gate that a
		// batch result can't represent.
		const dispatcher = makeDispatcher()

		await expect(
			dispatcher.dispatch(
				"batch",
				[
					[
						{
							name: "registerToken",
							args: [
								"0x0000000000000000000000000000000000000000000000000000000000000acc",
								"0x00000000000000000000000000000000000000000000000000000000deadbeef",
							],
						},
					],
				],
				ctx,
			),
		).rejects.toThrow(/cannot be used inside batch/i)
	})

	test("batch([{name:'sendTx', ...}]) is also rejected (same popup-gated reason)", async () => {
		const dispatcher = makeDispatcher()

		await expect(dispatcher.dispatch("batch", [[{ name: "sendTx", args: [{}, {}] }]], ctx)).rejects.toThrow(
			/cannot be used inside batch/i,
		)
	})

	test("dispatch('getCompleteAddress', ...) is no longer supported (regression guard)", async () => {
		const dispatcher = makeDispatcher()
		await expect(
			dispatcher.dispatch("getCompleteAddress", ["0x0000000000000000000000000000000000000000000000000000000000000acc"], ctx),
		).rejects.toThrow(/Unsupported wallet method/)
	})

	test("dispatch('simulateViews', ...) is no longer supported (regression guard)", async () => {
		const dispatcher = makeDispatcher()
		await expect(dispatcher.dispatch("simulateViews", [[]], ctx)).rejects.toThrow(/Unsupported wallet method/)
	})

	test("getRequiredCapability('registerToken') === 'accounts'", async () => {
		const { getRequiredCapability } = await import("./capability-map")
		expect(getRequiredCapability("registerToken")).toBe("accounts")
		expect(getRequiredCapability("getCompleteAddress")).toBeNull()
		expect(getRequiredCapability("simulateViews")).toBeNull()
	})
})

/**
 * Dispatcher session-lookup consolidation.
 *
 * Pre-refactor: 6 separate `tryGetDappSessionByOriginAndChain` calls in
 * dispatcher.ts (handleGetAccounts, handleSendTx, handleRegisterToken,
 * handleRequestCapabilities, enforceCapability, resolveNetworkAndAccount).
 * Each gave its caller an independent view of the session; if the session
 * was deleted between two handler calls inside one dispatch(), the wallet
 * could half-apply a decision.
 *
 * Post-refactor: dispatch() captures the session ONCE at entry and threads
 * it through every internal call. Pinned by counting how many times the
 * session-lookup is invoked per dispatch() call.
 */
describe("network-only methods fail-closed on missing session", () => {
	test("getPrivateEvents throws CapabilityNotGrantedError when session is missing (was: silently succeeded)", async () => {
		const dispatcher = makeDispatcher({ sessionWriter: noSessionWriter })
		await expect(
			dispatcher.dispatch(
				"getPrivateEvents",
				[{ eventName: "x" }, { contractAddress: "0x0000000000000000000000000000000000000000000000000000000000000abc" }],
				ctx,
			),
		).rejects.toBeInstanceOf(CapabilityNotGrantedError)
	})

	test("getAddressBook throws CapabilityNotGrantedError when session is missing", async () => {
		const dispatcher = makeDispatcher({ sessionWriter: noSessionWriter })
		await expect(dispatcher.dispatch("getAddressBook", [], ctx)).rejects.toBeInstanceOf(CapabilityNotGrantedError)
	})

	test("registerContract throws CapabilityNotGrantedError when session is missing", async () => {
		const dispatcher = makeDispatcher({ sessionWriter: noSessionWriter })
		await expect(
			dispatcher.dispatch(
				"registerContract",
				[{ address: { toString: () => "0x0000000000000000000000000000000000000000000000000000000000000abc" } }],
				ctx,
			),
		).rejects.toBeInstanceOf(CapabilityNotGrantedError)
	})

	test("getChainInfo (exempt) does NOT throw CapabilityNotGrantedError without a session", async () => {
		// Exempt methods don't require a session — getChainInfo is the canonical
		// dApp probe path. The base stubExecution returns an empty object; we
		// only assert that the throw is NOT CapabilityNotGrantedError (the
		// fail-closed missing-session path), not that the method succeeds end-to-end.
		const dispatcher = makeDispatcher({ sessionWriter: noSessionWriter })
		await expect(dispatcher.dispatch("getChainInfo", [], ctx)).rejects.not.toBeInstanceOf(CapabilityNotGrantedError)
	})
})

describe("dispatch() session lookup consolidation (TOCTOU defense)", () => {
	function makeCountingWriter(initial: IDappSessionRef | null) {
		let session: IDappSessionRef | null = initial
		const counter = { lookups: 0 }
		const writer: IDappSessionWriter = {
			tryGetDappSessionByOriginAndChain: async () => {
				counter.lookups += 1
				return session as IDappSessionRef
			},
			applyCapabilityDecision: async (_id, decision) => {
				session = applyDecisionTo(session as IDappSessionRef, decision)
				return session
			},
			keyedRegistrationsOf: async () => [],
		}
		const setSession = (next: IDappSessionRef | null) => {
			session = next
		}
		return { writer, counter, setSession }
	}

	test("dispatch(requestCapabilities) issues exactly 1 session lookup (was 2 pre-refactor)", async () => {
		const session = makeSession()
		const { writer, counter } = makeCountingWriter(session)
		const dispatcher = makeDispatcher({ sessionWriter: writer })
		const manifest = { capabilities: [{ type: "data", addressBook: true }] }
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)
		expect(counter.lookups).toBe(1)
	})

	test("dispatch(getAccounts) issues exactly 1 session lookup (was 2 pre-refactor)", async () => {
		const session = makeSession({
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000aaa"],
			capabilityGrants: [
				{
					capability: {
						type: "accounts",
						canGet: true,
						accounts: [{ alias: "a", item: "aztec:0:0x0000000000000000000000000000000000000000000000000000000000000aaa" }],
					},
					grantedAt: 1,
				} as GrantedCapabilityRecord,
			],
		})
		const { writer, counter } = makeCountingWriter(session)
		const dispatcher = makeDispatcher({ sessionWriter: writer })
		await dispatcher.dispatch("getAccounts", [], ctx)
		expect(counter.lookups).toBe(1)
	})

	test("dispatch(registerToken with no session) only consults storage once before throwing", async () => {
		const { writer, counter } = makeCountingWriter(null)
		const dispatcher = makeDispatcher({ sessionWriter: writer })
		await expect(
			dispatcher.dispatch(
				"registerToken",
				[
					"0x000000000000000000000000000000000000000000000000000000000000aaaa",
					"0x000000000000000000000000000000000000000000000000000000000000bbbb",
				],
				ctx,
			),
		).rejects.toThrow()
		// Pre-refactor was 2 (enforceCapability + handleRegisterToken).
		// Post-refactor: 1 captured at dispatch entry; no re-lookup inside the throw path.
		expect(counter.lookups).toBe(1)
	})
})

// ── getWalletFeatures (Nulo-custom) — reachability, no grant ────────────

describe("dispatcher — getWalletFeatures", () => {
	test("schema patch extends WalletSchema with a 0-arg string[] `getWalletFeatures` entry", async () => {
		const { WalletSchema } = await import("@aztec-labs/aztec.js/wallet")
		expect("getWalletFeatures" in WalletSchema).toBe(true)
		// biome-ignore lint/suspicious/noExplicitAny: WalletSchema entry shape is upstream-typed but per-key access is opaque
		const entry = (WalletSchema as any).getWalletFeatures
		expect(entry?.def?.input?.def?.items?.length).toBe(0)
		expect(entry?.def?.output?.def?.type).toBe("array")
	})

	test("answers the static list to a session with no grants at all, and names the self-pay routing", async () => {
		const { writer } = makeSessionWriter(makeSession({ capabilityGrants: [] }))
		const dispatcher = makeDispatcher({ sessionWriter: writer })
		const features = (await dispatcher.dispatch("getWalletFeatures", [], ctx)) as readonly string[]
		expect(features).toEqual(WALLET_FEATURES)
		expect(features).toContain(DAPP_SELF_PAY_FEATURE)
	})
})

// ── isTokenRegistered (Nulo-custom) — reachability + gating + routing ───

describe("dispatcher — isTokenRegistered reachability + gating", () => {
	const TOKEN = `0x${"07".repeat(32)}`
	const OTHER = `0x${"08".repeat(32)}`
	const contractsSession = (contracts: "*" | string[], canGetMetadata = true) =>
		makeSession({
			capabilityGrants: [
				{
					capability: { type: "contracts", contracts, canRegister: true, canGetMetadata },
					grantedAt: 1,
				} as unknown as GrantedCapabilityRecord,
			],
		})

	const registeredReader = { isTokenRegistered: async () => true }

	test("schema patch extends WalletSchema with a 1-arg boolean `isTokenRegistered` entry", async () => {
		const { WalletSchema } = await import("@aztec-labs/aztec.js/wallet")
		expect("isTokenRegistered" in WalletSchema).toBe(true)
		// biome-ignore lint/suspicious/noExplicitAny: WalletSchema entry shape is upstream-typed but per-key access is opaque
		const entry = (WalletSchema as any).isTokenRegistered
		expect(entry?.def?.input?.def?.items?.length).toBe(1)
		expect(entry?.def?.output?.def?.type).toBe("boolean")
	})

	test("granted address ⇒ boolean from the reader, NO interaction service involved", async () => {
		const dispatcher = makeDispatcher({
			sessionWriter: makeSessionWriter(contractsSession([TOKEN])).writer,
			tokenRegistryReader: registeredReader,
		})
		const result = await dispatcher.dispatch("isTokenRegistered", [TOKEN], ctx)
		expect(result).toBe(true)
	})

	test("ungranted address ⇒ scope violation (never a silent false)", async () => {
		const dispatcher = makeDispatcher({
			sessionWriter: makeSessionWriter(contractsSession([TOKEN])).writer,
			tokenRegistryReader: registeredReader,
		})
		await expect(dispatcher.dispatch("isTokenRegistered", [OTHER], ctx)).rejects.toThrow(/Scope violation: isTokenRegistered/)
	})

	test("a held value that is not an address refuses every call, one naming it included", async () => {
		const dispatcher = makeDispatcher({
			sessionWriter: makeSessionWriter(contractsSession(["0xtok"])).writer,
			tokenRegistryReader: registeredReader,
		})
		const refusal = dispatcher.dispatch("isTokenRegistered", ["0xtok"], ctx)
		await expect(refusal).rejects.toThrow(ValidationError)
		await expect(refusal).rejects.toThrow("Malformed contracts capability")
	})

	test("contracts grant without canGetMetadata ⇒ scope violation", async () => {
		const dispatcher = makeDispatcher({
			sessionWriter: makeSessionWriter(contractsSession([TOKEN], false)).writer,
			tokenRegistryReader: registeredReader,
		})
		await expect(dispatcher.dispatch("isTokenRegistered", [TOKEN], ctx)).rejects.toThrow(/Scope violation/)
	})

	test("no contracts grant at all ⇒ capability refusal", async () => {
		const dispatcher = makeDispatcher({ tokenRegistryReader: registeredReader })
		await expect(
			dispatcher.dispatch("isTokenRegistered", ["0x000000000000000000000000000000000000000000000000000000000000070c"], ctx),
		).rejects.toThrow()
	})

	test("a build without the reader refuses explicitly", async () => {
		const { writer } = makeSessionWriter(contractsSession([TOKEN]))
		const dispatcher = makeDispatcher({ sessionWriter: writer })
		await expect(dispatcher.dispatch("isTokenRegistered", [TOKEN], ctx)).rejects.toThrow(/not available/)
	})
})

describe("dispatcher — scope-list field-diff re-consent (transaction/simulation/data)", () => {
	const txGrant = (scope: { contract: string; function: string }[]) =>
		({ capability: { type: "transaction", scope }, grantedAt: 1 }) as unknown as GrantedCapabilityRecord
	const simGrant = (tx: { contract: string; function: string }[], util: { contract: string; function: string }[]) =>
		({
			capability: { type: "simulation", transactions: { scope: tx }, utilities: { scope: util } },
			grantedAt: 1,
		}) as unknown as GrantedCapabilityRecord
	const FEE_JUICE = `0x${"0f".repeat(32)}`
	const BRIDGE = `0x${"0b".repeat(32)}`
	const TOKEN = `0x${"07".repeat(32)}`
	const OTHER = `0x${"08".repeat(32)}`
	const FJ = { contract: FEE_JUICE, function: "claim_and_end_setup" }
	const CLAIM = { contract: BRIDGE, function: "claim_public" }

	const promptTracking = (granted: unknown[]) => {
		const state = { prompted: false }
		const popup = async () => {
			state.prompted = true
			return { granted } as never
		}
		return { state, popup }
	}

	test("equal/subset transaction scope does NOT re-prompt", async () => {
		const session = makeSession({ capabilityGrants: [txGrant([CLAIM, FJ])] })
		const { writer } = makeSessionWriter(session)
		const { state, popup } = promptTracking([])
		const dispatcher = makeDispatcher({ sessionWriter: writer, interaction: { requestCapabilities: popup } })
		await dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [{ type: "transaction", scope: [CLAIM] }] })], ctx)
		expect(state.prompted).toBe(false)
	})

	test("a transaction scope adding a NEW function re-prompts and approval REPLACES the stored grant", async () => {
		const session = makeSession({ capabilityGrants: [txGrant([CLAIM])] })
		const { writer, calls } = makeSessionWriter(session)
		const { state, popup } = promptTracking([{ type: "transaction", scope: [CLAIM, FJ] }])
		const dispatcher = makeDispatcher({ sessionWriter: writer, interaction: { requestCapabilities: popup } })
		await dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [{ type: "transaction", scope: [CLAIM, FJ] }] })], ctx)
		expect(state.prompted).toBe(true)
		const persisted = calls.setGrants.at(-1) ?? []
		const txGrants = persisted.filter((g: GrantedCapabilityRecord) => g.capability.type === "transaction")
		expect(txGrants).toHaveLength(1)
		expect((txGrants[0].capability as { scope: unknown[] }).scope).toHaveLength(2)
		// Follow-up with the SAME scope is now covered - no second prompt.
		const second = promptTracking([])
		const dispatcher2 = makeDispatcher({
			sessionWriter: makeSessionWriter({ ...session, capabilityGrants: persisted }).writer,
			interaction: { requestCapabilities: second.popup },
		})
		await dispatcher2.dispatch("requestCapabilities", [withHeader({ capabilities: [{ type: "transaction", scope: [FJ] }] })], ctx)
		expect(second.state.prompted).toBe(false)
	})

	describe("a pattern's additionalScopes", () => {
		const E1 = `0x${"1e".repeat(32)}`
		const E2 = `0x${"2e".repeat(32)}`
		const claim = (additionalScopes?: "*" | string[]) => ({ ...CLAIM, ...(additionalScopes ? { additionalScopes } : {}) })

		test.each([
			["a held list naming every requested address covers it", [claim([E1, E2])], [claim([E1])], false],
			["a held '*' list covers a requested list", [claim("*")], [claim([E1])], false],
			["a held pattern without the field re-prompts", [claim()], [claim([E1])], true],
			["a held list missing one address re-prompts", [claim([E2])], [claim([E1])], true],
			["a held list re-prompts for a requested '*'", [claim([E1])], [claim("*")], true],
		] as const)("%s", async (_label, held, requested, prompts) => {
			const { writer } = makeSessionWriter(makeSession({ capabilityGrants: [txGrant([...held] as never)] }))
			const { state, popup } = promptTracking([{ type: "transaction", scope: requested }])
			const dispatcher = makeDispatcher({ sessionWriter: writer, interaction: { requestCapabilities: popup } })
			await dispatcher.dispatch(
				"requestCapabilities",
				[withHeader({ capabilities: [{ type: "transaction", scope: requested }] })],
				ctx,
			)
			expect(state.prompted).toBe(prompts)
		})

		test("a held '*' scope re-prompts for a pattern that asks for one, and the answer carries the field", async () => {
			const { writer } = makeSessionWriter(
				makeSession({ capabilityGrants: [{ capability: { type: "transaction", scope: "*" }, grantedAt: 1 }] }),
			)
			const requested = [claim([E1])]
			const { state, popup } = promptTracking([{ type: "transaction", scope: requested }])
			const dispatcher = makeDispatcher({ sessionWriter: writer, interaction: { requestCapabilities: popup } })
			const answer = await dispatcher.dispatch(
				"requestCapabilities",
				[withHeader({ capabilities: [{ type: "transaction", scope: requested }] })],
				ctx,
			)
			expect(state.prompted).toBe(true)
			expect(JSON.stringify(answer)).toContain(`"additionalScopes":["${E1}"]`)
		})
	})

	test("coverage mirrors enforcement: split-across-grants does NOT count as covered", async () => {
		// Two stored grants each covering ONE pattern - enforcement requires a single cap to
		// cover every call, so a request needing both MUST re-prompt.
		const session = makeSession({ capabilityGrants: [txGrant([CLAIM]), txGrant([FJ])] })
		const { writer } = makeSessionWriter(session)
		const { state, popup } = promptTracking([{ type: "transaction", scope: [CLAIM, FJ] }])
		const dispatcher = makeDispatcher({ sessionWriter: writer, interaction: { requestCapabilities: popup } })
		await dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [{ type: "transaction", scope: [CLAIM, FJ] }] })], ctx)
		expect(state.prompted).toBe(true)
	})

	test("simulation sub-scopes diff independently; an added transactions entry re-prompts", async () => {
		const session = makeSession({ capabilityGrants: [simGrant([CLAIM], [{ contract: TOKEN, function: "balance_of_public" }])] })
		const { writer } = makeSessionWriter(session)
		const { state, popup } = promptTracking([])
		const dispatcher = makeDispatcher({ sessionWriter: writer, interaction: { requestCapabilities: popup } })
		// Same utilities, superset transactions -> prompt.
		await dispatcher.dispatch(
			"requestCapabilities",
			[
				withHeader({
					capabilities: [
						{
							type: "simulation",
							transactions: { scope: [CLAIM, FJ] },
							utilities: { scope: [{ contract: TOKEN, function: "balance_of_public" }] },
						},
					],
				}),
			],
			ctx,
		)
		expect(state.prompted).toBe(true)
	})

	test("a covered simulation request (subset of both sub-scopes) does NOT re-prompt", async () => {
		const session = makeSession({
			capabilityGrants: [simGrant([CLAIM, FJ], [{ contract: TOKEN, function: "balance_of_public" }])],
		})
		const { writer } = makeSessionWriter(session)
		const { state, popup } = promptTracking([])
		const dispatcher = makeDispatcher({ sessionWriter: writer, interaction: { requestCapabilities: popup } })
		await dispatcher.dispatch(
			"requestCapabilities",
			[withHeader({ capabilities: [{ type: "simulation", transactions: { scope: [FJ] } }] })],
			ctx,
		)
		expect(state.prompted).toBe(false)
	})

	test("a data request widening privateEvents re-prompts; a subset does not", async () => {
		const dataGrant = {
			capability: { type: "data", privateEvents: { contracts: [TOKEN] } },
			grantedAt: 1,
		} as unknown as GrantedCapabilityRecord
		const session = makeSession({ capabilityGrants: [dataGrant] })
		const { writer } = makeSessionWriter(session)
		const widen = promptTracking([])
		const dispatcher = makeDispatcher({ sessionWriter: writer, interaction: { requestCapabilities: widen.popup } })
		await dispatcher.dispatch(
			"requestCapabilities",
			[withHeader({ capabilities: [{ type: "data", privateEvents: { contracts: [TOKEN, OTHER] } }] })],
			ctx,
		)
		expect(widen.state.prompted).toBe(true)
		// A fresh session, so the rejection the widen dispatch recorded plays no part.
		const subset = promptTracking([])
		const fresh = makeSessionWriter(makeSession({ capabilityGrants: [dataGrant] }))
		const dispatcher2 = makeDispatcher({ sessionWriter: fresh.writer, interaction: { requestCapabilities: subset.popup } })
		await dispatcher2.dispatch(
			"requestCapabilities",
			[withHeader({ capabilities: [{ type: "data", privateEvents: { contracts: [TOKEN] } }] })],
			ctx,
		)
		expect(subset.state.prompted).toBe(false)
	})
})

describe("dataFieldsCovered", () => {
	const A = `0x${"0a".repeat(32)}`
	const B = `0x${"0b".repeat(32)}`
	const data = (fields: Omit<DataCapability, "type">): DataCapability => ({ type: "data", ...fields })
	const both = { addressBook: true, privateEvents: true }
	const cases: Array<[string, DataCapability[], DataCapability, { addressBook: boolean; privateEvents: boolean }]> = [
		["address book held", [data({ addressBook: true })], data({ addressBook: true }), both],
		[
			"address book not held",
			[data({ privateEvents: { contracts: [A] } })],
			data({ addressBook: true }),
			{ addressBook: false, privateEvents: true },
		],
		[
			"address book held as false",
			[data({ addressBook: false, privateEvents: { contracts: "*" } })],
			data({ addressBook: true }),
			{ addressBook: false, privateEvents: true },
		],
		["private events held", [data({ privateEvents: { contracts: [A, B] } })], data({ privateEvents: { contracts: [B] } }), both],
		[
			"private events not held",
			[data({ addressBook: true })],
			data({ privateEvents: { contracts: [A] } }),
			{ addressBook: true, privateEvents: false },
		],
		[
			"private events widened to any contract",
			[data({ privateEvents: { contracts: [A] } })],
			data({ privateEvents: { contracts: "*" } }),
			{ addressBook: true, privateEvents: false },
		],
		[
			"any contract held covers a listed one",
			[data({ privateEvents: { contracts: "*" } })],
			data({ privateEvents: { contracts: [A] } }),
			both,
		],
		[
			"both asked, the address book held",
			[data({ addressBook: true })],
			data({ addressBook: true, privateEvents: { contracts: [A] } }),
			{ addressBook: true, privateEvents: false },
		],
		[
			"several held records cover both together",
			[data({ addressBook: true }), data({ privateEvents: { contracts: [A] } }), data({ privateEvents: { contracts: [B] } })],
			data({ addressBook: true, privateEvents: { contracts: [A, B] } }),
			both,
		],
		[
			"several held records, one contract missing",
			[data({ addressBook: true }), data({ privateEvents: { contracts: [A] } })],
			data({ addressBook: true, privateEvents: { contracts: [A, B] } }),
			{ addressBook: true, privateEvents: false },
		],
		["nothing held", [], data({ addressBook: true, privateEvents: { contracts: [A] } }), { addressBook: false, privateEvents: false }],
	]

	test.each(cases)("%s", (_name, held, requested, expected) => {
		expect(dataFieldsCovered(held, requested)).toEqual(expected)
	})

	test.each(cases)("%s: the window opens unless both fields are covered", async (_name, held, requested, expected) => {
		const session = makeSession({ capabilityGrants: held.map((capability) => ({ capability, grantedAt: 1 })) })
		const { writer } = makeSessionWriter(session)
		let prompted = false
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					prompted = true
					throw new UserRejectedError("declined")
				},
			},
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [requested] })], ctx).catch(() => {})
		expect(prompted).toBe(!(expected.addressBook && expected.privateEvents))
	})
})

describe("dispatcher — the data answer comes from the stored grant", () => {
	const A = `0x${"0a".repeat(32)}`
	const answerOf = async (session: IDappSessionRef, requested: Record<string, unknown>, granted: unknown[]) => {
		const { writer } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: { requestCapabilities: async () => ({ granted }) as CapabilityResult },
		})
		const result = (await dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [requested] })], ctx)) as {
			granted: Array<Record<string, unknown>>
		}
		return { answer: result.granted.find((c) => c.type === "data"), stored: await writer.getDappSession("test-session-id") }
	}

	test("a field the person switched off is left out of the answer", async () => {
		const { answer } = await answerOf(makeSession(), { type: "data", addressBook: true, privateEvents: { contracts: [A] } }, [
			{ type: "data", privateEvents: true },
		])
		expect(answer).toEqual({ type: "data", addressBook: false, privateEvents: { contracts: [A] } })
	})

	test("after a declined widening the answer is the retained grant", async () => {
		const held: Capability = { type: "data", addressBook: true, privateEvents: { contracts: [A] } }
		const session = makeSession({ capabilityGrants: [{ capability: held, grantedAt: 1 }] })
		const { answer, stored } = await answerOf(session, { type: "data", addressBook: true, privateEvents: { contracts: "*" } }, [])
		expect(stored.capabilityGrants?.map((g) => g.capability)).toEqual([held])
		expect(answer).toEqual(held)
	})
})

/** A requestCapabilities round trip against the real merge fake: the popup approves exactly what
 *  the window was given unless `answer` says otherwise. `call` runs any later method against the
 *  row the decisions left, as the profile's `accounts` and the app's `keyed` contracts allow: a
 *  send or an authorization that asks answers `0xsent`, any other operation `0xran`. */
function capabilityHarness(
	session: IDappSessionRef,
	answer?: (params: CapabilityParams) => CapabilityResult | Promise<CapabilityResult>,
	opts: { accounts?: readonly string[]; keyed?: readonly string[] } = {},
) {
	let current = session
	const seen: { params?: CapabilityParams; windows: number } = { windows: 0 }
	const decisions: CapabilityDecision[] = []
	const counted: IDappSessionWriter = {
		...makeSessionWriter(session).writer,
		tryGetDappSessionByOriginAndChain: async () => current,
		applyCapabilityDecision: async (_id, decision) => {
			decisions.push(decision)
			current = applyDecisionTo(current, decision)
			return current
		},
		keyedRegistrationsOf: async () => [...(opts.keyed ?? [])],
	}
	const interaction: Partial<IDappInteractionRunner> = {
		requestCapabilities: async (params: CapabilityParams) => {
			seen.windows += 1
			seen.params = params
			return answer ? answer(params) : { granted: selectAll(params.delta) }
		},
		execute: async () => [{ status: "ok", result: "0xsent" }] as never,
	}
	const execution: IExecutionRunner = {
		executeOperations: async (ops) => ops.map(() => ({ status: "ok", result: "0xran" }) as OperationResult),
	}
	const account: AccountFake = {
		provisionDefaultAccount: declineProvision,
		getAccounts: async (_profileId, chainId) => (opts.accounts ?? []).map((address) => ({ address, name: "", chainId })),
	}
	const dispatcher = makeDispatcher({ account, execution, interaction, sessionWriter: counted })
	const request = (capabilities: unknown[]) =>
		dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities })], ctx) as Promise<{ granted: unknown[] }>
	const call = (method: string, args: unknown[]) => dispatcher.dispatch(method, args, ctx)
	const row = async () => current
	const setRow = (patch: Record<string, unknown>) => {
		current = { ...current, ...patch } as IDappSessionRef
	}
	const stored = async () => current.capabilityGrants?.map((g) => g.capability) ?? []
	return { request, call, row, setRow, stored, seen, decisions }
}

describe("dispatcher — the answer is the stored grant", () => {
	const A = `0x${"0a".repeat(32)}`
	const B = `0x${"0b".repeat(32)}`
	const C = `0x${"0c".repeat(32)}`
	const held = (...capabilities: Capability[]) =>
		makeSession({ capabilityGrants: capabilities.map((capability) => ({ capability, grantedAt: 1 })) })
	const listed = (contracts: string[]) => contracts.map((contract) => ({ contract, function: "transfer" }))
	const tx = (...contracts: string[]): Capability => ({ type: "transaction", scope: listed(contracts) })
	const sim = (...contracts: string[]): Capability => ({ type: "simulation", transactions: { scope: listed(contracts) } })
	const contracts = (...addresses: string[]): Capability => ({
		type: "contracts",
		contracts: addresses,
		canRegister: true,
		canGetMetadata: true,
	})

	const classes = (canGetMetadata: boolean, ...ids: string[]): Capability => ({ type: "contractClasses", classes: ids, canGetMetadata })

	test.each([
		["transaction", tx(A, B), tx(A)],
		["simulation", sim(A, B), sim(A)],
		["contracts", contracts(A, B), contracts(A)],
		["contract classes", classes(true, A, B), classes(true, A)],
	])("%s: a request inside the held grant opens no window and is answered with the held grant", async (_name, grant, requested) => {
		const h = capabilityHarness(held(grant))
		const result = await h.request([requested])
		expect({ windows: h.seen.windows, granted: result.granted }).toEqual({ windows: 0, granted: [grant] })
	})

	test("contract classes: a wider request opens the window and the approved grant replaces the held one", async () => {
		const h = capabilityHarness(held(classes(true, A)))
		const result = await h.request([classes(true, A, B)])
		expect({ windows: h.seen.windows, granted: result.granted, stored: await h.stored() }).toEqual({
			windows: 1,
			granted: [classes(true, A, B)],
			stored: [classes(true, A, B)],
		})
	})

	test("contract classes: classes from one grant and the flag from another never cover", async () => {
		const h = capabilityHarness(held(classes(false, A), classes(true, B)))
		await h.request([classes(true, A)])
		expect(h.seen.windows).toBe(1)
	})

	test.each([
		["transaction", tx(A, B), tx(A, B, C), tx(A), tx(A, C)],
		["contractClasses", classes(true, A, B), classes(true, A, B, C), classes(true, A), classes(true, A, C)],
	])(
		"%s: after a rejected widening, a request inside the held grant is answered with it and a wider one asks again",
		async (type, grant, wider, inside, other) => {
			const rejection = new UserRejectedError("User rejected")
			const h = capabilityHarness(held(grant), () => {
				throw rejection
			})
			await expect(h.request([wider])).rejects.toBe(rejection)
			const rejected = (await h.row()).capabilityRejections?.map((r) => r.capabilityType)
			expect({ windows: h.seen.windows, rejected, stored: await h.stored() }).toEqual({
				windows: 1,
				rejected: [type],
				stored: [grant],
			})

			const answered = await h.request([inside])
			expect({ windows: h.seen.windows, granted: answered.granted }).toEqual({ windows: 1, granted: [grant] })

			await expect(h.request([other])).rejects.toBe(rejection)
			expect(h.seen.windows).toBe(2)
		},
	)
})

describe("dispatcher — the grant boundary", () => {
	const A = `0x${"0a".repeat(32)}`
	const B = `0x${"0b".repeat(32)}`
	const MIXED_CASE = `0x${"0aBc".repeat(16)}`
	const hex64 = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`
	const BELOW_MODULUS = hex64(Fr.MODULUS - 1n)
	const AT_MODULUS = hex64(Fr.MODULUS)
	const ALL_F = `0x${"f".repeat(64)}`

	test("a field the manifest invents is neither shown nor stored", async () => {
		const h = capabilityHarness(makeSession())
		await h.request([
			{ type: "accounts", canGet: true, canCreateAuthWit: false, invented: 1 },
			{ type: "transaction", scope: [{ contract: A, function: "transfer", invented: 2 }], invented: 3 },
			{ type: "data", addressBook: true, privateEvents: { contracts: [A], invented: 4 } },
		])
		expect(JSON.stringify(h.seen.params?.delta)).not.toContain("invented")
		expect(JSON.stringify(h.seen.params?.manifest)).not.toContain("invented")
		expect(await h.stored()).toEqual([
			{ type: "accounts", canGet: true, canCreateAuthWit: false },
			{ type: "data", addressBook: true, privateEvents: { contracts: [A] } },
			{ type: "transaction", scope: [{ contract: A, function: "transfer" }] },
		])
	})

	test("a field the popup's echo invents is never stored", async () => {
		const h = capabilityHarness(makeSession(), () => ({
			granted: [
				{ type: "contracts", contracts: [A], canRegister: true, invented: 1 },
				{ type: "simulation", transactions: { scope: "*", invented: 2 } },
			],
		}))
		await h.request([
			{ type: "contracts", contracts: [A], canRegister: true },
			{ type: "simulation", transactions: { scope: "*" } },
		])
		expect(await h.stored()).toEqual([
			{ type: "contracts", contracts: [A], canRegister: true },
			{ type: "simulation", transactions: { scope: "*" } },
		])
	})

	test("a held grant's echo the decision does not store is not validated", async () => {
		const data = { type: "data", addressBook: true } as Capability
		const session = makeSession({ capabilityGrants: [{ capability: data, grantedAt: 1 }] })
		const transaction = { type: "transaction", scope: [{ contract: A, function: "transfer" }] }
		const h = capabilityHarness(session, () => ({ granted: [{ type: "data" }, transaction] }))
		await h.request([transaction])
		expect(await h.stored()).toEqual([data, transaction])
	})

	test("an entry of no known type the person grants through the unknown row stores a row that still reads", async () => {
		const transaction = { type: "transaction", scope: [{ contract: A, function: "transfer" }] }
		const unknown = { type: "x-vendor" }
		const h = capabilityHarness(makeSession())
		await h.request([unknown, transaction])
		expect(await h.stored()).toEqual([transaction, unknown])
		await expect(h.request([transaction])).resolves.toMatchObject({ granted: [transaction] })
		expect(h.seen.windows).toBe(1)
	})

	test("the answer refuses a decided row that holds a malformed grant written during the window", async () => {
		const transaction = { type: "transaction", scope: [{ contract: A, function: "transfer" }] }
		const decideBeside = (written: unknown) => {
			const h = capabilityHarness(makeSession(), (params) => {
				h.setRow({ capabilityGrants: [{ capability: written, grantedAt: 1 }] })
				return { granted: selectAll(params.delta) }
			})
			return { answer: h.request([transaction]), stored: h.stored }
		}
		const refused = decideBeside({ type: "data" })
		await expect(refused.answer).rejects.toBeInstanceOf(ValidationError)
		await expect(refused.answer).rejects.toThrow("Malformed data capability")

		const data = { type: "data", addressBook: true }
		const control = decideBeside(data)
		await expect(control.answer).resolves.toMatchObject({ granted: [transaction] })
		expect(await control.stored()).toEqual([data, transaction])
	})

	test("the accounts grant the safety net adds is the projected request", async () => {
		const h = capabilityHarness(makeSession(), () => ({ granted: [], selectedAccounts: [`aztec:0:${A}`] }))
		await h.request([{ type: "accounts", canGet: true, canCreateAuthWit: true, invented: 1 }])
		expect(await h.stored()).toEqual([{ type: "accounts", canGet: true, canCreateAuthWit: true }])
	})

	test("an explicit accounts list survives beside `canCreateAuthWit`, as the items `createAuthWit` reads", async () => {
		const accounts = [{ alias: "Main", item: A }, { item: B }]
		const h = capabilityHarness(makeSession())
		await h.request([{ type: "accounts", canGet: true, canCreateAuthWit: true, accounts }])
		expect(await h.stored()).toEqual([{ type: "accounts", canGet: true, canCreateAuthWit: true, accounts: [{ item: A }, { item: B }] }])
	})

	test("valid wire strings reach the window in the case sent and are stored in normal form", async () => {
		const requested = [
			{
				type: "transaction",
				scope: [
					{ contract: BELOW_MODULUS, function: "transfer" },
					{ contract: "*", function: "mint" },
				],
			},
			{ type: "contracts", contracts: [MIXED_CASE, BELOW_MODULUS], canRegister: true, canGetMetadata: false },
			{ type: "contractClasses", classes: "*", canGetMetadata: true },
			{ type: "data", addressBook: false, privateEvents: { contracts: "*" } },
		]
		const h = capabilityHarness(makeSession())
		await h.request(requested)
		expect(h.seen.params?.delta).toEqual(requested)
		expect(await h.stored()).toEqual([
			{ type: "contracts", contracts: [MIXED_CASE.toLowerCase(), BELOW_MODULUS.toLowerCase()], canRegister: true },
			{ type: "contractClasses", classes: "*", canGetMetadata: true },
			{ type: "data", privateEvents: { contracts: "*" } },
			{
				type: "transaction",
				scope: [
					{ contract: "*", function: "mint" },
					{ contract: BELOW_MODULUS.toLowerCase(), function: "transfer" },
				],
			},
		])
	})

	describe("a held contract in another case", () => {
		const LOWER_CASE = MIXED_CASE.toLowerCase()
		const held = (capability: Capability) => makeSession({ capabilityGrants: [{ capability, grantedAt: 1 }] })
		const tx = (contract: string): Capability => ({ type: "transaction", scope: [{ contract, function: "transfer" }] })
		const sim = (contract: string): Capability => ({
			type: "simulation",
			transactions: { scope: [{ contract, function: "transfer" }] },
			utilities: { scope: [{ contract, function: "balance_of" }] },
		})
		const contracts = (contract: string): Capability => ({
			type: "contracts",
			contracts: [contract],
			canRegister: true,
			canGetMetadata: true,
		})
		const events = (contract: string): Capability => ({ type: "data", privateEvents: { contracts: [contract] } })

		// The answer is the stored grant, in the spelling the wallet holds.
		const cases: Array<[string, Capability, Capability, unknown]> = [
			["transaction", tx(MIXED_CASE), tx(LOWER_CASE), tx(MIXED_CASE)],
			["simulation", sim(MIXED_CASE), sim(LOWER_CASE), sim(MIXED_CASE)],
			["contracts", contracts(MIXED_CASE), contracts(LOWER_CASE), contracts(MIXED_CASE)],
			["data.privateEvents", events(MIXED_CASE), events(LOWER_CASE), { ...events(MIXED_CASE), addressBook: false }],
		]

		test.each(cases)(
			"%s covers the request in lower case: no window, no decision, the held spelling kept",
			async (_name, stored, requested, answer) => {
				const h = capabilityHarness(held(stored))
				const result = await h.request([requested])
				expect(h.seen.windows).toBe(0)
				expect(h.decisions).toHaveLength(0)
				expect(result.granted).toEqual([answer])
				expect(await h.stored()).toEqual([stored])
			},
		)

		test("beside a new type, the window opens for the new type only", async () => {
			const added = contracts(A)
			const h = capabilityHarness(held(tx(MIXED_CASE)))
			await h.request([tx(LOWER_CASE), added])
			expect(h.seen.windows).toBe(1)
			expect(h.seen.params?.delta).toEqual([added])
		})
	})

	test("reordered fields store the same grant", async () => {
		const first = capabilityHarness(makeSession())
		await first.request([{ type: "contracts", contracts: [A], canRegister: true, canGetMetadata: true }])
		const second = capabilityHarness(makeSession())
		await second.request([{ canGetMetadata: true, contracts: [A], canRegister: true, type: "contracts" }])
		expect(JSON.stringify(await second.stored())).toBe(JSON.stringify(await first.stored()))
	})

	test("an unknown type passes untouched", async () => {
		const unknown = { type: "x-vendor", anything: { nested: [1, "two"] } }
		const h = capabilityHarness(makeSession())
		await h.request([unknown])
		expect(h.seen.params?.delta).toEqual([unknown])
	})

	test("a known type named twice is refused before any window", async () => {
		const h = capabilityHarness(makeSession())
		const refusal = h.request([
			{ type: "transaction", scope: [{ contract: A, function: "transfer" }] },
			{ type: "transaction", scope: "*" },
		])
		await expect(refusal).rejects.toBeInstanceOf(InvalidWalletArgumentsError)
		expect(h.seen.params).toBeUndefined()
		expect(h.decisions).toHaveLength(0)
	})

	test.each([
		["a string flag", { type: "accounts", canGet: "yes" }],
		["a numeric flag", { type: "contracts", contracts: [A], canRegister: 1 }],
		["a scope entry that is an address", { type: "transaction", scope: [A] }],
		["a scope entry without a function", { type: "transaction", scope: [{ contract: A }] }],
		["an empty function name", { type: "transaction", scope: [{ contract: A, function: "" }] }],
		["a scope string other than any", { type: "transaction", scope: "all" }],
		["a short address", { type: "contracts", contracts: ["0xabc"] }],
		["an address without its prefix", { type: "contracts", contracts: ["0a".repeat(32)] }],
		["an accounts entry without an item", { type: "accounts", accounts: [{ alias: "Main" }] }],
		["an accounts entry with a numeric item", { type: "accounts", accounts: [{ item: 5 }] }],
		["an accounts list that is not a list", { type: "accounts", accounts: "*" }],
		["contracts without its list", { type: "contracts", canRegister: true }],
		["a transaction without its scope", { type: "transaction" }],
		["contract classes without their list", { type: "contractClasses" }],
		["data asking for nothing", { type: "data" }],
		["data asking for the address book as false", { type: "data", addressBook: false }],
		["data asking for private events from no contract", { type: "data", privateEvents: { contracts: [] } }],
		["a simulation transactions string", { type: "simulation", transactions: "*" }],
		["a simulation utilities object without a scope", { type: "simulation", utilities: {} }],
		["a private events list", { type: "data", privateEvents: [] }],
		["a scope contract at the modulus", { type: "transaction", scope: [{ contract: AT_MODULUS, function: "f" }] }],
		["a scope contract of all f", { type: "simulation", utilities: { scope: [{ contract: ALL_F, function: "f" }] } }],
		["a listed address at the modulus", { type: "contracts", contracts: [AT_MODULUS] }],
		["a listed address of all f", { type: "data", privateEvents: { contracts: [ALL_F] } }],
	])("%s is refused before any window, by the parse and by the projection stored grants pass through", async (_name, cap) => {
		const h = capabilityHarness(makeSession())
		const type = (cap as { type: string }).type
		const refusal = h.request([cap])
		await expect(refusal).rejects.toBeInstanceOf(InvalidWalletArgumentsError)
		await expect(refusal).rejects.toThrow("Invalid arguments for wallet method: requestCapabilities")
		expect(h.seen.params).toBeUndefined()
		expect(h.decisions).toHaveLength(0)
		expect(() => projectKnownCapability(cap)).toThrow(
			expect.objectContaining({ message: `Malformed ${type} capability`, details: { capabilityType: type } }),
		)
	})

	test("no request value reaches the refusal", async () => {
		const SENTINEL = "SENTINEL-7f3a"
		const manifests = [
			{ type: "accounts", canGet: SENTINEL, canCreateAuthWit: SENTINEL, accounts: [{ alias: SENTINEL, item: 5 }], x: SENTINEL },
			{ type: "contracts", contracts: [SENTINEL], canRegister: SENTINEL, canGetMetadata: SENTINEL, x: SENTINEL },
			{ type: "contractClasses", classes: [SENTINEL], canGetMetadata: SENTINEL },
			{ type: "simulation", transactions: { scope: [{ contract: SENTINEL, function: SENTINEL }] }, utilities: SENTINEL },
			{ type: "transaction", scope: [{ contract: SENTINEL, function: SENTINEL }] },
			{ type: "data", addressBook: SENTINEL, privateEvents: { contracts: [SENTINEL] } },
		]
		for (const cap of manifests) {
			const error = await capabilityHarness(makeSession())
				.request([cap])
				.catch((e: unknown) => e)
			expect(error).toBeInstanceOf(InvalidWalletArgumentsError)
			const err = error as InvalidWalletArgumentsError
			expect(err.cause).toBeUndefined()
			expect(JSON.stringify({ ...err, message: err.message, stack: err.stack })).not.toContain(SENTINEL)
		}
	})

	describe("A declined data row keeps the held field", () => {
		const request = (privateEvents: "*" | string[]) => ({
			type: "data",
			addressBook: true,
			privateEvents: { contracts: privateEvents },
		})
		const held = (cap: Capability) => makeSession({ capabilityGrants: [{ capability: cap, grantedAt: 1 }] })

		test.each([
			["private events row Off", [], { type: "data", addressBook: true, privateEvents: { contracts: [A] } }],
			[
				"private events row On",
				[{ type: "data", privateEvents: true }],
				{ type: "data", addressBook: true, privateEvents: { contracts: "*" } },
			],
		])("held both, widened to any contract: %s", async (_name, granted, expected) => {
			const h = capabilityHarness(held({ type: "data", addressBook: true, privateEvents: { contracts: [A] } }), () => ({ granted }))
			const answer = (await h.request([request("*")])) as { granted: unknown[] }
			expect(await h.stored()).toEqual([expected])
			expect(answer.granted).toEqual([expected])
		})

		test.each([
			[
				"address book On, private events Off",
				{ addressBook: true },
				{ type: "data", addressBook: true, privateEvents: { contracts: [A] } },
			],
			["address book Off, private events On", { privateEvents: true }, { type: "data", privateEvents: { contracts: [A, B] } }],
			["both Off", undefined, undefined],
			[
				"both On",
				{ addressBook: true, privateEvents: true },
				{ type: "data", addressBook: true, privateEvents: { contracts: [A, B] } },
			],
		])("held private events only, both rows new: %s", async (_name, selected, result) => {
			const heldCap: Capability = { type: "data", privateEvents: { contracts: [A] } }
			const h = capabilityHarness(held(heldCap), () => ({ granted: selected === undefined ? [] : [{ type: "data", ...selected }] }))
			await h.request([request([A, B])])
			expect(await h.stored()).toEqual([result ?? heldCap])
		})
	})
})

describe("dispatcher — a declined type asked again", () => {
	const A = `0x${"0a".repeat(32)}`
	const B = `0x${"0b".repeat(32)}`
	const declined = (capability: Capability) =>
		makeSession({
			capabilityGrants: [{ capability, grantedAt: 1 }],
			capabilityRejections: [{ capabilityType: capability.type, rejectedAt: 2 }],
		})
	const rejectedTypes = async (h: ReturnType<typeof capabilityHarness>) =>
		(await h.row()).capabilityRejections?.map((r) => r.capabilityType)
	const heldData: Capability = { type: "data", addressBook: true, privateEvents: { contracts: [A] } }

	test("the identical data widening opens the window with data re-requested", async () => {
		const h = capabilityHarness(declined(heldData), () => ({ granted: [] }))
		await h.request([{ type: "data", addressBook: true, privateEvents: { contracts: "*" } }])
		expect(h.seen.params?.reRequested).toEqual(["data"])
		expect(h.seen.params?.delta.map((c) => (c as Capability).type)).toEqual(["data"])
	})

	test("a data request for exactly the held record opens no window, is answered from it and keeps the rejection", async () => {
		const h = capabilityHarness(declined(heldData))
		const answer = await h.request([heldData])
		expect(h.seen.windows).toBe(0)
		expect(answer.granted).toEqual([heldData])
		expect(await rejectedTypes(h)).toEqual(["data"])
	})

	test("a contracts subset of a held grant whose widening was declined opens no window and keeps the rejection", async () => {
		const held: Capability = { type: "contracts", contracts: [A, B], canRegister: true }
		const h = capabilityHarness(declined(held))
		const answer = await h.request([{ type: "contracts", contracts: [A], canRegister: true }])
		expect(h.seen.windows).toBe(0)
		expect(answer.granted).toEqual([held])
		expect(await h.stored()).toEqual([held])
		expect(await rejectedTypes(h)).toEqual(["contracts"])
	})

	test("a covered declined type beside a new one is not re-requested", async () => {
		const h = capabilityHarness(declined(heldData), () => ({ granted: [] }))
		await h.request([heldData, { type: "transaction", scope: [{ contract: A, function: "transfer" }] }])
		expect(h.seen.params?.delta.map((c) => (c as Capability).type)).toEqual(["transaction"])
		expect(h.seen.params?.reRequested).toEqual([])
	})

	test("a contract class declined beside a granted one still opens the window when asked for", async () => {
		// Two windows on one row, opened together: class A approved in the first, class B declined in
		// the second, so the row holds A's grant and a contractClasses rejection.
		const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
		const h = capabilityHarness(makeSession(), async (params) => {
			const window = h.seen.windows
			if (window === 1) await gates[0].promise
			if (window === 2) await gates[1].promise
			if (window === 2) return { granted: [] }
			return window === 1 ? { granted: selectAll(params.delta) } : Promise.reject(new UserRejectedError("declined"))
		})
		const first = h.request([{ type: "contractClasses", classes: [A], canGetMetadata: true }])
		const second = h.request([{ type: "contractClasses", classes: [B], canGetMetadata: true }])
		await new Promise((r) => setTimeout(r, 0))
		gates[0].resolve()
		await first
		gates[1].resolve()
		await second
		expect(await h.stored()).toEqual([{ type: "contractClasses", classes: [A], canGetMetadata: true }])
		expect(await rejectedTypes(h)).toEqual(["contractClasses"])

		await h.request([{ type: "contractClasses", classes: [B], canGetMetadata: true }]).catch(() => {})
		expect(h.seen.windows).toBe(3)
		expect(h.seen.params?.reRequested).toEqual(["contractClasses"])
	})
})

describe("dispatcher — createAuthWit asks unless the authorizations consent is effective", () => {
	const ACCOUNT = `0x${"0a".repeat(32)}`
	const TOKEN = `0x${"07".repeat(32)}`
	const OTHER = `0x${"08".repeat(32)}`
	const intent = (to: string) => ({ caller: `0x${"0c".repeat(32)}`, call: wireCall(to, "transfer") })
	const accounts = { capability: { type: "accounts", canGet: true, canCreateAuthWit: true }, grantedAt: 1 }
	const listed = { capability: { type: "transaction", scope: [{ contract: TOKEN, function: "transfer" }] }, grantedAt: 1 }
	const anyContract = { capability: { type: "transaction", scope: "*" }, grantedAt: 1 }
	const signed: OperationResult[] = [{ status: "ok", result: "0xsigned" } as OperationResult]

	function harness(
		row: Record<string, unknown>,
		opts: { sign?: () => Promise<OperationResult[]>; window?: () => Promise<unknown> } = {},
	) {
		let session = makeSession({ accounts: [`aztec:0:${ACCOUNT}`], ...(row as Partial<IDappSessionRef>) })
		const writer: IDappSessionWriter = {
			...makeSessionWriter(session).writer,
			tryGetDappSessionByOriginAndChain: async () => session,
		}
		const counts = { signed: 0, windows: 0 }
		const execution: IExecutionRunner = {
			executeOperations: async () => {
				counts.signed += 1
				return opts.sign ? opts.sign() : signed
			},
		}
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async () => {
				counts.windows += 1
				return (opts.window ? await opts.window() : [{ status: "ok", result: "0xconfirmed" }]) as never
			},
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [{ address: ACCOUNT, name: "A", chainId: 0 }],
		}
		const dispatcher = makeDispatcher({ account, execution, interaction, sessionWriter: writer })
		return {
			counts,
			authwit: (messageHashOrIntent: unknown) => dispatcher.dispatch("createAuthWit", [ACCOUNT, messageHashOrIntent], ctx),
			batch: (messageHashOrIntent: unknown) =>
				dispatcher.dispatch("batch", [[{ name: "createAuthWit", args: [ACCOUNT, messageHashOrIntent] }]], ctx),
			setRow: (patch: Record<string, unknown>) => {
				session = { ...session, ...patch } as IDappSessionRef
			},
		}
	}

	test("with the consent absent, a covered call intent opens the window", async () => {
		const h = harness({ capabilityGrants: [accounts, listed] })
		await expect(h.authwit(intent(TOKEN))).resolves.toBe("0xconfirmed")
		expect(h.counts).toEqual({ signed: 0, windows: 1 })
	})

	test("an effective consent signs a covered call intent without a window", async () => {
		const h = harness({ capabilityGrants: [accounts, listed], authorizationsWithoutAsking: { broad: false } })
		await expect(h.authwit(intent(TOKEN))).resolves.toBe("0xsigned")
		expect(h.counts).toEqual({ signed: 1, windows: 0 })
	})

	test("an effective consent signs a call intent to a contract its scope lists in upper case, without a window", async () => {
		const LETTERED = `0x${"0d".repeat(32)}`
		const UPPER = `0x${LETTERED.slice(2).toUpperCase()}`
		expect(UPPER).not.toBe(LETTERED)
		const upperListed = { capability: { type: "transaction", scope: [{ contract: UPPER, function: "transfer" }] }, grantedAt: 1 }
		const h = harness({ capabilityGrants: [accounts, upperListed], authorizationsWithoutAsking: { broad: false } })
		await expect(h.authwit(intent(LETTERED))).resolves.toBe("0xsigned")
		expect(h.counts).toEqual({ signed: 1, windows: 0 })
	})

	test("an effective consent still refuses a call intent outside a held scope, with no window", async () => {
		const h = harness({ capabilityGrants: [accounts, listed], authorizationsWithoutAsking: { broad: false } })
		await expect(h.authwit(intent(OTHER))).rejects.toThrow(/Scope violation/)
		expect(h.counts).toEqual({ signed: 0, windows: 0 })
	})

	test("an effective consent with no transaction or simulation scope held opens the window", async () => {
		const h = harness({ capabilityGrants: [accounts], authorizationsWithoutAsking: { broad: false } })
		await h.authwit(intent(OTHER))
		expect(h.counts).toEqual({ signed: 0, windows: 1 })
	})

	test("an effective consent still opens the window for an in-scope inner hash", async () => {
		const h = harness({ capabilityGrants: [accounts, anyContract], authorizationsWithoutAsking: { broad: true } })
		await h.authwit({ consumer: TOKEN, innerHash: `0x${"01".repeat(32)}` })
		expect(h.counts).toEqual({ signed: 0, windows: 1 })
	})

	// A malformed scope counts as reaching any contract; were it dropped on read, the narrow
	// consent would become effective and sign without a window.
	test("a malformed broad grant beside a narrow one refuses the call: nothing signs, no window opens", async () => {
		const narrowSim = {
			capability: { type: "simulation", transactions: { scope: [{ contract: TOKEN, function: "transfer" }] } },
			grantedAt: 1,
		}
		const malformedBroad = { capability: { type: "transaction", scope: [null] }, grantedAt: 1 }
		const consent = { authorizationsWithoutAsking: { broad: false } }
		const refused = harness({ capabilityGrants: [accounts, malformedBroad, narrowSim], ...consent })
		const refusal = refused.authwit(intent(TOKEN))
		await expect(refusal).rejects.toBeInstanceOf(ValidationError)
		await expect(refusal).rejects.toThrow("Malformed transaction capability")
		expect(refused.counts).toEqual({ signed: 0, windows: 0 })

		const control = harness({ capabilityGrants: [accounts, narrowSim], ...consent })
		await expect(control.authwit(intent(TOKEN))).resolves.toBe("0xsigned")
		expect(control.counts).toEqual({ signed: 1, windows: 0 })
	})

	test("a silent signing already past dispatch entry completes after Settings turns Off; the next call asks", async () => {
		const gate = Promise.withResolvers<void>()
		const h = harness(
			{ capabilityGrants: [accounts, listed], authorizationsWithoutAsking: { broad: false } },
			{ sign: () => gate.promise.then(() => signed) },
		)
		const inFlight = h.authwit(intent(TOKEN))
		await expect.poll(() => h.counts.signed).toBe(1)
		h.setRow({ authorizationsWithoutAsking: undefined })
		gate.resolve()
		await expect(inFlight).resolves.toBe("0xsigned")
		await h.authwit(intent(TOKEN))
		expect(h.counts).toEqual({ signed: 1, windows: 1 })
	})

	test("a rejected confirmation never signs", async () => {
		const h = harness({ capabilityGrants: [accounts, listed] }, { window: () => Promise.reject(new UserRejectedError("declined")) })
		await expect(h.authwit(intent(TOKEN))).rejects.toBeInstanceOf(UserRejectedError)
		expect(h.counts).toEqual({ signed: 0, windows: 1 })
	})

	test("a batch leg with the consent absent opens the window", async () => {
		const h = harness({ capabilityGrants: [accounts, listed] })
		await h.batch(intent(TOKEN))
		expect(h.counts).toEqual({ signed: 0, windows: 1 })
	})

	test("an intent naming the authorization registry is refused under any scope and consent: nothing signs, no window opens", async () => {
		const REGISTRY = STANDARD_AUTH_REGISTRY_ADDRESS.toString()
		const h = harness({ capabilityGrants: [accounts, anyContract], authorizationsWithoutAsking: { broad: true } })
		await expect(h.authwit(intent(REGISTRY))).rejects.toBeInstanceOf(AuthRegistryRefusalError)
		await expect(h.authwit({ consumer: REGISTRY, innerHash: `0x${"01".repeat(32)}` })).rejects.toBeInstanceOf(AuthRegistryRefusalError)
		expect(h.counts).toEqual({ signed: 0, windows: 0 })

		await expect(h.authwit(intent(TOKEN))).resolves.toBe("0xsigned")
		expect(h.counts).toEqual({ signed: 1, windows: 0 })
	})

	test("an inner hash whose consumer is the signing account is refused top-level and batched: nothing signs, no window opens", async () => {
		const innerHash = `0x${"01".repeat(32)}`
		const h = harness({ capabilityGrants: [accounts, anyContract], authorizationsWithoutAsking: { broad: true } })
		await expect(h.authwit({ consumer: ACCOUNT, innerHash })).rejects.toBeInstanceOf(OwnAccountIntentRefusalError)
		await expect(h.batch({ consumer: ACCOUNT, innerHash })).rejects.toBeInstanceOf(OwnAccountIntentRefusalError)
		expect(h.counts).toEqual({ signed: 0, windows: 0 })

		await expect(h.authwit({ consumer: TOKEN, innerHash })).resolves.toBe("0xconfirmed")
		expect(h.counts).toEqual({ signed: 0, windows: 1 })
	})
})

describe("dispatcher — the authorizations consent in requestCapabilities", () => {
	const A = `0x${"0a".repeat(32)}`
	const B = `0x${"0b".repeat(32)}`
	const accounts = { type: "accounts", canGet: true, canCreateAuthWit: true } as Capability
	const listed = (...contracts: string[]): Capability => ({
		type: "transaction",
		scope: contracts.map((contract) => ({ contract, function: "transfer" })),
	})
	const anySimulation: Capability = { type: "simulation", transactions: { scope: "*" } }
	const holding = (caps: Capability[], extra: Record<string, unknown> = {}) =>
		makeSession({ capabilityGrants: caps.map((capability) => ({ capability, grantedAt: 1 })), ...extra })

	test.each([
		["true over listed scopes", true, [accounts, listed(A)], listed(A, B), { broad: false }],
		["true widened to any contract", true, [accounts, listed(A)], { type: "transaction", scope: "*" }, { broad: true }],
		["true beside a held any-contract simulation scope", true, [accounts, anySimulation], listed(A), { broad: true }],
		["false", false, [accounts, listed(A)], listed(A, B), null],
		["a string", "true", [accounts, listed(A)], listed(A, B), undefined],
		["a number", 1, [accounts, listed(A)], listed(A, B), undefined],
		["absent", undefined, [accounts, listed(A)], listed(A, B), undefined],
	])("the window's %s reaches the decision as the consent the snapshot gives", async (_n, value, held, request, expected) => {
		const h = capabilityHarness(holding(held as Capability[]), (params) => ({
			granted: selectAll(params.delta),
			authorizationsWithoutAsking: value as boolean,
		}))
		await h.request([accounts, request])
		const decision = h.decisions[0]
		expect(decision.authorizations).toEqual(expected)
		expect("authorizations" in decision).toBe(expected !== undefined)
		expect(decision.requiresGrant).toEqual(value === true ? ["accounts"] : undefined)
	})

	test("broad reads a grant a declined widening left in force", async () => {
		const session = holding([accounts, anySimulation], { capabilityRejections: [{ capabilityType: "simulation", rejectedAt: 2 }] })
		const h = capabilityHarness(session, (params) => ({ granted: selectAll(params.delta), authorizationsWithoutAsking: true }))
		await h.request([accounts, listed(A)])
		expect(h.decisions[0].authorizations).toEqual({ broad: true })
	})

	test("writes landing while the window is open change neither its params nor the decision's broad", async () => {
		const held = [accounts, listed(A)]
		let atOpen: unknown
		const h = capabilityHarness(holding(held, { authorizationsWithoutAsking: { broad: false } }), async (params) => {
			atOpen = structuredClone({ heldGrants: params.heldGrants, consent: params.authorizationsWithoutAsking })
			// Settings turns the switch Off, and another window widens simulation to any contract.
			const row = await h.row()
			h.setRow({
				authorizationsWithoutAsking: undefined,
				capabilityGrants: [...(row.capabilityGrants ?? []), { capability: anySimulation, grantedAt: 3 }],
			})
			return { granted: selectAll(params.delta), authorizationsWithoutAsking: true }
		})
		await h.request([accounts, listed(A, B)])
		expect(atOpen).toEqual({ heldGrants: held, consent: { broad: false } })
		expect(h.decisions[0].authorizations).toEqual({ broad: false })
		// The consent and the call scopes moved since the window opened, so its On is not stored.
		const row = await h.row()
		expect(row.authorizationsWithoutAsking).toBeUndefined()
		expect(
			authorizationsEffective(
				row.authorizationsWithoutAsking,
				(row.capabilityGrants ?? []).map((g) => g.capability),
			),
		).toBe(false)
	})

	test("a consent inside the requested accounts capability stores nothing", async () => {
		const h = capabilityHarness(holding([]))
		await h.request([{ ...accounts, authorizationsWithoutAsking: { broad: true } }, listed(A)])
		expect(JSON.stringify(h.seen.params?.delta)).not.toContain("authorizationsWithoutAsking")
		expect(h.decisions[0]).not.toHaveProperty("authorizations")
		const row = await h.row()
		expect(row.authorizationsWithoutAsking).toBeUndefined()
		expect(JSON.stringify(row.capabilityGrants)).not.toContain("authorizationsWithoutAsking")
	})

	test("the consent never appears in the answer", async () => {
		const session = holding([accounts, listed(A)], { authorizationsWithoutAsking: { broad: false } })
		const covered = await capabilityHarness(session).request([accounts, listed(A)])
		const asked = await capabilityHarness(session, (params) => ({
			granted: selectAll(params.delta),
			authorizationsWithoutAsking: true,
		})).request([accounts, listed(A, B)])
		expect(JSON.stringify([covered, asked])).not.toContain("authorizationsWithoutAsking")
	})

	test("the window receives every held grant and the consent, a retained declined type included", async () => {
		const data: Capability = { type: "data", addressBook: true, privateEvents: { contracts: [A] } }
		const h = capabilityHarness(holding([accounts, data], { authorizationsWithoutAsking: { broad: false } }), () => ({
			granted: [],
		}))
		await h.request([{ type: "data", addressBook: true, privateEvents: { contracts: "*" } }])
		await h.request([listed(A)])
		expect(h.seen.params?.heldGrants).toEqual([accounts, data])
		expect(h.seen.params?.existingGrants).toEqual([accounts])
		expect(h.seen.params?.authorizationsWithoutAsking).toEqual({ broad: false })
	})
})

describe("dispatcher — contracts field-diff re-consent", () => {
	const OLD = `0x${"01".repeat(32)}`
	const NEW = `0x${"02".repeat(32)}`
	const B = `0x${"0b".repeat(32)}`
	const TOKEN = `0x${"07".repeat(32)}`
	const grant = (
		contracts: string[],
		flags: { canRegister?: boolean; canGetMetadata?: boolean } = { canRegister: true, canGetMetadata: true },
	) => ({ capability: { type: "contracts", contracts, ...flags }, grantedAt: 1 }) as unknown as GrantedCapabilityRecord

	const manifest = (contracts: string[]) => ({
		capabilities: [{ type: "contracts", contracts, canRegister: true, canGetMetadata: true }],
	})

	test("a request covered by the stored grant does NOT re-prompt", async () => {
		const session = makeSession({ capabilityGrants: [grant([OLD, B])] })
		const { writer } = makeSessionWriter(session)
		let prompted = false
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					prompted = true
					return { granted: [] } as never
				},
			},
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest([OLD]))], ctx)
		expect(prompted).toBe(false)
	})

	test("a request with NEW addresses re-prompts (the redeploy path)", async () => {
		const session = makeSession({ capabilityGrants: [grant([OLD])] })
		const { writer } = makeSessionWriter(session)
		let prompted = false
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					prompted = true
					return { granted: [{ type: "contracts", contracts: [NEW], canRegister: true, canGetMetadata: true }] } as never
				},
			},
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest([NEW]))], ctx)
		expect(prompted).toBe(true)
	})

	test("an approved contracts re-consent PERSISTS the replacement grant", async () => {
		const session = makeSession({ capabilityGrants: [grant([OLD])] })
		const { writer, calls } = makeSessionWriter(session)
		// The popup echoes the existing cap alongside the newly approved delta (approvedNew + existing).
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () =>
					({
						granted: [
							{ type: "contracts", contracts: [OLD, NEW], canRegister: true, canGetMetadata: true },
							{ type: "contracts", contracts: [OLD], canRegister: true, canGetMetadata: true },
						],
					}) as never,
			},
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest([OLD, NEW]))], ctx)
		const stored = calls.setGrants.at(-1) ?? []
		const contractsGrants = stored.filter((g) => g.capability.type === "contracts")
		expect(contractsGrants).toHaveLength(1) // replaced, not duplicated
		const addrs = (contractsGrants[0].capability as { contracts: string[] }).contracts
		expect(addrs).toContain(NEW)

		// And the follow-up request is now COVERED - no second prompt.
		let promptedAgain = false
		const dispatcher2 = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					promptedAgain = true
					return { granted: [] } as never
				},
			},
		})
		await dispatcher2.dispatch("requestCapabilities", [withHeader(manifest([OLD, NEW]))], ctx)
		expect(promptedAgain).toBe(false)
	})

	test("a REJECTED contracts re-consent keeps the old grant intact (rejection interplay)", async () => {
		const session = makeSession({ capabilityGrants: [grant([OLD])] })
		const { writer } = makeSessionWriter(session)
		// The user declines the widening — nothing new is approved.
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: { requestCapabilities: async () => ({ granted: [] }) as never },
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest([OLD, NEW]))], ctx).catch(() => {})
		// Assert the STORED state unconditionally: the denied widening must not drop or
		// widen the older grant — storage still holds exactly [OLD].
		const stored = await writer.getDappSession("test-session-id")
		const contractsGrants = (stored.capabilityGrants ?? []).filter((g) => g.capability.type === "contracts")
		expect(contractsGrants).toHaveLength(1)
		expect((contractsGrants[0].capability as { contracts: string[] }).contracts).toEqual([OLD])
	})

	test("CAIP-stored session accounts accept RAW-hex scope arrays (the fresh-session balance bug)", async () => {
		// The popup persists accounts as CAIP-10; dApps send raw addresses in executeUtility
		// scopes. A fresh (CAIP-only) session must still validate them.
		const session = makeSession({
			accounts: ["aztec:0:0x1c4d2aee53b88fa9e4061ec8c673dec03aadc3cd012177d0dcf20802ea9be10a"],
			capabilityGrants: [
				{
					capability: {
						type: "simulation",
						utilities: { scope: [{ contract: TOKEN, function: "balance_of_private" }] },
						transactions: { scope: [] },
					},
					grantedAt: 1,
				} as unknown as GrantedCapabilityRecord,
			],
		} as Partial<IDappSessionRef>)
		const { writer } = makeSessionWriter(session)
		const dispatcher = makeDispatcher({ network: stubNetwork, sessionWriter: writer })
		// Success = getting PAST the account-scope gate. The stub harness has no network, so the
		// dispatch fails DOWNSTREAM - the pin is that the failure is NOT the scope violation.
		const failure = await dispatcher
			.dispatch(
				"executeUtility",
				[
					wireCall(TOKEN, "balance_of_private"),
					{ scopes: ["0x1c4d2aee53b88fa9e4061ec8c673dec03aadc3cd012177d0dcf20802ea9be10a"], authWitnesses: [], capsules: [] },
				],
				ctx,
			)
			.then(
				() => null,
				(e: unknown) => e,
			)
		expect(failure).not.toBeInstanceOf(ScopeViolationError)
		expect(failure).toBeInstanceOf(ChainNotSupportedError)
	})

	test("the reader receives the SESSION context's profileId and chainId verbatim (stickiness pin)", async () => {
		const session = makeSession({
			capabilityGrants: [
				{
					capability: { type: "contracts", contracts: [TOKEN], canGetMetadata: true },
					grantedAt: 1,
				} as unknown as GrantedCapabilityRecord,
			],
		})
		const { writer } = makeSessionWriter(session)
		const seen: unknown[] = []
		const reader = {
			isTokenRegistered: async (address: string, profileId: string, chainId: number) => {
				seen.push([address, profileId, chainId])
				return false
			},
		}
		const dispatcher = makeDispatcher({ sessionWriter: writer, tokenRegistryReader: reader })
		await dispatcher.dispatch("isTokenRegistered", [TOKEN], { ...ctx, profileId: "profile-A", chainId: 42 })
		expect(seen[0]).toEqual([TOKEN, "profile-A", 42])
	})

	test("a flag upgrade re-prompts even with the same addresses", async () => {
		const session = makeSession({ capabilityGrants: [grant([OLD], { canRegister: true, canGetMetadata: false })] })
		const { writer } = makeSessionWriter(session)
		let prompted = false
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async () => {
					prompted = true
					return { granted: [] } as never
				},
			},
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest([OLD]))], ctx)
		expect(prompted).toBe(true)
	})
})

// ── grantPublicAuthwit (Nulo-custom) — schema-patch reachability + routing ──
//
// Same contract as registerToken: the `@nulo/wallet-sdk-schema-patch` entry,
// routing through DappInteractionService.execute (popup gate), and the
// dApp-supplied account validated against the session's authorized set.

describe("dispatcher — grantPublicAuthwit reachability + routing", () => {
	const TOKEN = `0x${"07".repeat(32)}`
	const OTHER = `0x${"08".repeat(32)}`

	test("schema patch extends WalletSchema with a 2-arg `grantPublicAuthwit` entry", async () => {
		const { WalletSchema } = await import("@aztec-labs/aztec.js/wallet")
		expect("grantPublicAuthwit" in WalletSchema).toBe(true)
		// biome-ignore lint/suspicious/noExplicitAny: WalletSchema entry shape is upstream-typed but per-key access is opaque
		const entry = (WalletSchema as any).grantPublicAuthwit
		expect(entry?.def?.input?.def?.items?.length).toBe(2)
		expect(entry?.def?.output?.def?.type).toBe("string")
	})

	test("dispatch('grantPublicAuthwit', ...) routes a send_transaction with ONE add_public_authwit call-content action through DappInteractionService.execute", async () => {
		const session = makeSession({
			capabilityGrants: [
				{
					capability: {
						type: "accounts",
						canGet: true,
						canCreateAuthWit: false,
						accounts: [{ alias: "main", item: "0x0000000000000000000000000000000000000000000000000000000000000acc" }],
					} as Capability,
					grantedAt: 1,
				},
				{
					capability: {
						type: "transaction",
						scope: [{ contract: TOKEN, function: "transfer_public_to_public" }],
					} as Capability,
					grantedAt: 1,
				},
			],
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const { writer } = makeSessionWriter(session)

		const executeCalls: unknown[] = []
		const executionCalls: unknown[] = []
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async (params: unknown) => {
				executeCalls.push(params)
				return [{ status: "ok", result: "0xtxhash" }] as never
			},
		}
		const execution: IExecutionRunner = {
			executeOperations: async (ops) => {
				executionCalls.push(ops)
				return [{ status: "ok", result: undefined }] as OperationResult[]
			},
		}
		const network: INetworkReader = {
			getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[],
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
			],
		}
		const dispatcher = makeDispatcher({ network, account, execution, interaction, sessionWriter: writer })

		const grantContent = {
			caller: "0x0000000000000000000000000000000000000000000000000000000000ca11e2",
			contract: TOKEN,
			method: "transfer_public_to_public",
			args: [
				"0x0000000000000000000000000000000000000000000000000000000000000acc",
				"0x0000000000000000000000000000000000000000000000000000000000ca11e2",
				"5",
				"1",
			],
		}
		const result = await dispatcher.dispatch(
			"grantPublicAuthwit",
			["0x0000000000000000000000000000000000000000000000000000000000000acc", grantContent],
			ctx,
		)

		expect(result).toBe("0xtxhash")
		expect(executeCalls).toHaveLength(1)
		expect(executionCalls).toHaveLength(0)
		const params = executeCalls[0] as {
			operations: Array<{ kind: string; account: string; actions: Array<{ kind: string; content: Record<string, unknown> }> }>
		}
		const op = params.operations[0]
		expect(op.kind).toBe("send_transaction")
		expect(op.account).toBe("aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc")
		expect(op.actions).toHaveLength(1)
		expect(op.actions[0].kind).toBe("add_public_authwit")
		expect(op.actions[0].content).toEqual({
			kind: "call",
			caller: "0x0000000000000000000000000000000000000000000000000000000000ca11e2",
			contract: TOKEN,
			method: "transfer_public_to_public",
			args: [
				"0x0000000000000000000000000000000000000000000000000000000000000acc",
				"0x0000000000000000000000000000000000000000000000000000000000ca11e2",
				"5",
				"1",
			],
		})
	})

	test("dispatch('grantPublicAuthwit', ...) rejects an account outside the session's authorized list", async () => {
		const session = makeSession({
			capabilityGrants: [
				{
					capability: { type: "transaction", scope: [{ contract: TOKEN, function: "m" }] } as Capability,
					grantedAt: 1,
				},
			],
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const { writer } = makeSessionWriter(session)
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async () => [{ status: "ok", result: undefined }] as never,
		}
		const network: INetworkReader = { getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[] }
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
			],
		}
		const dispatcher = makeDispatcher({ network, account, interaction, sessionWriter: writer })

		await expect(
			dispatcher.dispatch(
				"grantPublicAuthwit",
				[
					"0x00000000000000000000000000000000000000000000000000000000000007e2",
					{
						caller: "0x000000000000000000000000000000000000000000000000000000000000000c",
						contract: TOKEN,
						method: "m",
						args: [],
					},
				],
				ctx,
			),
		).rejects.toThrow(/not authorized for this dApp session/)
	})

	// ── regression guards: the scope gate MUST run ──
	// grantPublicAuthwit requires the `transaction` capability (capability-map.ts).
	// Without the map entry these would have passed silently (dead scope gate).

	test("dispatch('grantPublicAuthwit', ...) REJECTS a session with NO transaction capability (F1 — gate must run)", async () => {
		const session = makeSession({
			// Only an accounts grant — the standard connect grant. Must NOT be
			// enough to mint an on-chain authwit.
			capabilityGrants: [
				{
					capability: {
						type: "accounts",
						canGet: true,
						canCreateAuthWit: false,
						accounts: [{ alias: "main", item: "0x0000000000000000000000000000000000000000000000000000000000000acc" }],
					} as Capability,
					grantedAt: 1,
				},
			],
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const { writer } = makeSessionWriter(session)
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async () => [{ status: "ok", result: undefined }] as never,
		}
		const network: INetworkReader = { getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[] }
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
			],
		}
		const dispatcher = makeDispatcher({ network, account, interaction, sessionWriter: writer })

		await expect(
			dispatcher.dispatch(
				"grantPublicAuthwit",
				[
					"0x0000000000000000000000000000000000000000000000000000000000000acc",
					{
						caller: "0x00000000000000000000000000000000000000000000000000000000000a77ac",
						contract: "0x00000000000000000000000000000000000000000000000000000000000070ce",
						method: "transfer_public_to_public",
						args: [
							"0x0000000000000000000000000000000000000000000000000000000000000acc",
							"0x00000000000000000000000000000000000000000000000000000000000a77ac",
							"999",
							"1",
						],
					},
				],
				ctx,
			),
		).rejects.toThrow()
	})

	test("dispatch('grantPublicAuthwit', ...) REJECTS a contract@method outside the granted transaction scope (F1 — scope check runs)", async () => {
		const session = makeSession({
			// Transaction scope permits transfer on 0xtoken ONLY.
			capabilityGrants: [
				{
					capability: {
						type: "transaction",
						scope: [{ contract: TOKEN, function: "transfer_public_to_public" }],
					} as Capability,
					grantedAt: 1,
				},
				{
					capability: {
						type: "accounts",
						canGet: true,
						canCreateAuthWit: false,
						accounts: [{ alias: "main", item: "0x0000000000000000000000000000000000000000000000000000000000000acc" }],
					} as Capability,
					grantedAt: 1,
				},
			],
			accounts: ["aztec:0:0x0000000000000000000000000000000000000000000000000000000000000acc"],
		})
		const { writer } = makeSessionWriter(session)
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async () => [{ status: "ok", result: undefined }] as never,
		}
		const network: INetworkReader = { getNetworksRaw: async () => [{ id: "net1", chainId: 0 }] as INetworkRef[] }
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: "0x0000000000000000000000000000000000000000000000000000000000000acc", name: "main", chainId: 0 },
			],
		}
		const dispatcher = makeDispatcher({ network, account, interaction, sessionWriter: writer })

		// Grant for a DIFFERENT contract — must be scope-rejected.
		await expect(
			dispatcher.dispatch(
				"grantPublicAuthwit",
				[
					"0x0000000000000000000000000000000000000000000000000000000000000acc",
					{
						caller: "0x000000000000000000000000000000000000000000000000000000000000000c",
						contract: OTHER,
						method: "transfer_public_to_public",
						args: [],
					},
				],
				ctx,
			),
		).rejects.toThrow(/[Ss]cope/)
	})
})

describe("dispatcher — the metadata op carries the session's accounts", () => {
	const HELD = wireAddress("0a")
	const ELSEWHERE = wireAddress("0d")
	const CONTRACT = wireAddress("0b")
	const GRANTS = [{ capability: { type: "contracts", contracts: "*", canGetMetadata: true }, grantedAt: 1 }] as GrantedCapabilityRecord[]

	function harness(accounts: string[]) {
		const { writer } = makeSessionWriter(makeSession({ capabilityGrants: GRANTS, accounts }))
		const ops: Operation[] = []
		const execution: IExecutionRunner = {
			executeOperations: async (batch) => {
				ops.push(...batch)
				return [{ status: "ok", result: {} }]
			},
		}
		const dispatcher = makeDispatcher({ execution, sessionWriter: writer })
		return { dispatch: (method: string, args: unknown[]) => dispatcher.dispatch(method, args, ctx), ops }
	}

	test("this chain's session accounts only, as a top-level call and as a batch leg", async () => {
		const h = harness([`aztec:0:${HELD}`, `aztec:1:${ELSEWHERE}`])
		await h.dispatch("getContractMetadata", [CONTRACT])
		await h.dispatch("batch", [[{ name: "getContractMetadata", args: [CONTRACT] }]])
		expect(h.ops.map((op) => (op as AztecGetContractMetadataOperation).sessionAccounts)).toEqual([[HELD], [HELD]])
	})

	test("a session with no account on this chain carries none", async () => {
		const h = harness([`aztec:1:${ELSEWHERE}`])
		await h.dispatch("getContractMetadata", [CONTRACT])
		expect((h.ops[0] as AztecGetContractMetadataOperation).sessionAccounts).toEqual([])
	})
})

describe("projectKnownCapability", () => {
	test("a capability that is an array is not a known type, even carrying one: it passes through untouched", () => {
		const disguised = Object.assign([], { type: "accounts", canGet: true })
		expect(projectKnownCapability(disguised)).toBe(disguised)
	})
})

describe("dispatcher — the schema parse", () => {
	const ACCOUNT = wireAddress("0a")
	const TOKEN = wireAddress("0b")
	const OTHER = wireAddress("0c")
	const GRANTS = [
		{ capability: { type: "accounts", canGet: true, canCreateAuthWit: false }, grantedAt: 1 },
		{ capability: { type: "transaction", scope: "*" }, grantedAt: 1 },
		{ capability: { type: "contracts", contracts: "*", canRegister: true, canGetMetadata: true }, grantedAt: 1 },
	] as GrantedCapabilityRecord[]
	const invalid = (method: string) => `Invalid arguments for wallet method: ${method}`

	function harness(capabilityGrants: GrantedCapabilityRecord[] = GRANTS) {
		const { writer } = makeSessionWriter(makeSession({ capabilityGrants, accounts: [`aztec:0:${ACCOUNT}`] }))
		const sent: Array<{ operations: Array<Record<string, unknown>> }> = []
		const ran: Operation["kind"][] = []
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async (params) => {
				sent.push(params as never)
				return [{ status: "ok", result: "0xtx" }] as never
			},
		}
		const execution: IExecutionRunner = {
			executeOperations: async (ops) => {
				ran.push(...ops.map((op) => op.kind))
				return [{ status: "ok", result: "0xran" }]
			},
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [{ address: ACCOUNT, name: "A", chainId: 0 }],
		}
		const dispatcher = makeDispatcher({ account, execution, interaction, sessionWriter: writer })
		return { dispatch: (method: string, args: unknown[]) => dispatcher.dispatch(method, args, ctx), sent, ran }
	}

	const withoutSelector = () => {
		const { selector: _drop, ...call } = wireCall(TOKEN, "transfer")
		return call
	}
	const malformedSends: Array<[string, unknown[]]> = [
		["calls that are not a list", [{ ...wirePayload([]), calls: "nope" }, { from: ACCOUNT }]],
		["a call without its selector", [wirePayload([withoutSelector()]), { from: ACCOUNT }]],
		[
			"a call to a value that is not an address",
			[wirePayload([{ ...wireCall(TOKEN, "transfer"), to: "SENTINEL" }]), { from: ACCOUNT }],
		],
		["a sender that is not an address", [wirePayload([wireCall(TOKEN, "transfer")]), { from: "SENTINEL" }]],
	]

	test.each(malformedSends)("a granted sendTx with %s is refused before any window", async (_label, args) => {
		const h = harness()
		const refusal = h.dispatch("sendTx", args)
		await expect(refusal).rejects.toBeInstanceOf(InvalidWalletArgumentsError)
		await expect(refusal).rejects.toThrow(invalid("sendTx"))
		expect(h.sent).toHaveLength(0)
	})

	test("the wire-valid sendTx reaches the window with the exact wire strings, not parsed objects", async () => {
		const h = harness()
		const exec = wirePayload([wireCall(TOKEN, "transfer", [5n])])
		await expect(h.dispatch("sendTx", [exec, { from: ACCOUNT }])).resolves.toBe("0xtx")
		expect(h.sent).toHaveLength(1)
		expect(h.sent[0].operations[0].exec).toBe(exec)
		expect((exec.calls as Array<{ to: unknown }>)[0].to).toBe(TOKEN)
	})

	test("a malformed call outside the granted scope is refused by the parse, before the scope check", async () => {
		const scoped = [
			GRANTS[0],
			{ capability: { type: "transaction", scope: [{ contract: TOKEN, function: "transfer" }] }, grantedAt: 1 },
		]
		const outside = { ...wireCall(OTHER, "transfer"), selector: "SENTINEL" }
		await expect(
			harness(scoped as GrantedCapabilityRecord[]).dispatch("sendTx", [wirePayload([outside]), { from: ACCOUNT }]),
		).rejects.toThrow(invalid("sendTx"))
		const wellFormed = wirePayload([wireCall(OTHER, "transfer")])
		await expect(
			harness(scoped as GrantedCapabilityRecord[]).dispatch("sendTx", [wellFormed, { from: ACCOUNT }]),
		).rejects.toBeInstanceOf(ScopeViolationError)
	})

	test("a grantPublicAuthwit under a `*` transaction scope naming a Buffer-shaped contract never reaches the window", async () => {
		const content = { caller: ACCOUNT, contract: TOKEN, method: "transfer_public", args: [] }
		const bufferShaped = { type: "Buffer", data: [...Buffer.from(TOKEN.slice(2), "hex")] }
		const refused = harness()
		await expect(refused.dispatch("grantPublicAuthwit", [ACCOUNT, { ...content, contract: bufferShaped }])).rejects.toThrow(
			InvalidWalletArgumentsError.forMethod("grantPublicAuthwit"),
		)
		expect(refused.sent).toHaveLength(0)
		const canonical = harness()
		await expect(canonical.dispatch("grantPublicAuthwit", [ACCOUNT, content])).resolves.toBe("0xtx")
		expect(canonical.sent).toHaveLength(1)
	})

	test("an account the address schema admits but String() cannot convert is refused by the parse", async () => {
		const h = harness()
		const bufferShaped = JSON.parse(JSON.stringify({ type: "Buffer", data: Array(32).fill(10), toString: "x" }))
		expect(() => String(bufferShaped)).toThrow(TypeError)
		await expect(h.dispatch("registerToken", [bufferShaped, TOKEN])).rejects.toThrow(invalid("registerToken"))
		expect(h.sent).toHaveLength(0)
	})

	test("registerToken naming no token is refused by the parse, and its handler never runs", async () => {
		const h = harness()
		await expect(h.dispatch("registerToken", [ACCOUNT, null])).rejects.toThrow(invalid("registerToken"))
		expect(h.sent).toHaveLength(0)
	})

	test("an authwit intent with a valid inner hash beside a malformed call never reaches the window", async () => {
		const h = harness([
			{ capability: { type: "accounts", canGet: true, canCreateAuthWit: true }, grantedAt: 1 },
			GRANTS[1],
		] as GrantedCapabilityRecord[])
		const innerHash = { consumer: TOKEN, innerHash: onWire(new Fr(0x0cn)) }
		const mixed = { ...innerHash, caller: ACCOUNT, call: withoutSelector() }
		await expect(h.dispatch("createAuthWit", [ACCOUNT, mixed])).rejects.toThrow(invalid("createAuthWit"))
		expect(h.sent).toHaveLength(0)
		await h.dispatch("createAuthWit", [ACCOUNT, innerHash])
		expect(h.sent).toHaveLength(1)
	})

	test("createAuthWit with no args is refused by its arity guard, with the parse's error", async () => {
		await expect(harness([]).dispatch("createAuthWit", [])).rejects.toBeInstanceOf(InvalidWalletArgumentsError)
	})

	test("an ungranted batch with a malformed registerContract leg gets the capability error", async () => {
		const h = harness([])
		await expect(h.dispatch("batch", [[{ name: "registerContract", args: ["SENTINEL"] }]])).rejects.toBeInstanceOf(
			CapabilityNotGrantedError,
		)
		expect(h.ran).toHaveLength(0)
	})

	test("a batch naming registerToken gets the popup-leg message before any leg is parsed", async () => {
		const h = harness()
		const legs = [
			{ name: "getContractMetadata", args: ["SENTINEL"] },
			{ name: "registerToken", args: [ACCOUNT, TOKEN] },
		]
		await expect(h.dispatch("batch", [legs])).rejects.toThrow(
			'Method "registerToken" cannot be used inside batch — it requires a confirmation popup',
		)
		expect(h.ran).toHaveLength(0)
	})

	test("a batch whose second leg is malformed runs the first and refuses at the second", async () => {
		const h = harness()
		const legs = [
			{ name: "getChainInfo", args: [] },
			{ name: "getContractMetadata", args: ["SENTINEL"] },
		]
		await expect(h.dispatch("batch", [legs])).rejects.toThrow(invalid("getContractMetadata"))
		expect(h.ran).toEqual(["aztec_getChainInfo"])
	})

	test("a batched requestCapabilities answers as a top-level one", async () => {
		const h = harness()
		const manifest = withHeader({ capabilities: [] })
		const direct = await h.dispatch("requestCapabilities", [manifest])
		await expect(h.dispatch("batch", [[{ name: "requestCapabilities", args: [manifest] }]])).resolves.toEqual([
			{ name: "requestCapabilities", result: direct },
		])
	})
})

describe("dispatcher — arg guards: order, tolerance, batch-leg validation", () => {
	test("guard rejects BEFORE capability enforcement — arity garbage on an ungranted method", async () => {
		// Order pin: the arity guard runs pre-enforcement, so a missing-args call
		// fails on arguments even when the capability would ALSO be missing.
		const dispatcher = makeDispatcher()
		await expect(dispatcher.dispatch("getContractMetadata", [], ctx)).rejects.toThrow(
			"Invalid arguments for wallet method: getContractMetadata",
		)
	})

	test("unguarded methods keep their exact pre-guard behavior — capability error, never an args error", async () => {
		// simulateTx has NO arity guard: its arguments are parsed only after the
		// capability check. With no grants + garbage args, the observable stays the
		// capability rejection — proving no guard preempts it.
		const dispatcher = makeDispatcher()
		await expect(dispatcher.dispatch("simulateTx", [], ctx)).rejects.toThrow(CapabilityNotGrantedError)
	})

	test("optional trailing args pass the guard — registerSender with 1 arg reaches enforcement", async () => {
		// The rejection is the CAPABILITY one (no data grant) — i.e. the call got PAST
		// the arg guard with the alias omitted, pinning optional-trailing tolerance.
		const dispatcher = makeDispatcher()
		await expect(
			dispatcher.dispatch("registerSender", ["0x000000000000000000000000000000000000000000000000000000000000add2"], ctx),
		).rejects.toThrow(CapabilityNotGrantedError)
	})

	test("extra args beyond the read positions pass the guard (no max arity)", async () => {
		const dispatcher = makeDispatcher()
		await expect(
			dispatcher.dispatch(
				"getContractMetadata",
				["0x000000000000000000000000000000000000000000000000000000000000add2", "spurious", 42],
				ctx,
			),
		).rejects.toThrow(CapabilityNotGrantedError)
	})

	test("batch legs are validated by their OWN method's guard on re-entry", async () => {
		// batch itself is exempt + its legs are well-formed, so dispatch recurses;
		// the inner getContractMetadata leg then fails ITS arg guard.
		const dispatcher = makeDispatcher()
		await expect(dispatcher.dispatch("batch", [[{ name: "getContractMetadata", args: [] }]], ctx)).rejects.toThrow(
			"Invalid arguments for wallet method: getContractMetadata",
		)
	})

	test("an args value that is not an array is refused before any guard reads it", async () => {
		const dispatcher = makeDispatcher()
		for (const method of ["batch", "getContractMetadata", "simulateTx"]) {
			for (const args of [null, undefined, "x", { 0: "y" }]) {
				await expect(dispatcher.dispatch(method, args as never, ctx)).rejects.toThrow(InvalidWalletArgumentsError.forMethod(method))
			}
		}
	})

	test("malformed batch envelopes are rejected by batch's own guard", async () => {
		const dispatcher = makeDispatcher()
		await expect(dispatcher.dispatch("batch", ["not-legs"], ctx)).rejects.toThrow("Invalid arguments for wallet method: batch")
		await expect(dispatcher.dispatch("batch", [[{ name: 42, args: [] }]], ctx)).rejects.toThrow(
			"Invalid arguments for wallet method: batch",
		)
	})

	test("requestCapabilities: a missing manifest asks for nothing; an object manifest needs its header and a list", async () => {
		const dispatcher = makeDispatcher()
		// `[null]` is the JSON encoding of `requestCapabilities(undefined)`: no header to parse.
		await expect(dispatcher.dispatch("requestCapabilities", [], ctx)).resolves.toMatchObject({ granted: [] })
		await expect(dispatcher.dispatch("requestCapabilities", [null], ctx)).resolves.toMatchObject({ granted: [] })
		await expect(dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [] })], ctx)).resolves.toMatchObject({
			granted: [],
		})
		for (const manifest of [
			{ capabilities: [] },
			{ version: "1.0", capabilities: [] },
			withHeader({}),
			withHeader({ capabilities: null }),
			withHeader({ capabilities: {} }),
			withHeader({ capabilities: [null] }),
			withHeader({ capabilities: ["x"] }),
			withHeader({ capabilities: [{ type: 5 }] }),
			[],
			"manifest",
		]) {
			await expect(dispatcher.dispatch("requestCapabilities", [manifest], ctx)).rejects.toThrow(
				new InvalidWalletArgumentsError("Invalid arguments for wallet method: requestCapabilities"),
			)
		}
	})
})

describe("dispatcher session-lookup anchoring", () => {
	test("dispatch() anchors the entry lookup to ctx.profileId (silently revertible without this pin)", async () => {
		const session = makeSession()
		const { writer } = makeSessionWriter(session)
		const seen: Array<[string, string, string | undefined]> = []
		const dispatcher = makeDispatcher({
			sessionWriter: {
				...writer,
				tryGetDappSessionByOriginAndChain: async (origin, chainId, forProfileId) => {
					seen.push([origin, chainId, forProfileId])
					return session
				},
			},
			interaction: { requestCapabilities: async () => ({ granted: [], rejected: [] }) as never },
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader({ capabilities: [] })], ctx).catch(() => {})
		// The third argument is the establishment-stamped profile from ctx — an
		// in-flight dispatch racing a profile switch must resolve its OWN
		// profile's row, never the newly active one.
		expect(seen).toEqual([["https://test.example", "0", "test-profile"]])
	})

	test("a session whose chain has no network gets the typed refusal, never a bare Error", async () => {
		const dispatcher = makeDispatcher({ network: stubNetwork })
		const failure = await dispatcher.dispatch("getChainInfo", [], ctx).then(
			() => null,
			(e: unknown) => e,
		)
		expect(failure).toBeInstanceOf(ChainNotSupportedError)
		expect((failure as ChainNotSupportedError).message).toBe(ChainNotSupportedError.MESSAGE)
	})

	test("resolveNetwork anchors the network read to ctx.profileId (silently revertible without this pin)", async () => {
		const seen: Array<[string, number | undefined]> = []
		const networkReader: INetworkReader = {
			getNetworksRaw: async (profileId, chainId) => {
				seen.push([profileId, chainId])
				return [{ id: "net-0", chainId: 0 } as INetworkRef]
			},
		}
		const dispatcher = makeDispatcher({ network: networkReader })
		await dispatcher.dispatch("getChainInfo", [], ctx).catch(() => {})
		// Anchored, never the active profile: an accountless mutation racing a
		// switch must carry the composing profile's network row so execution
		// fails closed on the ownership check.
		expect(seen).toEqual([
			["test-profile", 0],
			["test-profile", 0],
		])
	})
})

describe("dispatcher.requestCapabilities provisions the dApp chain's default account", () => {
	const manifest = { capabilities: [{ type: "accounts", canGet: true, canCreateAuthWit: false }] }
	const derived = { address: `0x${"aa".repeat(32)}`, name: "Account", chainId: 0 }

	function makeProvisioningDispatcher(account: AccountFake) {
		const seen: unknown[] = []
		const interaction: Partial<IDappInteractionRunner> = {
			requestCapabilities: async (params) => {
				seen.push(params.availableAccounts)
				return { granted: [], selectedAccounts: [] }
			},
		}
		return { dispatcher: makeDispatcher({ account, interaction }), seen }
	}

	test("an empty first read provisions once and the popup lists what the re-read returns", async () => {
		let reads = 0
		let provisions = 0
		const account: AccountFake = {
			getAccounts: async () => (reads++ === 0 ? [] : [derived]),
			provisionDefaultAccount: async () => {
				provisions++
			},
		}
		const { dispatcher, seen } = makeProvisioningDispatcher(account)
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)
		expect(provisions).toBe(1)
		expect(seen).toEqual([[derived]])
	})

	test("a non-empty first read never provisions", async () => {
		let provisions = 0
		const account: AccountFake = {
			getAccounts: async () => [derived],
			provisionDefaultAccount: async () => {
				provisions++
			},
		}
		const { dispatcher, seen } = makeProvisioningDispatcher(account)
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)
		expect(provisions).toBe(0)
		expect(seen).toEqual([[derived]])
	})

	test("a declined provision with an empty re-read reaches the popup as availableAccounts: []", async () => {
		const account: AccountFake = { getAccounts: async () => [], provisionDefaultAccount: declineProvision }
		const { dispatcher, seen } = makeProvisioningDispatcher(account)
		await dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)
		expect(seen).toEqual([[]])
	})

	test("a provisioning failure propagates before any popup opens and persists no rejection", async () => {
		const account: AccountFake = {
			getAccounts: async () => [],
			provisionDefaultAccount: async () => {
				throw new Error("unauthorized")
			},
		}
		const { writer, calls } = makeSessionWriter(makeSession())
		let popups = 0
		const interaction: Partial<IDappInteractionRunner> = {
			requestCapabilities: async () => {
				popups++
				return { granted: [] }
			},
		}
		const dispatcher = makeDispatcher({ account, interaction, sessionWriter: writer })
		await expect(dispatcher.dispatch("requestCapabilities", [withHeader(manifest)], ctx)).rejects.toThrow("unauthorized")
		expect(popups).toBe(0)
		expect(calls.setRejections).toEqual([])
	})
})

// ---------------------------------------------------------------------------
// Accounts widening — a session that already holds accounts is widened, never re-granted
// ---------------------------------------------------------------------------

describe("dispatcher.requestCapabilities — accounts widening", () => {
	const A = `0x${"aa".repeat(32)}`
	const B = `0x${"bb".repeat(32)}`
	const caip = (address: string, chainId = 0) => `aztec:${chainId}:${address}`
	const narrow = { type: "accounts", canGet: true, canCreateAuthWit: false } as Capability
	const wide = { type: "accounts", canGet: true, canCreateAuthWit: true } as Capability
	const requestNarrow = { capabilities: [{ type: "accounts", canGet: true, canCreateAuthWit: false }] }
	const requestWide = { capabilities: [{ type: "accounts", canGet: true, canCreateAuthWit: true }] }

	type Popup = { calls: number; params?: Record<string, unknown> }
	function harness(opts: {
		session: IDappSessionRef
		profile: Array<{ address: string; chainId?: number }>
		answer?: (params: Record<string, unknown>) => CapabilityResult
	}) {
		const popup: Popup = { calls: 0 }
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async (_profileId, chainId) =>
				opts.profile
					.filter((a) => (a.chainId ?? 0) === chainId)
					.map((a) => ({ address: a.address, name: a.address.slice(0, 6), chainId })),
		}
		const { writer } = makeSessionWriter(opts.session)
		const interaction: Partial<IDappInteractionRunner> = {
			requestCapabilities: (async (params: Record<string, unknown>) => {
				popup.calls++
				popup.params = params
				return opts.answer?.(params) ?? { granted: [] }
			}) as never,
		}
		const dispatcher = makeDispatcher({ account, interaction, sessionWriter: writer })
		return { dispatcher, popup, current: () => writer.getDappSession("test-session-id") }
	}
	const approveAll = (params: Record<string, unknown>): CapabilityResult => {
		const available = params.availableAccounts as Array<{ address: string; chainId: number }>
		const delta = params.delta as Record<string, unknown>[]
		return {
			granted: [delta.find((c) => c.type === "accounts") as Record<string, unknown>],
			selectedAccounts: available.map((a) => caip(a.address, a.chainId)),
			accountAliases: Object.fromEntries(available.map((a) => [caip(a.address, a.chainId), `alias-${a.address.slice(2, 4)}`])),
		}
	}
	const held = (grant: Capability, extra: Partial<IDappSessionRef> = {}) =>
		makeSession({
			accounts: [caip(A)],
			accountAliases: { [caip(A)]: "first" },
			capabilityGrants: [{ capability: grant, grantedAt: 1 }],
			...extra,
		})

	test("same shape, every visible account held → no popup", async () => {
		const { dispatcher, popup } = harness({ session: held(narrow), profile: [{ address: A }] })
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestNarrow)], ctx)
		expect(popup.calls).toBe(0)
	})

	test("same shape, one ungranted account → popup carries grantedAccounts + accountsMembershipOnly", async () => {
		const { dispatcher, popup } = harness({ session: held(narrow), profile: [{ address: A }, { address: B }] })
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestNarrow)], ctx)
		expect(popup.calls).toBe(1)
		expect(popup.params?.grantedAccounts).toEqual([A])
		expect(popup.params?.accountsMembershipOnly).toBe(true)
		expect(popup.params?.availableAccounts).toHaveLength(2)
	})

	test("an account on another chain is not ungranted (chain-scoped membership)", async () => {
		const { dispatcher, popup } = harness({ session: held(narrow), profile: [{ address: A }, { address: B, chainId: 7 }] })
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestNarrow)], ctx)
		expect(popup.calls).toBe(0)
	})

	test("membership-only approve adds only the new address, keeps the stored grant record and the held alias", async () => {
		const { dispatcher, current } = harness({ session: held(narrow), profile: [{ address: A }, { address: B }], answer: approveAll })
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestNarrow)], ctx)
		const session = (await current()) as IDappSessionRef & { accountAliases?: Record<string, string> }
		expect(session.accounts).toEqual([caip(A), caip(B)])
		expect(session.accountAliases).toEqual({ [caip(A)]: "first", [caip(B)]: "alias-bb" })
		expect(session.capabilityGrants).toEqual([{ capability: narrow, grantedAt: 1 }])
	})

	test("membership-only approve whose echo drops the rider still keeps the stored flags", async () => {
		const answer = (params: Record<string, unknown>): CapabilityResult => ({
			...approveAll(params),
			granted: [{ type: "accounts", canGet: true, canCreateAuthWit: false }],
		})
		const { dispatcher, current } = harness({ session: held(wide), profile: [{ address: A }, { address: B }], answer })
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestWide)], ctx)
		const session = await current()
		expect(session.capabilityGrants).toEqual([{ capability: wide, grantedAt: 1 }])
		expect(session.accounts).toEqual([caip(A), caip(B)])
	})

	test("decline keeps the grant, its flags and aliases; the rejection is recorded", async () => {
		const { dispatcher, current } = harness({ session: held(wide), profile: [{ address: A }, { address: B }] })
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestWide)], ctx)
		const session = (await current()) as IDappSessionRef & { accountAliases?: Record<string, string> }
		expect(session.capabilityGrants).toEqual([{ capability: wide, grantedAt: 1 }])
		expect(session.accounts).toEqual([caip(A)])
		expect(session.accountAliases).toEqual({ [caip(A)]: "first" })
		expect(session.capabilityRejections?.map((r) => r.capabilityType)).toEqual(["accounts"])
	})

	test("after a declined widening, the same request with nothing left to add does not re-prompt", async () => {
		const session = held(narrow, { capabilityRejections: [{ capabilityType: "accounts", rejectedAt: 1 }] })
		const { dispatcher, popup } = harness({ session, profile: [{ address: A }] })
		const result = (await dispatcher.dispatch("requestCapabilities", [withHeader(requestNarrow)], ctx)) as {
			granted: Array<{ type: string }>
		}
		expect(popup.calls).toBe(0)
		expect(result.granted.map((c) => c.type)).toEqual(["accounts"])
	})

	test("a re-prompt after a decline still locks the held rows", async () => {
		const session = held(narrow, { capabilityRejections: [{ capabilityType: "accounts", rejectedAt: 1 }] })
		const { dispatcher, popup } = harness({ session, profile: [{ address: A }, { address: B }] })
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestNarrow)], ctx)
		expect(popup.calls).toBe(1)
		expect(popup.params?.grantedAccounts).toEqual([A])
		expect(popup.params?.reRequested).toEqual(["accounts"])
	})

	test("field-diff with an ungranted account replaces the flags, adds the address, keeps the held alias", async () => {
		const { dispatcher, popup, current } = harness({
			session: held(narrow),
			profile: [{ address: A }, { address: B }],
			answer: approveAll,
		})
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestWide)], ctx)
		expect(popup.params?.grantedAccounts).toEqual([A])
		expect(popup.params?.accountsMembershipOnly).toBe(false)
		const session = (await current()) as IDappSessionRef & { accountAliases?: Record<string, string> }
		expect(session.capabilityGrants?.map((g) => g.capability)).toEqual([{ type: "accounts", canGet: true, canCreateAuthWit: true }])
		expect(session.accounts).toEqual([caip(A), caip(B)])
		expect(session.accountAliases?.[caip(A)]).toBe("first")
	})

	test("field-diff approving nothing new changes the flags and keeps membership", async () => {
		const answer = (params: Record<string, unknown>): CapabilityResult => ({
			granted: [(params.delta as Record<string, unknown>[])[0]],
			selectedAccounts: [caip(A)],
			accountAliases: { [caip(A)]: "renamed" },
		})
		const { dispatcher, current } = harness({ session: held(narrow), profile: [{ address: A }], answer })
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestWide)], ctx)
		const session = (await current()) as IDappSessionRef & { accountAliases?: Record<string, string> }
		expect(session.capabilityGrants?.map((g) => g.capability)).toEqual([{ type: "accounts", canGet: true, canCreateAuthWit: true }])
		expect(session.accounts).toEqual([caip(A)])
		expect(session.accountAliases).toEqual({ [caip(A)]: "first" })
	})

	test.each([
		["membership-only", requestNarrow],
		["field-diff", requestWide],
	])("the grant revoked between popup and decision (%s) → CapabilityNotGrantedError, nothing written", async (_shape, request) => {
		const session = held(narrow)
		const { writer } = makeSessionWriter(session)
		// The row the service sees at apply time: the grant was revoked while the popup was open.
		let revokedRow = { ...session, capabilityGrants: [] } as IDappSessionRef
		const revokingWriter: IDappSessionWriter = {
			...writer,
			applyCapabilityDecision: async (_id, decision) => {
				revokedRow = applyDecisionTo(revokedRow, decision)
				return revokedRow
			},
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [
				{ address: A, name: "A", chainId: 0 },
				{ address: B, name: "B", chainId: 0 },
			],
		}
		const interaction: Partial<IDappInteractionRunner> = {
			requestCapabilities: (async (params: Record<string, unknown>) => approveAll(params)) as never,
		}
		const dispatcher = makeDispatcher({ account, interaction, sessionWriter: revokingWriter })
		await expect(dispatcher.dispatch("requestCapabilities", [withHeader(request)], ctx)).rejects.toBeInstanceOf(
			CapabilityNotGrantedError,
		)
		const row = revokedRow as IDappSessionRef & { accountAliases?: Record<string, string> }
		expect(row.accounts).toEqual([caip(A)])
		expect(row.accountAliases).toEqual({ [caip(A)]: "first" })
		expect(row.capabilityGrants).toEqual([])
	})

	test("a hostile popup echo cannot add an account the picker never showed, re-spell a held or new one, nor alias anything but the additions", async () => {
		const C = `0x${"cc".repeat(32)}`
		const upper = (s: string) => s.replace(/0x[0-9a-f]+$/i, (hex) => hex.toUpperCase())
		const answer = (params: Record<string, unknown>): CapabilityResult => ({
			...approveAll(params),
			// A held address re-spelled (must not be re-added), a new one re-spelled (must land under
			// the wallet's spelling), one the picker never showed, and a stray alias key.
			selectedAccounts: [upper(caip(A)), upper(caip(B)), caip(C)],
			accountAliases: {
				[upper(caip(A))]: "overwrite",
				[upper(caip(B))]: "alias-bb",
				[caip(C)]: "phantom",
				[caip(`0x${"dd".repeat(32)}`)]: "stray",
			},
		})
		const { dispatcher, current } = harness({ session: held(narrow), profile: [{ address: A }, { address: B }], answer })
		await dispatcher.dispatch("requestCapabilities", [withHeader(requestNarrow)], ctx)
		const session = (await current()) as IDappSessionRef & { accountAliases?: Record<string, string> }
		expect(session.accounts).toEqual([caip(A), caip(B)])
		expect(session.accountAliases).toEqual({ [caip(A)]: "first", [caip(B)]: "alias-bb" })
	})

	test("ungrantedAccounts is chain-blind on case and ignores held addresses", () => {
		expect(ungrantedAccounts([A.toUpperCase(), B], new Set([A]))).toEqual([B])
	})
})

describe("dispatcher.requestCapabilities — a contracts permission that grants nothing", () => {
	const A = `0x${"0a".repeat(32)}`
	const listedTx = { type: "transaction", scope: [{ contract: A, function: "transfer" }] }
	const heldContracts: Capability = { type: "contracts", contracts: [A], canRegister: true }

	function harness(session: IDappSessionRef, answer: (params: CapabilityParams) => CapabilityResult = () => ({ granted: [] })) {
		const { writer, calls } = makeSessionWriter(session)
		const popups: CapabilityParams[] = []
		const interaction: Partial<IDappInteractionRunner> = {
			requestCapabilities: async (params) => {
				popups.push(params)
				return answer(params)
			},
		}
		const dispatcher = makeDispatcher({ interaction, sessionWriter: writer })
		const request = async (capabilities: unknown[]) =>
			(await dispatcher.dispatch("requestCapabilities", [withHeader({ version: "1.0", capabilities })], ctx)) as {
				granted: unknown[]
			}
		return { dispatcher, writer, calls, popups, request }
	}

	test.each([
		["omitted flags", { type: "contracts", contracts: [A] }],
		["both false", { type: "contracts", contracts: "*", canRegister: false, canGetMetadata: false }],
		["one omitted, one false", { type: "contracts", contracts: [A], canGetMetadata: false }],
	])("%s: answered as asked, with no window and no write", async (_shape, cap) => {
		const h = harness(makeSession())
		const answer = await h.request([cap])
		expect(answer.granted).toEqual([cap])
		const { WalletCapabilitiesSchema } = await import("@aztec-labs/aztec.js/wallet")
		expect(WalletCapabilitiesSchema.safeParse(answer).success).toBe(true)
		expect(h.popups).toEqual([])
		expect(h.calls).toEqual({ setRejections: [], setGrants: [] })
	})

	test("beside a meaningful permission: only that one is negotiated and stored, the answer keeps both", async () => {
		const noop = { type: "contracts", contracts: [A] }
		const h = harness(makeSession(), (params) => ({ granted: selectAll(params.delta) }))
		const answer = await h.request([noop, listedTx])
		expect(h.popups.map((p) => p.delta)).toEqual([[listedTx]])
		expect((h.popups[0].manifest as { capabilities: unknown[] }).capabilities).toEqual([listedTx])
		expect(answer.granted).toEqual([noop, listedTx])
		expect((await h.writer.getDappSession("test-session-id")).capabilityGrants?.map((g) => g.capability)).toEqual([listedTx])
	})

	test("a held contracts grant and a stored rejection survive it, alone and beside another approval", async () => {
		const session = makeSession({
			capabilityGrants: [{ capability: heldContracts, grantedAt: 1 }],
			capabilityRejections: [{ capabilityType: "contracts", rejectedAt: 1 }],
		})
		const h = harness(session, (params) => ({ granted: selectAll(params.delta) }))
		const noop = { type: "contracts", contracts: "*" }
		expect((await h.request([noop])).granted).toEqual([heldContracts])
		await h.request([noop, listedTx])
		const row = await h.writer.getDappSession("test-session-id")
		expect(row.capabilityGrants?.map((g) => g.capability)).toEqual([heldContracts, listedTx])
		expect(row.capabilityRejections?.map((r) => r.capabilityType)).toEqual(["contracts"])
	})

	test("neither registering nor reading metadata becomes authorized", async () => {
		const h = harness(makeSession())
		await h.request([{ type: "contracts", contracts: "*" }])
		await expect(h.dispatcher.dispatch("getContractMetadata", [A], ctx)).rejects.toBeInstanceOf(CapabilityNotGrantedError)
		await expect(h.dispatcher.dispatch("registerContract", [{ address: { toString: () => A } }], ctx)).rejects.toBeInstanceOf(
			CapabilityNotGrantedError,
		)
	})

	test("a true flag still opens the window", async () => {
		const h = harness(makeSession())
		const metadata = { type: "contracts", contracts: [A], canGetMetadata: true }
		await h.request([metadata])
		expect(h.popups.map((p) => p.delta)).toEqual([[metadata]])
	})

	test("a malformed flag and a duplicate are refused before negotiation, with the fixed text", async () => {
		const h = harness(makeSession())
		const refusal = "Invalid arguments for wallet method: requestCapabilities"
		await expect(h.request([{ type: "contracts", contracts: [A], canRegister: "no" }])).rejects.toThrow(refusal)
		await expect(
			h.request([
				{ type: "contracts", contracts: [A] },
				{ type: "contracts", contracts: "*" },
			]),
		).rejects.toThrow(refusal)
		expect(h.popups).toEqual([])
		expect(h.calls).toEqual({ setRejections: [], setGrants: [] })
	})
})

describe("dispatcher — a chain the wallet does not serve answers CHAIN_NOT_SUPPORTED on every route", () => {
	const TOKEN = `0x${"07".repeat(32)}`
	const held = (capability: Record<string, unknown>) => ({ capability, grantedAt: 1 }) as unknown as GrantedCapabilityRecord
	const noNetwork: INetworkReader = { getNetworksRaw: async () => [] }

	/** The routes whose handlers read no network of their own. */
	const ROUTES: Array<{ route: string; method: string; args: unknown[]; grants: GrantedCapabilityRecord[]; reaches: string[] }> = [
		{
			route: "isTokenRegistered",
			method: "isTokenRegistered",
			args: [TOKEN],
			grants: [held({ type: "contracts", contracts: [TOKEN], canGetMetadata: true })],
			reaches: ["tokenRegistryReader"],
		},
		{
			route: "requestCapabilities, every type held",
			method: "requestCapabilities",
			args: [withHeader({ capabilities: [{ type: "data", addressBook: true }] })],
			grants: [held({ type: "data", addressBook: true })],
			reaches: [],
		},
		{
			route: "requestCapabilities, a new type",
			method: "requestCapabilities",
			args: [withHeader({ capabilities: [{ type: "data", addressBook: true }] })],
			grants: [],
			reaches: ["window", "applyCapabilityDecision"],
		},
		{
			route: "requestCapabilities, an empty manifest",
			method: "requestCapabilities",
			args: [withHeader({ capabilities: [] })],
			grants: [],
			reaches: [],
		},
		{ route: "getWalletFeatures", method: "getWalletFeatures", args: [], grants: [], reaches: [] },
		{
			route: "getAccounts on an accounts grant with no account",
			method: "getAccounts",
			args: [],
			grants: [held({ type: "accounts", canGet: true, canCreateAuthWit: false, accounts: [] })],
			reaches: [],
		},
		{ route: "an empty batch", method: "batch", args: [[]], grants: [], reaches: [] },
	]

	function harness(networks: INetworkReader, grants: GrantedCapabilityRecord[]) {
		const touched: string[] = []
		const { writer } = makeSessionWriter(makeSession({ capabilityGrants: grants }))
		const counted: IDappSessionWriter = {
			...writer,
			applyCapabilityDecision: async (id, decision) => {
				touched.push("applyCapabilityDecision")
				return writer.applyCapabilityDecision(id, decision)
			},
		}
		const interaction: Partial<IDappInteractionRunner> = {
			requestCapabilities: (async () => {
				touched.push("window")
				return { granted: [{ type: "data", addressBook: true }] }
			}) as never,
		}
		const reader = {
			isTokenRegistered: async () => {
				touched.push("tokenRegistryReader")
				return true
			},
		}
		const dispatcher = makeDispatcher({ network: networks, interaction, sessionWriter: counted, tokenRegistryReader: reader })
		return { dispatcher, touched }
	}

	test.each(ROUTES)("$route: refused before its handler runs", async ({ method, args, grants }) => {
		const { dispatcher, touched } = harness(noNetwork, grants)
		await expect(dispatcher.dispatch(method, args, ctx)).rejects.toBeInstanceOf(ChainNotSupportedError)
		expect(touched).toEqual([])
	})

	test.each(ROUTES)("$route: answered on a served chain", async ({ method, args, grants, reaches }) => {
		const { dispatcher, touched } = harness(servingNetwork, grants)
		await expect(dispatcher.dispatch(method, args, ctx)).resolves.toBeDefined()
		expect(touched).toEqual(reaches)
	})

	test("each batch leg is checked again: a chain that stops being served mid-batch refuses the next leg", async () => {
		let reads = 0
		const flipping: INetworkReader = { getNetworksRaw: async () => (reads++ < 2 ? [{ id: "net-0", chainId: 0 } as INetworkRef] : []) }
		const { dispatcher } = harness(flipping, [])
		const legs = [
			{ name: "getWalletFeatures", args: [] },
			{ name: "getWalletFeatures", args: [] },
		]
		await expect(dispatcher.dispatch("batch", [legs], ctx)).rejects.toBeInstanceOf(ChainNotSupportedError)
		expect(reads).toBe(3)
	})

	test("the capability refusal keeps precedence over the chain check", async () => {
		const { dispatcher, touched } = harness(noNetwork, [])
		await expect(dispatcher.dispatch("isTokenRegistered", [TOKEN], ctx)).rejects.toBeInstanceOf(CapabilityNotGrantedError)
		expect(touched).toEqual([])
	})
})

describe("dispatcher — the request's trace id and its session's end", () => {
	const ACCOUNT = wireAddress("0a")
	const TOKEN = wireAddress("0b")
	const OTHER = wireAddress("0c")
	const ended = new AbortController().signal
	const traced = { ...ctx, walletTraceId: "1a2b3c4d", sessionEnded: ended }
	const GRANTS = [
		{ capability: { type: "accounts", canGet: true, canCreateAuthWit: true }, grantedAt: 1 },
		{ capability: { type: "transaction", scope: "*" }, grantedAt: 1 },
		{ capability: { type: "simulation", transactions: { scope: "*" }, utilities: { scope: "*" } }, grantedAt: 1 },
	] as GrantedCapabilityRecord[]

	function harness(authorizationsWithoutAsking?: { broad: boolean }) {
		const { writer } = makeSessionWriter(
			makeSession({ capabilityGrants: GRANTS, accounts: [`aztec:0:${ACCOUNT}`], authorizationsWithoutAsking } as never),
		)
		const seen: Array<{ via: "window" | "runner"; hooks: IExecutionHooks | undefined }> = []
		const interaction: Partial<IDappInteractionRunner> = {
			execute: async (_params, _token, hooks) => {
				seen.push({ via: "window", hooks })
				return [{ status: "ok", result: "0xtx" }] as never
			},
			requestCapabilities: async (_params, _token, hooks) => {
				seen.push({ via: "window", hooks })
				throw new Error("window closed")
			},
		}
		const execution: IExecutionRunner = {
			executeOperations: async (_ops, _origin, _parent, hooks) => {
				seen.push({ via: "runner", hooks })
				return [{ status: "ok", result: "0xr" }] as OperationResult[]
			},
		}
		const account: AccountFake = {
			provisionDefaultAccount: declineProvision,
			getAccounts: async () => [{ address: ACCOUNT, name: "A", chainId: 0 }],
		}
		const dispatcher = makeDispatcher({ account, execution, interaction, sessionWriter: writer })
		return { dispatcher, seen }
	}

	const onJournalCreated = () => {}
	const enqueued = () => {}
	const top = { onExecutionEnqueued: enqueued, queuedJournalId: "q-1", onJournalCreated }
	const calls: Array<[string, unknown[], "window" | "runner", { broad: boolean } | undefined]> = [
		["sendTx", [wirePayload([]), { from: ACCOUNT }], "window", undefined],
		["grantPublicAuthwit", [ACCOUNT, { caller: OTHER, contract: TOKEN, method: "transfer_public", args: [] }], "window", undefined],
		["registerToken", [ACCOUNT, TOKEN], "window", undefined],
		["createAuthWit", [ACCOUNT, { consumer: TOKEN, innerHash: onWire(new Fr(0x0cn)) }], "window", undefined],
		["createAuthWit", [ACCOUNT, { caller: OTHER, call: wireCall(TOKEN, "transfer") }], "runner", { broad: true }],
		["simulateTx", [wirePayload([]), { from: ACCOUNT }], "runner", undefined],
	]

	test.each(calls)("%s reaches its executor (%s, via %s) carrying ctx.walletTraceId", async (method, args, via, consent) => {
		const h = harness(consent)
		await h.dispatcher.dispatch(method, args, traced, top)
		expect(h.seen).toHaveLength(1)
		expect(h.seen[0].via).toBe(via)
		expect(h.seen[0].hooks?.walletTraceId).toBe("1a2b3c4d")
		// Every window a call opens ends with its session; a call that opens none needs no end.
		expect(h.seen[0].hooks?.sessionEnded).toBe(via === "window" ? ended : undefined)
		// The baton release stays sendTx's; the journal callback goes only where a row is written.
		expect(h.seen[0].hooks?.onExecutionEnqueued).toBe(method === "sendTx" ? enqueued : undefined)
		const writesRow = method === "sendTx" || method === "grantPublicAuthwit"
		expect(h.seen[0].hooks?.onJournalCreated).toBe(writesRow ? onJournalCreated : undefined)
	})

	test("a batch leg carries the parent's id and none of its hooks", async () => {
		const h = harness()
		await h.dispatcher.dispatch("batch", [[{ name: "simulateTx", args: [wirePayload([]), { from: ACCOUNT }] }]], traced, top)
		expect(h.seen).toEqual([{ via: "runner", hooks: { walletTraceId: "1a2b3c4d" } }])
	})

	test.each([
		["on its own", (manifest: unknown) => ["requestCapabilities", [manifest]] as const],
		["as a batch leg", (manifest: unknown) => ["batch", [[{ name: "requestCapabilities", args: [manifest] }]]] as const],
	])("requestCapabilities %s hands its window ctx.sessionEnded", async (_name, call) => {
		const h = harness()
		const [method, args] = call(withHeader({ capabilities: [{ type: "data", addressBook: true }] }))
		await expect(h.dispatcher.dispatch(method, [...args], traced, top)).rejects.toThrow("window closed")
		expect(h.seen).toEqual([{ via: "window", hooks: { sessionEnded: ended } }])
	})
})

describe("dispatcher.requestCapabilities adds to what the app holds", () => {
	const ACCOUNT = wireAddress("01")
	const SECOND = wireAddress("02")
	const A = wireAddress("0a")
	const B = wireAddress("0b")
	const C = wireAddress("0c")
	/** Contracts the app registered with their own secret key. */
	const E1 = wireAddress("1e")
	const E2 = wireAddress("2e")
	const caip = (address: string) => `aztec:0:${address}`

	type Harness = ReturnType<typeof capabilityHarness>
	type Call = readonly [contract: string, fn: string]
	const patterns = (calls: readonly Call[], additionalScopes?: string[]) =>
		calls.map(([contract, fn]) => ({ contract, function: fn, ...(additionalScopes ? { additionalScopes } : {}) }))
	const tx = (calls: readonly Call[], additionalScopes?: string[]) => ({ type: "transaction", scope: patterns(calls, additionalScopes) })
	const simTx = (calls: readonly Call[], additionalScopes?: string[]) => ({
		type: "simulation",
		transactions: { scope: patterns(calls, additionalScopes) },
	})
	const intent = (to: string) => ({ caller: C, call: wireCall(to, "transfer") })

	const connected = (...held: unknown[]) =>
		makeSession({ accounts: [caip(ACCOUNT)], capabilityGrants: held.map((capability) => ({ capability, grantedAt: 1 })) as never })
	const harness = (
		session: IDappSessionRef = connected(),
		answer?: (params: CapabilityParams) => CapabilityResult | Promise<CapabilityResult>,
		accounts: readonly string[] = [ACCOUNT],
	) => capabilityHarness(session, answer, { accounts, keyed: [E1, E2] })

	const payload = (calls: readonly Call[]) => wirePayload(calls.map(([to, fn]) => wireCall(to, fn)))
	const send = (h: Harness, calls: readonly Call[], additionalScopes?: string[]) =>
		h.call("sendTx", [payload(calls), { from: ACCOUNT, ...(additionalScopes ? { additionalScopes } : {}) }])
	const simulate = (h: Harness, calls: readonly Call[], additionalScopes?: string[]) =>
		h.call("simulateTx", [payload(calls), { from: ACCOUNT, ...(additionalScopes ? { additionalScopes } : {}) }])
	const utility = (h: Harness, [to, fn]: Call, scopes: string[]) => h.call("executeUtility", [wireCall(to, fn), { scopes }])

	/** A row holding `held` and one transaction record whose function name pads its grants and
	 *  marks to exactly `bytes`. */
	const paddedTo = (bytes: number, ...held: unknown[]) => {
		const row = (fn: string) => connected(...held, tx([[C, fn]]))
		const empty = row("")
		return row("f".repeat(bytes - grantsBytes(empty.capabilityGrants, empty.capabilityRejections)))
	}

	describe("a later approved request that names less leaves the held right usable", () => {
		test.each<[string, unknown, unknown, (h: Harness) => Promise<unknown>, unknown]>([
			["transaction", tx([[A, "bid"]]), tx([[B, "claim"]]), (h) => send(h, [[A, "bid"]]), "0xsent"],
			[
				"simulation",
				{
					type: "simulation",
					transactions: { scope: patterns([[A, "bid"]]) },
					utilities: { scope: patterns([[A, "balance_of"]]) },
				},
				simTx([[B, "claim"]]),
				async (h) => [await simulate(h, [[A, "bid"]]), await utility(h, [A, "balance_of"], [ACCOUNT])],
				["0xran", "0xran"],
			],
			[
				"contracts",
				{ type: "contracts", contracts: [A], canRegister: true },
				{ type: "contracts", contracts: [B], canRegister: true },
				(h) => h.call("registerContract", [wireInstance(A)]),
				"0xran",
			],
			[
				"accounts flags",
				{ type: "accounts", canGet: true },
				{ type: "accounts", canCreateAuthWit: true },
				(h) => h.call("getAccounts", []),
				[{ alias: "", item: ACCOUNT }],
			],
		])("%s", async (_type, held, later, use, result) => {
			const h = harness()
			await h.request([held])
			await h.request([later])
			expect(h.seen.windows).toBe(2)
			await expect(use(h)).resolves.toEqual(result)
		})
	})

	test("an address approved for metadata in one window is never registered under another window's right to register", async () => {
		const h = harness()
		await h.request([{ type: "contracts", contracts: [A], canRegister: true }])
		await h.request([{ type: "contracts", contracts: [B], canGetMetadata: true }])
		await expect(h.call("registerContract", [wireInstance(B)])).rejects.toBeInstanceOf(ScopeViolationError)
		await expect(h.call("getContractMetadata", [A])).rejects.toBeInstanceOf(ScopeViolationError)
		await expect(h.call("registerContract", [wireInstance(A)])).resolves.toBe("0xran")
		await expect(h.call("getContractMetadata", [B])).resolves.toBe("0xran")
	})

	test("a send whose calls two windows approved apart, each listing one keyed contract, is refused", async () => {
		const h = harness()
		await h.request([tx([[A, "f"]], [E1])])
		await h.request([tx([[B, "g"]], [E2])])
		await expect(
			send(
				h,
				[
					[A, "f"],
					[B, "g"],
				],
				[E1, E2],
			),
		).rejects.toBeInstanceOf(ScopeViolationError)
		await expect(send(h, [[A, "f"]], [E1])).resolves.toBe("0xsent")
		await expect(send(h, [[B, "g"]], [E2])).resolves.toBe("0xsent")
	})

	describe("one pattern approved in two windows, each listing another keyed contract", () => {
		const approvedWith = (keyed: string) => [
			tx([[A, "f"]], [keyed]),
			{
				type: "simulation",
				transactions: { scope: patterns([[A, "f"]], [keyed]) },
				utilities: { scope: patterns([[A, "balance_of"]], [keyed]) },
			},
		]

		test.each<[string, (h: Harness, scopes: string[]) => Promise<unknown>, string]>([
			["a send", (h, scopes) => send(h, [[A, "f"]], scopes), "0xsent"],
			["a simulation", (h, scopes) => simulate(h, [[A, "f"]], scopes), "0xran"],
			["a utility call", (h, scopes) => utility(h, [A, "balance_of"], scopes), "0xran"],
		])("%s using both is refused; using either alone passes", async (_call, use, result) => {
			const h = harness()
			await h.request(approvedWith(E1))
			await h.request(approvedWith(E2))
			expect(h.seen.windows).toBe(2)
			await expect(use(h, [E1, E2])).rejects.toBeInstanceOf(ScopeViolationError)
			await expect(use(h, [E1])).resolves.toBe(result)
			await expect(use(h, [E2])).resolves.toBe(result)
		})
	})

	test("a keyed contract one pattern lists is refused on a call only an any-contract scope admits", async () => {
		const h = harness()
		await h.request([{ type: "transaction", scope: "*" }])
		await h.request([tx([[A, "f"]], [E1])])
		expect(h.seen.windows).toBe(2)
		await expect(send(h, [[C, "h"]], [E1])).rejects.toBeInstanceOf(ScopeViolationError)
		await expect(send(h, [[A, "f"]], [E1])).resolves.toBe("0xsent")
		await expect(send(h, [[C, "h"]])).resolves.toBe("0xsent")
	})

	test("two simulation windows open at once and approved in turn never admit a simulation mixing their calls", async () => {
		const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
		const h = harness(connected(), async (params) => {
			await gates[h.seen.windows - 1].promise
			return { granted: selectAll(params.delta) }
		})
		const first = h.request([simTx([[A, "f"]])])
		const second = h.request([simTx([[B, "g"]])])
		await expect.poll(() => h.seen.windows).toBe(2)
		gates[0].resolve()
		await first
		gates[1].resolve()
		await second
		await expect(
			simulate(h, [
				[A, "f"],
				[B, "g"],
			]),
		).rejects.toBeInstanceOf(ScopeViolationError)
		await expect(simulate(h, [[A, "f"]])).resolves.toBe("0xran")
		await expect(simulate(h, [[B, "g"]])).resolves.toBe("0xran")
	})

	test.each([
		[
			"a flag",
			{ type: "accounts", canGet: true },
			{ type: "accounts", canGet: true, canCreateAuthWit: true },
			{ type: "accounts", canGet: true, canCreateAuthWit: true },
		],
		[
			"the signer list",
			{ type: "accounts", canGet: true, canCreateAuthWit: true, accounts: [{ item: ACCOUNT }] },
			{ type: "accounts", canGet: true, canCreateAuthWit: true, accounts: [{ item: SECOND }] },
			{ type: "accounts", canGet: true, canCreateAuthWit: true, accounts: [{ item: ACCOUNT }, { item: SECOND }] },
		],
	])("a request changing %s beside an account to share opens its window showing the change", async (_change, held, requested, joined) => {
		const h = harness(connected(held), (params) => ({ granted: selectAll(params.delta), selectedAccounts: [caip(SECOND)] }), [
			ACCOUNT,
			SECOND,
		])
		await h.request([requested])
		expect(h.seen.windows).toBe(1)
		expect(h.seen.params?.accountsMembershipOnly).toBe(false)
		expect(h.seen.params?.delta).toEqual([requested])
		expect(await h.stored()).toEqual([joined])
		expect((await h.row()).accounts).toEqual([caip(ACCOUNT), caip(SECOND)])
	})

	test("a window approved after its app was disconnected and connected again writes nothing to the new connection", async () => {
		const before = { ...connected(), id: "connection-before" } as IDappSessionRef
		const after = { ...connected(), id: "connection-after" } as IDappSessionRef
		const rows = new Map([[before.id, before]])
		let live = before.id
		// As the session service: a decision names the row it was made against, and a deleted row
		// takes none.
		const writer: IDappSessionWriter = {
			tryGetDappSessionByOriginAndChain: async () => rows.get(live) as IDappSessionRef,
			applyCapabilityDecision: async (id, decision) => {
				const row = rows.get(id)
				if (!row) throw new Error("Invalid id")
				rows.set(id, applyDecisionTo(row, decision))
				return rows.get(id) as IDappSessionRef
			},
			keyedRegistrationsOf: async () => [],
		}
		const dispatcher = makeDispatcher({
			sessionWriter: writer,
			interaction: {
				requestCapabilities: async (params) => {
					rows.delete(before.id)
					rows.set(after.id, after)
					live = after.id
					return { granted: selectAll(params.delta) }
				},
			},
		})
		const request = withHeader({ capabilities: [tx([[A, "bid"]])] })
		await expect(dispatcher.dispatch("requestCapabilities", [request], ctx)).rejects.toThrow("Invalid id")
		expect([...rows.values()]).toEqual([after])
	})

	test("an answer naming types and content outside the window's rows stores only what the rows asked", async () => {
		const asked = [tx([[A, "f"]]), { type: "data", privateEvents: { contracts: [A] } }]
		const h = harness(connected(), () => ({
			granted: [
				{ type: "transaction", scope: "*" },
				{ type: "data", addressBook: true, privateEvents: true },
				{ type: "contracts", contracts: "*", canRegister: true, canGetMetadata: true },
				{ type: "accounts", canGet: true, canCreateAuthWit: true },
			],
		}))
		await h.request(asked)
		expect(h.decisions[0].additions).toEqual(asked)
		expect(await h.stored()).toEqual([{ type: "data", privateEvents: { contracts: [A] } }, tx([[A, "f"]])])
		await expect(send(h, [[C, "h"]])).rejects.toBeInstanceOf(ScopeViolationError)
		await expect(h.call("registerContract", [wireInstance(C)])).rejects.toBeInstanceOf(CapabilityNotGrantedError)
	})

	test("near the ceiling, a request adding one pattern is refused before any window and writes nothing", async () => {
		const h = harness(paddedTo(GRANTS_CEILING_BYTES - 50))
		const before = await h.row()
		const refusal = h.request([tx([[B, "claim"]])])
		await expect(refusal).rejects.toBeInstanceOf(PermissionsFullError)
		await expect(refusal).rejects.toMatchObject({ code: "PERMISSIONS_FULL" })
		expect(h.seen.windows).toBe(0)
		expect(h.decisions).toEqual([])
		expect(await h.row()).toBe(before)

		const roomy = harness(paddedTo(GRANTS_CEILING_BYTES - 1024))
		await roomy.request([tx([[B, "claim"]])])
		expect(roomy.seen.windows).toBe(1)
		expect(await roomy.stored()).toContainEqual(tx([[B, "claim"]]))
	})

	test("near the ceiling, a type re-asked after a decline is measured without its mark, which Allow clears", async () => {
		const asked = simTx([[B, "claim"]])
		const mark = { capabilityType: "simulation", rejectedAt: 1 }
		const sized = (pad: number) => {
			const session = { ...paddedTo(pad), capabilityRejections: [mark] }
			const joined = joinGrants(session.capabilityGrants ?? [], [asked], Date.now())
			return { session, kept: grantsBytes(joined, []), measured: grantsBytes(joined, [mark]) }
		}
		let pad = GRANTS_CEILING_BYTES - 400
		while (sized(pad + 1).kept <= GRANTS_CEILING_BYTES) pad++
		const { session, kept, measured } = sized(pad)
		expect(kept).toBeLessThanOrEqual(GRANTS_CEILING_BYTES)
		expect(measured).toBeGreaterThan(GRANTS_CEILING_BYTES)

		const h = harness(session, (params) => ({ granted: selectAll(params.delta) }))
		await h.request([asked])
		expect(h.seen.windows).toBe(1)
		expect(await h.stored()).toContainEqual(asked)
		expect((await h.row()).capabilityRejections ?? []).toEqual([])
	})

	test("over the ceiling, a request that only shares an account still opens its window and is stored", async () => {
		const session = paddedTo(GRANTS_CEILING_BYTES + 100, { type: "accounts", canGet: true })
		const h = harness(session, (params) => ({ granted: selectAll(params.delta), selectedAccounts: [caip(SECOND)] }), [ACCOUNT, SECOND])
		await h.request([{ type: "accounts", canGet: true }])
		expect(h.seen.windows).toBe(1)
		expect(h.seen.params?.accountsMembershipOnly).toBe(true)
		const row = await h.row()
		expect(row.accounts).toEqual([caip(ACCOUNT), caip(SECOND)])
		expect(await h.stored()).toEqual(session.capabilityGrants?.map((g) => g.capability))
	})

	test("an empty signer list beside the right to sign is kept: no account signs", async () => {
		const h = harness()
		await h.request([{ type: "accounts", canCreateAuthWit: true, accounts: [] }])
		expect(await h.stored()).toEqual([{ type: "accounts", canCreateAuthWit: true, accounts: [] }])
		await expect(h.call("createAuthWit", [ACCOUNT, intent(A)])).rejects.toThrow(
			"Scope violation: createAuthWit account not permitted by granted accounts scope",
		)
	})

	test("a signer list beside reading accounts never lets its account sign once another window allows signing", async () => {
		const both = makeSession({ accounts: [caip(ACCOUNT), caip(SECOND)] })
		const h = harness(both, undefined, [ACCOUNT, SECOND])
		await h.request([{ type: "accounts", canGet: true, accounts: [{ item: ACCOUNT }] }])
		await h.request([{ type: "accounts", canCreateAuthWit: true, accounts: [{ item: SECOND }] }])
		expect(await h.stored()).toEqual([{ type: "accounts", canGet: true, canCreateAuthWit: true, accounts: [{ item: SECOND }] }])
		await expect(h.call("createAuthWit", [ACCOUNT, intent(A)])).rejects.toThrow(
			"Scope violation: createAuthWit account not permitted by granted accounts scope",
		)
		await expect(h.call("createAuthWit", [SECOND, intent(A)])).resolves.toBe("0xsent")
	})

	describe("the answer, as the SDK's capabilities schema reads it", () => {
		const parses = async (answer: unknown) => {
			const { WalletCapabilitiesSchema } = await import("@aztec-labs/aztec.js/wallet")
			return WalletCapabilitiesSchema.safeParse(answer).success
		}

		test("two transaction records answer as two entries, the one admitting the request first", async () => {
			const h = harness()
			await h.request([tx([[A, "bid"]], [E1])])
			const answer = await h.request([tx([[B, "claim"]])])
			expect(await h.stored()).toEqual([tx([[A, "bid"]], [E1]), tx([[B, "claim"]])])
			expect(answer.granted).toEqual([tx([[B, "claim"]]), tx([[A, "bid"]], [E1])])
			expect(await parses(answer)).toBe(true)
		})

		test("a simulation held in several records answers with the admitting branches joined first, the rest after", async () => {
			const both = {
				type: "simulation",
				transactions: { scope: patterns([[A, "bid"]]) },
				utilities: { scope: patterns([[A, "balance_of"]]) },
			}
			const h = harness()
			await h.request([both])
			await h.request([simTx([[B, "claim"]])])
			const answer = await h.request([both])
			expect(h.seen.windows).toBe(2)
			expect(answer.granted).toEqual([both, simTx([[B, "claim"]])])
			expect(await parses(answer)).toBe(true)
		})
	})
})

describe("the answer from one held simulation record", () => {
	const A = `0x${"0a".repeat(32)}`
	const B = `0x${"0b".repeat(32)}`
	const combined = { type: "simulation", transactions: { scope: [{ contract: A, function: "f" }] }, utilities: { scope: "*" } }
	const transactionsOnly = { type: "simulation", transactions: { scope: [{ contract: A, function: "f" }] } }

	test("one stored record answers as stored, both branches, whichever branch the request names", () => {
		expect(storedGrantAnswer([combined], { type: "simulation", transactions: { scope: [{ contract: A, function: "f" }] } })).toEqual([
			combined,
		])
	})

	test("a branch asked empty is answered by no record that lacks it, so the held records all stay in the answer", () => {
		const utilities = { type: "simulation", utilities: { scope: [{ contract: B, function: "u" }] } }
		const answer = storedGrantAnswer([transactionsOnly, utilities], {
			type: "simulation",
			transactions: { scope: [] },
			utilities: { scope: [] },
		})
		expect(answer).toEqual([{ ...transactionsOnly, ...utilities }])
	})
})

describe("a data request whose private-events list is empty", () => {
	const asked = { type: "data", addressBook: true, privateEvents: { contracts: [] } } as DataCapability

	test("asks for the address book only: the empty list is covered and a selection of it adds nothing", () => {
		expect(dataFieldsCovered([], asked)).toEqual({ addressBook: false, privateEvents: true })
		const plan = computeCapabilityDelta([asked], { id: "s1", accounts: [], capabilityGrants: [] } as never)
		const decision = mergeGrantsAndRejections({ granted: [{ type: "data", privateEvents: true }] } as CapabilityResult, plan)
		expect(decision.additions).toEqual([])
		expect(() => applyCapabilityDecisionTo({ capabilityGrants: [] }, decision, 1)).not.toThrow()
	})

	test("is projected without the list, and joining it into a held address book changes nothing", () => {
		expect(projectKnownCapability(asked)).toEqual({ type: "data", addressBook: true })
		const held = [{ capability: { type: "data", addressBook: true } as DataCapability, grantedAt: 7 }]
		expect(grantsChanged(held, joinGrants(held, [asked], 9))).toBe(false)
	})
})

describe("the writer's rejection marks", () => {
	test("one mark per declined type, however often the decision names it", () => {
		const row = applyCapabilityDecisionTo(
			{ capabilityGrants: [] },
			{ addAccounts: [], aliasPatch: {}, additions: [], approvedTypes: [], rejectedTypes: ["x-a", "x-a", "data", "x-a"] },
			1,
		)
		expect(row.capabilityRejections.map((mark) => mark.capabilityType)).toEqual(["x-a", "data"])
	})
})
