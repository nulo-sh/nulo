/**
 * Composition test: drives the REAL
 * ExecutionService → coordinator → lane graph + the REAL OperationJournalService
 * FSM in-process, with NO Aztec sandbox / offscreen worker / proving / browser.
 * Proves the cancel-mid-prove contract through the real executeTransfer +
 * cancelJob public API.
 *
 * SCOPE (narrow, on purpose): this exercises the REUSED-prepared-tx cancel path.
 * It seeds `estimateReuse` so executeTransfer takes the fast path and SKIPS
 * buildStandard (whose deep chain — node chain-identity, contract resolution,
 * account-contract request-building — would be "a second wallet" to fake). The
 * FRESH-build path is NOT covered here; it's the heavy boundary deferred to the
 * rollout — see implementations-plan/archive/composition-test-rollout/plan.md#fresh-build-deferred.
 *
 * The session cases run the same graph under a ProfileService fake whose
 * `setActive` starts a new session, as a lock, a switch or a re-unlock does:
 * dApp sends park at their slot-key lookup, transfers at the proof gate.
 *
 * FAKE_IPXE_BUNDLE_MARKER — the fakes live in this `*.test.ts`, so they are
 * never in the production bundle (the build's negative bundle-grep looks for this
 * marker in `dist/`; it must be absent).
 */
import { AccountFeePaymentMethodOptions } from "@aztec-labs/entrypoints/account"
import { describe, expect, test, vi } from "vitest"
import { BlockNumber } from "@aztec-labs/foundation/branded-types"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { BlockHash } from "@aztec-labs/stdlib/block"
import { Gas } from "@aztec-labs/stdlib/gas"
import { BlockHeader, GlobalVariables } from "@aztec-labs/stdlib/tx"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import { SimulationError } from "@aztec-labs/stdlib/errors"
import { JobCancelledError, JournaledRejection, SessionEndedError } from "@nulo/extension-messaging/errors"
import { EventHandler } from "@nulo/wallet-core/utils"
import { MockClock } from "@nulo/wallet-core/testing"
import { buildJournalTerminalCardProps, sendOutcome } from "@/utils/journal-state"
import { ConfigStore } from "@/wallet/config"
import { LoggerStore } from "@/wallet/logger"
import { type ExecutionFence, ProfileDeletionState } from "@/wallet/services/profile/profile-deletion-state"
import { TransferType } from "@/wallet/services/transaction/service"
import { DROPPED_RESURRECTION_WINDOW_MS } from "@/wallet/services/transaction/inclusion"
import { OriginType } from "@/wallet/services/transaction/spec"
import {
	InvalidWalletArgumentsError,
	TermsAcceptanceRequiredError,
	TooManyPendingError,
	RegistrationsUsedUpError,
	UnsupportedMethodError,
} from "@nulo/extension-messaging/errors"
import type { OperationRecord } from "@/wallet/services/operation-journal/service"
import { JournalReaper } from "@/wallet/services/operation-journal/reaper"
import { SEND_CHECK_TICK_MS, SendCheck } from "@/wallet/services/operation-journal/send-check"
import { OperationJournalService } from "@/wallet/services/operation-journal/service"
import type { PxeServiceClient } from "@/wallet/services/pxe/client"
import { parseEnvelope } from "@/wallet/storage/sealed-entity-storage"
import { rowKeysForEveryProfile, storedText } from "@/wallet/storage/sealed-entity-storage.testing"
import { makeControllableGate, startExecutionGraph, waitFor } from "../../../../tests/helpers/execution-graph"
import { ServiceCollection } from "@/wallet/base"
import { profileKeysStub } from "../composition-harness"
import type { ExecutionLane } from "./execution-lane"
import { DEFAULT_FEE_MULTIPLIER } from "./fee/fee-strategy"
import { EmbeddedStrategy } from "./fee/embedded-strategy"
import { FeeJuiceStrategy } from "./fee/fee-juice-strategy"
import { FeeJuiceWithClaimStrategy } from "./fee/fee-juice-with-claim-strategy"
import { FpcStrategy } from "./fee/fpc-strategy"
import type { OperationEstimateReuse } from "./operation-estimate-reuse"
import { fingerprintOperation } from "./operation-fingerprint"
import type { OperationPlanner } from "./operation-planner"
import type { PreviewSnapshots } from "./preview-snapshots"
import type { QueuedFeeAnswers } from "./queued-fee-cap"
import type { SendSequencer } from "./send-sequencer"
import { fingerprintFeeSettings, type TransferEstimateReuse, type TransferEstimateReuseEntry } from "./transfer-estimate-reuse"
import { assertSelectorBinding, CALL_BINDING } from "./contract-resolver"
import type { FeeSettings } from "./models"

const MIN_FEES = { feePerDaGas: 1n, feePerL2Gas: 1n }
const ACCOUNT = AztecAddress.fromNumberUnsafe(0x1234)
const TOKEN_CONTRACT = AztecAddress.fromNumberUnsafe(0x7070).toString()
const NETWORK = {
	id: "net1",
	// The node's pair below: (5 ^ 4) >>> 0 === 1.
	chainId: 1,
	l1ChainId: 5,
	primaryEndpointId: "ep1",
	endpoints: [{ id: "ep1", rpcUrl: "http://fake" }],
}

const SPONSOR = { id: "fpc-1", type: 1, isProtocol: true, chainId: NETWORK.chainId, address: "0xsponsor" }

/** A proven tx as `proveAndSend` reads it: its hash, and the expiry part of its kernel outputs. */
function provenTx(hash: string) {
	const anchorBlockHeader = Object.assign(
		BlockHeader.empty({ globalVariables: GlobalVariables.empty({ blockNumber: BlockNumber(5) }) }),
		{
			// The real hash runs poseidon on the bb WASM, which no composition test loads.
			hash: async () => ({ toString: () => `0x${"ab".repeat(32)}` }),
		},
	)
	return {
		getTxHash: () => ({ toString: (): string => hash }),
		data: { constants: { anchorBlockHeader }, expirationTimestamp: 1_750_003_600n, getNonEmptyNullifiers: () => [new Fr(2n)] },
	}
}
const RECORDED_EXPIRY = { timestamp: 1_750_003_600, nullifier: new Fr(2n).toString() }

async function makeHarness() {
	// Per-harness state — no module-level mutable singletons, so the rollout can
	// call makeHarness() in many tests without cross-contamination.
	const stages: string[] = []
	const sendTx = vi.fn(async () => {})
	// proveTx returns a stub TxProvingResult whose `toTx` is spied: the post-prove
	// cancel checkpoint must drop the proof BEFORE `toTx`, so `toTx` proves submission.
	const toTx = vi.fn(async () => provenTx("0xhash"))
	const fakeNode = {
		getCurrentMinFees: async () => MIN_FEES,
		getNodeInfo: async () => ({ l1ChainId: 5, rollupVersion: 4 }),
		sendTx,
	} as unknown as never
	const proveTx = vi.fn(async () => ({ toTx }))
	const fakeIPXE = { proveTx } as unknown as ReturnType<PxeServiceClient["getPXE"]>
	const pickSendEndpoint = vi.fn(async (_network: unknown, _tx: unknown) => ({ rpcUrl: NETWORK.endpoints[0]?.rpcUrl }))
	const fakePxeClient = {
		getPXE: () => fakeIPXE,
		pickSendEndpoint,
		onProvePhase: { add: () => {} },
	} as unknown as PxeServiceClient

	const ctrl = makeControllableGate()
	const legalAssertCurrent = vi.fn(async () => {})
	// One shared ProfileDeletionState so Execution's captureFence + Transaction's
	// addTransaction assert against the SAME epoch map (fence wiring).
	const deletionState = new ProfileDeletionState()
	// Real handler so the facade's profile-switch invalidation is both
	// subscribable by the service and firable by tests.
	const profileChanged = new EventHandler<unknown>()
	// The published session. Every `setActive` starts a new one with a fresh serial, as a lock, a
	// switch or a re-unlock does; `fireChanged` is separate so a checkpoint case can run without
	// the change subscribers.
	let lastSerial = 1
	let live: { profileId: string; serial: number } | undefined = { profileId: "p1", serial: lastSerial }
	const captureExecutionFence = async (): Promise<ExecutionFence> => {
		if (!live) throw new Error("Wallet locked")
		return { profileId: live.profileId, epoch: deletionState.capture(live.profileId), session: live.serial }
	}
	const isFenceLive = (fence: ExecutionFence) =>
		live?.serial === fence.session && live.profileId === fence.profileId && deletionState.isCurrent(fence.profileId, fence.epoch)
	const session = {
		setActive: (profileId: string | undefined) => {
			lastSerial += 1
			live = profileId ? { profileId, serial: lastSerial } : undefined
		},
		fireChanged: () => profileChanged.invoke(live ? { id: live.profileId } : undefined),
	}
	let expiryDeferral: ((profileId: string) => Promise<boolean>) | undefined
	const getNetwork = vi.fn(async () => NETWORK)
	const addTransaction = vi.fn()
	const recordPendingAuthwits = vi.fn(async (..._args: unknown[]) => {})
	// The profiles that hold ACCOUNT; a lookup under any other profile misses.
	const accountOwners = new Set(["p1"])
	const getAccountContract = vi.fn(async (profileId: string) => {
		if (!accountOwners.has(profileId)) throw new Error(`no such account under ${profileId}`)
		return { address: ACCOUNT }
	})
	// `cancel` is part of the real WrappedTask surface — classifyOperationCatch
	// calls task.cancel() on a user-cancel before returning the cancelled result.
	const fakeTask = { complete: vi.fn(), completeIfTracked: vi.fn(), fail: vi.fn(), cancel: vi.fn(), startSubtask: vi.fn() }
	fakeTask.startSubtask.mockReturnValue(fakeTask)

	// REAL journal (FakeBrowserApi-backed) so the actual FSM + transition lock run.
	const { service, journal, api } = await startExecutionGraph(
		{
			profile: {
				getActiveProfile: async () => (live ? { id: live.profileId } : undefined),
				// The journal's create fence checks membership here — the fake must
				// list the profile the flow files under or every create is refused.
				getProfiles: async () => [{ id: "p1" }, { id: "p2" }],
				getDeletionState: () => deletionState,
				captureExecutionFence,
				assertFence: async (fence: ExecutionFence) => {
					if (live?.serial !== fence.session || live.profileId !== fence.profileId) throw new SessionEndedError()
					deletionState.assertCurrent(fence.profileId, fence.epoch)
				},
				isFenceLive,
				peekLiveSerial: () => live?.serial,
				setExpiryDeferral: (predicate: (profileId: string) => Promise<boolean>) => {
					expiryDeferral = predicate
				},
				onActiveProfileChanged: profileChanged,
			},
			network: { getNetwork, getNode: async () => fakeNode, getNodeForUrl: async () => fakeNode },
			account: { getAccountContract },
			transactions: {
				getPendingForAccount: () => [],
				// One mined tx: the account is initialized, so concurrent transfers here share no chain state.
				transactionsOf: async () => [{ chainId: NETWORK.chainId, status: 2, executionResult: 0, calls: [] }],
				addTransaction,
				onTransactionUpdated: { add: () => {} },
			},
			token: { getTokenRaw: async () => ({ contract: TOKEN_CONTRACT }) },
			fpc: {
				onFpcUpdated: { add: () => {} },
				onFpcDeleted: { add: () => {} },
				getFpc: async () => ({ ...SPONSOR }),
				getFpcImpl: async () => ({ infoData: { ...SPONSOR } }),
			},
			authRegistry: { assertWithinCap: async () => {}, recordPendingAuthwits },
			legal: { assertCurrent: legalAssertCurrent },
			task: { startNewTask: () => fakeTask },
			price: { getUsableQuote: async () => undefined },
		},
		ctrl.gate,
		fakePxeClient,
	)
	let journalId = ""
	journal.onOperationAdded.add((rec) => {
		journalId = rec.id
	})
	journal.onOperationUpdated.add((rec) => stages.push(rec.progress.stage))
	/** Parks the first journal write that stores a record matching `match`, until released. */
	const journalKeys = (await rowKeysForEveryProfile()).rowKeys
	const parkJournalWrite = (match: (record: { progress: { stage: string } }) => boolean) => {
		let release: () => void = () => {}
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		let parked = false
		const area = api.storage.local
		const write = area.set.bind(area)
		vi.spyOn(area, "set").mockImplementation(async (entries) => {
			let hit = false
			for (const [key, value] of Object.entries(entries)) {
				const text = key.startsWith("nulo:journal@") ? await storedText(key, value, journalKeys) : undefined
				hit ||= text !== undefined && match(JSON.parse(text))
			}
			if (hit && !parked) {
				parked = true
				await gate
			}
			return write(entries)
		})
		return { isParked: () => parked, release: () => release() }
	}

	// Seed the reuse cache so executeTransfer takes the fast path (skips build).
	const feeSettings: FeeSettings = { paymentMethod: { kind: "fpc", fpcId: SPONSOR.id } }
	const req = {
		networkId: NETWORK.id,
		accountAddress: ACCOUNT.toString(),
		tokenId: 1,
		tokenContract: TOKEN_CONTRACT,
		transferType: TransferType.Public,
		recipientAddress: AztecAddress.fromNumberUnsafe(0x5678).toString(),
		amount: 10n,
		feeSettings,
	}
	const entry: TransferEstimateReuseEntry = {
		networkId: req.networkId,
		initializesAccount: false,
		accountAddress: req.accountAddress,
		tokenId: req.tokenId,
		transferType: req.transferType,
		recipientAddress: req.recipientAddress,
		amount: req.amount,
		feeSettingsHash: fingerprintFeeSettings(feeSettings),
		profileId: "p1",
		chainIdentity: { l1ChainId: 5, rollupVersion: 4 },
		fpcIdentity: SPONSOR,
		builtCap: {
			feePerDaGas: MIN_FEES.feePerDaGas * BigInt(DEFAULT_FEE_MULTIPLIER),
			feePerL2Gas: MIN_FEES.feePerL2Gas * BigInt(DEFAULT_FEE_MULTIPLIER),
		},
		primaryEndpointId: "ep1",
		primaryEndpointUrl: "http://fake",
		pendingHashes: [],
		sequenceEpoch: 0,
		txRequest: {
			txContext: {
				gasSettings: {
					teardownGas: new Gas(1, 1),
					gasLimits: { daGas: 100, l2Gas: 200 },
					teardownGasLimits: { daGas: 10, l2Gas: 20 },
					maxFeesPerGas: { feePerDaGas: 2n, feePerL2Gas: 3n },
				},
			},
		} as never,
		nonce: { toString: () => "0" },
		feePaymentMethod: "EXTERNAL" as never,
		token: { contract: TOKEN_CONTRACT, name: "Tok", symbol: "TOK", decimals: 18 },
		fnName: "transfer_public_to_public",
		args: [],
		builtAt: Date.now(),
	}
	const reuse = (service as unknown as { estimateReuse: TransferEstimateReuse }).estimateReuse
	reuse.stash("estimate-1", entry)

	return {
		service,
		ctrl,
		req,
		estimateId: "estimate-1",
		entry,
		journal,
		stages,
		sendTx,
		toTx,
		pickSendEndpoint,
		getJournalId: () => journalId,
		captureExecutionFence,
		isFenceLive,
		session,
		getNetwork,
		accountOwners,
		getAccountContract,
		proveTx,
		parkJournalWrite,
		api,
		storedJournalRow: async (id: string) => (await api.storage.local.get(`nulo:journal@${id}`))[`nulo:journal@${id}`],
		legalAssertCurrent,
		addTransaction,
		recordPendingAuthwits,
		lane: (service as unknown as { lane: ExecutionLane }).lane,
		expiryDeferral: () => expiryDeferral,
	}
}

type Harness = Awaited<ReturnType<typeof makeHarness>>

describe("ExecutionService composition — cancel-mid-prove (in-process, no sandbox)", () => {
	test("cancel while proving: real journal → cancelled, proof dropped before submit, never sent", async () => {
		const { service, ctrl, req, estimateId, journal, stages, sendTx, toTx, getJournalId } = await makeHarness()

		const p = service
			.executeTransfer(
				req.networkId,
				req.accountAddress,
				req.tokenId,
				req.tokenContract,
				req.transferType,
				req.recipientAddress,
				req.amount,
				req.feeSettings,
				estimateId,
			)
			.catch((e) => e)

		// Wait until the real journal recorded `proving` and the coordinator parked on the gate.
		await waitFor(() => ctrl.entered && stages.includes("proving"))

		// Cancel while held at prove, then release so prove finishes → post-prove checkpoint fires.
		await service.cancelJob(getJournalId())
		ctrl.release()
		await p

		// Real FSM: the op is terminally `cancelled`, and NEVER advanced past prove.
		const final = await journal.getOperation(getJournalId())
		expect(final?.progress.stage).toBe("cancelled")
		expect(stages).not.toContain("submitting")
		expect(stages).not.toContain("succeeded")
		// Proof artifact dropped at the post-PROVE checkpoint — never converted to a tx, never sent.
		expect(toTx).not.toHaveBeenCalled()
		expect(sendTx).not.toHaveBeenCalled()
	})
})

// The cancel-during-QUEUED-WAIT race through the real
// graph. A queued dapp-send job parked on the held execution slot, cancelled
// mid-wait, must end terminally `cancelled` WITHOUT ever advancing to
// simulating/proving/submitting — and must not wedge the slot for the next job.
//
// The slot holder is acquired directly via `lane.acquireSlot`, which takes the same
// (profile, chain) slot every live send holds while simulating or proving.
describe("ExecutionService composition — cancel during queued-wait (in-process)", () => {
	test("cancel a queued dapp-send waiting on the held slot → cancelled, never advances, slot not wedged", async () => {
		const { service, journal, captureExecutionFence } = await makeHarness()
		const fence = await captureExecutionFence()
		// executeOperations takes the dapp LocalTxOrigin object; the journal record's
		// `origin` is the OperationOrigin string enum ("dapp"). Different types.
		const origin = { type: OriginType.DAPP, name: "test-dapp" } as never
		const lane = (service as unknown as { lane: ExecutionLane }).lane
		// `activeControllers` is private — observe it to know job2 has pre-registered
		// its controller (acquireSlot:230) and is parked on the mutex (acquireSlot:246).
		const controllers = (lane as unknown as { activeControllers: Map<string, unknown> }).activeControllers

		// Pre-allocate a QUEUED dapp_execute record (what wallet-message.ts allocates on
		// message arrival, before the silent/popup path claims it). queued is gated on
		// kind=dapp_execute + origin="dapp" + non-empty sessionId (NewOperationInputSchema).
		const queued = await journal.createOperation({
			kind: "dapp_execute",
			origin: "dapp",
			profileId: "p1",
			sessionId: "sess-1",
			initialStage: { stage: "queued" },
		})
		const queuedId = queued.id
		const queuedStages: string[] = []
		journal.onOperationUpdated.add((rec) => {
			if (rec.id === queuedId) queuedStages.push(rec.progress.stage)
		})

		// Occupy the (p1, net1) execution slot directly — same primitive a live
		// dapp-send holds while in flight. Job 2 must wait behind this.
		const held = await lane.acquireSlot(NETWORK.id, undefined, fence)

		// Job 2 (dapp-send) with the queued record → acquireSlot pre-registers its
		// controller under queuedId, then WAITS on the held slot. The minimal op
		// only needs networkId (for the slot) + truthy feeSettings (standard-path
		// guard); the cancel fires while parked at acquireSlot, long before the
		// opts.from / payload validation downstream.
		const aztecSendOp = {
			kind: "aztec_sendTx",
			networkId: NETWORK.id,
			accountAddress: ACCOUNT.toString(),
			feeSettings: { paymentMethod: { kind: "fpc" } },
		} as never
		// executeOperations catches JobCancelledSentinel internally (classifyOperationCatch)
		// and RETURNS a results array — it never throws here, so no .catch is needed.
		const p2 = service.executeOperations([aztecSendOp], origin, undefined, { queuedJournalId: queuedId }, undefined, fence)

		// Wait until job2 has pre-registered its controller and is parked on the slot.
		await waitFor(() => controllers.has(queuedId))

		// Cancel job2 while it waits: cancelJob transitions the queued record FIRST
		// (queued→cancelled via the journal transition lock), then aborts the
		// pre-registered controller → job2's acquire-wait aborts (JobCancelledSentinel).
		await service.cancelJob(queuedId)
		const r2 = await p2

		// The queued record is terminally cancelled and NEVER advanced past the wait.
		const finalQ = await journal.getOperation(queuedId)
		expect(finalQ?.progress.stage).toBe("cancelled")
		expect(queuedStages).not.toContain("simulating")
		expect(queuedStages).not.toContain("proving")
		expect(queuedStages).not.toContain("submitting")
		// Job 2 surfaced as a user-cancel (NOT a downstream fail) at the result layer.
		expect(r2[0]?.status).toBe("cancelled")

		// The slot is NOT wedged: after releasing the holder, a fresh acquire grants
		// promptly (would hang past the test timeout if job2's abort corrupted the FIFO).
		held.release()
		const held2 = await lane.acquireSlot(NETWORK.id, undefined, fence)
		held2.release()
	}, 15_000)

	// (Forwarding-seam PIN) executeOperations must thread `hooks` (incl.
	// originKey) all the way to DappSendExecutor.executeSendTransaction for the
	// send_transaction kind — otherwise grants collapse into the __no_origin__
	// slot bucket. The DappSendExecutor unit test injects hooks directly, so it
	// can't catch a dropped forward at either ExecutionService hop.
	test("send_transaction forwards hooks.originKey through executeOperations → executeSendTransaction → DappSendExecutor", async () => {
		const { service, captureExecutionFence } = await makeHarness()
		const dse = (service as unknown as { dappSendExecutor: { executeSendTransaction: (...a: unknown[]) => Promise<string> } })
			.dappSendExecutor
		const spy = vi.spyOn(dse, "executeSendTransaction").mockResolvedValue("0xhash")

		const sendTxOp = {
			kind: "send_transaction",
			networkId: NETWORK.id,
			accountAddress: ACCOUNT.toString(),
			feeSettings: { paymentMethod: { kind: "fj" } },
			actions: [{ kind: "call", contract: "0xc", method: "m", args: [] }],
		} as never
		const origin = { type: OriginType.DAPP, name: "dapp" } as never
		await service.executeOperations(
			[sendTxOp],
			origin,
			undefined,
			{ originKey: "https://dapp.example" } as never,
			undefined,
			await captureExecutionFence(),
		)

		// 5th positional arg of DappSendExecutor.executeSendTransaction is `hooks`.
		const hooks = spy.mock.calls[0]?.[4] as { originKey?: string } | undefined
		expect(hooks?.originKey).toBe("https://dapp.example")
	}, 15_000)
})

const DAPP_ORIGIN = { type: OriginType.DAPP, name: "dapp" } as never
const dappSend = () =>
	({
		kind: "aztec_sendTx",
		networkId: NETWORK.id,
		accountAddress: ACCOUNT.toString(),
		feeSettings: { paymentMethod: { kind: "fpc" } },
	}) as never
const transfer = (h: Harness, estimateId: string | undefined = h.estimateId) =>
	h.service
		.executeTransfer(
			h.req.networkId,
			h.req.accountAddress,
			h.req.tokenId,
			h.req.tokenContract,
			h.req.transferType,
			h.req.recipientAddress,
			h.req.amount,
			h.req.feeSettings,
			estimateId,
		)
		.catch((error: unknown) => error)

/** Parks the next `getNetwork`: the slot-key lookup a dApp send awaits before its claim. */
function parkNextNetworkLookup(h: Harness) {
	let release: () => void = () => {}
	const gate = new Promise<void>((resolve) => {
		release = resolve
	})
	let entered = false
	h.getNetwork.mockImplementationOnce(async () => {
		entered = true
		await gate
		return NETWORK
	})
	return { isEntered: () => entered, release: () => release() }
}

const recorded = (h: Harness, error: unknown) => new JournaledRejection(error, h.getJournalId())

async function expectEndedUnder(h: Harness, journalId: string, profileId: string) {
	const record = await h.journal.getOperation(journalId)
	expect(record?.progress.stage).toBe("failed")
	expect(record?.error?.kind).toBe("session_ended")
	expect(record?.profileId).toBe(profileId)
	// Written after the session ended, under the keys the worker keeps across it.
	expect(parseEnvelope(JSON.parse(String(await h.storedJournalRow(journalId))))?.profileId).toBe(profileId)
}

describe("ExecutionService composition — the endpoint a send goes out through", () => {
	test("the network's own endpoint the offscreen picked is the one dialed and recorded", async () => {
		const h = await makeHarness()
		const run = transfer(h)
		await waitFor(() => h.ctrl.entered)
		h.ctrl.release()
		expect(await run).toBe("0xhash")
		expect(h.pickSendEndpoint).toHaveBeenCalledOnce()
		expect(h.sendTx).toHaveBeenCalledOnce()
		expect(h.addTransaction).toHaveBeenCalledWith(expect.objectContaining({ hash: "0xhash", submittedEndpointUrl: "http://fake" }))
	}, 15_000)

	test("a pick naming an endpoint the network does not list is refused: nothing is committed, sent or recorded", async () => {
		const h = await makeHarness()
		h.pickSendEndpoint.mockResolvedValueOnce({ rpcUrl: "https://elsewhere.example" })
		const run = transfer(h)
		await waitFor(() => h.ctrl.entered)
		h.ctrl.release()
		const refused = await run
		expect(refused).toBeInstanceOf(JournaledRejection)
		expect(h.sendTx).not.toHaveBeenCalled()
		expect(h.addTransaction).not.toHaveBeenCalled()
		expect((await h.journal.getOperation(h.getJournalId()))?.progress).toEqual({ stage: "failed", from: "proving" })
	}, 15_000)

	test.each([
		{ label: "the build's endpoint, removed while it proved: refused", picks: "http://fake", sent: false },
		{ label: "control: the endpoint added while it proved: dialed and recorded", picks: "http://added", sent: true },
	])(
		"the pick is asked over the network's live row; a pick of $label",
		async ({ picks, sent }) => {
			const h = await makeHarness()
			const run = transfer(h)
			await waitFor(() => h.ctrl.entered)
			const live = { ...NETWORK, primaryEndpointId: "ep2", endpoints: [{ id: "ep2", rpcUrl: "http://added" }] }
			h.getNetwork.mockResolvedValue(live)
			h.pickSendEndpoint.mockResolvedValueOnce({ rpcUrl: picks })
			h.ctrl.release()
			const outcome = await run
			expect(h.pickSendEndpoint.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ endpoints: live.endpoints }))
			if (sent) {
				expect(outcome).toBe("0xhash")
				expect(h.addTransaction).toHaveBeenCalledWith(expect.objectContaining({ submittedEndpointUrl: "http://added" }))
			} else {
				expect(outcome).toBeInstanceOf(JournaledRejection)
				expect(h.sendTx).not.toHaveBeenCalled()
				expect(h.addTransaction).not.toHaveBeenCalled()
			}
		},
		15_000,
	)

	test.each([
		{ label: "removes the picked endpoint: refused before anything is committed", after: "removed", sent: false },
		{ label: "moves the network to another chain: refused before anything is committed", after: "rechained", sent: false },
		{ label: "keeps the picked endpoint (control): dialed and recorded", after: "kept", sent: true },
	] as const)(
		"a row edit landing while the pick waits that $label",
		async ({ after, sent }) => {
			const h = await makeHarness()
			const rows = {
				removed: { ...NETWORK, primaryEndpointId: "ep2", endpoints: [{ id: "ep2", rpcUrl: "http://added" }] },
				rechained: { ...NETWORK, chainId: NETWORK.chainId + 1 },
				kept: { ...NETWORK, endpoints: [...NETWORK.endpoints, { id: "ep2", rpcUrl: "http://added" }] },
			}
			h.pickSendEndpoint.mockImplementationOnce(async () => {
				h.getNetwork.mockResolvedValue(rows[after])
				return { rpcUrl: "http://fake" }
			})
			const run = transfer(h)
			await waitFor(() => h.ctrl.entered)
			h.ctrl.release()
			const outcome = await run
			if (sent) {
				expect(outcome).toBe("0xhash")
				expect(h.addTransaction).toHaveBeenCalledWith(expect.objectContaining({ submittedEndpointUrl: "http://fake" }))
				return
			}
			expect(outcome).toBeInstanceOf(JournaledRejection)
			expect(h.sendTx).not.toHaveBeenCalled()
			expect(h.addTransaction).not.toHaveBeenCalled()
			expect((await h.journal.getOperation(h.getJournalId()))?.progress).toEqual({ stage: "failed", from: "proving" })
		},
		15_000,
	)

	test("a network moved to another chain while the send proved is refused before the pick", async () => {
		const h = await makeHarness()
		const run = transfer(h)
		await waitFor(() => h.ctrl.entered)
		h.getNetwork.mockResolvedValue({ ...NETWORK, chainId: NETWORK.chainId + 1 })
		h.ctrl.release()
		expect(await run).toBeInstanceOf(JournaledRejection)
		expect(h.pickSendEndpoint).not.toHaveBeenCalled()
		expect(h.sendTx).not.toHaveBeenCalled()
	}, 15_000)
})

describe("ExecutionService composition — work runs only while the session that authorized it lives", () => {
	test.each([
		{ label: "a switch to another profile", next: "p2" },
		{ label: "a lock", next: undefined },
	])(
		"a dApp send parked at its slot-key lookup, then $label: refused, failed/session_ended under p1, never proved",
		async ({ next }) => {
			const h = await makeHarness()
			const fence = await h.captureExecutionFence()
			const lookup = parkNextNetworkLookup(h)
			const run = h.service.executeOperations([dappSend()], DAPP_ORIGIN, undefined, undefined, undefined, fence)
			await waitFor(lookup.isEntered)
			h.session.setActive(next)
			lookup.release()

			expect(await run).toEqual([expect.objectContaining({ status: "failed", code: "SESSION_ENDED" })])
			await expectEndedUnder(h, h.getJournalId(), "p1")
			expect(h.proveTx).not.toHaveBeenCalled()
		},
		15_000,
	)

	test.each([
		{ label: "a switch to another profile", next: "p2" },
		{ label: "a lock", next: undefined },
		{ label: "a re-unlock of the same profile", next: "p1" },
	])(
		"a transfer parked at prove, then $label: proved but never sent, failed/session_ended under p1",
		async ({ next }) => {
			const h = await makeHarness()
			const run = transfer(h)
			await waitFor(() => h.ctrl.entered && h.stages.includes("proving"))
			h.session.setActive(next)
			h.ctrl.release()

			expect(await run).toStrictEqual(recorded(h, expect.any(SessionEndedError)))
			expect(h.proveTx).toHaveBeenCalledTimes(1)
			expect(h.toTx).not.toHaveBeenCalled()
			expect(h.sendTx).not.toHaveBeenCalled()
			await expectEndedUnder(h, h.getJournalId(), "p1")
		},
		15_000,
	)

	test("a transfer parked at prove while the next profile holds the same address: the fence stops it, not a lookup miss", async () => {
		const h = await makeHarness()
		h.accountOwners.add("p2")
		const run = transfer(h)
		await waitFor(() => h.ctrl.entered && h.stages.includes("proving"))
		h.session.setActive("p2")
		h.ctrl.release()

		expect(await run).toStrictEqual(recorded(h, expect.any(SessionEndedError)))
		expect(h.sendTx).not.toHaveBeenCalled()
		expect(h.getAccountContract.mock.calls.map(([profileId]) => profileId)).toEqual(["p1"])
		await expectEndedUnder(h, h.getJournalId(), "p1")
	}, 15_000)

	test("a transfer parked inside its account lookup, then a re-unlock of the same profile: refused before proving", async () => {
		const h = await makeHarness()
		let release: () => void = () => {}
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		let entered = false
		h.getAccountContract.mockImplementationOnce(async () => {
			entered = true
			await gate
			return { address: ACCOUNT }
		})
		const run = transfer(h)
		await waitFor(() => entered)
		h.session.setActive("p1")
		release()

		expect(await run).toStrictEqual(recorded(h, expect.any(SessionEndedError)))
		expect(h.proveTx).not.toHaveBeenCalled()
		await expectEndedUnder(h, h.getJournalId(), "p1")
	}, 15_000)

	test("a UI send with no fence captures one at entry, and a switch while it waits refuses it the same way", async () => {
		const h = await makeHarness()
		const lookup = parkNextNetworkLookup(h)
		const uiSend = {
			kind: "send_transaction",
			networkId: NETWORK.id,
			accountAddress: ACCOUNT.toString(),
			feeSettings: { paymentMethod: { kind: "fj" } },
			actions: [],
		} as never
		const run = h.service.executeSendTransaction(uiSend, { type: OriginType.UI }).catch((error: unknown) => error)
		await waitFor(lookup.isEntered)
		h.session.setActive("p2")
		lookup.release()

		expect(await run).toBeInstanceOf(SessionEndedError)
		await expectEndedUnder(h, h.getJournalId(), "p1")
		expect(h.proveTx).not.toHaveBeenCalled()
	}, 15_000)

	test("an operation estimate stashed under p1 and confirmed under p2 is refused before any build", async () => {
		const h = await makeHarness()
		const feeSettings = { paymentMethod: { kind: "fj" } } as unknown as FeeSettings
		const op = {
			kind: "aztec_sendTx",
			networkId: NETWORK.id,
			accountAddress: ACCOUNT.toString(),
			feeSettings,
			exec: { calls: [] },
			opts: { from: ACCOUNT },
		}
		const internals = h.service as unknown as {
			planner: OperationPlanner
			operationEstimateReuse: OperationEstimateReuse
			previewSnapshots: PreviewSnapshots
		}
		const { actions, feeOptions } = await internals.planner.processAztecJsPayload(op.exec as never, op.opts as never)
		const fingerprint = fingerprintOperation({
			networkId: op.networkId,
			accountAddress: op.accountAddress,
			executionMode: "standard",
			from: ACCOUNT.toString(),
			actions,
			fee: feeOptions,
			feeSettings,
		})
		internals.operationEstimateReuse.stash("est-op", { fingerprint, profileId: "p1", builtAt: Date.now() } as never)
		internals.previewSnapshots.stash("est-op", { interactionId: "i-1", index: 0, fingerprint, discoveredHashes: [] })

		h.session.setActive("p2")
		const approval = { interactionId: "i-1", index: 0, estimateId: "est-op", previewId: "est-op" }
		const fence = await h.captureExecutionFence()
		const results = await h.service.executeOperations([op as never], DAPP_ORIGIN, undefined, undefined, [approval], fence)

		expect(results).toEqual([expect.objectContaining({ status: "failed", code: "SESSION_ENDED" })])
		expect(h.getAccountContract).not.toHaveBeenCalled()
		expect(h.proveTx).not.toHaveBeenCalled()
		await expectEndedUnder(h, h.getJournalId(), "p2")
	}, 15_000)

	test("a transfer estimate stashed under p1 and confirmed under p2 is refused before any build", async () => {
		const h = await makeHarness()
		h.session.setActive("p2")

		expect(await transfer(h)).toStrictEqual(recorded(h, expect.any(SessionEndedError)))
		expect(h.getAccountContract).not.toHaveBeenCalled()
		expect(h.proveTx).not.toHaveBeenCalled()
		await expectEndedUnder(h, h.getJournalId(), "p2")
	}, 15_000)

	test("a transfer confirmed while locked is refused before any record, and names none", async () => {
		const h = await makeHarness()
		h.session.setActive(undefined)

		const refused = await transfer(h)
		expect(refused).toBeInstanceOf(Error)
		expect(refused).not.toBeInstanceOf(JournaledRejection)
		expect(h.getJournalId()).toBe("")
	}, 15_000)

	test("a silent send whose record is already pending is failed at the slot, not stranded, and holds nothing", async () => {
		const h = await makeHarness()
		const fence = await h.captureExecutionFence()
		const queued = await h.journal.createOperation({
			kind: "dapp_execute",
			origin: "dapp",
			profileId: "p1",
			sessionId: "sess-1",
			initialStage: { stage: "queued" },
		})
		await h.journal.transitionOperation(queued.id, { stage: "pending" })
		h.session.setActive(undefined)
		h.getNetwork.mockClear()

		const results = await h.service.executeOperations(
			[dappSend()],
			DAPP_ORIGIN,
			undefined,
			{ queuedJournalId: queued.id },
			undefined,
			fence,
		)

		expect(results).toEqual([expect.objectContaining({ status: "failed", code: "SESSION_ENDED" })])
		await expectEndedUnder(h, queued.id, "p1")
		expect(h.getNetwork).not.toHaveBeenCalled()
		expect(h.proveTx).not.toHaveBeenCalled()
		h.session.setActive("p1")
		const granted = await Promise.race([
			h.lane.acquireSlot(NETWORK.id, undefined, await h.captureExecutionFence()),
			new Promise<null>((resolve) => setTimeout(() => resolve(null), 1_000)),
		])
		expect(granted).not.toBeNull()
		granted?.release()
	}, 15_000)

	test("a cancel holding the journal lock when the send reaches `submitting` commits first; the send stops at its cancel check", async () => {
		const h = await makeHarness()
		const cancelWrite = h.parkJournalWrite((record) => record.progress.stage === "cancelled")
		const transitions = vi.spyOn(h.journal, "transitionOperation")
		h.toTx.mockImplementationOnce(async () => {
			void h.service.cancelJob(h.getJournalId())
			await waitFor(cancelWrite.isParked)
			return provenTx("0xhash")
		})
		const run = transfer(h)
		await waitFor(() => h.ctrl.entered)
		h.ctrl.release()
		// The `submitting` transition is queued behind the parked cancel on the transition lock.
		await waitFor(() => transitions.mock.calls.some(([, progress]) => progress.stage === "submitting"))
		cancelWrite.release()

		expect(await run).toBeInstanceOf(JobCancelledError)
		expect((await h.journal.getOperation(h.getJournalId()))?.progress.stage).toBe("cancelled")
		expect(h.stages).not.toContain("submitting")
		expect(h.proveTx).toHaveBeenCalledTimes(1)
		expect(h.sendTx).not.toHaveBeenCalled()
	}, 15_000)

	test("a cancel holding the journal lock when the send reaches `proving` commits first; the send stops before its proof", async () => {
		const h = await makeHarness()
		const cancelWrite = h.parkJournalWrite((record) => record.progress.stage === "cancelled")
		const transitions = vi.spyOn(h.journal, "transitionOperation")
		// The account lookup runs after `simulating` is written, before the send's `proving` mark.
		h.getAccountContract.mockImplementationOnce(async () => {
			void h.service.cancelJob(h.getJournalId())
			await waitFor(cancelWrite.isParked)
			return { address: ACCOUNT }
		})
		let ended: unknown
		const run = transfer(h).then((outcome) => {
			ended = outcome
		})
		// The `proving` transition is queued behind the parked cancel on the transition lock.
		await waitFor(() => transitions.mock.calls.some(([, progress]) => progress.stage === "proving"))
		cancelWrite.release()
		await waitFor(() => ended !== undefined || h.ctrl.entered)
		const proofStarted = h.ctrl.entered
		h.ctrl.release()
		await run

		expect(proofStarted).toBe(false)
		expect(ended).toBeInstanceOf(JobCancelledError)
		expect((await h.journal.getOperation(h.getJournalId()))?.progress.stage).toBe("cancelled")
		expect(h.proveTx).not.toHaveBeenCalled()
	}, 15_000)

	test("a session that ends while `node.sendTx` is pending does not undo the send: the record succeeds", async () => {
		const h = await makeHarness()
		let finishSend: () => void = () => {}
		h.sendTx.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finishSend = resolve
				}),
		)
		const run = transfer(h)
		await waitFor(() => h.ctrl.entered)
		h.ctrl.release()
		await waitFor(() => h.sendTx.mock.calls.length === 1)
		h.session.setActive(undefined)
		finishSend()

		expect(await run).toBe("0xhash")
		expect((await h.journal.getOperation(h.getJournalId()))?.progress.stage).toBe("succeeded")
		expect(h.proveTx).toHaveBeenCalledTimes(1)
	}, 15_000)
})

const stageOf = async (h: Harness, journalId: string) => (await h.journal.getOperation(journalId))?.progress.stage

describe("ExecutionService composition — a session change sweeps the work of the session that ended", () => {
	test.each([
		{ label: "A switch to another profile", next: "p2" },
		{ label: "A lock", next: undefined },
	])(
		"$label cancels a transfer parked at prove before the proof returns; it is never sent",
		async ({ next }) => {
			const h = await makeHarness()
			const run = transfer(h)
			await waitFor(() => h.ctrl.entered && h.stages.includes("proving"))
			h.session.setActive(next)
			h.session.fireChanged()
			await waitFor(() => h.stages.includes("cancelled"))

			h.ctrl.release()
			expect(await run).toBeInstanceOf(JobCancelledError)
			expect(await stageOf(h, h.getJournalId())).toBe("cancelled")
			expect(h.toTx).not.toHaveBeenCalled()
			expect(h.sendTx).not.toHaveBeenCalled()
		},
		15_000,
	)

	test("a record at `submitting` is left alone: the send completes and the record succeeds", async () => {
		const h = await makeHarness()
		let finishSend: () => void = () => {}
		h.sendTx.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finishSend = resolve
				}),
		)
		const sweep = vi.spyOn(h.lane, "abandonDeadSessions")
		const run = transfer(h)
		await waitFor(() => h.ctrl.entered)
		h.ctrl.release()
		await waitFor(() => h.sendTx.mock.calls.length === 1)
		h.session.setActive(undefined)
		h.session.fireChanged()
		await sweep.mock.results[0]?.value
		expect(await stageOf(h, h.getJournalId())).toBe("submitting")
		finishSend()

		expect(await run).toBe("0xhash")
		expect(await stageOf(h, h.getJournalId())).toBe("succeeded")
	}, 15_000)

	test("a sweep started by a lock spares a job registered by a session that opens before the sweep reaches it", async () => {
		const h = await makeHarness()
		const nextJob = await h.journal.createOperation({
			kind: "dapp_execute",
			origin: "dapp",
			profileId: "p1",
			sessionId: "sess-2",
			initialStage: { stage: "queued" },
		})
		const run = transfer(h)
		await waitFor(() => h.ctrl.entered && h.stages.includes("proving"))
		const cancelWrite = h.parkJournalWrite((record) => record.progress.stage === "cancelled")
		const sweep = vi.spyOn(h.lane, "abandonDeadSessions")
		h.session.setActive(undefined)
		h.session.fireChanged()
		expect(sweep).toHaveBeenCalledTimes(1)
		// The handler has returned; the sweep is still awaiting the old job's cancel.
		await waitFor(cancelWrite.isParked)

		h.session.setActive("p1")
		const nextController = new AbortController()
		const { session } = await h.captureExecutionFence()
		expect(h.lane.registerInFlight(nextJob.id, session, nextController)).toEqual({ live: true })
		cancelWrite.release()
		await sweep.mock.results[0]?.value

		expect(await stageOf(h, h.getJournalId())).toBe("cancelled")
		expect(await stageOf(h, nextJob.id)).toBe("queued")
		expect(nextController.signal.aborted).toBe(false)
		h.ctrl.release()
		expect(await run).toBeInstanceOf(JobCancelledError)
	}, 15_000)

	test("a transfer that registers after the sweep ran is refused at registration: failed/session_ended, never proved", async () => {
		const h = await makeHarness()
		// A transfer's first journal write is its create, which precedes its registration.
		const create = h.parkJournalWrite(() => true)
		const sweep = vi.spyOn(h.lane, "abandonDeadSessions")
		const run = transfer(h)
		await waitFor(create.isParked)
		h.session.setActive(undefined)
		h.session.fireChanged()
		await sweep.mock.results[0]?.value
		create.release()

		expect(await run).toStrictEqual(recorded(h, expect.any(SessionEndedError)))
		await expectEndedUnder(h, h.getJournalId(), "p1")
		expect(h.ctrl.entered).toBe(false)
		expect(h.proveTx).not.toHaveBeenCalled()
	}, 15_000)

	test("a journal failure during the sweep is logged and settles quietly; the send still stops at its authorization check", async () => {
		const h = await makeHarness()
		const run = transfer(h)
		await waitFor(() => h.ctrl.entered && h.stages.includes("proving"))
		vi.spyOn(h.journal, "transitionIfStage").mockRejectedValueOnce(new Error("storage down"))
		const logError = vi.spyOn(h.service as unknown as { logError: (...args: unknown[]) => void }, "logError")
		const sweep = vi.spyOn(h.lane, "abandonDeadSessions")
		h.session.setActive("p2")
		h.session.fireChanged()
		await expect(sweep.mock.results[0]?.value).resolves.toBeUndefined()
		expect(logError).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ journalId: h.getJournalId() }))

		h.ctrl.release()
		expect(await run).toStrictEqual(recorded(h, expect.any(SessionEndedError)))
		await expectEndedUnder(h, h.getJournalId(), "p1")
		expect(h.sendTx).not.toHaveBeenCalled()
	}, 15_000)
})

describe("ExecutionService composition — the auto-lock deferral", () => {
	test("init registers it over the real journal: an approved send defers its own profile's lock until it settles", async () => {
		const h = await makeHarness()
		const shouldDefer = h.expiryDeferral()
		await h.journal.createOperation({
			kind: "dapp_execute",
			origin: "dapp",
			profileId: "p1",
			sessionId: "sess-1",
			initialStage: { stage: "queued" },
		})
		expect(await shouldDefer?.("p1")).toBe(false)

		const run = transfer(h)
		await waitFor(() => h.ctrl.entered && h.stages.includes("proving"))
		expect(await shouldDefer?.("p1")).toBe(true)
		expect(await shouldDefer?.("p2")).toBe(false)

		h.ctrl.release()
		expect(await run).toBe("0xhash")
		expect(await shouldDefer?.("p1")).toBe(false)
	}, 15_000)
})

describe("ExecutionService composition — profile-switch gas-cache invalidation", () => {
	test("active-profile change EVICTS cached gas balances: peek goes cold, the next read recomputes", async () => {
		const h = await makeHarness()
		// Prime the reader's cache (the compute path degrades to null balances
		// against these shallow fakes, so the snapshot lands already-stale but
		// PEEKABLE — the WIRING is under test, discriminated via peek: a mere
		// stale-marking keeps the last-known peekable, only the profile-switch
		// EVICTION clears it).
		await h.service.getGasBalances(NETWORK.id, ACCOUNT.toString())
		const afterPrime = h.getNetwork.mock.calls.length
		expect(await h.service.peekGasBalances(NETWORK.id, ACCOUNT.toString())).not.toBeNull()

		h.session.fireChanged()

		// Evicted outright — the new profile must not see the old profile's
		// figures even dimmed. (Stale-marked entries would still peek here.)
		expect(await h.service.peekGasBalances(NETWORK.id, ACCOUNT.toString())).toBeNull()
		await h.service.getGasBalances(NETWORK.id, ACCOUNT.toString())
		expect(h.getNetwork.mock.calls.length).toBeGreaterThan(afterPrime) // cold → recompute
	}, 15_000)

	test("a compute in flight across the profile switch neither caches nor peeks — the new profile starts cold", async () => {
		// The reader's unit suite pins this against a mocked view layer; this
		// runs it through the REAL facade wiring: eviction mid-compute must
		// suppress the write-back (a stale-marked re-insert would paint the old
		// profile's figures dimmed under the new one via peek).
		const h = await makeHarness()
		// Park the compute at its SECOND network dependency (the view-deps
		// resolution, AFTER the profile context is acquired) — parking on the
		// first would fence before any old-profile context existed, proving
		// only the wiring, not the dangerous old-context write-back.
		let releaseNet: (() => void) | undefined
		h.getNetwork
			.mockImplementationOnce(async () => NETWORK)
			.mockImplementationOnce(
				() =>
					new Promise((r) => {
						releaseNet = () => r(NETWORK)
					}),
			)
		const inFlight = h.service.getGasBalances(NETWORK.id, ACCOUNT.toString())
		// Yield until the compute reaches the deferred dependency.
		for (let i = 0; i < 50 && !releaseNet; i++) await new Promise((r) => setTimeout(r, 0))
		if (!releaseNet) throw new Error("compute never reached its second getNetwork call")
		h.session.fireChanged() // switch lands while the compute is parked
		releaseNet()
		await inFlight // the pre-switch caller still receives its value

		expect(await h.service.peekGasBalances(NETWORK.id, ACCOUNT.toString())).toBeNull()
		const before = h.getNetwork.mock.calls.length
		await h.service.getGasBalances(NETWORK.id, ACCOUNT.toString())
		expect(h.getNetwork.mock.calls.length).toBeGreaterThan(before) // cold → recompute
	}, 15_000)
})

describe("ExecutionService composition — fee-strategy map through real init (pins)", () => {
	// Characterization pins written BEFORE the buildFeeStrategies extraction.
	// Nothing else in the repo pins this field: the reuse fast paths and
	// executor mocks bypass the dispatch, so an init that never assigned
	// `feeStrategies` passed every prior test.
	test("init builds the four-kind strategy map in insertion order, each kind paired to its class", async () => {
		const { service } = await makeHarness()
		const map = (service as unknown as { feeStrategies: Map<string, unknown> }).feeStrategies
		expect([...map.keys()]).toEqual(["fj", "fjwc", "fpc", "embedded"])
		expect(map.get("fj")).toBeInstanceOf(FeeJuiceStrategy)
		expect(map.get("fjwc")).toBeInstanceOf(FeeJuiceWithClaimStrategy)
		expect(map.get("fpc")).toBeInstanceOf(FpcStrategy)
		expect(map.get("embedded")).toBeInstanceOf(EmbeddedStrategy)
	})

	test("an unknown payment-method kind rejects with 'Invalid fee payment method' at the map lookup", async () => {
		const { service } = await makeHarness()
		const dispatch = service as unknown as {
			buildAndEstimateTxRequest: (op: unknown, feeSettings: unknown) => Promise<unknown>
		}

		await expect(
			dispatch.buildAndEstimateTxRequest(
				{ networkId: NETWORK.id, accountAddress: ACCOUNT.toString(), actions: [] },
				{ paymentMethod: { kind: "bogus" } },
			),
		).rejects.toThrow("Invalid fee payment method")
	})

	test("a known kind dispatches to ITS strategy with a CLONED op (spy on the initialized 'fj' entry)", async () => {
		const { service } = await makeHarness()
		const map = (service as unknown as { feeStrategies: Map<string, { buildAndEstimate: (ctx: { op: unknown }) => Promise<unknown> }> })
			.feeStrategies
		const fj = map.get("fj")
		if (!fj) throw new Error("fj strategy missing")
		const spy = vi.spyOn(fj, "buildAndEstimate").mockResolvedValue({ marker: "dispatched" } as never)
		const dispatch = service as unknown as {
			buildAndEstimateTxRequest: (op: unknown, feeSettings: unknown) => Promise<unknown>
		}

		const inputOp = { networkId: NETWORK.id, accountAddress: ACCOUNT.toString(), actions: [] }
		const result = await dispatch.buildAndEstimateTxRequest(inputOp, { paymentMethod: { kind: "fj" } })

		expect(result).toEqual({ marker: "dispatched" })
		expect(spy).toHaveBeenCalledTimes(1)
		// The dispatcher clones op + actions before handing them to a strategy
		// (fjwc/fpc mutate op.actions; a leaked reference breaks repeat estimates).
		const ctxOp = spy.mock.calls[0][0].op as { actions: unknown[] }
		expect(ctxOp).not.toBe(inputOp)
		expect(ctxOp.actions).not.toBe(inputOp.actions)
	})
})

describe("ExecutionService composition — a confirm reads the sponsor row as the build decorated it", () => {
	test("getFpc's cold protocol cache (another profile's purge emptied it) does not miss the reuse", async () => {
		const h = await makeHarness()
		const internals = h.service as unknown as {
			fpcService: { getFpc: () => Promise<unknown> }
			estimateReuse: TransferEstimateReuse
			operationEstimateReuse: OperationEstimateReuse
		}
		internals.fpcService.getFpc = async () => ({ ...SPONSOR, isProtocol: false })
		const consume = vi.spyOn(internals.estimateReuse, "tryConsume")

		const p = transfer(h)
		await waitFor(() => consume.mock.results.length > 0)
		expect(await consume.mock.results[0]?.value).toBeDefined()
		await waitFor(() => h.ctrl.entered)
		h.ctrl.release()
		expect(await p).toBe("0xhash")
		const operationLookup = (internals.operationEstimateReuse as unknown as { deps: { getFpcInfo: (id: string) => Promise<unknown> } })
			.deps
		expect(await operationLookup.getFpcInfo(SPONSOR.id)).toEqual(SPONSOR)
	})
})

describe("ExecutionService composition — nothing is broadcast without a current Terms acceptance", () => {
	const transfer = (h: Harness) =>
		h.service
			.executeTransfer(
				h.req.networkId,
				h.req.accountAddress,
				h.req.tokenId,
				h.req.tokenContract,
				h.req.transferType,
				h.req.recipientAddress,
				h.req.amount,
				h.req.feeSettings,
				h.estimateId,
			)
			.catch((e) => e)

	test("no acceptance at entry: refused before a journal row, a proof or a send exists", async () => {
		const h = await makeHarness()
		h.legalAssertCurrent.mockRejectedValue(new TermsAcceptanceRequiredError())

		expect(await transfer(h)).toBeInstanceOf(TermsAcceptanceRequiredError)

		expect(h.getJournalId()).toBe("")
		expect(h.proveTx).not.toHaveBeenCalled()
		expect(h.sendTx).not.toHaveBeenCalled()
	})

	test("acceptance lost while proving: the proof is made, the send is not, and the record settles failed", async () => {
		const h = await makeHarness()
		const p = transfer(h)
		await waitFor(() => h.ctrl.entered && h.stages.includes("proving"))

		h.legalAssertCurrent.mockRejectedValue(new TermsAcceptanceRequiredError())
		h.ctrl.release()

		expect(await p).toStrictEqual(recorded(h, expect.any(TermsAcceptanceRequiredError)))
		expect(h.proveTx).toHaveBeenCalledTimes(1)
		expect(h.sendTx).not.toHaveBeenCalled()
		expect(h.stages).not.toContain("succeeded")
		expect((await h.journal.getOperation(h.getJournalId()))?.progress.stage).toBe("failed")
	})
})

describe("ExecutionService composition — a refused operation logs at the level its reach allows", () => {
	/** A failure's text is the contract's to choose; an address in it stands for anything it may hold. */
	const FAILURE_ADDRESS = "0x0a1b2c0000000000000000000000000000000000000000000000000000009c2d"
	const bindingRefusal = () => {
		try {
			assertSelectorBinding({ name: "transfer" } as never, { name: "balance_of_public" }, CALL_BINDING)
		} catch (error) {
			return error
		}
		throw new Error("expected a refusal")
	}

	test.each([
		["a selector-binding refusal", bindingRefusal, "refused: outside its grant"],
		["a Terms refusal", () => new TermsAcceptanceRequiredError(), "refused: terms not accepted"],
		["an argument refusal", () => InvalidWalletArgumentsError.forMethod("executeUtility"), "refused: invalid arguments"],
		["a capacity refusal", () => new TooManyPendingError(), "refused: too many pending"],
		["a registrations refusal", () => new RegistrationsUsedUpError(), "refused: no registrations left"],
		["an unsupported-method refusal", () => UnsupportedMethodError.forMethod("profileTx"), "refused: unsupported method"],
		["an unclassified failure", () => new Error(`Assertion failed: ${FAILURE_ADDRESS} cannot spend`), { failed: "Error" }],
		[
			"a contract revert",
			() => new SimulationError(`Assertion failed: ${FAILURE_ADDRESS} cannot spend`, []),
			{ failed: "SimulationError" },
		],
	])("%s", async (_label, makeError, outcome) => {
		const h = await makeHarness()
		const service = h.service as unknown as {
			dispatchOperation: () => Promise<unknown>
			logDebug: (...args: unknown[]) => void
			logError: (...args: unknown[]) => void
		}
		vi.spyOn(service, "dispatchOperation").mockRejectedValueOnce(makeError())
		const logDebug = vi.spyOn(service, "logDebug")
		const logError = vi.spyOn(service, "logError")

		const [result] = await h.service.executeOperations([{ kind: "register_contract" } as never], { type: OriginType.UI } as never)

		expect(result.status).toBe("failed")
		const outcomeLines = (spy: typeof logDebug) =>
			spy.mock.calls.map(([line]) => String(line)).filter((line) => / register_contract (refused|failed)/.test(line))
		if (typeof outcome === "object") {
			expect(outcomeLines(logDebug)).toEqual([])
			expect(logError).toHaveBeenCalledWith(expect.stringMatching(/executeOperations: register_contract failed$/), {
				errorName: outcome.failed,
			})
			expect(JSON.stringify([...logDebug.mock.calls, ...logError.mock.calls])).not.toContain(FAILURE_ADDRESS.slice(2))
		} else {
			expect(outcomeLines(logDebug)).toEqual([expect.stringMatching(new RegExp(`executeOperations: register_contract ${outcome}$`))])
			expect(outcomeLines(logError)).toEqual([])
		}
	})
})

describe("ExecutionService composition — a refused dApp call is titled by what it really runs", () => {
	test("a call-binding refusal after the claim persists the resolved function as the record's title", async () => {
		const h = await makeHarness()
		const fence = await h.captureExecutionFence()
		const queued = await h.journal.createOperation({
			kind: "dapp_execute",
			origin: "dapp",
			profileId: "p1",
			sessionId: "sess-1",
			title: "balance_of_public",
			initialStage: { stage: "queued" },
		})
		const planner = (h.service as unknown as { planner: OperationPlanner }).planner
		vi.spyOn(planner, "processAztecJsPayload").mockImplementationOnce(async () => {
			assertSelectorBinding({ name: "transfer_public_to_public" } as never, { name: "balance_of_public" }, CALL_BINDING)
			throw new Error("expected a refusal")
		})
		const send = { ...(dappSend() as object), opts: { from: ACCOUNT } } as never

		const [result] = await h.service.executeOperations([send], DAPP_ORIGIN, undefined, { queuedJournalId: queued.id }, undefined, fence)

		const record = await h.journal.getOperation(queued.id)
		expect({ status: result.status, stage: record?.progress.stage, kind: record?.error?.kind, title: record?.title }).toEqual({
			status: "failed",
			stage: "failed",
			kind: "scope_refused",
			title: "transfer_public_to_public",
		})
	}, 15_000)
})

describe("ExecutionService composition — a dApp send names its call before simulating it", () => {
	const CLASS_ID = AztecAddress.fromNumberUnsafe(0xc1a55).toString()
	const builtCall = { contract: TOKEN_CONTRACT, method: "transfer_public_to_public", args: [], classId: CLASS_ID }
	const simulationFailure = new Error("Assertion failed: balance too low")
	/** An authwit the app attached itself: it keeps the send off the folded route, so discovery builds first. */
	const attachedAuthwit = { kind: "add_private_authwit", content: { kind: "message_hash", messageHash: CLASS_ID } }

	/** The real `fj` route over a build that resolves `builtCall`, every simulation of it rejecting. */
	function failSimulationAfterBuild(h: Harness, actions: unknown[] = []) {
		const internals = h.service as unknown as {
			planner: OperationPlanner
			txBuilder: { buildStandard: (...args: unknown[]) => Promise<unknown> }
			coordinator: { simulateTxTask: (...args: unknown[]) => Promise<unknown> }
			dappSendEstimation: { estimateOperationFee: (op: unknown, feeSettings: unknown) => Promise<unknown> }
		}
		vi.spyOn(internals.planner, "processAztecJsPayload").mockResolvedValue({ actions, feeOptions: undefined } as never)
		vi.spyOn(internals.txBuilder, "buildStandard").mockImplementation(async () => ({
			txRequest: { origin: ACCOUNT },
			account: { address: ACCOUNT },
			pxe: { simulateTx: async () => Promise.reject(simulationFailure) },
			node: {},
			network: NETWORK,
			txCalls: [builtCall],
		}))
		vi.spyOn(internals.coordinator, "simulateTxTask").mockRejectedValue(simulationFailure)
		return internals
	}

	test.each([
		["the strategy's", []],
		["discovery's", [attachedAuthwit]],
	])(
		"%s simulation rejects: the record fails with the built call, class included",
		async (_route, actions) => {
			const h = await makeHarness()
			const internals = failSimulationAfterBuild(h, actions)
			const fence = await h.captureExecutionFence()
			const queued = await h.journal.createOperation({
				kind: "dapp_execute",
				origin: "dapp",
				profileId: "p1",
				sessionId: "sess-1",
				title: "transfer_public_to_public",
				initialStage: { stage: "queued" },
			})
			const send = { ...(dappSend() as object), feeSettings: { paymentMethod: { kind: "fj" } }, opts: { from: ACCOUNT } } as never

			const [result] = await h.service.executeOperations(
				[send],
				DAPP_ORIGIN,
				undefined,
				{ queuedJournalId: queued.id },
				undefined,
				fence,
			)

			const record = await h.journal.getOperation(queued.id)
			expect({ status: result.status, stage: record?.progress.stage, title: record?.title, call: record?.call }).toEqual({
				status: "failed",
				stage: "failed",
				title: "transfer_public_to_public",
				call: { contract: TOKEN_CONTRACT, argCount: 0, classId: CLASS_ID },
			})
			expect(internals.txBuilder.buildStandard).toHaveBeenCalledTimes(1)
		},
		15_000,
	)

	test("the window's estimate over the same build writes no record", async () => {
		const h = await makeHarness()
		const internals = failSimulationAfterBuild(h)
		const record = vi.spyOn(h.lane, "recordBuiltCall")
		const send = { ...(dappSend() as object), feeSettings: { paymentMethod: { kind: "fj" } }, opts: { from: ACCOUNT } } as never

		const outcome = await internals.dappSendEstimation
			.estimateOperationFee(send, { paymentMethod: { kind: "fj" } })
			.catch((e: unknown) => e)

		expect(outcome).toBe(simulationFailure)
		expect(internals.txBuilder.buildStandard).toHaveBeenCalledTimes(1)
		expect(record).not.toHaveBeenCalled()
	}, 15_000)
})

/** A receipt as the node answers a tx mined in block 42. */
const minedAt = (hash: string, blockHash: string, executionResult = "success", status = "proven") => ({
	txHash: hash,
	status,
	executionResult,
	transactionFee: 1234n,
	blockHash: BlockHash.fromString(blockHash),
	blockNumber: 42,
})

/** A running send check over `journal` (the harness's unless given), reading the chain from `node`. */
async function startCheck(
	h: Harness,
	node: { getTxReceipt: (hash: { toString(): string }) => Promise<unknown> },
	journal: OperationJournalService = h.journal,
) {
	const network = { getSingleAttemptNodeForUrl: vi.fn(async (_url: string) => node as never) }
	const balances = { refreshAccountBalances: vi.fn(async (_account: string) => {}) }
	const clock = new MockClock(Date.now())
	const check = new SendCheck({
		journal,
		network,
		profile: {
			captureExecutionFence: h.captureExecutionFence,
			isFenceLive: h.isFenceLive,
			onRowKeysReady: new EventHandler<string>(),
		},
		balances,
		authwits: { recordPendingAuthwits: h.recordPendingAuthwits as never },
		logger: new LoggerStore(new ConfigStore()),
		clock,
	})
	await check.start()
	return { check, network, balances, clock }
}

describe("ExecutionService composition — a dApp send's public authwits are indexed once the network took the send", () => {
	// Both below the field modulus: the check reads HASH's receipt, and the journal refuses a grant hash above it.
	const HASH = `0x${"2f".repeat(32)}`
	const GRANT = { hash: `0x${"1a".repeat(32)}`, content: { kind: "call" } }
	const BLOCK_HASH = `0x${"0d".repeat(32)}`
	const SCOPE = { profileId: "p1", chainId: NETWORK.chainId, account: ACCOUNT.toString() }
	const STORED = { chainId: NETWORK.chainId, account: ACCOUNT.toString(), items: [GRANT] }
	const rowOf = async (journal: OperationJournalService, id: string) => journal.getOperation(id)
	const checkOf = async (journal: OperationJournalService, id: string) => {
		const progress = (await rowOf(journal, id))?.progress
		return progress?.stage === "failed" ? progress.check : undefined
	}
	const grantOp = {
		kind: "send_transaction",
		networkId: NETWORK.id,
		accountAddress: ACCOUNT.toString(),
		feeSettings: { paymentMethod: { kind: "fj" } },
		actions: [{ kind: "add_public_authwit", content: GRANT.content }],
	} as never

	/** A granted send from Settings, its build canned past `buildStandard` (no tx request is built),
	 *  then proved and sent through the real coordinator, lane and journal. */
	async function sendGrant(h: Harness) {
		h.toTx.mockResolvedValueOnce(provenTx(HASH))
		const internals = h.service as unknown as {
			buildAndEstimateTxRequest: (...args: unknown[]) => Promise<unknown>
			dappSendExecutor: { executeSendTransaction: (...args: unknown[]) => Promise<string> }
		}
		vi.spyOn(internals, "buildAndEstimateTxRequest").mockResolvedValue({
			txRequest: h.entry.txRequest,
			node: { sendTx: h.sendTx },
			pxe: { proveTx: h.proveTx },
			account: { address: ACCOUNT },
			network: NETWORK,
			nonce: { toString: () => "0" },
			txCalls: [],
			feePaymentMethod: "EXTERNAL",
			pendingPublicAuthwits: [GRANT],
			initializesAccount: false,
		})
		const fence = await h.captureExecutionFence()
		const run = internals.dappSendExecutor
			.executeSendTransaction(grantOp, { type: OriginType.UI }, undefined, fence)
			.catch((error: unknown) => error)
		await waitFor(() => h.ctrl.entered)
		h.ctrl.release()
		return run
	}

	test("an activity record that rejects after the node accepted the send: the grant is indexed once with its hash", async () => {
		const h = await makeHarness()
		const failure = new Error("history write refused")
		h.addTransaction.mockRejectedValueOnce(failure)

		expect(await sendGrant(h)).toBe(failure)

		expect(h.sendTx).toHaveBeenCalledTimes(1)
		expect(h.addTransaction).toHaveBeenCalledWith(expect.objectContaining({ hash: HASH }))
		expect(h.recordPendingAuthwits.mock.calls).toEqual([
			[{ profileId: "p1", chainId: NETWORK.chainId, account: ACCOUNT.toString() }, [GRANT], HASH, 0],
		])
		expect(h.recordPendingAuthwits.mock.invocationCallOrder[0]).toBeGreaterThan(h.sendTx.mock.invocationCallOrder[0])
		const row = await h.journal.getOperation(h.getJournalId())
		expect(row?.progress).toMatchObject({ stage: "failed", from: "submitting", txHash: HASH })
		expect(row?.publicAuthwits).toBeUndefined()
	}, 15_000)

	test("a send the node refuses indexes nothing", async () => {
		const h = await makeHarness()
		const refusal = new Error("Invalid tx: insufficient fee")
		h.sendTx.mockRejectedValueOnce(refusal)

		expect(await sendGrant(h)).toBe(refusal)

		expect(h.addTransaction).not.toHaveBeenCalled()
		expect(h.recordPendingAuthwits).not.toHaveBeenCalled()
	}, 15_000)

	test("the node took the send and its answer was lost: the grant is listed once the check reads the send", async () => {
		const h = await makeHarness()
		const { check, clock } = await startCheck(h, { getTxReceipt: async () => minedAt(HASH, BLOCK_HASH) })
		const lost = new TypeError("fetch failed")
		h.sendTx.mockRejectedValueOnce(lost)

		expect(await sendGrant(h)).toBe(lost)
		const id = h.getJournalId()
		expect(await rowOf(h.journal, id)).toMatchObject({
			progress: { stage: "failed", from: "submitting", txHash: HASH },
			publicAuthwits: STORED,
		})
		expect(h.recordPendingAuthwits).not.toHaveBeenCalled()

		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(async () => (await checkOf(h.journal, id)) === "sent")
		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(async () => (await rowOf(h.journal, id))?.publicAuthwits === undefined)

		expect(h.recordPendingAuthwits.mock.calls).toEqual([[SCOPE, [GRANT], HASH, 0]])
		expect(h.addTransaction).not.toHaveBeenCalled()
		check.stop()
	}, 15_000)

	test("a send the network reverted lists nothing, and its row keeps the grant", async () => {
		const h = await makeHarness()
		const reverted = minedAt(HASH, BLOCK_HASH, "reverted", "finalized")
		const { check, clock } = await startCheck(h, { getTxReceipt: async () => reverted })
		h.sendTx.mockRejectedValueOnce(new TypeError("fetch failed"))
		await sendGrant(h)
		const id = h.getJournalId()
		expect(h.recordPendingAuthwits).not.toHaveBeenCalled()

		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(async () => (await checkOf(h.journal, id)) === "reverted")
		expect(h.recordPendingAuthwits).not.toHaveBeenCalled()
		// A final answer leaves the row nothing to read: once it is unwatched, nothing more can list it.
		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(() => (check as unknown as { watches: Map<string, unknown> }).watches.size === 0)

		expect(h.recordPendingAuthwits).not.toHaveBeenCalled()
		expect((await rowOf(h.journal, id))?.publicAuthwits).toEqual(STORED)
		check.stop()
	}, 15_000)

	test("the worker stops between the broadcast and the record: the next one lists the grant once its check reads the send", async () => {
		const h = await makeHarness()
		h.addTransaction.mockImplementationOnce(() => new Promise(() => {}))
		void sendGrant(h)
		await waitFor(() => h.addTransaction.mock.calls.length > 0)
		expect(h.sendTx).toHaveBeenCalledTimes(1)
		const id = h.getJournalId()

		// The next worker: a journal over the same storage and row keys, its boot sweep, its check.
		const next = new OperationJournalService(new LoggerStore(new ConfigStore()), h.api)
		const services = new ServiceCollection()
		services.add(await profileKeysStub("p1"))
		services.add(next)
		await services.start()
		// Started as the runtime starts them, with no await between: the check may scan before the sweep.
		const reaper = new JournalReaper(next, h.api.alarms, new LoggerStore(new ConfigStore()), { bootCutoff: Date.now() + 1 })
		const sweeping = reaper.start()
		const { check, clock } = await startCheck(h, { getTxReceipt: async () => minedAt(HASH, BLOCK_HASH) }, next)
		await sweeping
		expect(await rowOf(next, id)).toMatchObject({
			progress: { stage: "failed", from: "submitting", txHash: HASH },
			publicAuthwits: STORED,
		})

		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(async () => (await checkOf(next, id)) === "sent")
		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(async () => (await rowOf(next, id))?.publicAuthwits === undefined)

		expect(h.recordPendingAuthwits.mock.calls).toEqual([[SCOPE, [GRANT], HASH, 0]])
		check.stop()
		await reaper.stop()
	}, 15_000)

	test("an index write that fails after the activity record landed is written again once the check reads the send", async () => {
		const h = await makeHarness()
		const { check, clock } = await startCheck(h, { getTxReceipt: async () => minedAt(HASH, BLOCK_HASH) })
		const indexFailure = new Error("index refused")
		h.recordPendingAuthwits.mockRejectedValueOnce(indexFailure)

		expect(await sendGrant(h)).toBe(indexFailure)
		const id = h.getJournalId()
		expect(await rowOf(h.journal, id)).toMatchObject({ progress: { stage: "failed", from: "submitting" }, publicAuthwits: STORED })

		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(async () => (await checkOf(h.journal, id)) === "sent")
		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(async () => (await rowOf(h.journal, id))?.publicAuthwits === undefined)

		expect(h.recordPendingAuthwits.mock.calls).toEqual([
			[SCOPE, [GRANT], HASH, 0],
			[SCOPE, [GRANT], HASH, 0],
		])
		check.stop()
	}, 15_000)
})

describe("ExecutionService composition — a send whose answer was lost is checked on the network", () => {
	/** A transfer whose `sendTx` throws `error`, run to its failed row. */
	async function sendFailing(h: Harness, hash: string, error: Error) {
		h.toTx.mockResolvedValueOnce(provenTx(hash))
		h.sendTx.mockRejectedValueOnce(error)
		const p = h.service
			.executeTransfer(
				h.req.networkId,
				h.req.accountAddress,
				h.req.tokenId,
				h.req.tokenContract,
				h.req.transferType,
				h.req.recipientAddress,
				h.req.amount,
				h.req.feeSettings,
				h.estimateId,
			)
			.catch((e) => e)
		await waitFor(() => h.ctrl.entered)
		h.ctrl.release()
		expect(await p).toStrictEqual(recorded(h, expect.any(error.constructor)))
		const failed = await h.journal.getOperation(h.getJournalId())
		expect(failed?.progress).toEqual({
			stage: "failed",
			from: "submitting",
			txHash: hash,
			submittedEndpointUrl: "http://fake",
			expiry: RECORDED_EXPIRY,
		})
		return failed
	}

	/** As the SDK client throws a node's per-call JSON-RPC error: an HTTP 200, so never retried itself. */
	const nodeRefusal = (message: string) => new Error(message, { cause: { code: -32702, message } })
	const dropped = (hash: string) => ({ txHash: hash, status: "dropped" })
	const cardOf = (op: OperationRecord | undefined) => op && buildJournalTerminalCardProps(op, { tokenById: () => undefined, tokens: [] })

	test("sendTx reached the node, its answer did not: the row fails from submitting, then the check reads it sent", async () => {
		const h = await makeHarness()
		const hash = `0x${"1e".repeat(32)}`
		const blockHash = `0x${"0b".repeat(32)}`
		const getTxReceipt = vi.fn(async (_hash: { toString(): string }) => minedAt(hash, blockHash))
		const { check, network, balances, clock } = await startCheck(h, { getTxReceipt })

		const failed = await sendFailing(h, hash, new TypeError("fetch failed"))
		expect(h.sendTx).toHaveBeenCalledTimes(1)

		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(() => balances.refreshAccountBalances.mock.calls.length > 0)

		expect(network.getSingleAttemptNodeForUrl).toHaveBeenCalledWith("http://fake")
		expect(getTxReceipt.mock.calls[0]?.[0].toString()).toBe(hash)
		const answered = await h.journal.getOperation(h.getJournalId())
		expect(answered?.progress).toEqual({ ...failed?.progress, check: "sent", inclusion: { block: 42, hash: blockHash } })
		expect(cardOf(answered)).toMatchObject({ state: "sent", subtitle: "Sent", color: "green" })
		expect(balances.refreshAccountBalances).toHaveBeenCalledWith(h.req.accountAddress)
		expect(h.sendTx).toHaveBeenCalledTimes(1)
		check.stop()
	})

	test("an existing-nullifier refusal the network holds none of reads refused, then sent once it shows up mined", async () => {
		const h = await makeHarness()
		const hash = `0x${"2e".repeat(32)}`
		const blockHash = `0x${"0c".repeat(32)}`
		const getTxReceipt = vi.fn(async (_hash: { toString(): string }): Promise<unknown> => dropped(hash))
		const { check, balances, clock } = await startCheck(h, { getTxReceipt })
		let latest: OperationRecord | undefined
		h.journal.onOperationUpdated.add((op) => {
			latest = op
		})

		const failed = await sendFailing(h, hash, nodeRefusal("Invalid tx: Existing nullifier"))
		expect(failed && sendOutcome(failed)).toBe("checking")

		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(() => latest?.progress.stage === "failed" && latest.progress.check === "refused")
		const refused = await h.journal.getOperation(h.getJournalId())
		expect(cardOf(refused)).toMatchObject({ state: "failed", subtitle: "Refused by the network", color: "red" })
		expect(balances.refreshAccountBalances).not.toHaveBeenCalled()

		getTxReceipt.mockResolvedValue(minedAt(hash, blockHash))
		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(() => balances.refreshAccountBalances.mock.calls.length > 0)
		const landed = await h.journal.getOperation(h.getJournalId())
		expect(landed?.progress).toEqual({ ...failed?.progress, check: "sent", inclusion: { block: 42, hash: blockHash } })
		expect(cardOf(landed)).toMatchObject({ state: "sent", subtitle: "Sent", color: "green" })
		expect(h.sendTx).toHaveBeenCalledTimes(1)
		check.stop()
	})

	test("a refusal no read corrects in its window reads 'Won't go through' once the final chain passes its expiry without it", async () => {
		const h = await makeHarness()
		const hash = `0x${"2d".repeat(32)}`
		const finalized = {
			header: BlockHeader.empty({
				globalVariables: GlobalVariables.empty({ blockNumber: BlockNumber(9), timestamp: BigInt(RECORDED_EXPIRY.timestamp + 1) }),
			}),
			blockHash: BlockHash.fromString(`0x${"1f".repeat(32)}`),
		}
		const node = {
			getTxReceipt: vi.fn(async (_hash: { toString(): string }): Promise<unknown> => dropped(hash)),
			getBlockData: vi.fn(async (_tag: string) => finalized),
			findLeavesIndexes: vi.fn(async (..._args: unknown[]) => [undefined]),
		}
		const { check, clock } = await startCheck(h, node)
		let latest: OperationRecord | undefined
		h.journal.onOperationUpdated.add((op) => {
			latest = op
		})

		const failed = await sendFailing(h, hash, nodeRefusal("Invalid tx: Existing nullifier"))
		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(() => latest?.progress.stage === "failed" && latest.progress.check === "refused")
		expect(node.getBlockData).not.toHaveBeenCalled()

		clock.setNow(clock.now() + DROPPED_RESURRECTION_WINDOW_MS)
		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(() => latest?.progress.stage === "failed" && latest.progress.check === "expired")
		const expired = await h.journal.getOperation(h.getJournalId())
		expect(expired?.progress).toEqual({ ...failed?.progress, check: "expired" })
		expect(cardOf(expired)).toMatchObject({ state: "failed", subtitle: "Won't go through", color: "red" })
		expect(node.getTxReceipt).toHaveBeenCalledTimes(1)
		check.stop()
	})

	test("a fee refusal reads 'Not confirmed yet' after a Dropped read: a lagging node can refuse a send another took", async () => {
		const h = await makeHarness()
		const hash = `0x${"2f".repeat(32)}`
		const getTxReceipt = vi.fn(async (_hash: { toString(): string }): Promise<unknown> => dropped(hash))
		const { check, clock } = await startCheck(h, { getTxReceipt })

		await sendFailing(h, hash, nodeRefusal("Invalid tx: Insufficient fee payer balance"))
		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(() => getTxReceipt.mock.calls.length > 0)
		clock.advance(SEND_CHECK_TICK_MS)
		await waitFor(() => getTxReceipt.mock.calls.length > 1)

		const read = await h.journal.getOperation(h.getJournalId())
		expect(read?.progress).not.toHaveProperty("check")
		expect(read && sendOutcome(read)).toBe("checking")
		check.stop()
	})
})

describe("ExecutionService composition — a send queued against a fee cap asks again above it", () => {
	// The seeded request's fee, gas limits × cap with teardown counted once inside them: 100×2 + 200×3 = 800.
	// A cap one below it asks.
	const FEE = "800"
	const CAP = "799"
	const queuedTransfer = (h: Harness) =>
		h.service
			.executeTransfer(
				h.req.networkId,
				h.req.accountAddress,
				h.req.tokenId,
				h.req.tokenContract,
				h.req.transferType,
				h.req.recipientAddress,
				h.req.amount,
				h.req.feeSettings,
				h.estimateId,
				CAP,
			)
			.catch((e) => e)
	const asking = async (h: Harness) => {
		await waitFor(() => h.stages.includes("queued"))
		return h.getJournalId()
	}
	/** The proof gate is opened at the end, so a proof that was going to run would be counted. */
	const settled = async (h: Harness, run: Promise<unknown>) => {
		h.ctrl.release()
		return run
	}

	test("the control: the seeded request is consumed, asked about, stashed again as it was, accepted, then proved and sent once", async () => {
		const h = await makeHarness()
		const stash = vi.spyOn((h.service as unknown as { estimateReuse: TransferEstimateReuse }).estimateReuse, "stash")
		const run = queuedTransfer(h)
		const id = await asking(h)
		expect((await h.journal.getOperation(id))?.progress).toEqual({
			stage: "queued",
			reask: { fee: FEE, cap: CAP, payer: { type: "fpc", fpcId: SPONSOR.id, isProtocol: true } },
		})
		expect(stash.mock.calls[0][1]).toBe(h.entry)
		expect(h.proveTx).not.toHaveBeenCalled()

		expect(await h.service.acceptQueuedFee(id, FEE)).toBe(true)
		await waitFor(() => h.ctrl.entered)
		expect(await settled(h, run)).toBe("0xhash")
		expect(h.proveTx).toHaveBeenCalledTimes(1)
		expect((h.proveTx.mock.calls[0] as unknown[])[0]).toBe(h.entry.txRequest)
		expect(h.sendTx).toHaveBeenCalledTimes(1)
		expect(h.stages).toEqual(["simulating", "queued", "pending", "simulating", "proving", "submitting", "succeeded"])
		expect(await h.service.acceptQueuedFee(id, FEE)).toBe(false)
	})

	test("a second accept resumes nothing: one proof, one broadcast", async () => {
		const h = await makeHarness()
		const run = queuedTransfer(h)
		const id = await asking(h)
		const answers = await Promise.all([h.service.acceptQueuedFee(id, FEE), h.service.acceptQueuedFee(id, FEE)])
		expect(answers.filter(Boolean)).toHaveLength(1)
		await waitFor(() => h.ctrl.entered)
		expect(await settled(h, run)).toBe("0xhash")
		expect(h.proveTx).toHaveBeenCalledTimes(1)
		expect(h.sendTx).toHaveBeenCalledTimes(1)
	})

	test.each([
		{ label: "× then accept", cancelFirst: true },
		{ label: "accept then ×", cancelFirst: false },
	])("$label in the same tick while another send holds the slot ends cancelled, never proved", async ({ cancelFirst }) => {
		const h = await makeHarness()
		const run = queuedTransfer(h)
		const id = await asking(h)
		// While the slot is held, an accepted send cannot reach `proving` before the cancel lands; a
		// cancel after its `proving` mark is the mid-prove cancel, which proves and drops.
		const slot = await h.lane.takeEstimateSlot("p1", NETWORK.chainId)
		expect(slot).toBeDefined()
		const cancel = () => h.service.cancelJob(id)
		const accept = () => h.service.acceptQueuedFee(id, FEE)
		await Promise.all(cancelFirst ? [cancel(), accept()] : [accept(), cancel()])
		slot?.()
		expect(await settled(h, run)).toBeInstanceOf(JobCancelledError)
		expect(await stageOf(h, id)).toBe("cancelled")
		expect(h.proveTx).not.toHaveBeenCalled()
		expect(await accept()).toBe(false)
	})

	test("an accept racing a session end ends cancelled, never proved", async () => {
		const h = await makeHarness()
		const run = queuedTransfer(h)
		const id = await asking(h)
		const accept = h.service.acceptQueuedFee(id, FEE)
		h.session.setActive(undefined)
		h.session.fireChanged()
		await accept
		expect(await settled(h, run)).toBeInstanceOf(JobCancelledError)
		expect(await stageOf(h, id)).toBe("cancelled")
		expect(h.proveTx).not.toHaveBeenCalled()
	})

	test("an accept once the send's deadline has passed resumes nothing: the question ended cancelled", async () => {
		const h = await makeHarness()
		const sequencer = (h.service as unknown as { sendSequencer: SendSequencer }).sendSequencer
		const enter = sequencer.enter.bind(sequencer)
		vi.spyOn(sequencer, "enter").mockImplementation((scope, keys) => enter(scope, keys, Date.now() + 200))
		const run = queuedTransfer(h)
		const id = await asking(h)
		await waitFor(() => h.stages.includes("cancelled"))
		expect(await h.service.acceptQueuedFee(id, FEE)).toBe(false)
		expect(await settled(h, run)).toBeInstanceOf(JobCancelledError)
		expect(await stageOf(h, id)).toBe("cancelled")
		expect(h.proveTx).not.toHaveBeenCalled()
	})
})

describe("ExecutionService composition — a Send held to the estimate it showed asks again above it", () => {
	// Fee Juice, paid by the account. The stashed build's fee is 100 × 2 + L2 × 3 = 11 × 10^12, eleven
	// readout units: exactly 10% above SHOWN_AT_LINE, and past the line for one base unit less.
	const FJ: FeeSettings = { paymentMethod: { kind: "fj" } }
	const L2 = 3_666_666_666_600
	const BUILT = "11000000000000"
	const SHOWN_AT_LINE = "10000000000000"
	const SHOWN_BELOW_LINE = "9999999999999"

	async function fjHarness() {
		const h = await makeHarness()
		const gasSettings = { ...(h.entry.txRequest as never as { txContext: { gasSettings: object } }).txContext.gasSettings }
		const entry: TransferEstimateReuseEntry = {
			...h.entry,
			feeSettingsHash: fingerprintFeeSettings(FJ),
			fpcIdentity: undefined,
			feePaymentMethod: AccountFeePaymentMethodOptions.PREEXISTING_FEE_JUICE,
			txRequest: { txContext: { gasSettings: { ...gasSettings, gasLimits: { daGas: 100, l2Gas: L2 } } } } as never,
		}
		;(h.service as unknown as { estimateReuse: TransferEstimateReuse }).estimateReuse.stash("estimate-fj", entry)
		const send = (feeCap: string | undefined, shownFee: string | undefined) =>
			h.service
				.executeTransfer(
					h.req.networkId,
					h.req.accountAddress,
					h.req.tokenId,
					h.req.tokenContract,
					h.req.transferType,
					h.req.recipientAddress,
					h.req.amount,
					FJ,
					"estimate-fj",
					feeCap,
					shownFee,
				)
				.catch((e) => e)
		return { ...h, entry, send }
	}

	test("a build more than 10% above the figure is asked about and never proved or sent", async () => {
		const h = await fjHarness()
		const run = h.send(undefined, SHOWN_BELOW_LINE)
		await waitFor(() => h.stages.includes("queued"))
		const id = h.getJournalId()
		expect((await h.journal.getOperation(id))?.progress).toEqual({
			stage: "queued",
			reask: { fee: BUILT, cap: SHOWN_BELOW_LINE, payer: { type: "fj", isProtocol: false } },
		})
		await h.service.cancelJob(id)
		h.ctrl.release()
		expect(await run).toBeInstanceOf(JobCancelledError)
		expect(h.proveTx).not.toHaveBeenCalled()
		expect(h.sendTx).not.toHaveBeenCalled()
	})

	test("the control: a build exactly 10% above the figure is proved and sent once, never asked about", async () => {
		const h = await fjHarness()
		const run = h.send(undefined, SHOWN_AT_LINE)
		await waitFor(() => h.ctrl.entered)
		h.ctrl.release()
		expect(await run).toBe("0xhash")
		expect((h.proveTx.mock.calls[0] as unknown[])[0]).toBe(h.entry.txRequest)
		expect(h.sendTx).toHaveBeenCalledTimes(1)
		expect(h.stages).not.toContain("queued")
	})

	test("a send the account pays with neither figure ends failed before any proof", async () => {
		const h = await fjHarness()
		expect(await h.send(undefined, undefined)).toStrictEqual(recorded(h, expect.any(Error)))
		const failed = await h.journal.getOperation(h.getJournalId())
		expect(failed?.progress.stage).toBe("failed")
		expect(failed?.error?.message).toContain("no fee figure")
		expect(h.proveTx).not.toHaveBeenCalled()
		expect(h.sendTx).not.toHaveBeenCalled()
	})
})

describe("ExecutionService composition — a held dApp send's question answered in its window", () => {
	const REASK = { fee: "21000000000000000", cap: "16000000000000000", payer: { type: "fj" as const, isProtocol: false } }

	/** A dApp send's real record asking `reask`, its registered cancel, and the send's waiter. */
	async function heldSend(window: () => Promise<boolean>) {
		const h = await makeHarness()
		const fence = await h.captureExecutionFence()
		const id = (await h.lane.beginJournal(NETWORK.id, ACCOUNT.toString(), DAPP_ORIGIN, [], fence)) as string
		await h.lane.commitJournal(id, { stage: "simulating" })
		await h.lane.commitJournal(id, { stage: "queued", reask: REASK })
		const controller = new AbortController()
		h.lane.registerInFlight(id, fence.session, controller)
		const internals = h.service as unknown as {
			queuedFeeAnswers: QueuedFeeAnswers
			askInWindow(question: unknown): Promise<void>
			interactionOperations(): unknown
		}
		const answer = internals.queuedFeeAnswers.wait(id, REASK.fee, controller.signal, 60_000)
		const askFeeAgain = vi.fn(window)
		vi.spyOn(internals, "interactionOperations").mockReturnValue({ askFeeAgain })
		const ask = (reask = REASK) =>
			internals.askInWindow({ interactionId: "i-1", index: 0, journalId: id, reask, deadline: Date.now() + 60_000 })
		return { ...h, id, controller, answer, askFeeAgain, ask }
	}

	test("an accept resumes the send at exactly the figure asked, the record still asking", async () => {
		const h = await heldSend(async () => true)
		await h.ask()
		expect(await h.answer).toBe("accepted")
		expect(await stageOf(h, h.id)).toBe("queued")
		expect(h.controller.signal.aborted).toBe(false)
	})

	test.each([
		["a refusal", async () => false],
		["a window that closed or never opened", async () => Promise.reject(new Error("window closed"))],
	])("%s cancels the send", async (_case, window) => {
		const h = await heldSend(window)
		await h.ask()
		expect(await h.answer).toBe("aborted")
		expect(await stageOf(h, h.id)).toBe("cancelled")
		expect(h.controller.signal.aborted).toBe(true)
	})

	test("a refusal of a figure the send no longer asks cancels nothing", async () => {
		const h = await heldSend(async () => false)
		await h.ask({ ...REASK, fee: "25000000000000000" })
		expect(await stageOf(h, h.id)).toBe("queued")
		expect(h.controller.signal.aborted).toBe(false)
		h.controller.abort()
		expect(await h.answer).toBe("aborted")
	})
})
