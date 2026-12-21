/**
 * Composition test: a dApp's `registerSender` through the REAL wallet-sdk dispatcher, the REAL
 * ExecutionService and the REAL DappSessionService and its registration counts, over fake storage
 * and a PXE client typed against the real one that only records `registerSender` calls; it lives in
 * this `*.test.ts`, so it never reaches a bundle. No sandbox, PXE, bb or browser
 * (`apps/extension/tests/COMPOSITION-TESTS.md`).
 */
import "@nulo/wallet-sdk-schema-patch/register"
import { beforeAll, describe, expect, test, vi } from "vitest"
import { WalletSchema } from "@aztec-labs/aztec.js/wallet"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import { ScopeViolationError } from "@nulo/extension-messaging/errors"
import { type IDappInteractionRunner, WalletSdkDispatcher } from "@nulo/wallet-bridge"
import { withHeader } from "@nulo/wallet-bridge/testing"
import { FakeBrowserApi } from "@nulo/wallet-core/testing"
import { EventHandler } from "@nulo/wallet-core/utils"
import { NOOP_PROOF_GATE } from "@/e2e/proof-gate"
import { ServiceCollection } from "@/wallet/base"
import { ConfigStore } from "@/wallet/config"
import { LoggerStore } from "@/wallet/logger"
import { AccountService } from "@/wallet/services/account/service"
import { AuthRegistryService } from "@/wallet/services/auth-registry/service"
import { svc } from "@/wallet/services/composition-harness"
import { ContactService } from "@/wallet/services/contact/service"
import { APP_REGISTRATIONS_PER_CHAIN } from "@/wallet/services/dapp-session/registration-allowance"
import { DappSessionService } from "@/wallet/services/dapp-session/service"
import { AccessLevel, type GrantedCapabilityRecord } from "@/wallet/services/dapp-session/spec"
import { FpcService } from "@/wallet/services/fpc/service"
import { LegalAcceptanceService } from "@/wallet/services/legal/service"
import { NetworkService } from "@/wallet/services/network/service"
import { OperationJournalService } from "@/wallet/services/operation-journal/service"
import { PriceService } from "@/wallet/services/price/service"
import { ProfileDeletionState, type ExecutionFence } from "@/wallet/services/profile/profile-deletion-state"
import { ProfileService } from "@/wallet/services/profile/service"
import type { PxeServiceClient } from "@/wallet/services/pxe/client"
import { TaskService } from "@/wallet/services/task/service"
import { TokenService } from "@/wallet/services/token/service"
import { OriginType, TransactionService } from "@/wallet/services/transaction/service"
import { toWalletResponseError } from "@/wallet/services/wallet-sdk/error-envelope"
import { rowKeysForEveryProfile } from "@/wallet/storage/sealed-entity-storage.testing"
import { sealedEntityStorage } from "@/wallet/storage/stores"
import { ExecutionService } from "./service"

const NETWORK = {
	id: "net1",
	profileId: "p1",
	chainId: 1,
	l1ChainId: 5,
	primaryEndpointId: "ep1",
	endpoints: [{ id: "ep1", rpcUrl: "http://fake" }],
}
const APP_A = "https://a.example"
const APP_B = "https://b.example"
const SCOPE_ENVELOPE = toWalletResponseError(
	new ScopeViolationError("Scope violation: requested account not authorized for this dApp session"),
)
const USED_UP_ENVELOPE = {
	code: -32005,
	message: "This app has no registrations left on this network.",
	data: { walletErrorCode: "REGISTRATIONS_USED_UP" },
}

const addressAt = (i: number) => AztecAddress.fromNumberUnsafe(i + 1).toString()

async function makeHarness() {
	const api = new FakeBrowserApi()
	api.reset()
	const logger = new LoggerStore(new ConfigStore())
	const deletionState = new ProfileDeletionState()
	const captureExecutionFence = async (): Promise<ExecutionFence> => ({ profileId: "p1", epoch: deletionState.capture("p1"), session: 1 })
	const macKey = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"])
	const registerSender = vi.fn<PxeServiceClient["registerSender"]>(async (_network, address) => address)
	const recording: Pick<PxeServiceClient, "registerSender"> = { registerSender }
	const pxeClient = { ...recording, onProvePhase: { add: () => {} } } as unknown as PxeServiceClient
	/** Holds the dispatcher's network read, between the session read and the execution. */
	let networkHeld: Promise<void> = Promise.resolve()
	const getNetworksRaw = vi.fn(async () => {
		await networkHeld
		return [NETWORK]
	})

	const collection = new ServiceCollection()
	collection.add(
		svc(ProfileService.name, {
			getActiveProfile: async () => ({ id: "p1" }),
			getProfiles: async () => [{ id: "p1" }],
			getDeletionState: () => deletionState,
			captureExecutionFence,
			deriveDappSessionMacKey: async () => macKey,
			setExpiryDeferral: () => {},
			onActiveProfileChanged: new EventHandler<unknown>(),
			...(await rowKeysForEveryProfile()),
		}),
	)
	collection.add(svc(NetworkService.name, { getNetwork: async () => NETWORK }))
	collection.add(svc(AccountService.name, {}))
	collection.add(svc(TransactionService.name, { onTransactionUpdated: { add: () => {} } }))
	const addTokenAuthorized = vi.fn(async () => ({}))
	const parseTokenInterface = vi.fn(async () => ({
		getNameFn: { name: "get_name" },
		getSymbolFn: { name: "get_symbol" },
		getDecimalsFn: { name: "get_decimals" },
		balanceOfPublicFn: { name: "balance_of_public" },
	}))
	collection.add(svc(TokenService.name, { addTokenAuthorized, parseTokenInterface }))
	collection.add(svc(FpcService.name, { onFpcUpdated: { add: () => {} }, onFpcDeleted: { add: () => {} } }))
	collection.add(svc(ContactService.name, {}))
	collection.add(svc(AuthRegistryService.name, {}))
	collection.add(svc(LegalAcceptanceService.name, { assertCurrent: async () => {} }))
	collection.add(new OperationJournalService(logger, api))
	collection.add(svc(TaskService.name, { startNewTask: () => ({ complete: vi.fn(), fail: vi.fn(), cancel: vi.fn() }) }))
	collection.add(svc(PriceService.name, {}))
	const sessions = new DappSessionService(logger, api)
	collection.add(sessions)
	const execution = new ExecutionService(logger, NOOP_PROOF_GATE, () => pxeClient)
	collection.add(execution)
	await collection.start()

	/** Every capability window the dispatcher opens, each approved as asked. */
	const capabilityWindows: unknown[][] = []
	const interaction = {
		requestCapabilities: async (params: { delta: unknown[] }) => {
			capabilityWindows.push(params.delta)
			return { granted: params.delta }
		},
	} as unknown as IDappInteractionRunner
	const dispatcher = new WalletSdkDispatcher(
		{ getNetworksRaw } as never,
		{ provisionDefaultAccount: async () => {}, getAccounts: async () => [] } as never,
		execution,
		interaction,
		sessions,
		logger,
	)
	/** A connected app holding, by default, the address-book grant `registerSender` needs. */
	const connect = async (origin: string, data: Record<string, unknown> = { addressBook: true }) => {
		const row = await sessions.addDappSession({ url: origin }, [], [], AccessLevel.Transactions, String(NETWORK.chainId), "p1")
		await sessions.setCapabilityGrants(row.id, [
			{ capability: { type: "data", ...data }, grantedAt: 1 },
		] as unknown as GrantedCapabilityRecord[])
		const ctx = { chainId: NETWORK.chainId, profileId: "p1", origin, sessionId: `wire-${origin}`, fence: await captureExecutionFence() }
		return {
			sessionId: row.id,
			register: (address: string) => dispatcher.dispatch("registerSender", [address], ctx),
			batch: (address: string) => dispatcher.dispatch("batch", [[{ name: "registerSender", args: [address] }]], ctx),
			call: (method: string, args: unknown[]) => dispatcher.dispatch(method as never, args, ctx),
		}
	}
	// biome-ignore lint/suspicious/noExplicitAny: the counts are asserted field by field
	const counts = async (): Promise<any> =>
		sealedEntityStorage("dappRegistrations", api.storage.local, (await rowKeysForEveryProfile()).rowKeys).get("p1")
	const holdNetwork = () => {
		let release = () => {}
		networkHeld = new Promise((resolve) => {
			release = resolve
		})
		return release
	}
	/** The profile deleted, then imported again under the same id: a new incarnation is live. */
	const deleteAndReimport = async () => {
		deletionState.beginDeletion("p1")
		await sessions.purgeForProfile("p1")
		deletionState.release("p1")
	}
	return {
		connect,
		sessions,
		capabilityWindows,
		registerSender,
		counts,
		holdNetwork,
		getNetworksRaw,
		deleteAndReimport,
		api,
		execution,
		addTokenAuthorized,
		captureExecutionFence,
	}
}

const refusalOf = (call: Promise<unknown>) =>
	call.then(
		() => undefined,
		(error: unknown) => toWalletResponseError(error),
	)

describe("a dApp's registrations through the dispatcher spend its app's count", () => {
	test("past its share an app's repeat passes and a new sender, a batch leg included, reads used up; another app spends its own", async () => {
		const { connect, registerSender, counts } = await makeHarness()
		const a = await connect(APP_A)
		const spent = Array.from({ length: APP_REGISTRATIONS_PER_CHAIN }, (_, i) => addressAt(i))
		for (const address of spent) await a.register(address)

		await a.register(addressAt(0))
		expect(registerSender).toHaveBeenCalledTimes(APP_REGISTRATIONS_PER_CHAIN + 1)
		expect(await refusalOf(a.register(addressAt(500)))).toEqual(USED_UP_ENVELOPE)
		expect(await refusalOf(a.batch(addressAt(501)))).toEqual(USED_UP_ENVELOPE)
		expect(registerSender).toHaveBeenCalledTimes(APP_REGISTRATIONS_PER_CHAIN + 1)

		const b = await connect(APP_B)
		await b.register(addressAt(0))
		expect(registerSender).toHaveBeenCalledTimes(APP_REGISTRATIONS_PER_CHAIN + 2)
		expect(await counts()).toEqual({
			[NETWORK.chainId]: {
				total: APP_REGISTRATIONS_PER_CHAIN + 1,
				apps: { [APP_A]: APP_REGISTRATIONS_PER_CHAIN, [APP_B]: 1 },
				senders: { [APP_A]: spent, [APP_B]: [addressAt(0)] },
			},
		})
	})

	test("an app without the address-book grant is still refused as outside its permissions, and spends nothing", async () => {
		const { connect, registerSender, api } = await makeHarness()
		const a = await connect(APP_A, { privateEvents: { contracts: [addressAt(9)] } })
		expect(await refusalOf(a.register(addressAt(0)))).toEqual(SCOPE_ENVELOPE)
		expect(registerSender).not.toHaveBeenCalled()
		expect(await api.storage.local.get("nulo:core:dappRegistrations@p1")).toEqual({})
	})

	test("a registration authorized before its profile's deletion and re-import counts nothing and writes nothing", async () => {
		const { connect, registerSender, holdNetwork, getNetworksRaw, deleteAndReimport, api } = await makeHarness()
		const a = await connect(APP_A)
		const release = holdNetwork()
		const call = a.register(addressAt(0)).then(
			() => "admitted",
			() => "refused",
		)
		await vi.waitFor(() => expect(getNetworksRaw).toHaveBeenCalled())
		await deleteAndReimport()
		release()
		expect(await call).toBe("refused")
		expect(registerSender).not.toHaveBeenCalled()
		expect(await api.storage.local.get("nulo:core:dappRegistrations@p1")).toEqual({})
	})
})

describe("a dApp's token add through the facade", () => {
	test("commits under the fence that authorized it, never a fresh capture", async () => {
		const { execution, addTokenAuthorized, captureExecutionFence } = await makeHarness()
		const fence = await captureExecutionFence()
		const op = { kind: "register_token", networkId: NETWORK.id, address: addressAt(7), accountAddress: addressAt(8) } as never
		const shown = { name: "Test USDC", symbol: "USDC", decimals: 6, classId: `0x${"c1".repeat(32)}` }
		const approval = { interactionId: "i-1", index: 0, tokenMetadata: shown }

		const results = await execution.executeOperations(
			[op],
			{ type: OriginType.DAPP, name: APP_A },
			undefined,
			undefined,
			[approval],
			fence,
		)

		expect(results).toEqual([{ status: "ok", result: undefined }])
		expect(addTokenAuthorized).toHaveBeenCalledTimes(1)
		expect((addTokenAuthorized.mock.calls[0] as unknown[])[0]).toBe(fence)
	})
})

describe("an app's limit is the person's alone", () => {
	// __VERSION__ is a build-time define; the answer to requestCapabilities reads it.
	beforeAll(() => {
		;(globalThis as { __VERSION__?: string }).__VERSION__ = "test"
	})

	/** Every field a crafted call could hope a writer copies into the counts. */
	const hopes = { limit: 128, share: 128, shares: { [APP_A]: 128 }, origin: APP_A }
	const crafted = { type: "registrations", ...hopes }
	const classes = { type: "contractClasses", classes: [`0x${"0c".repeat(32)}`], canGetMetadata: true, ...hopes }

	test("no dApp call or capability raises it; the person's raise lets the next registration through", async () => {
		const { connect, sessions, capabilityWindows, registerSender, counts } = await makeHarness()
		const a = await connect(APP_A)
		for (let i = 0; i < APP_REGISTRATIONS_PER_CHAIN; i++) await a.register(addressAt(i))

		const methods = Object.keys(WalletSchema)
		expect(methods).toEqual(
			expect.arrayContaining(["registerSender", "registerContract", "batch", "requestCapabilities", "registerToken"]),
		)
		for (const method of methods) {
			await a.call(method, [crafted]).catch(() => undefined)
			await a.call(method, [crafted, crafted]).catch(() => undefined)
		}
		await a.call("requestCapabilities", [withHeader({ capabilities: [classes, crafted] })])
		expect(capabilityWindows).toHaveLength(1)
		expect((await sessions.getCapabilityGrants(a.sessionId)).map((g) => g.capability.type)).toContain("contractClasses")
		await a
			.call("batch", [
				[
					{ name: "requestCapabilities", args: [withHeader({ capabilities: [crafted] })] },
					{ name: "registerSender", args: [addressAt(600)] },
				],
			])
			.catch(() => undefined)

		expect(Object.keys((await counts())[NETWORK.chainId])).not.toContain("shares")
		expect(await refusalOf(a.register(addressAt(500)))).toEqual(USED_UP_ENVELOPE)
		expect(registerSender).toHaveBeenCalledTimes(APP_REGISTRATIONS_PER_CHAIN)

		await sessions.setRegistrationShare(a.sessionId, 64)
		await a.register(addressAt(500))
		expect(registerSender).toHaveBeenCalledTimes(APP_REGISTRATIONS_PER_CHAIN + 1)
		expect(await sessions.getRegistrationUse(a.sessionId)).toEqual({ used: 33, limit: 64, networkUsed: 33, networkTotal: 128 })
	})
})
