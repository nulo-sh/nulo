/**
 * Composition test: the three dApp send pipelines through the REAL ExecutionService, coordinator,
 * lane, journal, TransactionService and AuthRegistryService, against the moment the node is handed
 * the transaction. Every PXE client any of them constructs is one recorder: it answers the requests
 * a send makes before its broadcast with canned values nothing asserts on, and notes each request
 * made after it. The builds, which simulate and derive, are canned at the seams the fee-race
 * harness cans them at. No sandbox, bb or browser (`apps/extension/tests/COMPOSITION-TESTS.md`).
 */
import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, test, vi } from "vitest"
import { AccountFeePaymentMethodOptions } from "@aztec-labs/entrypoints/account"
import { BlockNumber } from "@aztec-labs/foundation/branded-types"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import { Gas, GasFees, GasSettings } from "@aztec-labs/stdlib/gas"
import { BlockHeader, GlobalVariables, MinedTxReceipt, TxExecutionResult, TxHash, TxStatus } from "@aztec-labs/stdlib/tx"
import { RpcDisconnectedError, RpcTimeoutError } from "@nulo/extension-messaging/errors"
import { type OperationResult, unwrapOperationResult } from "@nulo/wallet-bridge"
import { EventHandler } from "@nulo/wallet-core/utils"
import { NOOP_PROOF_GATE } from "@/e2e/proof-gate"
import { AuthRegistryService } from "@/wallet/services/auth-registry/service"
import { type ExecutionFence, ProfileDeletionState } from "@/wallet/services/profile/profile-deletion-state"
import type { PxeServiceClient } from "@/wallet/services/pxe/client"
import { TransactionService } from "@/wallet/services/transaction/service"
import { OriginType } from "@/wallet/services/transaction/spec"
import { toWalletResponseError } from "@/wallet/services/wallet-sdk/error-envelope"
import { REPO_ROOT, sourceFiles, TEST_FILE } from "../../../../scripts/type-roles/source-scan"
import { startExecutionGraph } from "../../../../tests/helpers/execution-graph"
import type { DappSendEstimation } from "./dapp-send-estimation"
import type { Operation } from "./spec"

const pxe = vi.hoisted(() => ({ client: {} as object }))
vi.mock("@/wallet/services/pxe/client", async (importOriginal) => ({
	...(await importOriginal<object>()),
	PxeServiceClient: vi.fn(function () {
		return pxe.client
	}),
}))

const ACCOUNT = AztecAddress.fromNumberUnsafe(0x1234)
const CONTRACT = AztecAddress.fromNumberUnsafe(0x7070)
const SPENDER = AztecAddress.fromNumberUnsafe(0x5678)
const APP_FPC = AztecAddress.fromNumberUnsafe(0x9999)
const TX_HASH = TxHash.fromBigInt(0x1425n)
const NETWORK = {
	id: "net1",
	profileId: "p1",
	// The node's pair below: (5 ^ 4) >>> 0 === 1.
	chainId: 1,
	l1ChainId: 5,
	primaryEndpointId: "ep1",
	endpoints: [{ id: "ep1", rpcUrl: "http://fake" }],
}
const DAPP = { type: OriginType.DAPP, name: "https://dapp.test" }

const anchorBlockHeader = Object.assign(BlockHeader.empty({ globalVariables: GlobalVariables.empty({ blockNumber: BlockNumber(5) }) }), {
	// The real hash runs poseidon on the bb WASM, which no composition test loads.
	hash: async () => ({ toString: () => `0x${"ab".repeat(32)}` }),
})
const provenTx = {
	getTxHash: () => TX_HASH,
	data: { constants: { anchorBlockHeader }, expirationTimestamp: 1_750_003_600n, getNonEmptyNullifiers: () => [new Fr(2n)] },
}
/** The requests a send with a canned build makes, each answered with the least its caller reads. */
const ANSWERS: Partial<Record<keyof PxeServiceClient, unknown>> = {
	simulateTx: { gasUsed: { totalGas: new Gas(100, 200), teardownGas: new Gas(10, 20) } },
	proveTx: {
		publicInputs: { constants: { anchorBlockHeader } },
		getOffchainEffects: () => [],
		toTx: async () => provenTx,
	},
	pickSendEndpoint: { rpcUrl: "http://fake" },
}

/** One recorder behind every PXE client: `lost` names a request whose answer never comes. */
function recordPxe(lost?: { method: string; error: Error }) {
	const line = { broadcast: false, before: [] as string[], after: [] as string[] }
	const request = (method: string) => async () => {
		line[line.broadcast ? "after" : "before"].push(method)
		if (line.broadcast) throw new RpcTimeoutError(`Offscreen request timed out: ${method}`)
		if (lost?.method === method) throw lost.error
		if (!(method in ANSWERS)) throw new Error(`unexpected PXE request: ${method}`)
		return ANSWERS[method as keyof PxeServiceClient]
	}
	/** `own`'s members, and a request for any other name; no `then`, since async code returns it. */
	const facade = (own: Record<string, unknown>): object =>
		new Proxy(own, {
			get: (target, name) => (typeof name === "symbol" || name === "then" || name in target ? target[String(name)] : request(name)),
		})
	const bound = facade({})
	pxe.client = facade({ onProvePhase: new EventHandler<unknown>(), getPXE: () => bound })
	return line
}

async function makeHarness(lost?: { method: string; error: Error }) {
	const line = recordPxe(lost)
	const deletionState = new ProfileDeletionState()
	const fence: ExecutionFence = { profileId: "p1", epoch: deletionState.capture("p1"), session: 1 }
	const node = {
		getCurrentMinFees: async () => new GasFees(1n, 1n),
		getNodeInfo: async () => ({ l1ChainId: 5, rollupVersion: 4 }),
		sendTx: vi.fn(async () => {
			line.broadcast = true
		}),
		getTxReceipt: async () =>
			new MinedTxReceipt(
				TX_HASH,
				TxStatus.CHECKPOINTED as never,
				TxExecutionResult.SUCCESS,
				0n,
				undefined as never,
				1 as never,
				1 as never,
				0,
				0 as never,
				undefined as never,
			),
	}
	const task = { complete: () => {}, completeIfTracked: () => {}, fail: () => {}, cancel: () => {}, startSubtask: () => task }
	const real: { transactions?: TransactionService; authRegistry?: AuthRegistryService } = {}
	const { service, journal } = await startExecutionGraph(
		{
			profile: {
				getActiveProfile: async () => ({ id: "p1" }),
				getProfiles: async () => [{ id: "p1" }],
				getDeletionState: () => deletionState,
				captureExecutionFence: async () => fence,
				assertFence: async () => {},
				isFenceLive: () => true,
				peekLiveSerial: () => 1,
				setExpiryDeferral: () => {},
				onActiveProfileChanged: new EventHandler<unknown>(),
			},
			network: {
				getNetwork: async () => NETWORK,
				getNode: async () => node,
				getNodeForUrl: async () => node,
				getSingleAttemptNodeForUrl: async () => node,
				registerChainPurgeSubscriber: () => {},
			},
			account: {
				getAccount: async () => ({ profileId: "p1", chainId: NETWORK.chainId, address: ACCOUNT.toString() }),
				getAccountContract: async () => ({ address: ACCOUNT, ensureRegistered: async () => {} }),
				onAccountDeleted: new EventHandler<unknown>(),
				registerAccountPurgeSubscriber: () => {},
			},
			transactions: ({ api, logger }) => {
				real.transactions = new TransactionService(logger, api)
				return real.transactions
			},
			authRegistry: ({ api, logger }) => {
				real.authRegistry = new AuthRegistryService(logger, api)
				return real.authRegistry
			},
			token: {},
			fpc: {
				onFpcUpdated: new EventHandler<unknown>(),
				onFpcDeleted: new EventHandler<unknown>(),
				getOrComputeProtocolAddresses: async () => ({ sponsored: APP_FPC.toString(), private: APP_FPC.toString() }),
			},
			task: { startNewTask: () => task },
		},
		NOOP_PROOF_GATE,
		pxe.client as PxeServiceClient,
	)

	const build = (pendingPublicAuthwits: unknown[]) => ({
		txRequest: {
			txContext: { gasSettings: new GasSettings(new Gas(100, 200), new Gas(10, 20), new GasFees(2n, 2n), GasFees.empty()) },
			authWitnesses: [],
		},
		node,
		pxe: (pxe.client as PxeServiceClient).getPXE(NETWORK as never),
		account: { address: ACCOUNT },
		scopes: [ACCOUNT],
		accountScopes: [ACCOUNT],
		network: NETWORK,
		nonce: new Fr(1n),
		txCalls: [{ contract: CONTRACT.toString(), method: "act", args: [] }],
		pendingPublicAuthwits,
		txsLimits: new Gas(1_000_000, 1_000_000),
		initializesAccount: false,
		feePaymentMethod: AccountFeePaymentMethodOptions.EXTERNAL,
	})
	const raw = service as unknown as Record<string, Record<string, unknown>>
	raw.buildAndEstimateTxRequest = (async (op: Operation) =>
		build(op.kind === "send_transaction" ? [{ hash: GRANT_HASH, content: GRANT }] : [])) as never
	raw.txBuilder.buildNoFrom = async () => build([])
	const discoverNone: DappSendEstimation["discoverNoFromAuthwits"] = async () => ({ signable: [], consumed: [] })
	raw.dappSendEstimation.discoverNoFromAuthwits = discoverNone

	return {
		line,
		node,
		stages: async () => (await journal.getOperations({ profileId: "p1" })).map((row) => row.progress.stage),
		sent: async () => (await real.transactions?.transactionsOf(ACCOUNT.toString(), "p1"))?.map((row) => row.hash),
		grants: async () => (await real.authRegistry?.getAuthwits(NETWORK.chainId, ACCOUNT.toString()))?.map((row) => row.hash),
		/** What the dApp's call settles to: its value, or the error envelope it receives. */
		answer: async (operation: Operation) => {
			const [result] = await service.executeOperations([operation], DAPP as never, undefined, undefined, undefined, fence)
			try {
				return { value: unwrapOperationResult(result as OperationResult) }
			} catch (error) {
				return { error: toWalletResponseError(error) }
			}
		},
	}
}

const GRANT_HASH = new Fr(0x9an).toString()
const GRANT = { kind: "call", caller: SPENDER.toString(), contract: CONTRACT.toString(), method: "transfer", args: [] }
const onAccount = { networkId: NETWORK.id, accountAddress: ACCOUNT.toString() }
const aztecSend = (more: object) => ({
	kind: "aztec_sendTx",
	...onAccount,
	exec: { calls: [], feePayer: APP_FPC },
	// The dApp waits for its receipt, so the wait is part of the tail; its first read is immediate.
	opts: { from: ACCOUNT, wait: { initialDelay: 0 } },
	feeSettings: { paymentMethod: { kind: "embedded" } },
	...more,
})
/** Every pipeline a dApp's send can take to the coordinator, by the method that starts it, with the
 *  PXE requests it makes once built. */
const PIPELINES = [
	[
		"grantPublicAuthwit",
		{
			kind: "send_transaction",
			...onAccount,
			feeSettings: { paymentMethod: { kind: "fj" } },
			actions: [{ kind: "add_public_authwit", content: GRANT }],
		},
		["proveTx", "pickSendEndpoint"],
	],
	["sendTx", aztecSend({}), ["proveTx", "pickSendEndpoint"]],
	[
		"sendTx with no account entrypoint",
		aztecSend({ executionMode: "default_entrypoint" }),
		["simulateTx", "proveTx", "pickSendEndpoint"],
	],
] as unknown as [string, Operation, string[]][]
const READ = {
	kind: "aztec_executeUtility",
	...onAccount,
	call: { name: "balance_of_private", to: CONTRACT, selector: "0x00000001", args: [] },
	opts: { scopes: [ACCOUNT] },
} as unknown as Operation

const LOST_ANSWERS = [
	{
		error: new RpcTimeoutError("Offscreen request timed out: secretMethod"),
		envelope: {
			code: -32603,
			message: "The wallet timed out while processing the request.",
			data: { walletErrorCode: "RPC_TIMEOUT" },
		},
	},
	{
		error: new RpcDisconnectedError("Offscreen send failed: secretMethod"),
		envelope: {
			code: -32603,
			message: "The wallet was disconnected while processing the request.",
			data: { walletErrorCode: "RPC_DISCONNECTED" },
		},
	},
]

describe.each(LOST_ANSWERS)("a PXE request that ends in $envelope.data.walletErrorCode", ({ error, envelope }) => {
	test.each(PIPELINES)("%s: the dApp gets its envelope, and nothing was broadcast", async (_method, operation) => {
		// The last request before the broadcast: the closest a lost answer comes to a sent transaction.
		const h = await makeHarness({ method: "pickSendEndpoint", error })

		expect(await h.answer(operation)).toEqual({ error: envelope })

		expect(h.node.sendTx).not.toHaveBeenCalled()
		expect(await h.sent()).toEqual([])
		expect(await h.stages()).toEqual(["failed"])
	})

	test("executeUtility: the dApp gets its envelope", async () => {
		const h = await makeHarness({ method: "getContractInstance", error })

		expect(await h.answer(READ)).toEqual({ error: envelope })
	})
})

describe("a dApp reads RPC_TIMEOUT from a send as not broadcast", () => {
	test.each(PIPELINES)("%s: no PXE request follows the broadcast", async (_method, operation, requests) => {
		const h = await makeHarness()

		expect(await h.answer(operation)).toEqual({ value: expect.anything() })

		// Exact, so a request started before the broadcast and awaited after it shows here.
		expect(h.line.before).toEqual(requests)
		expect(h.line.after).toEqual([])
		expect(h.node.sendTx).toHaveBeenCalledTimes(1)
		expect(await h.sent()).toEqual([TX_HASH.toString()])
		expect(await h.stages()).toEqual(["succeeded"])
		expect(await h.grants()).toEqual(operation.kind === "send_transaction" ? [GRANT_HASH] : [])
	})

	const sources = sourceFiles({ roots: ["apps/extension/src"], exts: ["ts"], skip: [TEST_FILE] }).map((file) => ({
		path: relative("apps/extension/src/wallet/services", file),
		text: readFileSync(join(REPO_ROOT, file), "utf8"),
	}))

	test("the pipelines above are all of them: a new one joins the table", () => {
		const calls = sources.flatMap(({ path, text }) => {
			const found = text.match(/\.(?:proveAndSend|sendTxTask)\(/g)
			return found ? [[path, found.length]] : []
		})
		expect(calls).toEqual([
			["execution/dapp-send-executor.ts", PIPELINES.length],
			// `proveAndSend` itself.
			["execution/execution-coordinator.ts", 1],
			// The person's own transfer, which answers the popup.
			["execution/transfer-executor.ts", 1],
		])
	})

	test("the layers this graph leaves out of a send's tail cannot reach the PXE themselves", () => {
		const tail = sources.filter(({ path }) => /^(?:account|dapp-interaction|wallet-sdk)\//.test(path))
		expect(new Set(tail.map(({ path }) => path.split("/")[0])).size).toBe(3)
		expect(
			tail.filter(({ text }) => /(?:services|\.\.)\/pxe\/|aztec-runtime\/pxe|utils\/offscreen/.test(text)).map(({ path }) => path),
		).toEqual([])
	})
})
