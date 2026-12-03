/**
 * Composition test: when a dApp's transport session ends, the approval window its call opened ends
 * as a deleted app row ends it. The REAL SDK handler, content wrapper, tab lifecycle, message
 * pipeline, dispatcher, DappInteractionService, WindowManager and operation journal run in-process;
 * the dApp side runs a real key exchange and encrypts its calls. Faked: the wallet's other services
 * (canned rows), the browser's tabs and windows. No PXE, no bb, no browser. See
 * `apps/extension/tests/COMPOSITION-TESTS.md`.
 */
import {
	deriveSessionKeys,
	encrypt,
	type ExportedPublicKey,
	exportPublicKey,
	generateKeyPair,
	importPublicKey,
} from "@aztec-labs/wallet-sdk/crypto"
import type { MessageSender } from "@aztec-labs/wallet-sdk/extension/handlers"
import { wireCall, wirePayload } from "@nulo/wallet-bridge/testing"
import { FakeBrowserApi, MockClock } from "@nulo/wallet-core/testing"
import { EventHandler } from "@nulo/wallet-core/utils"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

type Listener = (message: unknown, sender: MessageSender) => void
let attached: Listener | undefined
vi.mock("./content-message-relay", () => ({
	attachContentListener: (listener: Listener) => {
		attached = listener
	},
}))
vi.mock("@nulo/wallet-sdk-schema-patch/register", () => ({}))

import { ServiceCollection } from "@/wallet/base"
import type { ILogger } from "@/wallet/logger"
import { svc } from "@/wallet/services/composition-harness"
import { ACCOUNT_SERVICE_NAME } from "@/wallet/services/account/spec"
import { DappInteractionService } from "@/wallet/services/dapp-interaction/service"
import type { DappInteraction } from "@/wallet/services/dapp-interaction/spec"
import { AccessLevel, DAPP_SESSION_SERVICE_NAME } from "@/wallet/services/dapp-session/spec"
import { EXECUTION_SERVICE_NAME } from "@/wallet/services/execution/spec"
import { FPC_SERVICE_NAME } from "@/wallet/services/fpc/spec"
import { LEGAL_ACCEPTANCE_SERVICE_NAME } from "@/wallet/services/legal/spec"
import { NETWORK_RESET_SERVICE_NAME } from "@/wallet/services/network-reset/spec"
import { NETWORK_SERVICE_NAME } from "@/wallet/services/network/spec"
import { OperationJournalService } from "@/wallet/services/operation-journal/service"
import { ProfileDeletionState } from "@/wallet/services/profile/profile-deletion-state"
import { PROFILE_SERVICE_NAME } from "@/wallet/services/profile/spec"
import { TOKEN_SERVICE_NAME } from "@/wallet/services/token/spec"
import { WindowManager } from "@/wallet/services/window-manager/window-manager"
import { rowKeysForEveryProfile } from "@/wallet/storage/sealed-entity-storage.testing"
import { initWalletSdkHandler } from "./background"
import { MAX_SECURE_MESSAGE_CIPHERTEXT_CHARS } from "./content-script-validator"
import { chainInfoToChainId } from "./session-established"
import { fakeSdkPorts } from "./test-ports"

const ORIGIN = "https://dapp.example"
const TAB = 7
const OTHER_TAB = 9
const CHAIN_INFO = { chainId: "1", version: "1" }
const CHAIN = chainInfoToChainId({ chainInfo: CHAIN_INFO })
const ACCOUNT = `0x${"0a".repeat(32)}`
const NETWORK = { id: "net-1", chainId: CHAIN, name: "N", profileId: "p1" }
/** The app's one row, read by the dispatcher by origin and chain and by the interaction service by id. */
const ROW = {
	id: "row-1",
	profileId: "p1",
	chainId: String(CHAIN),
	dappMetadata: { name: "dapp.example", url: ORIGIN },
	permissions: [{ methods: [] }],
	accounts: [`aztec:${CHAIN}:${ACCOUNT}`],
	capabilityGrants: [{ capability: { type: "transaction", scope: "*" }, grantedAt: 0 }],
	capabilityRejections: [],
	confirmationLevel: AccessLevel.Transactions,
	expiry: Number.MAX_SAFE_INTEGER,
}
const SEND_ARGS = [wirePayload([wireCall(`0x${"11".repeat(32)}`, "transfer")]), { from: ACCOUNT }]
const FJ = [{ feeSettings: { paymentMethod: { kind: "fj" as const } } }]

const sendMessage = vi.fn<(tabId: number, message: unknown) => Promise<void>>()
const sender = (tab: number, document = ORIGIN): MessageSender =>
	({ tab: { id: tab, url: `${document}/` }, frameId: 0, origin: document, url: `${document}/` }) as MessageSender
const envelope = (type: string, sessionId: string | undefined, content?: unknown) => ({
	origin: "content-script",
	type,
	sessionId,
	content,
})
const sentTo = (tab: number, type: string) =>
	sendMessage.mock.calls.filter(([to, m]) => to === tab && (m as { type?: string }).type === type).map(([, m]) => m)

type TabListener = (tabId: number, changeInfo: { status?: string; url?: string }) => void
let tabUpdated: TabListener[] = []
let tabRemoved: Array<(tabId: number) => void> = []

async function harness() {
	const api = new FakeBrowserApi()
	api.reset()
	const logger: ILogger = { log: () => {} }
	const journal = new OperationJournalService(logger, api)
	const dapp = new DappInteractionService(logger, new WindowManager(api.windows, new MockClock(), logger))
	const executeOperations = vi.fn(async () => [{ status: "ok", result: "0xsent" }])
	const deletionState = new ProfileDeletionState()
	const onVerificationConfirmed = new EventHandler<{ verificationHash: string }>()
	const collection = new ServiceCollection()
	collection.add(
		svc(PROFILE_SERVICE_NAME, {
			onActiveProfileChanged: new EventHandler(),
			getActiveProfile: async () => ({ id: "p1" }),
			getProfiles: async () => [{ id: "p1" }],
			...(await rowKeysForEveryProfile()),
			getDeletionState: () => deletionState,
			setRestartPreparation: () => {},
			captureExecutionFence: async () => ({ profileId: "p1", epoch: deletionState.capture("p1"), session: 1 }),
			isFenceLive: () => true,
			refreshSession: async () => {},
		}),
	)
	collection.add(
		svc(NETWORK_SERVICE_NAME, {
			registerChainPurgeSubscriber: () => {},
			getNetworksRaw: async () => [NETWORK],
			getNetworks: async () => [NETWORK],
			servesChain: async () => true,
			servesLiveChain: async () => true,
			isChainQuarantined: async () => false,
		}),
	)
	const account = { address: ACCOUNT, chainId: CHAIN, name: "Owner" }
	collection.add(svc(ACCOUNT_SERVICE_NAME, { getAccounts: async () => [account], getAccount: async () => account }))
	collection.add(
		svc(EXECUTION_SERVICE_NAME, {
			executeOperations,
			claimPreviews: () => () => {},
			beginQueuedWait: () => {},
			endQueuedWait: () => {},
		}),
	)
	collection.add(
		svc(DAPP_SESSION_SERVICE_NAME, {
			onDappSessionDeleted: new EventHandler(),
			onVerificationRefused: new EventHandler(),
			onVerificationConfirmed,
			tryGetDappSessionByOriginAndChain: async (origin: string, chainId: string) =>
				origin === ORIGIN && chainId === ROW.chainId ? ROW : undefined,
			tryGetDappSession: async (id: string) => (id === ROW.id ? ROW : undefined),
			allowsNewSite: async () => false,
			setVerificationHash: async () => {},
		}),
	)
	collection.add(svc(FPC_SERVICE_NAME, {}))
	collection.add(svc(TOKEN_SERVICE_NAME, { getTokens: async () => [] }))
	collection.add(svc(LEGAL_ACCEPTANCE_SERVICE_NAME, { assertCurrent: async () => {} }))
	collection.add(svc(NETWORK_RESET_SERVICE_NAME, { waitForRunEnd: async () => {} }))
	collection.add(journal)
	collection.add(dapp)
	await collection.start()

	let nextWindow = 1
	const handler = initWalletSdkHandler(collection, logger, fakeSdkPorts({ create: async () => ({ id: nextWindow++ }) }))
	const wrapper = attached as Listener | undefined
	if (!wrapper) throw new Error("the wrapper was not attached to the relay")
	const deliver = (message: unknown, tab = TAB) => wrapper(message, sender(tab))
	const createSpy = vi.spyOn(api.windows, "create")
	const removeSpy = vi.spyOn(api.windows, "remove")
	const storage = (dapp as unknown as { storage: Map<string, DappInteraction> }).storage

	/** A page on `tab` connects as the remembered app, the person confirms its check, and the page
	 *  then holds the session key it encrypts its calls with. */
	const connect = async (sessionId: string, tab: number) => {
		deliver(
			envelope("discovery-request", undefined, {
				type: "aztec-wallet-discovery",
				requestId: sessionId,
				appId: "app",
				chainInfo: CHAIN_INFO,
			}),
			tab,
		)
		await vi.waitFor(() => expect(sentTo(tab, "discovery-approved")).toHaveLength(1))
		const keys = await generateKeyPair()
		deliver(
			envelope("key-exchange-request", sessionId, {
				type: "aztec-wallet-key-exchange-request",
				requestId: sessionId,
				publicKey: await exportPublicKey(keys.publicKey),
			}),
			tab,
		)
		await vi.waitFor(() => expect(sentTo(tab, "key-exchange-response")).toHaveLength(1))
		const response = sentTo(tab, "key-exchange-response")[0] as { content: { publicKey: ExportedPublicKey } }
		const { encryptionKey } = await deriveSessionKeys(keys, await importPublicKey(response.content.publicKey), true)
		const verificationHash = handler.getSession(sessionId)?.verificationHash as string
		onVerificationConfirmed.invoke({ verificationHash })
		/** The page sends `sendTx`; resolves with the request its approval window holds. */
		const sendTx = async (messageId: string): Promise<DappInteraction> => {
			const before = new Set(storage.keys())
			const payload = await encrypt(
				encryptionKey,
				JSON.stringify({ messageId, type: "sendTx", args: SEND_ARGS, appId: "app", chainInfo: CHAIN_INFO }),
			)
			deliver(envelope("secure-message", sessionId, payload), tab)
			let opened: DappInteraction | undefined
			await vi.waitFor(async () => {
				opened = [...storage.values()].find((x) => !before.has(x.id))
				expect(opened && (await windowOf(opened))).toBeTypeOf("number")
			})
			return opened as DappInteraction
		}
		return { sendTx }
	}
	const windowOf = async (interaction: DappInteraction) => {
		const index = createSpy.mock.calls.findIndex(([options]) => options.url?.endsWith(`requestId=${interaction.id}`))
		return (await createSpy.mock.results[index]?.value)?.id as number | undefined
	}
	/** The queued row the call's arrival filed, by the transport session it arrived on. */
	const rowOf = async (sessionId: string) => (await journal.getOperations()).find((op) => op.sessionId === sessionId)
	return { deliver, connect, windowOf, rowOf, storage, removeSpy, executeOperations, dapp }
}

beforeEach(() => {
	tabUpdated = []
	tabRemoved = []
	sendMessage.mockReset().mockResolvedValue(undefined)
	// The setup's `chrome` keeps its runtime ports, which every background service subscribes to.
	const base = globalThis.chrome
	vi.stubGlobal("chrome", {
		...base,
		runtime: { ...base.runtime, getURL: (p: string) => p },
		tabs: {
			sendMessage,
			onRemoved: { addListener: (listener: (tabId: number) => void) => tabRemoved.push(listener) },
			onUpdated: { addListener: (listener: TabListener) => tabUpdated.push(listener) },
		},
		action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
	})
	vi.stubGlobal("__VERSION__", "test")
})
afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

type Harness = Awaited<ReturnType<typeof harness>>

/** Turns for a window end that a regression would deliver, so a "still open" read is not early. */
const settle = async () => {
	for (let i = 0; i < 50; i++) await Promise.resolve()
}

describe("a dApp session's end ends the approval window its call opened", () => {
	test.each([
		["the dApp's own disconnect request", (h: Harness) => h.deliver(envelope("disconnect-request", "s1"))],
		[
			"a secure message past the size bound",
			(h: Harness) =>
				h.deliver(envelope("secure-message", "s1", { iv: "", ciphertext: "A".repeat(MAX_SECURE_MESSAGE_CIPHERTEXT_CHARS + 1) })),
		],
		[
			"its tab closing",
			() => {
				for (const listener of tabRemoved) listener(TAB)
			},
		],
		[
			"its tab navigating to another origin",
			() => {
				for (const listener of tabUpdated) listener(TAB, { status: "loading", url: "https://elsewhere.example/" })
			},
		],
	])("%s closes the window, files the row as refused, and Confirm runs nothing", async (_name, end) => {
		const h = await harness()
		const page = await h.connect("s1", TAB)
		const request = await page.sendTx("m1")
		const window = await h.windowOf(request)

		end(h)

		await vi.waitFor(() => expect(h.removeSpy).toHaveBeenCalledWith(window))
		await vi.waitFor(async () => expect((await h.rowOf("s1"))?.progress.stage).toBe("failed"))
		expect((await h.rowOf("s1"))?.error?.kind).toBe("wallet_refused")
		await expect(h.dapp.approveInteraction(request.id, FJ)).rejects.toThrow("Invalid id")
		expect(h.executeOperations).not.toHaveBeenCalled()
		expect(h.storage.size).toBe(0)
	})

	test("another tab's session of the same app keeps its window, which still approves and answers", async () => {
		const h = await harness()
		const ending = await h.connect("s1", TAB)
		const staying = await h.connect("s2", OTHER_TAB)
		await ending.sendTx("m1")
		const request = await staying.sendTx("m2")
		const window = await h.windowOf(request)

		h.deliver(envelope("disconnect-request", "s1"))
		expect(sentTo(TAB, "session-disconnected")).toHaveLength(1)
		await settle()

		expect(h.removeSpy).not.toHaveBeenCalledWith(window)
		expect(h.storage.has(request.id)).toBe(true)
		await h.dapp.approveInteraction(request.id, FJ)
		await vi.waitFor(() => expect(sentTo(OTHER_TAB, "secure-response")).toHaveLength(1))
		expect(h.executeOperations).toHaveBeenCalledTimes(1)
	})
})
