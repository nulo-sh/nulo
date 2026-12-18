/**
 * The Send page with its cards stubbed: the person step, what the footer does with a press, what the
 * review sheet authorises, and what the submit tail does with the promise. The fee card's real
 * behaviour, and the tag ⇔ warning equivalence it feeds, is `send.integration.test.ts`.
 */
import { createTestingPinia } from "@pinia/testing"
import { flushPromises, mount } from "@vue/test-utils"
import { EventHandler } from "@nulo/wallet-core/utils"
import { ImportedAccountUnusableError, JobCancelledError, TermsAcceptanceRequiredError } from "@nulo/extension-messaging/errors"
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest"
import { nextTick, reactive } from "vue"
import { flaggedKeysOf, listKeyOf } from "@/utils/token-flag"
import { TEST_FLAGGED, TEST_ICONS } from "@/wallet/services/token-list/list.fixture"

const ACCOUNT = "0xacct"
const DESTINATION = `0x2${"b".repeat(63)}`
/** A second payee, on the curve like `DESTINATION`. */
const BEN = "0x1259300cc3f28f7051594427d01711cacf0a7c1eecd0035e5ee8f744e3ca4059"
const HASH = `0x${"e".repeat(64)}`
const UNLEASHED_URL = "https://testnet.app.unleashed.systems"
const TOKEN = {
	id: 7,
	contract: `0x${"c".repeat(64)}`,
	symbol: "TST",
	decimals: 6,
	chainId: 111,
	hasPrivateTransfers: true,
	hasPublicTransfers: true,
	hasPrivateBalances: true,
	hasPublicBalances: true,
}
const BALANCE = { id: "b1", account: ACCOUNT, token: TOKEN, privateBalance: "5000000", publicBalance: "3000000", updatedAt: 1 }

const mocks = vi.hoisted(() => ({
	executeTransfer: vi.fn(),
	estimateTransferFee: vi.fn(),
	cancelEstimate: vi.fn(async () => {}),
	executionDisconnect: vi.fn(),
	getTokens: vi.fn(),
	getSignedListedClasses: vi.fn(async (): Promise<string[]> => []),
	getTokenBalances: vi.fn(),
	getContacts: vi.fn(async (): Promise<unknown[]> => []),
	openToast: vi.fn(),
	routerBack: vi.fn(),
	routerReplace: vi.fn(),
	routerPush: vi.fn(),
	legalStatus: vi.fn(async () => "current"),
	refreezeQuote: vi.fn(),
	focusAmount: vi.fn(),
	exitFiat: vi.fn(),
	applyRemedy: vi.fn(),
	getOperations: vi.fn(async (_filter: unknown): Promise<unknown[]> => []),
	flagged: { current: [] as string[] },
	icons: { current: {} as Record<string, string> },
}))

vi.mock("@/wallet/services/execution/client", () => ({
	ExecutionServiceClient: vi.fn(function () {
		return {
			connect: vi.fn(),
			disconnect: mocks.executionDisconnect,
			executeTransfer: mocks.executeTransfer,
			estimateTransferFee: mocks.estimateTransferFee,
			cancelEstimate: mocks.cancelEstimate,
			onEstimateStarted: { add: vi.fn(), remove: vi.fn() },
		}
	}),
}))
vi.mock("@/wallet/services/token/client", () => ({
	TokenServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			onTokenAdded: liveBus(),
			onTokenUpdated: liveBus(),
			onTokenDeleted: liveBus(),
			onSeedStatusChanged: liveBus(),
			getTokens: mocks.getTokens,
			getSignedListedClasses: mocks.getSignedListedClasses,
		}
	}),
}))
vi.mock("@/wallet/services/token-balance/client", () => ({
	TokenBalanceServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			onConnected: new EventHandler(),
			onTokenBalanceAdded: new EventHandler(),
			onTokenBalanceUpdated: new EventHandler(),
			onTokenBalanceDeleted: new EventHandler(),
			getTokenBalances: mocks.getTokenBalances,
		}
	}),
}))
vi.mock("@/wallet/services/contact/client", () => ({
	ContactServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			onContactAdded: liveBus(),
			onContactUpdated: liveBus(),
			onContactDeleted: liveBus(),
			getContacts: mocks.getContacts,
		}
	}),
}))
// The app store's in-flight mirror and the page's short-lived reads both build one; every instance
// reads the one journal `mocks.getOperations` answers for.
vi.mock("@/wallet/services/operation-journal/client", () => ({
	OperationJournalServiceClient: vi.fn(function () {
		return {
			connect: vi.fn(async () => {}),
			disconnect: vi.fn(),
			getOperations: vi.fn((filter: unknown) => mocks.getOperations(filter)),
			getOperation: vi.fn(async () => undefined),
			onConnected: new EventHandler(),
			onOperationAdded: new EventHandler(),
			onOperationUpdated: new EventHandler(),
			onOperationDeleted: new EventHandler(),
		}
	}),
}))
vi.mock("@/wallet/services/price/client", () => ({
	PriceServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			onQuotesUpdated: new EventHandler(),
			onConnected: new EventHandler(),
			getQuotes: vi.fn(async () => ({
				quotes: {},
				pricedTokens: {},
				flaggedTokens: mocks.flagged.current,
				tokenIcons: mocks.icons.current,
				bridgeIcons: {},
			})),
			refreshIfStale: vi.fn(async () => ({
				quotes: {},
				pricedTokens: {},
				flaggedTokens: mocks.flagged.current,
				tokenIcons: mocks.icons.current,
				bridgeIcons: {},
			})),
		}
	}),
}))
vi.mock("@/wallet/services/transaction/client", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/wallet/services/transaction/client")>()),
	TransactionServiceClient: vi.fn(function () {
		return { connect: vi.fn(), disconnect: vi.fn(), onTransactionAdded: new EventHandler(), onTransactionUpdated: new EventHandler() }
	}),
}))
vi.mock("@/utils/core", () => ({
	managers: {
		legal: {
			onAcceptanceChanged: new EventHandler(),
			onConnected: new EventHandler(),
			getStatus: mocks.legalStatus,
			accept: vi.fn(),
		},
	},
}))
vi.mock("@/composables/toast.js", () => ({
	useToast: () => ({ openToast: mocks.openToast }),
}))
const route = reactive({ name: "popup-send", path: "/popup/send", query: {} as Record<string, string>, meta: {} })
vi.mock("vue-router", () => ({
	useRoute: () => route,
	useRouter: () => ({ back: mocks.routerBack, replace: mocks.routerReplace, push: mocks.routerPush }),
	RouterLink: { template: "<a><slot /></a>" },
}))

import { REVIEW_ARM_MS } from "@/composables/useSendReview"
import { CHAIN_IDS } from "@/utils/chain-ids"
import { PriceServiceClient } from "@/wallet/services/price/client"
import { TEST_PRICED_TOKENS, TEST_TOKENS } from "@/wallet/services/token-list/list.fixture"
import { TRANSFER_STATUS_UNKNOWN_COPY, TRANSFER_TERMS_COPY } from "@/popup/utils/transfer-failure-copy"
import { IMPORTED_UNUSABLE_TOAST } from "@/components/stale-network/copy"
import { useAppStore } from "@/stores/app.store"
import { useCacheStore } from "@/stores/cache.store"
import { usePopupStore } from "@/stores/popup.store"
import { ContactServiceClient } from "@/wallet/services/contact/client"
import { OperationJournalServiceClient } from "@/wallet/services/operation-journal/client"
import { TokenBalanceServiceClient } from "@/wallet/services/token-balance/client"
import { TokenServiceClient } from "@/wallet/services/token/client"
import { TransferType } from "@/wallet/services/transaction/client"
import { installChromeStorage } from "../../../tests/helpers/chrome-storage-mock"
import { held, holdReads, liveBus } from "../../../tests/helpers/held-read"
import { sendEvent } from "../../../tests/helpers/send-event"
import Send from "./send.vue"

const STUBS = {
	Flex: { template: '<div v-bind="$attrs"><slot /></div>', inheritAttrs: false },
	Text: { template: "<span><slot /></span>" },
	Icon: { template: "<i />" },
	Skeleton: { template: '<span data-testid="stub-skeleton" />' },
	Banner: { template: '<div data-testid="stub-banner"><slot /></div>' },
	Button: {
		template: '<button v-bind="$attrs" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>',
		props: ["variant", "size", "disabled", "loading", "wide"],
		emits: ["click"],
		inheritAttrs: false,
	},
	SelectTokenCard: {
		name: "SelectTokenCard",
		template:
			"<div data-testid=\"stub-token-card\" :data-loading=\"loading ? 'true' : 'false'\" :data-failed=\"failed ? 'true' : 'false'\" :data-symbol=\"token?.symbol\" @click=\"$emit('retry')\" />",
		props: ["token", "loading", "failed", "onTokenAdded", "flagged", "icon"],
		emits: ["retry"],
	},
	// The field's own wrapper testid is what the page focuses into on the way back to the person step.
	RecipientField: {
		name: "RecipientField",
		template:
			'<div data-testid="send-destination-field"><input data-testid="stub-recipient" :value="searchTerm" @input="$emit(\'update:searchTerm\', $event.target.value)" /></div>',
		props: ["searchTerm", "selectedContact", "candidates"],
		emits: ["update:searchTerm", "update:selectedContact"],
	},
	AmountCard: {
		name: "AmountCard",
		template:
			'<input data-testid="stub-amount" :data-token="token?.symbol" :data-balance="tokenBalanceByType" :data-side="side" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
		props: [
			"modelValue",
			"rested",
			"fiatMode",
			"fiatGuard",
			"token",
			"tokenBalanceByType",
			"balanceRawByType",
			"balanceState",
			"liveQuote",
			"proxyTicker",
			"exceedsBalance",
			"side",
		],
		emits: ["update:modelValue", "update:rested", "update:fiatMode", "update:fiatGuard"],
		methods: { refreezeQuote: mocks.refreezeQuote, focusAmount: mocks.focusAmount, exitFiat: mocks.exitFiat, convertNow() {} },
	},
	FeeSettingsCard: {
		name: "FeeSettingsCard",
		template: '<div data-testid="stub-fee-card" :data-origin="originPrivacy" />',
		props: [
			"profile",
			"network",
			"account",
			"feeEstimate",
			"isEstimating",
			"isQueued",
			"queuedCap",
			"estimateFailed",
			"estimateSlow",
			"originPrivacy",
			"txShape",
			"amountTyped",
			"modelValue",
			"needsFeeJuice",
			"payer",
			"feeDisplay",
			"accountUnusable",
			"notices",
			"remedy",
		],
		emits: [
			"update:modelValue",
			"update:needsFeeJuice",
			"update:payer",
			"update:feeDisplay",
			"update:accountUnusable",
			"update:notices",
			"update:remedy",
			"retryEstimate",
		],
		methods: { applyRemedy: mocks.applyRemedy },
	},
	// The popup family under the real review sheet: what the sheet hands it, without trap or teleport.
	Popup: {
		name: "Popup",
		template: '<div v-if="show" data-testid="stub-popup" :data-order="displaceIdx"><slot /></div>',
		props: { show: Boolean, displaceIdx: Number, closeOnEscape: Boolean, initialFocus: [String, Boolean, Function] },
		emits: ["onClose"],
	},
	PopupCard: { template: '<div data-testid="stub-card" :data-depth="displaceIdx"><slot /></div>', props: ["displaceIdx"] },
	PopupHeader: {
		template:
			'<div><slot name="title" /><button v-if="closable" data-testid="popup-close-btn" @click="$emit(\'onClose\')">x</button></div>',
		props: { closable: { type: Boolean, default: false } },
		emits: ["onClose"],
	},
}

type W = ReturnType<typeof mount>
type Method = { settings: unknown; payer: unknown }
/** The account's own Fee Juice: the one payer that names it. */
const FJ: Method = { settings: { paymentMethod: { kind: "fj" } }, payer: { type: "fj", isProtocol: false } }
/** A protocol sponsor: hidden, one tap. */
const SPONSOR: Method = {
	settings: { paymentMethod: { kind: "fpc", fpcId: "s1" } },
	payer: { type: "fpc", fpcId: "s1", isProtocol: true },
}
/** The PrivateFPC the wallet derives: hidden, paid from private Fee Juice. */
const PRIVATE_FPC: Method = {
	settings: { paymentMethod: { kind: "fpc", fpcId: "p1" } },
	payer: { type: "private_fpc", fpcId: "p1", isProtocol: true },
}

/** The identity the page reads for; a cold tab's settles after mount. Balance rows land only for
 *  its chain. */
function setIdentity(appStore: ReturnType<typeof useAppStore>, chainId = TOKEN.chainId) {
	appStore.profile = { id: "p1" } as never
	appStore.network = { id: "n1", chainId } as never
	appStore.account = { address: ACCOUNT } as never
}

/** What a landed estimate answers when a test names none. */
const LANDED = { maxFee: "1000", gasDetails: {} }

/** The page debounces its estimate by 800 ms; this lets the current input's estimate land. */
async function estimateLands() {
	await vi.advanceTimersByTimeAsync(800)
	await flushPromises()
}

/** The person step's way to the form for a pasted address: the field takes it, then Pay this address. */
async function toForm(w: W, address = DESTINATION) {
	await w.get('[data-testid="stub-recipient"]').setValue(address)
	await w.get('[data-testid="send-pay-address"]').trigger("click")
	await flushPromises()
}

async function mountSend(
	opts: {
		errorHandler?: (error: unknown) => void
		realTokenCard?: boolean
		realAmountCard?: boolean
		cold?: boolean
		chainId?: number
		/** Pays `DESTINATION` from the person step once the mount's reads settle. */
		form?: boolean
	} = {},
) {
	vi.useFakeTimers()
	installChromeStorage()
	const pinia = createTestingPinia({ stubActions: false })
	const appStore = useAppStore(pinia)
	appStore.isLogined = true
	if (!opts.cold) setIdentity(appStore, opts.chainId)
	const cacheStore = useCacheStore(pinia)
	const popupStore = usePopupStore(pinia)
	const w = mount(Send, {
		attachTo: document.body,
		global: {
			plugins: [pinia],
			stubs: { ...STUBS, ...(opts.realTokenCard && { SelectTokenCard: false }), ...(opts.realAmountCard && { AmountCard: false }) },
			config: opts.errorHandler ? { errorHandler: opts.errorHandler } : {},
		},
	})
	await flushPromises()
	if (opts.form) await toForm(w)
	return { w, appStore, cacheStore, popupStore }
}

/** What the fee card would hand the page for a resolved method. */
async function feeCard(w: W, method: Method | null) {
	const card = w.findComponent({ name: "FeeSettingsCard" }).vm
	card.$emit("update:payer", method?.payer ?? null)
	card.$emit("update:modelValue", method?.settings ?? null)
	await nextTick()
}

/** A complete, sendable form for `DESTINATION`, a sponsor paying unless told otherwise. */
async function fillForm(w: W, method: Method | null = SPONSOR) {
	await toForm(w)
	await w.get('[data-testid="stub-amount"]').setValue("1.5")
	await feeCard(w, method)
	await estimateLands()
}

const submit = (w: W) => w.get('[data-testid="send-submit"]')
const sheetOpen = (w: W) => w.get('[data-testid="send-review-sheet"]').attributes("data-open") === "true"
const sendNow = (w: W) => w.get('[data-testid="send-review-submit"]')
/** The review's "Your address" row, and the warning's shape when the fee names the account. */
const reviewYou = (w: W) => w.get('[data-testid="send-review-row-you"]').attributes("data-visibility")
const reviewShape = (w: W) => {
	const box = w.find('[data-testid="send-review-warning"]')
	return box.exists() ? box.attributes("data-notice-shape") : undefined
}
/** The review's own Popup: the fee sheet's comes first in the page. */
const reviewPopup = (w: W) => w.getComponent({ name: "SendReviewSheet" }).getComponent({ name: "Popup" })
/** The publish line's region, which carries the facts' `you` cell. */
const publishLine = (w: W) => w.find("[data-you]")
/** The side a group's checked radio names. */
const checkedSide = (w: W, group: "from" | "to") =>
	(["private", "public"] as const).filter((s) => (w.get(`[data-testid="send-${group}-${s}"]`).element as HTMLInputElement).checked)
const pickSide = (w: W, group: "from" | "to", side: "private" | "public") => w.get(`[data-testid="send-${group}-${side}"]`).setValue(true)
/** The primary press opens the review; its Send now, once armed, sends. */
async function reviewAndSend(w: W) {
	await submit(w).trigger("click")
	vi.advanceTimersByTime(REVIEW_ARM_MS)
	await nextTick()
	await sendNow(w).trigger("click")
}
const awaitingIds = (store: ReturnType<typeof useAppStore>) => store.awaitingTransactions.map((row) => row.id)
const lastClient = <T>(ctor: unknown) => (ctor as { mock: { results: { value: T }[] } }).mock.results.at(-1)?.value as T
const balanceUpdated = () => lastClient<{ onTokenBalanceUpdated: EventHandler<unknown> }>(TokenBalanceServiceClient).onTokenBalanceUpdated
const balanceAdded = () => lastClient<{ onTokenBalanceAdded: EventHandler<unknown> }>(TokenBalanceServiceClient).onTokenBalanceAdded

/** A transfer the test settles by hand. */
function pendingTransfer() {
	let resolve: (hash: string) => void = () => {}
	let reject: (err: unknown) => void = () => {}
	mocks.executeTransfer.mockImplementation(
		() =>
			new Promise<string>((res, rej) => {
				resolve = res
				reject = rej
			}),
	)
	return { resolve: (hash = HASH) => resolve(hash), reject: (err: unknown) => reject(err) }
}

beforeEach(() => {
	document.body.innerHTML = '<div id="popup"></div>'
	mocks.getTokens.mockResolvedValue([TOKEN])
	mocks.getTokenBalances.mockResolvedValue([BALANCE])
	mocks.getContacts.mockResolvedValue([])
	mocks.getOperations.mockResolvedValue([])
	mocks.executeTransfer.mockResolvedValue(undefined)
	mocks.estimateTransferFee.mockResolvedValue(LANDED)
	mocks.legalStatus.mockResolvedValue("current")
	vi.spyOn(console, "error").mockImplementation(() => {})
	vi.spyOn(console, "debug").mockImplementation(() => {})
})
afterEach(() => {
	mocks.flagged.current = []
	mocks.icons.current = {}
	vi.clearAllMocks()
	vi.restoreAllMocks()
	vi.useRealTimers()
	document.body.innerHTML = ""
})

describe("send page — the submit tail", () => {
	test("Send now posts the awaiting row, fires the transfer with the snapshotted args, and leaves", async () => {
		const { w, appStore } = await mountSend()
		await fillForm(w)
		expect(submit(w).attributes("disabled")).toBeUndefined()
		expect(submit(w).text()).toBe("Review send")

		await reviewAndSend(w)

		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		expect(mocks.executeTransfer).toHaveBeenCalledWith(
			"n1",
			ACCOUNT,
			TOKEN.id,
			TOKEN.contract,
			TransferType.Private,
			DESTINATION,
			1_500_000n,
			SPONSOR.settings,
			undefined,
			undefined,
			undefined,
		)
		expect(appStore.awaitingTransactions).toHaveLength(1)
		expect(appStore.awaitingTransactions[0]).toMatchObject({ account: ACCOUNT, destination: DESTINATION, contract: TOKEN.contract })
		expect(mocks.routerReplace).toHaveBeenCalledWith("/popup/general")
		expect(submit(w).text()).toBe("CONFIRMING")
		w.unmount()
	})

	test("a token updated after mount is sent with its new decimals", async () => {
		const { w } = await mountSend()
		mocks.getTokens.mockResolvedValue([{ ...TOKEN, decimals: 4 }])
		const client = (TokenServiceClient as unknown as { mock: { results: { value: { onTokenUpdated: EventHandler<unknown> } }[] } }).mock
		client.results.at(-1)?.value.onTokenUpdated.invoke({ ...TOKEN, decimals: 4, profileId: "p1" })
		await flushPromises()
		await fillForm(w)
		await reviewAndSend(w)
		expect(mocks.executeTransfer.mock.calls[0]?.[6]).toBe(15_000n)
		expect(mocks.executeTransfer.mock.calls[0]?.[4]).toBe(TransferType.Private)
		w.unmount()
	})

	test("a token update that adds private transfers keeps the open page's public choice", async () => {
		const publicOnly = { ...TOKEN, hasPrivateTransfers: false }
		mocks.getTokens.mockResolvedValue([publicOnly])
		const { w, cacheStore } = await mountSend()
		cacheStore.preselectedBalanceType = "private"
		mocks.getTokens.mockResolvedValue([TOKEN])
		const client = (TokenServiceClient as unknown as { mock: { results: { value: { onTokenUpdated: EventHandler<unknown> } }[] } }).mock
		client.results.at(-1)?.value.onTokenUpdated.invoke({ ...TOKEN, profileId: "p1" })
		await flushPromises()
		await fillForm(w)
		await reviewAndSend(w)
		expect(mocks.executeTransfer.mock.calls[0]?.[4]).toBe(TransferType.Public)
		w.unmount()
	})

	test("a token update that takes away private transfers moves the open page to public", async () => {
		const { w } = await mountSend()
		const publicOnly = { ...TOKEN, hasPrivateTransfers: false }
		mocks.getTokens.mockResolvedValue([publicOnly])
		const client = (TokenServiceClient as unknown as { mock: { results: { value: { onTokenUpdated: EventHandler<unknown> } }[] } }).mock
		client.results.at(-1)?.value.onTokenUpdated.invoke({ ...publicOnly, profileId: "p1" })
		await flushPromises()
		await fillForm(w)
		await reviewAndSend(w)
		expect(mocks.executeTransfer.mock.calls[0]?.[4]).toBe(TransferType.Public)
		w.unmount()
	})

	test("a grouped amount of a million or more is what the review shows and what is sent", async () => {
		mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, privateBalance: "2000000000000" }])
		const { w } = await mountSend()
		await fillForm(w)
		await w.get('[data-testid="stub-amount"]').setValue("1,234,567.123456")
		await estimateLands()
		await submit(w).trigger("click")
		expect(w.get('[data-testid="send-review-amount"]').text()).toBe("1,234,567.123456TST")
		vi.advanceTimersByTime(REVIEW_ARM_MS)
		await nextTick()
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).toHaveBeenCalledWith(
			"n1",
			ACCOUNT,
			TOKEN.id,
			TOKEN.contract,
			TransferType.Private,
			DESTINATION,
			1_234_567_123_456n,
			SPONSOR.settings,
			undefined,
			undefined,
			undefined,
		)
		w.unmount()
	})

	test("two activations of Send now in the same tick, before the sheet is patched closed, send once", async () => {
		const { w } = await mountSend()
		await fillForm(w)
		pendingTransfer()
		await submit(w).trigger("click")
		vi.advanceTimersByTime(REVIEW_ARM_MS)
		await nextTick()
		expect(sendEvent(sendNow(w).element, "click")).toBeDefined()
		expect(sendEvent(sendNow(w).element, "click")).toBeDefined()
		await flushPromises()
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		w.unmount()
	})

	test("resolved: the success snack names the send and its View opens the transaction; the awaiting row stays for the journal to replace", async () => {
		const { w, appStore } = await mountSend()
		await fillForm(w)
		const transfer = pendingTransfer()
		await reviewAndSend(w)
		transfer.resolve()
		await flushPromises()
		expect(mocks.openToast).toHaveBeenCalledWith({
			kind: "success",
			label: "Transaction submitted",
			sub: "1.5 TST to 0x2bbb…bbbb",
			action: { label: "View", onSelect: expect.any(Function) },
		})
		mocks.openToast.mock.calls[0]?.[0].action.onSelect()
		expect(mocks.routerPush).toHaveBeenCalledWith(`/popup/tx/${HASH}`)
		expect(awaitingIds(appStore)).toHaveLength(1)
		expect(mocks.executionDisconnect).toHaveBeenCalledTimes(1)
		w.unmount()
		expect(mocks.executionDisconnect).toHaveBeenCalledTimes(1)
	})

	test.each([
		["a lock", (store: ReturnType<typeof useAppStore>) => (store.isLogined = false)],
		["a scope change", (store: ReturnType<typeof useAppStore>) => store.scopeEpoch++],
	])("%s while the transfer is in flight: the result opens no snack; the port still closes", async (_name, change) => {
		const { w, appStore } = await mountSend()
		await fillForm(w)
		const transfer = pendingTransfer()
		await reviewAndSend(w)
		change(appStore)
		transfer.resolve()
		await flushPromises()
		expect(mocks.openToast).not.toHaveBeenCalled()
		expect(mocks.executionDisconnect).toHaveBeenCalledTimes(1)
		w.unmount()
	})

	test("rejected with no record named: exactly this awaiting row is removed and the toast says the status is unknown", async () => {
		const { w, appStore } = await mountSend()
		await fillForm(w)
		appStore.addAwaitingTransaction({ id: "other", account: ACCOUNT, destination: DESTINATION, contract: TOKEN.contract })
		const transfer = pendingTransfer()
		await reviewAndSend(w)
		expect(awaitingIds(appStore)).toHaveLength(2)
		transfer.reject(new Error("boom"))
		await flushPromises()
		expect(awaitingIds(appStore)).toEqual(["other"])
		expect(mocks.openToast).toHaveBeenCalledWith({ kind: "error", label: "Send status unknown", sub: TRANSFER_STATUS_UNKNOWN_COPY })
		expect(console.error).toHaveBeenCalledWith("[send] executeTransfer failed:", expect.any(Error))
		expect(mocks.executionDisconnect).toHaveBeenCalledTimes(1)
		w.unmount()
	})

	test("rejected by the terms wall: the terms copy, logged at debug", async () => {
		const { w } = await mountSend()
		await fillForm(w)
		const transfer = pendingTransfer()
		await reviewAndSend(w)
		transfer.reject(new TermsAcceptanceRequiredError())
		await flushPromises()
		expect(mocks.openToast).toHaveBeenCalledWith({ kind: "error", label: "Send failed", sub: TRANSFER_TERMS_COPY })
		expect(console.debug).toHaveBeenCalledWith("[send] executeTransfer refused:", expect.any(TermsAcceptanceRequiredError))
		expect(console.error).not.toHaveBeenCalledWith("[send] executeTransfer failed:", expect.anything())
		w.unmount()
	})

	test("cancelled by the user: the row goes, no toast", async () => {
		const { w, appStore } = await mountSend()
		await fillForm(w)
		const transfer = pendingTransfer()
		await reviewAndSend(w)
		transfer.reject(new JobCancelledError())
		await flushPromises()
		expect(awaitingIds(appStore)).toHaveLength(0)
		expect(mocks.openToast).not.toHaveBeenCalled()
		w.unmount()
	})

	test("unmounting mid-flight leaves the execution port to the transfer's own teardown", async () => {
		const { w } = await mountSend()
		await fillForm(w)
		const transfer = pendingTransfer()
		await reviewAndSend(w)
		w.unmount()
		expect(mocks.executionDisconnect).not.toHaveBeenCalled()
		transfer.resolve()
		await flushPromises()
		expect(mocks.executionDisconnect).toHaveBeenCalledTimes(1)
	})

	test("unmounting with nothing in flight disconnects the execution port once", async () => {
		const { w } = await mountSend()
		await fillForm(w)
		w.unmount()
		expect(mocks.executionDisconnect).toHaveBeenCalledTimes(1)
	})
})

describe("send page — the asset section", () => {
	test("renders without a render error, names no network and no Select Asset label, and puts the token caveat under the token card", async () => {
		const errors: unknown[] = []
		const { w } = await mountSend({ errorHandler: (error) => errors.push(error), form: true })
		expect(errors).toEqual([])
		expect(w.text()).not.toContain("Network:")
		expect(w.text()).not.toContain("Select Asset")
		const caveat = w.get('[data-testid="send-token-caveat"]').element
		expect(caveat.previousElementSibling?.getAttribute("data-testid")).toBe("stub-token-card")
		w.unmount()
	})
})

describe("send page — the person step", () => {
	const OTHER = { ...TOKEN, id: 8, contract: `0x${"d".repeat(64)}`, symbol: "OTH" }
	const field = (w: W) => w.get('[data-testid="stub-recipient"]')
	const onPersonStep = (w: W) => w.find('[data-testid="send-person-step"]').exists()

	test("an amount that takes no focus, with nothing to spend, leaves the form on the token row", async () => {
		const { w } = await mountSend({ realTokenCard: true })
		await toForm(w)
		await flushPromises()
		expect(mocks.focusAmount).toHaveBeenCalled()
		expect(document.activeElement).toBe(w.get('[data-testid="send-token-trigger"]').element)
		w.unmount()
	})

	test("a pasted address opens the form; Back keeps the token and the amount, clears the person and lands in the field; Enter takes the next", async () => {
		mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
		const { w, cacheStore } = await mountSend()
		expect(onPersonStep(w)).toBe(true)
		expect(w.find('[data-testid="send-payee"]').exists()).toBe(false)

		await toForm(w)
		expect(onPersonStep(w)).toBe(false)
		expect(w.get('[data-testid="send-payee-address"]').text()).toBe(DESTINATION)
		expect(w.find('[data-testid="send-payee-check"]').exists()).toBe(true)
		cacheStore.activeTokenIdx = OTHER.id
		await flushPromises()
		await w.get('[data-testid="stub-amount"]').setValue("1.5")

		mocks.exitFiat.mockClear()
		await w.get('[data-testid="subpage-back"]').trigger("click")
		await flushPromises()
		expect(mocks.exitFiat).toHaveBeenCalledTimes(1)
		expect(onPersonStep(w)).toBe(true)
		expect(w.findComponent({ name: "RecipientField" }).props()).toMatchObject({ searchTerm: "", selectedContact: null })
		expect(document.activeElement).toBe(field(w).element)
		expect(mocks.routerBack).not.toHaveBeenCalled()
		expect(mocks.routerPush).not.toHaveBeenCalled()

		await field(w).setValue(BEN)
		expect(sendEvent(field(w).element, "keydown", { key: "Enter" })?.defaultPrevented).toBe(true)
		await flushPromises()
		expect(w.get('[data-testid="send-payee-address"]').text()).toBe(BEN)
		expect(cacheStore.activeTokenIdx).toBe(OTHER.id)
		expect((w.get('[data-testid="stub-amount"]').element as HTMLInputElement).value).toBe("1.5")
		w.unmount()
	})

	test("each identity load reads the account's sends on a client of its own, closed after; a refused read loses only them", async () => {
		mocks.getOperations.mockImplementation(async (filter) => {
			if ((filter as { kind?: string } | undefined)?.kind === "transfer") throw new Error("port closed")
			return []
		})
		const { w, appStore } = await mountSend({ form: true })
		const pageReads = () =>
			vi
				.mocked(OperationJournalServiceClient)
				.mock.results.map(({ value }) => value as { getOperations: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> })
				.filter((client) => client.getOperations.mock.calls.some(([f]) => (f as { kind?: string })?.kind === "transfer"))
		expect(pageReads()).toHaveLength(1)
		expect(pageReads()[0]?.getOperations).toHaveBeenCalledExactlyOnceWith({
			profileId: "p1",
			accountAddress: ACCOUNT,
			kind: "transfer",
			stage: "succeeded",
		})
		expect(pageReads()[0]?.disconnect).toHaveBeenCalledTimes(1)
		expect(w.get('[data-testid="stub-token-card"]').attributes()).toMatchObject({ "data-failed": "false", "data-symbol": "TST" })
		expect(w.find('[data-testid="send-payee-check"]').exists()).toBe(true)

		appStore.account = { address: "0xbob" } as never
		await flushPromises()
		expect(pageReads()).toHaveLength(2)
		expect(pageReads()[1]?.getOperations).toHaveBeenCalledWith(expect.objectContaining({ accountAddress: "0xbob" }))
		expect(pageReads()[1]?.disconnect).toHaveBeenCalledTimes(1)
		w.unmount()
	})

	test("Back on the person step leaves Send", async () => {
		const { w } = await mountSend()
		await w.get('[data-testid="subpage-back"]').trigger("click")
		await flushPromises()
		expect(mocks.routerBack.mock.calls.length + mocks.routerPush.mock.calls.length).toBe(1)
		expect(mocks.routerReplace).not.toHaveBeenCalled()
		w.unmount()
	})
})

describe("send page — the side a token opens on", () => {
	const PUBLIC_ONLY = { ...BALANCE, privateBalance: "0", publicBalance: "3000000" }
	const OTHER = { ...TOKEN, id: 8, contract: `0x${"8".repeat(64)}`, symbol: "OTH" }
	const shownBalance = (w: W) => w.get('[data-testid="stub-amount"]').attributes("data-balance")

	test.each([
		["all public opens on Public, with its balance", PUBLIC_ONLY, "public", "3"],
		["both sides open on Private", BALANCE, "private", "5"],
	])("a balance %s", async (_, balance, side, shown) => {
		mocks.getTokenBalances.mockResolvedValue([balance])
		const { w } = await mountSend({ form: true })
		expect(checkedSide(w, "from")).toEqual([side])
		expect(shownBalance(w)).toBe(shown)
		w.unmount()
	})

	test("picking a token whose balance is all public moves From to Public", async () => {
		mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
		mocks.getTokenBalances.mockResolvedValue([BALANCE, { ...PUBLIC_ONLY, id: "b8", token: OTHER }])
		const { w, cacheStore } = await mountSend({ form: true })
		expect(checkedSide(w, "from")).toEqual(["private"])
		cacheStore.activeTokenIdx = OTHER.id
		await flushPromises()
		expect(checkedSide(w, "from")).toEqual(["public"])
		expect(shownBalance(w)).toBe("3")
		w.unmount()
	})
})

describe("send page — the footer", () => {
	const warning = (w: W) => w.find('[data-testid="send-fee-warning"]')
	const sentence = (w: W) => w.find('[data-testid="send-publish-line"]')

	test("no settings from the card: nothing is sendable", async () => {
		const { w } = await mountSend()
		await fillForm(w, null)
		expect(submit(w).attributes("disabled")).toBeDefined()
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(false)
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		w.unmount()
	})

	test("a well-formed recipient off the curve is never offered, nor a contact holding one; one on it is", async () => {
		const OFF_CURVE = "0x24f20fb6e501242936eb1f47e2f51610f15e6c07486ed62012774e5f14ebd583"
		mocks.getContacts.mockResolvedValue([{ id: "c-off", name: "Off", address: OFF_CURVE }])
		route.query = { contact: "c-off" }
		onTestFinished(() => {
			route.query = {}
		})
		const { w } = await mountSend()
		expect(w.find('[data-testid="send-payee"]').exists()).toBe(false)
		expect(w.findComponent({ name: "RecipientField" }).props()).toMatchObject({ searchTerm: OFF_CURVE, selectedContact: null })
		expect(mocks.estimateTransferFee).not.toHaveBeenCalled()

		await w.get('[data-testid="stub-recipient"]').setValue(OFF_CURVE)
		expect(w.find('[data-testid="send-pay-address"]').exists()).toBe(false)
		expect(sendEvent(w.get('[data-testid="stub-recipient"]').element, "keydown", { key: "Enter" })?.defaultPrevented).toBe(false)
		await flushPromises()
		expect(w.find('[data-testid="send-person-step"]').exists()).toBe(true)

		await toForm(w)
		await w.get('[data-testid="stub-amount"]').setValue("1.5")
		await feeCard(w, SPONSOR)
		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)
		expect(submit(w).attributes("disabled")).toBeUndefined()
		w.unmount()
	})

	test("an account whose imported key does not open closes Send onto Home with the A10 toast, once", async () => {
		const { w } = await mountSend()
		const card = w.findComponent({ name: "FeeSettingsCard" }).vm
		card.$emit("update:accountUnusable", true)
		await nextTick()
		card.$emit("update:accountUnusable", false)
		await nextTick()
		card.$emit("update:accountUnusable", true)
		await nextTick()
		expect(mocks.openToast).toHaveBeenCalledTimes(1)
		expect(mocks.openToast).toHaveBeenCalledWith({ kind: "error", ...IMPORTED_UNUSABLE_TOAST })
		expect(mocks.routerReplace).toHaveBeenCalledTimes(1)
		expect(mocks.routerReplace).toHaveBeenCalledWith("/popup/general")
		w.unmount()
	})

	test("a fee estimate refused for the imported key closes Send the same way, not with the estimate toast", async () => {
		mocks.estimateTransferFee.mockRejectedValue(ImportedAccountUnusableError.because("signing key missing"))
		const { w } = await mountSend()
		await fillForm(w)
		expect(mocks.openToast).toHaveBeenCalledTimes(1)
		expect(mocks.openToast).toHaveBeenCalledWith({ kind: "error", ...IMPORTED_UNUSABLE_TOAST })
		expect(mocks.routerReplace).toHaveBeenCalledWith("/popup/general")
		w.unmount()
	})

	test("needsFeeJuice from the card takes the footer over, named for the side it pays from", async () => {
		const { w } = await mountSend()
		await fillForm(w)
		w.findComponent({ name: "FeeSettingsCard" }).vm.$emit("update:needsFeeJuice", true)
		await nextTick()
		expect(w.find('[data-testid="send-submit"]').exists()).toBe(false)
		expect(w.get('[data-testid="send-get-fee-juice"]').text()).toBe("Get private Fee Juice")
		await pickSide(w, "from", "public")
		expect(w.get('[data-testid="send-get-fee-juice"]').text()).toBe("Get Fee Juice")
		w.unmount()
	})

	test("no sendable token: no sides, no publish line whatever the card says, and the button stays off", async () => {
		mocks.getTokens.mockResolvedValue([])
		mocks.getTokenBalances.mockResolvedValue([])
		const { w } = await mountSend({ form: true })
		await feeCard(w, FJ)
		expect(w.find('[data-testid="send-from-type"]').exists()).toBe(false)
		expect(publishLine(w).exists()).toBe(false)
		expect(submit(w).attributes("disabled")).toBeDefined()
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(false)
		w.unmount()
	})

	test("the publish line carries the facts on an unfinished form, and the review waits for a sendable one", async () => {
		const { w } = await mountSend({ form: true })
		await feeCard(w, FJ)
		expect(publishLine(w).attributes("data-you")).toBe("exposed")
		expect(warning(w).get("span > span").element.textContent).toBe("Paying the fee from public Fee Juice shows your address.")
		expect(sentence(w).exists()).toBe(false)
		expect(submit(w).attributes("disabled")).toBeDefined()
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(false)
		w.unmount()
	})

	test("the card's payer reading and the origin flip the publish line together; the button reads Review send throughout", async () => {
		const { w } = await mountSend()
		await fillForm(w, FJ)
		expect(publishLine(w).attributes("data-you")).toBe("exposed")
		expect(warning(w).exists()).toBe(true)
		expect(submit(w).text()).toBe("Review send")
		await feeCard(w, SPONSOR)
		await estimateLands()
		expect(publishLine(w).attributes("data-you")).toBe("hidden")
		expect(warning(w).exists()).toBe(false)
		expect(sentence(w).exists()).toBe(true)
		expect(submit(w).text()).toBe("Review send")
		await feeCard(w, FJ)
		await pickSide(w, "from", "public")
		await estimateLands()
		expect(publishLine(w).attributes("data-you")).toBe("public")
		expect(warning(w).exists()).toBe(false)
		expect(sentence(w).text()).toContain("your address as the sender")
		expect(submit(w).text()).toBe("Review send")
		w.unmount()
	})

	test("the warning's fix is the bridge until the card offers private Fee Juice, whose press applies it and focuses Change", async () => {
		const { w } = await mountSend()
		await fillForm(w, FJ)
		expect(warning(w).exists()).toBe(true)
		expect(w.find('[data-testid="send-fee-warning-fix"]').exists()).toBe(false)
		expect(w.get('[data-testid="send-fee-warning-bridge"]').attributes("href")).toBe(UNLEASHED_URL)
		w.findComponent({ name: "FeeSettingsCard" }).vm.$emit("update:remedy", "private_fpc")
		await nextTick()
		const fix = w.get('[data-testid="send-fee-warning-fix"]')
		expect(fix.text()).toBe("Pay it from private Fee Juice")
		await fix.trigger("click")
		await nextTick()
		expect(mocks.applyRemedy).toHaveBeenCalledTimes(1)
		expect(document.activeElement).toBe(w.get('[data-testid="send-fee-change"]').element)
		w.unmount()
	})

	test.each([
		{ chain: "Mainnet", chainId: CHAIN_IDS.MAINNET, url: "https://shield.human.tech/fee-juice" },
		{ chain: "Testnet", chainId: CHAIN_IDS.TESTNET, url: UNLEASHED_URL },
	])("on $chain, the publish line's bridge and the footer's Get Fee Juice open $url", async ({ chainId, url }) => {
		const open = vi.spyOn(window, "open").mockImplementation(() => null)
		const { w } = await mountSend({ chainId })
		await fillForm(w, FJ)
		expect(w.get('[data-testid="send-fee-warning-bridge"]').attributes()).toMatchObject({
			href: url,
			target: "_blank",
			rel: "noopener noreferrer",
		})
		w.findComponent({ name: "FeeSettingsCard" }).vm.$emit("update:needsFeeJuice", true)
		await nextTick()
		await w.get('[data-testid="send-get-fee-juice"]').trigger("click")
		expect(open).toHaveBeenCalledExactlyOnceWith(url, "_blank", "noopener,noreferrer")
		w.unmount()
	})

	test("the card hears whether the amount field holds an amount, before any fee is set", async () => {
		const { w } = await mountSend({ form: true })
		const typed = () => w.findComponent({ name: "FeeSettingsCard" }).props("amountTyped")
		expect(typed()).toBe(false)
		await w.get('[data-testid="stub-amount"]').setValue("1.5")
		expect(typed()).toBe(true)
		await w.get('[data-testid="stub-amount"]').setValue("")
		expect(typed()).toBe(false)
		w.unmount()
	})

	test("the button names what is missing: an amount, a refused amount, the fee, a running estimate; ready, Review send", async () => {
		const { w } = await mountSend({ form: true })
		const label = () => [submit(w).text(), submit(w).attributes("disabled") === undefined ? "on" : "off"]
		const amount = (text: string) => w.get('[data-testid="stub-amount"]').setValue(text)
		await feeCard(w, SPONSOR)
		expect(label()).toEqual(["Enter an amount", "off"])
		await amount("6")
		expect(label()).toEqual(["Fix the amount", "off"])
		await amount("1.5")
		expect(label()).toEqual(["Estimating fee", "off"])
		await estimateLands()
		expect(label()).toEqual(["Review send", "on"])

		mocks.estimateTransferFee.mockResolvedValueOnce({
			...LANDED,
			feeJuiceShortfall: { maxFee: "2100000000000000", balance: "1500000000000000" },
		})
		await amount("2")
		await estimateLands()
		expect(label()).toEqual(["Fix the fee", "off"])
		mocks.estimateTransferFee.mockRejectedValueOnce(new Error("node down"))
		await amount("3")
		await estimateLands()
		expect(label()).toEqual(["Fix the fee", "off"])
		w.unmount()
	})
})

describe("send page — an amount over the balance says so", () => {
	const line = (w: W) => w.find('[data-testid="send-amount-over-balance"]')
	const amountInput = (w: W) => w.get('[data-testid="send-amount-input"]')

	test("6 typed over private 5 shows the line; the balance rising to cover it takes it away", async () => {
		const { w } = await mountSend({ realAmountCard: true, form: true })
		await amountInput(w).setValue("6")
		await feeCard(w, SPONSOR)
		await estimateLands()
		expect(line(w).text()).toBe("More than your balance")
		expect(amountInput(w).attributes("aria-invalid")).toBe("true")

		balanceUpdated().invoke({ ...BALANCE, privateBalance: "10000000", updatedAt: 2 })
		await flushPromises()
		expect(line(w).exists()).toBe(false)
		expect(amountInput(w).attributes("aria-invalid")).toBe("false")
		w.unmount()
	})

	// Tokens are read per profile and chain, balances per account: a switch keeps the typed amount.
	test("an account whose balance is not read yet keeps the amount, and only a synced balance below it shows the line", async () => {
		const { w, appStore } = await mountSend({ realAmountCard: true, form: true })
		await amountInput(w).setValue("1.5")
		expect(line(w).exists()).toBe(false)

		mocks.getTokenBalances.mockResolvedValue([])
		appStore.account = { address: "0xbob" } as never
		await flushPromises()
		expect((amountInput(w).element as HTMLInputElement).value).toBe("1.5")
		expect(line(w).exists()).toBe(false)

		// The row a new account gets before its first sync.
		const bob = { ...BALANCE, id: "b2", account: "0xbob", privateBalance: "0", publicBalance: "0", updatedAt: 0 }
		balanceAdded().invoke(bob)
		await flushPromises()
		expect(line(w).exists()).toBe(false)

		balanceUpdated().invoke({ ...bob, privateBalance: "1000000", updatedAt: 2 })
		await flushPromises()
		expect(line(w).text()).toBe("More than your balance")
		w.unmount()
	})
})

describe("send page — the balance under From", () => {
	/** The private side's hint: its figure, the bar standing in for it, or nothing. */
	const hint = (w: W) => {
		const figure = w.find('[data-testid="send-from-balance-private"]')
		if (figure.exists()) return figure.text()
		return w.find('[data-testid="send-from-type"] [data-testid="stub-skeleton"]').exists() ? "skeleton" : "nothing"
	}
	const balanceConnected = () => lastClient<{ onConnected: EventHandler<void> }>(TokenBalanceServiceClient).onConnected
	const FRESH = { ...BALANCE, privateBalance: "0", publicBalance: "0", updatedAt: 0 }

	test("a row walks from unsynced to read: a skeleton, nothing on a failed first sync, then the zero it read, kept past a later failure", async () => {
		mocks.getTokenBalances.mockResolvedValue([])
		const { w } = await mountSend({ form: true })
		expect(hint(w)).toBe("skeleton")

		balanceAdded().invoke(FRESH)
		await flushPromises()
		expect(hint(w)).toBe("skeleton")

		const failure = { at: 1, message: "PXE down" }
		balanceUpdated().invoke({ ...FRESH, syncFailure: failure })
		await flushPromises()
		expect(hint(w)).toBe("nothing")

		balanceUpdated().invoke({ ...FRESH, updatedAt: 2 })
		await flushPromises()
		expect(hint(w)).toBe("0 TST")

		balanceUpdated().invoke({ ...FRESH, updatedAt: 2, syncFailure: failure })
		await flushPromises()
		expect(hint(w)).toBe("0 TST")
		w.unmount()
	})

	test("with no row, a refused re-read keeps the skeleton the load's read showed, and so does the retry's read", async () => {
		mocks.getTokenBalances.mockResolvedValue([])
		const { w } = await mountSend({ form: true })
		expect(hint(w)).toBe("skeleton")
		balanceConnected().invoke()
		mocks.getTokenBalances.mockRejectedValueOnce(new Error("port closed"))
		balanceConnected().invoke()
		await flushPromises()
		expect(hint(w)).toBe("skeleton")

		await vi.advanceTimersByTimeAsync(2_000)
		await flushPromises()
		expect(mocks.getTokenBalances).toHaveBeenCalledTimes(3)
		expect(hint(w)).toBe("skeleton")
		w.unmount()
	})
})

describe("send page — the estimate follows the amount the balance covers", () => {
	const fee = (w: W) => w.findComponent({ name: "FeeSettingsCard" }).props("feeEstimate")
	const estimating = (w: W) => w.findComponent({ name: "FeeSettingsCard" }).props("isEstimating")
	const balanceShown = (w: W) => w.get('[data-testid="stub-amount"]').attributes("data-balance")

	test("public side: an amount over the balance asks nothing; the balance rising to cover it asks for that amount", async () => {
		const { w } = await mountSend({ form: true })
		await pickSide(w, "from", "public")
		await w.get('[data-testid="stub-amount"]').setValue("4")
		await feeCard(w, SPONSOR)
		await estimateLands()
		expect(mocks.estimateTransferFee).not.toHaveBeenCalled()
		expect(submit(w).attributes("disabled")).toBeDefined()

		balanceUpdated().invoke({ ...BALANCE, publicBalance: "6000000", updatedAt: 2 })
		await flushPromises()
		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)
		expect(mocks.estimateTransferFee.mock.calls[0]?.[6]).toBe(4_000_000n)
		expect(submit(w).attributes("disabled")).toBeUndefined()
		w.unmount()
	})

	test("a balance change that leaves the amount covered keeps the landed fee and asks nothing", async () => {
		const { w } = await mountSend()
		await fillForm(w)
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)

		balanceUpdated().invoke({ ...BALANCE, privateBalance: "8000000", updatedAt: 2 })
		await flushPromises()
		expect(balanceShown(w)).toBe("8")
		expect(fee(w)).toEqual(LANDED)
		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)
		expect(submit(w).attributes("disabled")).toBeUndefined()
		w.unmount()
	})

	test("a balance falling below a landed amount clears the fee and stops its estimate; covering it again asks anew", async () => {
		const { w } = await mountSend()
		await fillForm(w)
		const landed = mocks.estimateTransferFee.mock.calls[0]?.[8]

		balanceUpdated().invoke({ ...BALANCE, privateBalance: "1000000", updatedAt: 2 })
		await flushPromises()
		expect(balanceShown(w)).toBe("1")
		expect(mocks.cancelEstimate).toHaveBeenCalledExactlyOnceWith(landed)
		expect(fee(w)).toBeNull()
		expect(estimating(w)).toBe(false)
		expect(submit(w).attributes("disabled")).toBeDefined()

		await w.get('[data-testid="stub-amount"]').setValue("1.50")
		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)

		balanceUpdated().invoke({ ...BALANCE, privateBalance: "5000000", updatedAt: 3 })
		await flushPromises()
		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(2)
		expect(mocks.estimateTransferFee.mock.calls[1]?.[6]).toBe(1_500_000n)
		expect(submit(w).attributes("disabled")).toBeUndefined()
		w.unmount()
	})

	test("an estimate running when the balance falls below its amount is stopped, and its late answer never lands", async () => {
		let answer: (value: unknown) => void = () => {}
		mocks.estimateTransferFee.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					answer = resolve
				}),
		)
		const { w } = await mountSend()
		await fillForm(w)
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)
		const started = mocks.estimateTransferFee.mock.calls[0]?.[8]
		expect(estimating(w)).toBe(true)

		balanceUpdated().invoke({ ...BALANCE, privateBalance: "1000000", updatedAt: 2 })
		await flushPromises()
		expect(mocks.cancelEstimate).toHaveBeenCalledExactlyOnceWith(started)
		expect(estimating(w)).toBe(false)
		answer(LANDED)
		await flushPromises()
		expect(fee(w)).toBeNull()

		balanceUpdated().invoke({ ...BALANCE, privateBalance: "5000000", updatedAt: 3 })
		await flushPromises()
		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(2)
		expect(fee(w)).toEqual(LANDED)
		w.unmount()
	})
})

describe("send page — consent", () => {
	const ready = (w: W) => sendNow(w).attributes("data-ready")

	test.each([
		["a fee that names the account", FJ, "exposed", "private-private"],
		["a sponsored fee", SPONSOR, "hidden", undefined],
	])("%s: the primary button opens the sheet and sends nothing", async (_name, method, you, shape) => {
		const { w } = await mountSend()
		await fillForm(w, method)
		await submit(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		expect(sheetOpen(w)).toBe(true)
		expect(reviewYou(w)).toBe(you)
		expect(reviewShape(w)).toBe(shape)
		w.unmount()
	})

	test.each([
		["a fee that names the account", FJ],
		["a sponsored fee", SPONSOR],
	])("%s: Send now before the wait sends nothing, after it sends once — the slot closed before leaving", async (_name, method) => {
		const { w, popupStore } = await mountSend()
		await fillForm(w, method)
		await submit(w).trigger("click")
		expect(ready(w)).toBe("false")
		vi.advanceTimersByTime(REVIEW_ARM_MS - 1)
		await nextTick()
		expect(ready(w)).toBe("false")
		w.findComponent({ name: "SendReviewSheet" }).vm.$emit("send")
		await sendNow(w).trigger("click")
		await flushPromises()
		expect(mocks.executeTransfer).not.toHaveBeenCalled()

		vi.advanceTimersByTime(1)
		await nextTick()
		expect(ready(w)).toBe("true")
		const closeSpy = vi.spyOn(popupStore, "close")
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		expect(mocks.executeTransfer.mock.calls[0]?.[7]).toEqual(method.settings)
		expect(closeSpy.mock.invocationCallOrder[0]).toBeLessThan(mocks.routerReplace.mock.invocationCallOrder[0] as number)
		expect(sheetOpen(w)).toBe(false)
		w.unmount()
	})

	test("a payer change on a private origin after the sheet armed starts the wait again, each way", async () => {
		const { w } = await mountSend()
		await fillForm(w, PRIVATE_FPC)
		await submit(w).trigger("click")
		vi.advanceTimersByTime(REVIEW_ARM_MS)
		await nextTick()
		expect(ready(w)).toBe("true")

		await feeCard(w, FJ)
		expect(reviewYou(w)).toBe("exposed")
		expect(ready(w)).toBe("false")
		vi.advanceTimersByTime(REVIEW_ARM_MS - 1)
		await nextTick()
		expect(ready(w)).toBe("false")
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()

		await feeCard(w, PRIVATE_FPC)
		expect(ready(w)).toBe("false")
		await estimateLands()
		expect(ready(w)).toBe("true")
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		expect(mocks.executeTransfer.mock.calls[0]?.[7]).toEqual(PRIVATE_FPC.settings)
		w.unmount()
	})

	test.each([
		["a fee that names the account", FJ],
		["a sponsored fee", SPONSOR],
	])("the sheet's send event while its slot is closed sends nothing (%s, wait elapsed)", async (_name, method) => {
		const { w } = await mountSend()
		await fillForm(w, method)
		await submit(w).trigger("click")
		vi.advanceTimersByTime(REVIEW_ARM_MS)
		await w.get('[data-testid="popup-close-btn"]').trigger("click")
		expect(sheetOpen(w)).toBe(false)
		w.findComponent({ name: "SendReviewSheet" }).vm.$emit("send")
		await flushPromises()
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		w.unmount()
	})

	test("a popup opened over the armed sheet takes its consent; closed again, the wait starts over", async () => {
		const { w, popupStore } = await mountSend()
		await fillForm(w, FJ)
		await submit(w).trigger("click")
		vi.advanceTimersByTime(REVIEW_ARM_MS)
		await nextTick()
		expect(ready(w)).toBe("true")

		popupStore.open("confirm")
		await nextTick()
		expect(ready(w)).toBe("false")
		expect(sendNow(w).attributes("aria-disabled")).toBe("true")
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()

		popupStore.close("confirm")
		await nextTick()
		expect(ready(w)).toBe("false")
		vi.advanceTimersByTime(REVIEW_ARM_MS)
		await nextTick()
		expect(ready(w)).toBe("true")
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		w.unmount()
	})

	test.each([
		["a fee that names the account", FJ],
		["a sponsored fee", SPONSOR],
	])("the primary button never sends, even with the sheet open and ready (%s)", async (_name, method) => {
		const { w } = await mountSend()
		await fillForm(w, method)
		await submit(w).trigger("click")
		vi.advanceTimersByTime(REVIEW_ARM_MS)
		await nextTick()
		expect(ready(w)).toBe("true")
		expect(sendEvent(submit(w).element, "click")).toBeDefined()
		await flushPromises()
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		w.unmount()
	})
})

describe("send page — the sheet on the popup stack", () => {
	test("a popup opened on top gets the higher order; the sheet is displaced behind it", async () => {
		const { w, popupStore } = await mountSend()
		await fillForm(w)
		await submit(w).trigger("click")
		expect(w.get('[data-testid="stub-popup"]').attributes("data-order")).toBe("0")
		expect(w.get('[data-testid="stub-card"]').attributes("data-depth")).toBe("1")
		popupStore.open("confirm")
		await nextTick()
		expect(popupStore.popups.confirm?.order).toBe(1)
		expect(w.get('[data-testid="stub-popup"]').attributes("data-order")).toBe("0")
		expect(w.get('[data-testid="stub-card"]').attributes("data-depth")).toBe("2")
		w.unmount()
	})

	test("closing the sheet underneath a newer popup keeps orders unique; opening twice does not renumber", async () => {
		const { w, popupStore } = await mountSend()
		await fillForm(w)
		await submit(w).trigger("click")
		popupStore.open("confirm")
		await submit(w).trigger("click")
		expect(popupStore.popups.send_review?.order).toBe(0)
		await w.get('[data-testid="popup-close-btn"]').trigger("click")
		expect(popupStore.popups.confirm?.order).toBe(0)
		expect(popupStore.len).toBe(1)
		w.unmount()
	})

	test("closeAll (lock) closes it; unmounting releases the slot; a reopen takes a fresh one", async () => {
		const { w, popupStore } = await mountSend()
		await fillForm(w)
		await submit(w).trigger("click")
		popupStore.closeAll()
		await nextTick()
		expect(sheetOpen(w)).toBe(false)
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(true)
		w.unmount()
		expect(popupStore.isOpened("send_review")).toBe(false)
	})

	test.each([
		["account switch", (store: ReturnType<typeof useAppStore>) => (store.account = { address: "0xother" } as never)],
		["network switch", (store: ReturnType<typeof useAppStore>) => (store.network = { id: "n2", chainId: TOKEN.chainId } as never)],
	])("an %s while the sheet is open closes it and sends nothing", async (_name, switchIdentity) => {
		const { w, appStore } = await mountSend()
		await fillForm(w, FJ)
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(true)
		switchIdentity(appStore)
		await flushPromises()
		expect(sheetOpen(w)).toBe(false)
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		w.unmount()
	})

	test("a token switch while the sheet is open closes it", async () => {
		const other = { ...TOKEN, id: 8, contract: `0x${"d".repeat(64)}` }
		mocks.getTokens.mockResolvedValue([TOKEN, other])
		const { w, cacheStore } = await mountSend()
		await fillForm(w, FJ)
		await submit(w).trigger("click")
		cacheStore.activeTokenIdx = other.id
		await nextTick()
		expect(sheetOpen(w)).toBe(false)
		// The amount goes with the token, so no amount is read with another token's decimals.
		expect((w.get('[data-testid="stub-amount"]').element as HTMLInputElement).value).toBe("")
		w.unmount()
	})

	test.each([
		["header close", async (w: W) => w.get('[data-testid="popup-close-btn"]').trigger("click")],
		["backdrop / Escape", async (w: W) => reviewPopup(w).vm.$emit("onClose")],
	])("closing by %s leaves the form intact", async (_name, close) => {
		const { w } = await mountSend()
		await fillForm(w, FJ)
		await pickSide(w, "to", "public")
		await estimateLands()
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(true)
		await close(w)
		await nextTick()
		expect(sheetOpen(w)).toBe(false)
		expect((w.get('[data-testid="stub-amount"]').element as HTMLInputElement).value).toBe("1.5")
		expect(w.get('[data-testid="send-payee-address"]').text()).toBe(DESTINATION)
		expect(checkedSide(w, "to")).toEqual(["public"])
		expect(submit(w).text()).toBe("Review send")
		expect(submit(w).attributes("disabled")).toBeUndefined()
		w.unmount()
	})
})

describe("send page — a token the picker imported", () => {
	/** Two decimals, so a 6-place amount typed for `TOKEN` is cut on the swap. */
	const NEW = { ...TOKEN, id: 9, contract: `0x${"9".repeat(64)}`, symbol: "NEW", decimals: 2 }
	const NEW_BALANCE = { id: "b9", account: ACCOUNT, token: NEW, privateBalance: "500", publicBalance: "0", updatedAt: 2 }
	const amountInput = (w: W) => w.get('[data-testid="send-amount-input"]')
	const amountText = (w: W) => (amountInput(w).element as HTMLInputElement).value
	const cardSymbol = (w: W) => w.get('[data-testid="stub-token-card"]').attributes("data-symbol")
	/** From and To as their checked radios name them. */
	const sides = (w: W) => [...checkedSide(w, "from"), ...checkedSide(w, "to")]
	const tokenAdded = () => lastClient<{ onTokenAdded: EventHandler<unknown> }>(TokenServiceClient).onTokenAdded
	/** What New token hands the picker's opener once the add is done. */
	const report = (w: W, token: unknown) =>
		(w.findComponent({ name: "SelectTokenCard" }).props("onTokenAdded") as (t: unknown) => Promise<void>)(token)
	/** Mounted on `TOKEN` with an amount typed, every token read held from the next one on. */
	async function heldAfterMount() {
		const { w, appStore, cacheStore } = await mountSend({ realAmountCard: true, form: true })
		const reads = holdReads<unknown[]>(mocks.getTokens)
		await amountInput(w).setValue("1.5")
		return { w, appStore, cacheStore, reads }
	}

	test("the swap keeps the recipient and the amount, cut to the new token's places with the hint, and asks the fee again", async () => {
		const { w, cacheStore } = await mountSend({ realAmountCard: true, form: true })
		await amountInput(w).setValue("1.123456")
		await feeCard(w, SPONSOR)
		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)

		mocks.getTokens.mockResolvedValue([TOKEN, NEW])
		balanceAdded().invoke(NEW_BALANCE)
		tokenAdded().invoke(NEW)
		await flushPromises()
		await report(w, NEW)
		await flushPromises()
		expect(cacheStore.activeTokenIdx).toBe(NEW.id)
		expect(amountText(w)).toBe("1.12")
		expect(w.get('[data-testid="send-amount-clamp-hint"]').text()).toBe("NEW supports 2 decimals")
		expect(w.get('[data-testid="send-payee-address"]').text()).toBe(DESTINATION)

		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(2)
		const asked = mocks.estimateTransferFee.mock.calls[1]
		expect([asked?.[2], asked?.[3], asked?.[6]]).toEqual([NEW.id, NEW.contract, 112n])
		w.unmount()
	})

	test.each([
		["public", "private", TransferType.PublicToPrivate],
		["private", "public", TransferType.PrivateToPublic],
	] as const)("the swap keeps From on %s and To on %s, and the fee is asked for that transfer", async (from, to, transfer) => {
		const { w, cacheStore } = await mountSend({ realAmountCard: true, form: true })
		await feeCard(w, SPONSOR)
		await pickSide(w, "from", from)
		await pickSide(w, "to", to)
		await amountInput(w).setValue("1.5")

		mocks.getTokens.mockResolvedValue([TOKEN, NEW])
		balanceAdded().invoke({ ...NEW_BALANCE, publicBalance: "500" })
		await report(w, NEW)
		await flushPromises()
		expect(cacheStore.activeTokenIdx).toBe(NEW.id)
		expect(amountText(w)).toBe("1.5")
		expect(sides(w)).toEqual([from, to])

		await estimateLands()
		const asked = mocks.estimateTransferFee.mock.calls.filter((call) => call[2] === NEW.id).at(-1)
		expect([asked?.[3], asked?.[4]]).toEqual([NEW.contract, transfer])
		w.unmount()
	})

	test("a row pick still puts From and To back on private and clears the amount", async () => {
		mocks.getTokens.mockResolvedValue([TOKEN, NEW])
		const { w, cacheStore } = await mountSend({ realAmountCard: true, form: true })
		await amountInput(w).setValue("1.5")
		await pickSide(w, "from", "public")
		await pickSide(w, "to", "public")
		expect([amountText(w), ...sides(w)]).toEqual(["1.5", "public", "public"])

		cacheStore.activeTokenIdx = NEW.id
		await flushPromises()
		expect([amountText(w), ...sides(w)]).toEqual(["", "private", "private"])
		w.unmount()
	})

	test("a report before the list's own re-read lands still picks the token, once its re-read lands", async () => {
		const { w, cacheStore, reads } = await heldAfterMount()
		tokenAdded().invoke(NEW)
		const picked = report(w, NEW)
		reads[0]?.resolve([TOKEN, NEW])
		await flushPromises()
		expect(cacheStore.activeTokenIdx).toBe(TOKEN.id)
		reads[1]?.resolve([TOKEN, NEW])
		await picked
		await flushPromises()
		expect(cacheStore.activeTokenIdx).toBe(NEW.id)
		expect(cardSymbol(w)).toBe("NEW")
		expect(amountText(w)).toBe("1.5")
		w.unmount()
	})

	test.each([
		[
			"the page closed",
			async ({ w, reads }: Awaited<ReturnType<typeof heldAfterMount>>) => {
				w.unmount()
				reads[0]?.resolve([TOKEN, NEW])
			},
		],
		[
			"the scope moved",
			async ({ appStore, reads }: Awaited<ReturnType<typeof heldAfterMount>>) => {
				appStore.scopeEpoch += 1
				reads[0]?.resolve([TOKEN, NEW])
			},
		],
		[
			"its re-read refused",
			async ({ reads }: Awaited<ReturnType<typeof heldAfterMount>>) => reads[0]?.reject(new Error("port closed")),
		],
		[
			"its re-read superseded by a later one, which lists it",
			async ({ reads }: Awaited<ReturnType<typeof heldAfterMount>>) => {
				tokenAdded().invoke(NEW)
				reads[0]?.resolve([TOKEN, NEW])
				await flushPromises()
				reads[1]?.resolve([TOKEN, NEW])
			},
		],
	])("a report whose token is not listed, with %s, picks nothing and keeps the listed token", async (_, settle) => {
		const page = await heldAfterMount()
		const picked = report(page.w, NEW)
		await settle(page)
		await picked
		await flushPromises()
		expect(page.cacheStore.activeTokenIdx).toBe(TOKEN.id)
		if (page.w.exists()) {
			expect(cardSymbol(page.w)).toBe("TST")
			expect(amountText(page.w)).toBe("1.5")
			page.w.unmount()
		}
	})

	test("a row picked while the report's re-read is out is the later choice: the import is not picked over it", async () => {
		const OTHER = { ...TOKEN, id: 8, contract: `0x${"d".repeat(64)}`, symbol: "OTH" }
		mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
		const { w, cacheStore, reads } = await heldAfterMount()
		const picked = report(w, NEW)
		cacheStore.activeTokenIdx = OTHER.id
		await flushPromises()
		await amountInput(w).setValue("2")
		reads[0]?.resolve([TOKEN, OTHER, NEW])
		await picked
		await flushPromises()
		expect(cacheStore.activeTokenIdx).toBe(OTHER.id)
		expect(cardSymbol(w)).toBe("OTH")
		expect(amountText(w)).toBe("2")
		w.unmount()
	})

	test("a USD session still ends on the swap, its amount cleared", async () => {
		const chainId = CHAIN_IDS.TESTNET
		const priced = { ...TOKEN, chainId, contract: TEST_TOKENS.USDC, symbol: "USDC" }
		const added = { ...NEW, chainId }
		mocks.getTokens.mockResolvedValue([priced])
		mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, token: priced }])
		const { w, cacheStore } = await mountSend({ realAmountCard: true, chainId, form: true })
		const price = vi.mocked(PriceServiceClient).mock.results.at(-1)?.value as { onQuotesUpdated: { invoke: (s: unknown) => void } }
		price.onQuotesUpdated.invoke({
			quotes: { "usd-coin": { coingeckoId: "usd-coin", usd: 1, fetchedAt: Date.now(), providerUpdatedAt: null } },
			pricedTokens: TEST_PRICED_TOKENS,
			tokenIcons: {},
			bridgeIcons: {},
		})
		await nextTick()
		await w.get('[data-testid="send-amount-fiat-toggle"]').trigger("click")
		await w.get('[data-testid="send-amount-fiat-input"]').setValue("2")
		await vi.waitFor(() => expect(w.get('[data-testid="send-amount-derived"]').text()).toBe("≈ 2 USDC"))

		mocks.getTokens.mockResolvedValue([priced, added])
		await report(w, added)
		await flushPromises()
		expect(cacheStore.activeTokenIdx).toBe(added.id)
		expect(w.find('[data-testid="send-amount-fiat-input"]').exists()).toBe(false)
		expect(amountText(w)).toBe("")
		w.unmount()
	})
})

describe("send page — the contact in the URL", () => {
	const ALICE = { id: "c-alice", name: "Alice", address: `0x2${"a".repeat(63)}`, abbr: "AL" }
	const recipient = (w: W) => w.findComponent({ name: "RecipientField" })
	const payee = (w: W) => ({
		name: w.find('[data-testid="send-payee-name"]').text(),
		address: w.find('[data-testid="send-payee-address"]').text(),
		check: w.find('[data-testid="send-payee-check"]').exists(),
	})
	afterEach(() => {
		route.query = {}
	})

	test("?contact=<id> of one of the profile's contacts opens the form on it, with no store involved", async () => {
		mocks.getContacts.mockResolvedValue([ALICE])
		route.query = { contact: ALICE.id }
		mocks.focusAmount.mockClear()
		const { w, cacheStore } = await mountSend()
		await flushPromises()
		expect(w.find('[data-testid="send-person-step"]').exists()).toBe(false)
		expect(payee(w)).toEqual({ name: "Alice", address: ALICE.address, check: true })
		expect(mocks.focusAmount).toHaveBeenCalledTimes(1)
		expect(w.findComponent({ name: "SendReviewSheet" }).props("recipientName")).toBe("Alice")
		expect("preselectedContactToSend" in cacheStore).toBe(false)
		w.unmount()
	})

	test("a contact is known once paid: a past send to it hides the not-paid line", async () => {
		mocks.getContacts.mockResolvedValue([ALICE])
		mocks.getOperations.mockResolvedValue([
			{
				id: "op-1",
				kind: "transfer",
				origin: "popup",
				profileId: "p1",
				networkId: "n1",
				accountAddress: ACCOUNT,
				recipientAddress: ALICE.address,
				amountRaw: "2500000",
				tokenId: TOKEN.id,
				transferType: TransferType.Private,
				progress: { stage: "succeeded" },
				error: null,
				terminalAt: 1_000,
				attempts: 0,
				createdAt: 900,
				updatedAt: 1_000,
			},
		])
		route.query = { contact: ALICE.id }
		const { w } = await mountSend()
		await flushPromises()
		expect(payee(w)).toEqual({ name: "Alice", address: ALICE.address, check: false })
		w.unmount()
	})

	test("?contact=<id> of a contact whose name reads as an address opens the form on its address with no name", async () => {
		const legacy = { ...ALICE, id: "c-legacy", name: "0x0c2b7e..4b5c" }
		mocks.getContacts.mockResolvedValue([legacy])
		route.query = { contact: legacy.id }
		const { w } = await mountSend()
		await flushPromises()
		expect(w.find('[data-testid="send-payee-name"]').exists()).toBe(false)
		expect(w.get('[data-testid="send-payee-address"]').text()).toBe(legacy.address)
		expect(w.findComponent({ name: "SendReviewSheet" }).props("recipientName")).toBeNull()
		w.unmount()
	})

	test("a contact whose name reads as an address is no suggestion: the person step offers only names that may stand for an address", async () => {
		const legacy = { ...ALICE, id: "c-legacy", name: "0x0c2b7e..4b5c", address: `0x2${"b".repeat(63)}` }
		mocks.getContacts.mockResolvedValue([legacy, ALICE])
		const { w } = await mountSend()
		await flushPromises()
		const candidates = recipient(w).props("candidates") as { id?: string }[]
		expect(candidates.map((c) => c.id)).toContain(ALICE.id)
		expect(candidates.map((c) => c.id)).not.toContain(legacy.id)
		w.unmount()
	})

	test.each([
		["an unknown id", "c-nobody"],
		["another profile's id", "c-bob"],
	])("%s selects nothing: the person step stays", async (_name, id) => {
		mocks.getContacts.mockResolvedValue([ALICE])
		route.query = { contact: id }
		const { w } = await mountSend()
		expect(w.find('[data-testid="send-payee"]').exists()).toBe(false)
		expect(recipient(w).props()).toMatchObject({ selectedContact: null, searchTerm: "" })
		w.unmount()
	})

	test("a cold tab: the contacts arrive once the identity settles after mount, and the id still opens the form on it", async () => {
		mocks.getContacts.mockResolvedValue([ALICE])
		route.query = { contact: ALICE.id }
		const { w, appStore } = await mountSend({ cold: true })
		expect(recipient(w).props("selectedContact")).toBeNull()

		setIdentity(appStore)
		await flushPromises()
		expect(w.find('[data-testid="send-person-step"]').exists()).toBe(false)
		expect(payee(w)).toEqual({ name: "Alice", address: ALICE.address, check: true })
		w.unmount()
	})
})

describe("send page — the token card while the tokens load", () => {
	const OTHER = { ...TOKEN, id: 8, contract: `0x${"d".repeat(64)}`, symbol: "OTH" }
	/** Another chain's token that carries the id the page keeps selected. */
	const FOREIGN = { ...TOKEN, chainId: 999, contract: `0x${"f".repeat(64)}`, symbol: "FRN" }

	const holdTokenReads = () => holdReads<unknown[]>(mocks.getTokens)
	const tokenAdded = () => lastClient<{ onTokenAdded: EventHandler<unknown> }>(TokenServiceClient).onTokenAdded
	const balanceDeleted = () =>
		lastClient<{ onTokenBalanceDeleted: EventHandler<unknown> }>(TokenBalanceServiceClient).onTokenBalanceDeleted
	const balanceConnected = () => lastClient<{ onConnected: EventHandler<void> }>(TokenBalanceServiceClient).onConnected
	const card = (w: W) => {
		const el = w.get('[data-testid="stub-token-card"]')
		return { loading: el.attributes("data-loading"), symbol: el.attributes("data-symbol") }
	}
	const failed = (w: W) => w.get('[data-testid="stub-token-card"]').attributes("data-failed")
	const retry = (w: W) => w.get('[data-testid="stub-token-card"]').trigger("click")
	const amount = (w: W) => w.get('[data-testid="stub-amount"]')
	/** A profile switch: another profile's tokens and another account's balances. */
	const toB = async (store: ReturnType<typeof useAppStore>) => {
		store.profile = { id: "p2" } as never
		store.account = { address: "0xbob" } as never
		await flushPromises()
	}
	const refused = () => new Error("port closed")
	afterEach(() => {
		route.query = {}
	})

	test("loading while the mount's read is out; the read ends it and draws the token", async () => {
		const reads = holdTokenReads()
		const { w } = await mountSend({ form: true })
		expect(card(w)).toEqual({ loading: "true", symbol: undefined })
		reads[0]?.resolve([TOKEN])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "TST" })
		w.unmount()
	})

	test("a superseded read does not end the newer read's loading", async () => {
		const reads = holdTokenReads()
		const { w, appStore } = await mountSend({ form: true })
		await toB(appStore)
		reads[0]?.resolve([TOKEN])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "true", symbol: undefined })
		reads[1]?.resolve([OTHER])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		w.unmount()
	})

	test("A to B: B's load shows neither A's token nor its balance, and B's refused read ends on the failed card", async () => {
		const reads = holdTokenReads()
		const { w, appStore } = await mountSend({ form: true })
		reads[0]?.resolve([TOKEN])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "TST" })
		expect(amount(w).attributes("data-balance")).toBe("5")

		await toB(appStore)
		// B's balance for the kept token id lands before B's tokens: the page still renders.
		balanceAdded().invoke({ ...BALANCE, id: "b2", account: "0xbob" })
		await flushPromises()
		expect(card(w)).toEqual({ loading: "true", symbol: undefined })
		expect(amount(w).attributes("data-token")).toBeUndefined()
		expect(amount(w).attributes("data-balance")).toBe("0")

		reads[1]?.reject(refused())
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe("true")
		w.unmount()
	})

	test("after an account switch an add for the previous account never lands; one for the new account does", async () => {
		const { w, appStore } = await mountSend({ form: true })
		expect(amount(w).attributes("data-balance")).toBe("5")
		mocks.getTokenBalances.mockResolvedValue([])
		appStore.account = { address: "0xbob" } as never
		await flushPromises()
		expect(amount(w).attributes("data-balance")).toBe("0")

		balanceAdded().invoke({ ...BALANCE, id: "b3", privateBalance: "7000000" })
		await flushPromises()
		expect(amount(w).attributes("data-balance")).toBe("0")
		balanceAdded().invoke({ ...BALANCE, id: "b2", account: "0xbob", privateBalance: "9000000" })
		await flushPromises()
		expect(amount(w).attributes("data-balance")).toBe("9")
		w.unmount()
	})

	// A restarted worker can give a listed row's id to another token's row, and that row's add can
	// reach the port before the reconnect's read lands. It is created at zero, and its first update
	// replaces the listed row by id, so each token shows its own amount at every step.
	test("a restart that gives a listed row's id to another token shows each token's own amount at every step", async () => {
		const NEW = { ...TOKEN, id: 9, contract: `0x${"9".repeat(64)}`, symbol: "NEW" }
		mocks.getTokens.mockResolvedValue([TOKEN, NEW])
		const { w, cacheStore } = await mountSend({ form: true })
		const shown = async (tokenId: number) => {
			cacheStore.activeTokenIdx = tokenId
			await flushPromises()
			return amount(w).attributes("data-balance")
		}
		const created = { ...BALANCE, token: NEW, privateBalance: "0", publicBalance: "0", updatedAt: 0 }
		const projected = { ...created, privateBalance: "4000000", updatedAt: 2 }
		balanceConnected().invoke()
		const reads = holdReads<unknown[]>(mocks.getTokenBalances)
		balanceConnected().invoke()
		await flushPromises()

		balanceAdded().invoke(created)
		await flushPromises()
		expect([await shown(TOKEN.id), await shown(NEW.id)]).toEqual(["5", "0"])
		balanceUpdated().invoke(projected)
		await flushPromises()
		expect([await shown(TOKEN.id), await shown(NEW.id)]).toEqual(["0", "4"])

		reads[0]?.resolve([created])
		await flushPromises()
		reads[1]?.resolve([projected])
		await flushPromises()
		expect(reads).toHaveLength(2)
		expect([await shown(TOKEN.id), await shown(NEW.id)]).toEqual(["0", "4"])
		w.unmount()
	})

	test("a worker restart re-reads the balances: the first connect is the load's own, a later one lands the new amount", async () => {
		const { w } = await mountSend({ form: true })
		expect(amount(w).attributes("data-balance")).toBe("5")
		mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, privateBalance: "8000000" }])
		balanceConnected().invoke()
		await flushPromises()
		expect(mocks.getTokenBalances).toHaveBeenCalledTimes(1)
		expect(amount(w).attributes("data-balance")).toBe("5")
		balanceConnected().invoke()
		await flushPromises()
		expect(mocks.getTokenBalances).toHaveBeenCalledTimes(2)
		expect(amount(w).attributes("data-balance")).toBe("8")
		w.unmount()
	})

	test("an account switch drops a re-read still out for the previous account", async () => {
		const { w, appStore } = await mountSend({ form: true })
		balanceConnected().invoke()
		let release: (rows: unknown[]) => void = () => {}
		mocks.getTokenBalances.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					release = resolve
				}),
		)
		balanceConnected().invoke()
		await flushPromises()
		mocks.getTokenBalances.mockResolvedValue([])
		appStore.account = { address: "0xbob" } as never
		await flushPromises()
		expect(amount(w).attributes("data-balance")).toBe("0")
		release([{ ...BALANCE, privateBalance: "8000000" }])
		await flushPromises()
		expect(amount(w).attributes("data-balance")).toBe("0")
		w.unmount()
	})

	test("an identity fetch's balance read never lands over a reconnect's read that began after it", async () => {
		const { w, appStore } = await mountSend({ form: true })
		balanceConnected().invoke()
		const reads = holdTokenReads()
		mocks.getTokenBalances.mockResolvedValueOnce([{ ...BALANCE, id: "b2", account: "0xbob" }])
		appStore.account = { address: "0xbob" } as never
		await flushPromises()
		mocks.getTokenBalances.mockResolvedValueOnce([{ ...BALANCE, id: "b2", account: "0xbob", privateBalance: "8000000" }])
		balanceConnected().invoke()
		await flushPromises()
		expect(mocks.getTokenBalances).toHaveBeenCalledTimes(3)
		reads[0]?.resolve([TOKEN])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "TST" })
		expect(amount(w).attributes("data-balance")).toBe("8")
		w.unmount()
	})

	test("a refused re-read after an identity fetch keeps the rows that fetch's read landed", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
		const { w, appStore } = await mountSend({ form: true })
		balanceConnected().invoke()
		// A re-read landed for the previous identity first.
		balanceConnected().invoke()
		await flushPromises()
		const reads = holdTokenReads()
		mocks.getTokenBalances.mockResolvedValueOnce([{ ...BALANCE, id: "b2", account: "0xbob" }])
		appStore.account = { address: "0xbob" } as never
		await flushPromises()
		mocks.getTokenBalances.mockRejectedValue(new Error("port closed"))
		balanceConnected().invoke()
		await flushPromises()
		await vi.advanceTimersByTimeAsync(2_000)
		await flushPromises()
		expect(mocks.getTokenBalances).toHaveBeenCalledTimes(5)
		reads[0]?.resolve([TOKEN])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "TST" })
		expect(amount(w).attributes("data-balance")).toBe("5")
		w.unmount()
	})

	test("a deleted balance row drops its amount; a delete for another row keeps it", async () => {
		const { w } = await mountSend({ form: true })
		expect(amount(w).attributes("data-balance")).toBe("5")
		balanceDeleted().invoke({ ...BALANCE, id: "b9" })
		await flushPromises()
		expect(amount(w).attributes("data-balance")).toBe("5")
		balanceDeleted().invoke(BALANCE)
		await flushPromises()
		expect(amount(w).attributes("data-balance")).toBe("0")
		w.unmount()
	})

	test.each([
		["after the balance read answers", false],
		["while the balance read is out", true],
	])("an update for the selected token during the load is what it shows: %s", async (_when, whileOut) => {
		const tokenReads = holdTokenReads()
		const balanceReads = holdReads<unknown[]>(mocks.getTokenBalances)
		const UPDATED = { ...BALANCE, privateBalance: "9000000", updatedAt: 2 }
		const { w } = await mountSend({ form: true })
		if (whileOut) balanceUpdated().invoke(UPDATED)
		balanceReads[0]?.resolve([BALANCE])
		await flushPromises()
		if (!whileOut) balanceUpdated().invoke(UPDATED)
		for (const read of balanceReads.slice(1)) read.resolve([UPDATED])
		tokenReads[0]?.resolve([TOKEN])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "TST" })
		expect(amount(w).attributes("data-balance")).toBe("9")
		w.unmount()
	})

	test("a delete of the selected row after the balance read answers keeps it gone when the load ends", async () => {
		const tokenReads = holdTokenReads()
		const { w } = await mountSend({ form: true })
		balanceDeleted().invoke(BALANCE)
		tokenReads[0]?.resolve([TOKEN])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "TST" })
		expect(amount(w).attributes("data-balance")).toBe("0")
		w.unmount()
	})

	test("unmounted while the balance read is out: the load ends there, with no token read or selection after it", async () => {
		const balanceReads = holdReads<unknown[]>(mocks.getTokenBalances)
		const { w, cacheStore } = await mountSend()
		tokenAdded().invoke(OTHER)
		w.unmount()
		balanceReads[0]?.resolve([BALANCE])
		await flushPromises()
		expect(mocks.getTokens).toHaveBeenCalledTimes(1)
		expect(cacheStore.activeTokenIdx).toBeUndefined()
	})

	test.each([
		["the first read", false],
		["the refetch an update during the first read asks for", true],
	])("a refused balance read shows the failed card at once and keeps it: %s", async (_which, refetch) => {
		const tokenReads = holdTokenReads()
		const balanceReads = holdReads<unknown[]>(mocks.getTokenBalances)
		const { w } = await mountSend({ form: true })
		if (refetch) {
			balanceUpdated().invoke({ ...BALANCE, privateBalance: "9000000", updatedAt: 2 })
			balanceReads[0]?.resolve([BALANCE])
			await flushPromises()
		}
		balanceReads.at(-1)?.reject(refused())
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe("true")

		tokenReads[0]?.resolve([TOKEN])
		await vi.advanceTimersByTimeAsync(2_000)
		expect(balanceReads).toHaveLength(refetch ? 3 : 2)
		for (const read of balanceReads) read.resolve([BALANCE])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe("true")
		w.unmount()
	})

	test("the identity going incomplete mid-load ends the loading on the empty card", async () => {
		const reads = holdTokenReads()
		const { w, appStore } = await mountSend({ form: true })
		appStore.account = undefined as never
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		reads[0]?.resolve([TOKEN])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		w.unmount()
	})

	test("a token re-read still out when the identity goes incomplete never lands", async () => {
		const reads = holdTokenReads()
		const { w, appStore } = await mountSend({ form: true })
		reads[0]?.resolve([TOKEN])
		await flushPromises()
		tokenAdded().invoke(OTHER)
		await flushPromises()
		appStore.account = undefined as never
		await flushPromises()
		reads[1]?.resolve([TOKEN, OTHER])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		w.unmount()
	})

	test("after a refused read, the next identity's read draws its token", async () => {
		const reads = holdTokenReads()
		const { w, appStore } = await mountSend({ form: true })
		reads[0]?.reject(refused())
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe("true")
		await toB(appStore)
		expect(card(w).loading).toBe("true")
		expect(failed(w)).toBe("false")
		reads[1]?.resolve([OTHER])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		w.unmount()
	})

	test("a read that finds no tokens ends on the empty card, not the failed one", async () => {
		mocks.getTokens.mockResolvedValue([])
		const { w } = await mountSend({ form: true })
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe("false")
		w.unmount()
	})

	test("the mount's read refused: logged at debug, nothing unhandled, the failed card", async () => {
		mocks.getTokens.mockRejectedValue(refused())
		const errorHandler = vi.fn()
		const { w } = await mountSend({ errorHandler, form: true })
		expect(errorHandler.mock.calls.length).toBe(0)
		expect(console.debug).toHaveBeenCalledWith(expect.any(String), { error: expect.objectContaining({ message: "port closed" }) })
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe("true")
		w.unmount()
	})

	test.each([
		["during B's load, which it does not end", true],
		["after B's read is refused, which it retries", false],
	])("a token added on another chain, with the kept token's id, is never drawn: %s", async (_when, duringLoad) => {
		const reads = holdTokenReads()
		const { w, appStore } = await mountSend({ form: true })
		reads[0]?.resolve([TOKEN])
		await flushPromises()
		await toB(appStore)
		if (!duringLoad) reads[1]?.reject(refused())
		await flushPromises()

		tokenAdded().invoke(FOREIGN)
		await flushPromises()
		expect(card(w)).toEqual({ loading: "true", symbol: undefined })

		if (duringLoad) reads[1]?.reject(refused())
		for (const read of reads.slice(2)) read.resolve([])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe(duringLoad ? "true" : "false")
		w.unmount()
	})

	test("tokens read and contacts refused: the same failed card", async () => {
		mocks.getContacts.mockRejectedValueOnce(refused())
		const { w } = await mountSend({ form: true })
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe("true")
		w.unmount()
	})

	test("the identity going incomplete after a refused read clears the failure", async () => {
		mocks.getTokens.mockRejectedValueOnce(refused())
		const { w, appStore } = await mountSend({ form: true })
		expect(failed(w)).toBe("true")
		appStore.account = undefined as never
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe("false")
		w.unmount()
	})

	test("a Retry after a refused read shows loading, then the active token, not the first", async () => {
		const reads = holdTokenReads()
		const { w, cacheStore } = await mountSend({ form: true })
		cacheStore.activeTokenIdx = OTHER.id
		reads[0]?.reject(refused())
		await flushPromises()
		expect(failed(w)).toBe("true")

		await retry(w)
		await flushPromises()
		expect(card(w)).toEqual({ loading: "true", symbol: undefined })
		expect(failed(w)).toBe("false")
		reads[1]?.resolve([TOKEN, OTHER])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		w.unmount()
	})

	test("opened for the second token, its first read refused: the Retry selects that token", async () => {
		route.query = { tokenId: String(OTHER.id) }
		mocks.getTokens.mockRejectedValueOnce(refused()).mockResolvedValue([TOKEN, OTHER])
		const { w } = await mountSend({ form: true })
		expect(failed(w)).toBe("true")
		await retry(w)
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		w.unmount()
	})

	test("a cold tab opened for the second token selects it once the identity settles", async () => {
		route.query = { tokenId: String(OTHER.id) }
		mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
		const { w, appStore } = await mountSend({ cold: true, form: true })
		setIdentity(appStore)
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		w.unmount()
	})

	test("a Retry refused again ends on the failed card again", async () => {
		mocks.getTokens.mockRejectedValue(refused())
		const { w } = await mountSend({ form: true })
		await retry(w)
		await flushPromises()
		expect(mocks.getTokens).toHaveBeenCalledTimes(2)
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		expect(failed(w)).toBe("true")
		w.unmount()
	})

	test("a refusal from a superseded fetch leaves the newer fetch's card alone", async () => {
		const reads = holdTokenReads()
		const { w, appStore } = await mountSend({ form: true })
		await toB(appStore)
		reads[0]?.reject(refused())
		await flushPromises()
		expect(card(w)).toEqual({ loading: "true", symbol: undefined })
		expect(failed(w)).toBe("false")
		reads[1]?.resolve([OTHER])
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		expect(failed(w)).toBe("false")
		w.unmount()
	})

	test("the real card: a second Retry tap while the Retry loads starts no second fetch", async () => {
		const reads = holdTokenReads()
		const { w } = await mountSend({ realTokenCard: true, form: true })
		reads[0]?.reject(refused())
		await flushPromises()
		const trigger = () => w.get('[data-testid="send-token-trigger"]')
		expect(trigger().attributes("data-state")).toBe("failed")
		await trigger().trigger("click")
		await trigger().trigger("click")
		await flushPromises()
		expect(mocks.getTokens).toHaveBeenCalledTimes(2)
		reads[1]?.resolve([TOKEN])
		await flushPromises()
		expect(w.get('[data-testid="send-token-symbol"]').text()).toBe("TST")
		w.unmount()
	})

	test("a token added while the load has failed retries the whole load", async () => {
		mocks.getTokens.mockRejectedValueOnce(refused()).mockResolvedValue([OTHER])
		const { w } = await mountSend({ form: true })
		expect(failed(w)).toBe("true")
		const reads = () => [mocks.getTokens, mocks.getTokenBalances, mocks.getContacts].map((m) => m.mock.calls.length)
		expect(reads()).toEqual([1, 1, 1])
		tokenAdded().invoke(OTHER)
		await flushPromises()
		expect(reads()).toEqual([2, 2, 2])
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		expect(failed(w)).toBe("false")
		w.unmount()
	})

	test("a token added for this identity during the load is in the loaded list", async () => {
		const first = held<unknown[]>()
		mocks.getTokens.mockReturnValueOnce(first.promise).mockResolvedValue([TOKEN, OTHER])
		const { w, cacheStore } = await mountSend({ form: true })
		tokenAdded().invoke(OTHER)
		await flushPromises()
		expect(card(w).loading).toBe("true")
		first.resolve([TOKEN])
		await flushPromises()
		cacheStore.activeTokenIdx = OTHER.id
		await nextTick()
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		w.unmount()
	})

	const tokenDeleted = () => lastClient<{ onTokenDeleted: EventHandler<unknown> }>(TokenServiceClient).onTokenDeleted
	const listed = (w: W) => (w.vm as unknown as { tokens: { symbol: string }[] }).tokens.map((t) => t.symbol)

	test("(BUG PIN) a token deleted after the token answer, while the contacts read is out, stays listed and active; one deleted after the load is dropped", async () => {
		// Today's behaviour, kept until the owner decides: the delete finds no row in the list the load
		// cleared, and the token answer, applied only once the other reads answer, brings it back.
		mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
		const contactReads = holdReads<unknown[]>(mocks.getContacts)
		onTestFinished(() => {
			mocks.getContacts.mockReset()
		})
		const { w } = await mountSend({ form: true })
		tokenDeleted().invoke(TOKEN)
		expect(contactReads).toHaveLength(1)
		contactReads[0]?.resolve([])
		await flushPromises()
		expect(listed(w)).toEqual(["TST", "OTH"])
		expect(card(w)).toEqual({ loading: "false", symbol: "TST" })

		tokenDeleted().invoke(OTHER)
		await flushPromises()
		expect(listed(w)).toEqual(["TST"])
		w.unmount()
	})

	const navigations = () => mocks.routerBack.mock.calls.length + mocks.routerReplace.mock.calls.length

	test("deleting the active token selects the first remaining token", async () => {
		mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
		const { w, cacheStore } = await mountSend({ form: true })
		expect(card(w).symbol).toBe("TST")
		tokenDeleted().invoke(TOKEN)
		await flushPromises()
		expect(listed(w)).toEqual(["OTH"])
		expect(cacheStore.activeTokenIdx).toBe(OTHER.id)
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		expect(mocks.openToast).not.toHaveBeenCalled()
		expect(navigations()).toBe(0)
		w.unmount()
	})

	test("deleting the last token toasts once and leaves Send", async () => {
		mocks.getTokens.mockResolvedValue([TOKEN])
		const { w } = await mountSend({ form: true })
		expect(card(w).symbol).toBe("TST")
		tokenDeleted().invoke(TOKEN)
		await flushPromises()
		expect(listed(w)).toEqual([])
		expect(mocks.openToast).toHaveBeenCalledExactlyOnceWith({ kind: "success", label: "The last token has just been deleted" })
		expect(navigations()).toBe(1)
		w.unmount()
	})

	test("deleting another token keeps the selection", async () => {
		mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
		const { w, cacheStore } = await mountSend({ form: true })
		const selected = cacheStore.activeTokenIdx
		expect(card(w).symbol).toBe("TST")
		tokenDeleted().invoke(OTHER)
		await flushPromises()
		expect(listed(w)).toEqual(["TST"])
		expect(cacheStore.activeTokenIdx).toBe(selected)
		expect(card(w)).toEqual({ loading: "false", symbol: "TST" })
		expect(mocks.openToast).not.toHaveBeenCalled()
		expect(navigations()).toBe(0)
		w.unmount()
	})

	test("after an empty load, a token added for this identity becomes the active token", async () => {
		mocks.getTokens.mockResolvedValueOnce([]).mockResolvedValue([OTHER])
		const { w } = await mountSend({ form: true })
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		tokenAdded().invoke(OTHER)
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		w.unmount()
	})

	test.each([
		["a cold tab whose identity settles on no tokens", true],
		["a switch to an identity with no tokens", false],
	])("%s: a token added becomes the active token", async (_path, cold) => {
		if (!cold) mocks.getTokens.mockResolvedValueOnce([TOKEN])
		mocks.getTokens.mockResolvedValueOnce([]).mockResolvedValue([OTHER])
		const { w, appStore } = await mountSend({ cold, form: true })
		if (cold) setIdentity(appStore)
		else await toB(appStore)
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: undefined })
		tokenAdded().invoke(OTHER)
		await flushPromises()
		expect(card(w)).toEqual({ loading: "false", symbol: "OTH" })
		w.unmount()
	})
})

describe("send page — the contact list reducers", () => {
	type Row = { id: string; name: string; address: string }
	const row = (id: string, name: string, c: string): Row => ({ id, name, address: `0x2${c.repeat(63)}` })
	const contactClient = () => {
		const results = vi.mocked(ContactServiceClient).mock.results
		return results[results.length - 1].value as {
			onContactAdded: EventHandler<Row>
			onContactUpdated: EventHandler<Row>
			onContactDeleted: EventHandler<Row>
		}
	}
	const vmContacts = (w: W) => (w.vm as unknown as { contacts: Row[] }).contacts
	const candidateNames = (w: W) => (w.findComponent(STUBS.RecipientField).props("candidates") as Row[]).map((c) => c.name)

	test("update replaces the first listed match in place, or appends; delete filters every match into a new array", async () => {
		mocks.getContacts.mockResolvedValue([row("c1", "Alice", "a"), row("c1", "Bob", "b")])
		const { w } = await mountSend()
		const before = vmContacts(w)
		contactClient().onContactUpdated.invoke(row("c1", "Carol", "c"))
		contactClient().onContactUpdated.invoke(row("c9", "Dave", "d"))
		await flushPromises()
		expect(vmContacts(w)).toBe(before)
		expect(candidateNames(w).slice(0, 3)).toEqual(["Carol", "Bob", "Dave"])
		contactClient().onContactDeleted.invoke(row("c1", "Carol", "c"))
		await flushPromises()
		expect(vmContacts(w)).not.toBe(before)
		expect(vmContacts(w).map((c) => c.name)).toEqual(["Dave"])
		expect(candidateNames(w)[0]).toBe("Dave")
		w.unmount()
	})

	test("(BUG PIN) a contact added after the contacts answer, while the token read is out, is dropped; one added after the load is kept", async () => {
		// Today's behaviour, kept until the owner decides: the contacts answer is applied only once the
		// token and balance reads answer too, and it replaces the list an add already reached.
		mocks.getContacts.mockResolvedValueOnce([row("c1", "Alice", "a")])
		const tokenReads = holdReads<unknown[]>(mocks.getTokens)
		const { w } = await mountSend()
		contactClient().onContactAdded.invoke(row("c2", "Bob", "b"))
		expect(tokenReads).toHaveLength(1)
		tokenReads[0]?.resolve([TOKEN])
		await flushPromises()
		expect(vmContacts(w).map((c) => c.name)).toEqual(["Alice"])

		contactClient().onContactAdded.invoke(row("c2", "Bob", "b"))
		await flushPromises()
		expect(vmContacts(w).map((c) => c.name)).toEqual(["Alice", "Bob"])
		w.unmount()
	})
})

describe("send page — Refresh quote by keyboard", () => {
	/** In fiat mode with no live quote: the gate asks for a requote, which a re-freeze cannot answer. The
	 *  form's opening focus is the amount's, before any press. */
	async function showRequote(w: W) {
		mocks.focusAmount.mockClear()
		const amount = w.findComponent({ name: "AmountCard" })
		amount.vm.$emit("update:fiatMode", true)
		amount.vm.$emit("update:fiatGuard", { frozenUsd: 1, frozenAt: Date.now(), converting: false })
		await nextTick()
		return w.get('[data-testid="send-fiat-requote"]')
	}
	const asKeyboardFocus = (el: Element) => {
		const matches = el.matches.bind(el)
		vi.spyOn(el, "matches").mockImplementation((selector) => selector === ":focus-visible" || matches(selector))
	}

	test("Refresh quote is a button; a pointer press re-freezes the quote and moves no focus", async () => {
		const { w } = await mountSend({ form: true })
		const requote = await showRequote(w)
		expect(requote.element.tagName).toBe("BUTTON")
		expect(requote.attributes("type")).toBe("button")
		await requote.trigger("click")
		expect(mocks.refreezeQuote).toHaveBeenCalledTimes(1)
		expect(mocks.focusAmount).not.toHaveBeenCalled()
		w.unmount()
	})

	test("with no live quote a keyboard press leaves the focus on Refresh quote, which stays", async () => {
		const { w } = await mountSend({ form: true })
		const requote = await showRequote(w)
		asKeyboardFocus(requote.element)
		await requote.trigger("click")
		expect(mocks.refreezeQuote).toHaveBeenCalledTimes(1)
		expect(mocks.focusAmount).not.toHaveBeenCalled()
		expect(w.find('[data-testid="send-fiat-requote"]').exists()).toBe(true)
		w.unmount()
	})

	test("the notice says the price moved only when the live quote differs from the snapshot", async () => {
		const chainId = CHAIN_IDS.TESTNET
		const priced = { ...TOKEN, chainId, contract: TEST_TOKENS.USDC, symbol: "USDC" }
		mocks.getTokens.mockResolvedValue([priced])
		mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, token: priced }])
		const { w } = await mountSend({ form: true })
		const price = vi.mocked(PriceServiceClient).mock.results.at(-1)?.value as { onQuotesUpdated: { invoke: (s: unknown) => void } }
		const quote = (usd: number) => ({
			quotes: { "usd-coin": { coingeckoId: "usd-coin", usd, fetchedAt: Date.now(), providerUpdatedAt: null } },
			pricedTokens: TEST_PRICED_TOKENS,
			tokenIcons: {},
			bridgeIcons: {},
		})
		const notice = () => w.get('[data-testid="send-fiat-requote"]').element.parentElement?.textContent ?? ""

		price.onQuotesUpdated.invoke(quote(1))
		const amount = w.findComponent({ name: "AmountCard" })
		amount.vm.$emit("update:fiatMode", true)
		// Frozen at today's price, but past the snapshot's age limit.
		amount.vm.$emit("update:fiatGuard", { frozenUsd: 1, frozenAt: Date.now() - 16 * 60_000, converting: false })
		await nextTick()
		expect(notice()).toContain("The price quote went stale.")
		expect(notice()).not.toContain("moved")

		price.onQuotesUpdated.invoke(quote(1.05))
		await nextTick()
		expect(notice()).toContain("The price moved since you started typing.")
		w.unmount()
	})

	test("on the real card a moved quote is refreshed by keyboard: the amount re-derives and the USD field holds the focus", async () => {
		const chainId = CHAIN_IDS.TESTNET
		const priced = { ...TOKEN, chainId, contract: TEST_TOKENS.USDC, symbol: "USDC" }
		mocks.getTokens.mockResolvedValue([priced])
		mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, token: priced }])
		const { w } = await mountSend({ realAmountCard: true, chainId, form: true })
		const price = vi.mocked(PriceServiceClient).mock.results.at(-1)?.value as { onQuotesUpdated: { invoke: (s: unknown) => void } }
		const quote = (usd: number) => ({
			quotes: { "usd-coin": { coingeckoId: "usd-coin", usd, fetchedAt: Date.now(), providerUpdatedAt: null } },
			pricedTokens: TEST_PRICED_TOKENS,
			tokenIcons: {},
			bridgeIcons: {},
		})

		price.onQuotesUpdated.invoke(quote(1))
		await nextTick()
		await w.get('[data-testid="send-amount-fiat-toggle"]').trigger("click")
		await w.get('[data-testid="send-amount-fiat-input"]').setValue("2")
		await vi.waitFor(() => expect(w.get('[data-testid="send-amount-derived"]').text()).toBe("≈ 2 USDC"))

		price.onQuotesUpdated.invoke(quote(1.05))
		await nextTick()
		const requote = w.get('[data-testid="send-fiat-requote"]')
		;(requote.element as HTMLButtonElement).focus()
		asKeyboardFocus(requote.element)
		await requote.trigger("click")

		await vi.waitFor(() => expect(w.get('[data-testid="send-amount-derived"]').text()).toBe("≈ 1.904761 USDC"))
		expect(w.find('[data-testid="send-fiat-requote"]').exists()).toBe(false)
		expect(document.activeElement).toBe(w.get('[data-testid="send-amount-fiat-input"]').element)
		w.unmount()
	})

	test("the review prints the form's dollar figure beside its amount, and none before a price", async () => {
		const chainId = CHAIN_IDS.TESTNET
		const priced = { ...TOKEN, chainId, contract: TEST_TOKENS.USDC, symbol: "USDC" }
		mocks.getTokens.mockResolvedValue([priced])
		mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, token: priced }])
		const { w } = await mountSend({ realAmountCard: true, chainId, form: true })
		const price = vi.mocked(PriceServiceClient).mock.results.at(-1)?.value as { onQuotesUpdated: { invoke: (s: unknown) => void } }
		const reviewFiat = () => w.getComponent({ name: "SendReviewSheet" }).props("fiat")

		await w.get('[data-testid="send-amount-input"]').setValue("4.32")
		await nextTick()
		expect(reviewFiat()).toBeNull()

		price.onQuotesUpdated.invoke({
			quotes: { "usd-coin": { coingeckoId: "usd-coin", usd: 1, fetchedAt: Date.now(), providerUpdatedAt: null } },
			pricedTokens: TEST_PRICED_TOKENS,
			tokenIcons: {},
			bridgeIcons: {},
		})
		await vi.waitFor(() => expect(w.get('[data-testid="send-amount-fiat-label"]').text()).toBe("≈ $4.32"))
		expect(reviewFiat()).toBe("≈ $4.32")
		w.unmount()
	})
})

describe("send page — a token the signed list flags", () => {
	test("the banner sits above the token card while the active token is flagged, and leaves with it", async () => {
		// Wire-shaped, in the upper case a restored row may keep.
		const scam = { ...TOKEN, id: 8, symbol: "SCAM", contract: `0x${TEST_FLAGGED.address.slice(2).toUpperCase()}` }
		mocks.flagged.current = flaggedKeysOf([{ chainId: TOKEN.chainId, address: TEST_FLAGGED.address }])
		mocks.getTokens.mockResolvedValue([TOKEN, scam])
		const { w, cacheStore } = await mountSend({ form: true })
		expect(w.find('[data-testid="token-flagged-banner"]').exists()).toBe(false)

		cacheStore.activeTokenIdx = scam.id
		await flushPromises()
		const banner = w.get('[data-testid="token-flagged-banner"]')
		expect(banner.element.nextElementSibling?.getAttribute("data-testid")).toBe("stub-token-card")

		cacheStore.activeTokenIdx = TOKEN.id
		await flushPromises()
		expect(w.find('[data-testid="token-flagged-banner"]').exists()).toBe(false)
		w.unmount()
	})

	test("the token card is handed the active token's flag and the list's picture for it", async () => {
		const scam = { ...TOKEN, id: 8, symbol: "SCAM", contract: TEST_FLAGGED.address }
		mocks.flagged.current = flaggedKeysOf([{ chainId: TOKEN.chainId, address: TEST_FLAGGED.address }])
		mocks.icons.current = { [listKeyOf(TOKEN.chainId, TOKEN.contract)]: TEST_ICONS.USDC }
		mocks.getTokens.mockResolvedValue([TOKEN, scam])
		const { w, cacheStore } = await mountSend({ form: true })
		const card = () => w.findComponent({ name: "SelectTokenCard" })
		expect(card().props()).toMatchObject({ flagged: false, icon: TEST_ICONS.USDC })

		cacheStore.activeTokenIdx = scam.id
		await flushPromises()
		expect(card().props()).toMatchObject({ flagged: true, icon: undefined })
		w.unmount()
	})
})
