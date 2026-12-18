/**
 * The Send page over the real fee card, its selector and the balances store — the seam
 * `send.test.ts` stubs. Every settled state is read as one whole: the publish line's `you` cell
 * against its warning and the card's own pick, the review's three rows, and then what Send now sends.
 */
import { createTestingPinia } from "@pinia/testing"
import { flushPromises, mount } from "@vue/test-utils"
import { BUNDLED_TOKEN_CLASS_IDS } from "@nulo/token-list"
import { deferred, EventHandler } from "@nulo/wallet-core/utils"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { nextTick, reactive, ref } from "vue"

const ACCOUNT = "0xacct"
const DESTINATION = `0x2${"b".repeat(63)}`
/** A payee the journal has paid before, on the curve like `DESTINATION`. */
const ANA = "0x13c29548b3340707017c5d1a457c23d8b6c29548b3340706e39bf608a5aab172"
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
	getGasBalances: vi.fn(),
	getFpcs: vi.fn(),
	getTokens: vi.fn(),
	getSignedListedClasses: vi.fn(async (): Promise<string[]> => []),
	getTokenBalances: vi.fn(),
	getContacts: vi.fn(async () => []),
	getOperations: vi.fn(async (_filter: unknown): Promise<unknown[]> => []),
	openToast: vi.fn(),
	closeToast: vi.fn(),
	routerBack: vi.fn(),
	routerReplace: vi.fn(),
	routerPush: vi.fn(),
	legalStatus: vi.fn(async () => "current"),
}))
/** One pair of FPC events for every client instance, so a test can fire what the wallet would. */
const fpcEvents = await vi.hoisted(async () => {
	const { EventHandler } = await import("@nulo/wallet-core/utils")
	return { onFpcDeleted: new EventHandler<unknown>(), onFpcUpdated: new EventHandler<unknown>() }
})
/** The one snack on screen, with ids that grow on every open, as the design package keeps it. */
const snack = await vi.hoisted(async () => {
	const { ref } = await import("vue")
	return ref<{ id: number; kind: string; label: string } | null>(null)
})
const estimateEvents = await vi.hoisted(async () => {
	const { EventHandler } = await import("@nulo/wallet-core/utils")
	return { onEstimateStarted: new EventHandler<{ estimateToken: string }>() }
})

vi.mock("@/wallet/services/execution/client", () => ({
	ExecutionServiceClient: vi.fn(function () {
		return {
			connect: vi.fn(),
			disconnect: vi.fn(),
			executeTransfer: mocks.executeTransfer,
			estimateTransferFee: mocks.estimateTransferFee,
			cancelEstimate: mocks.cancelEstimate,
			getGasBalances: mocks.getGasBalances,
			peekGasBalances: vi.fn(async () => null),
			onEstimateStarted: estimateEvents.onEstimateStarted,
		}
	}),
}))
vi.mock("@/wallet/services/fpc/client", () => ({
	FpcServiceClient: vi.fn(function () {
		return { connect: vi.fn(), disconnect: vi.fn(), getFpcs: mocks.getFpcs, ...fpcEvents }
	}),
	FpcType: { DefaultSponsoredFpc: 1, PrivateFpc: 2 },
}))
vi.mock("@/wallet/services/token/client", () => ({
	TokenServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			onTokenAdded: new EventHandler(),
			onTokenUpdated: new EventHandler(),
			onTokenDeleted: new EventHandler(),
			onSeedStatusChanged: new EventHandler(),
			getTokens: mocks.getTokens,
			getSignedListedClasses: mocks.getSignedListedClasses,
		}
	}),
}))
vi.mock("@/wallet/services/token-balance/client", () => ({
	TokenBalanceServiceClient: vi.fn(function () {
		return {
			connect: vi.fn(),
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
			onContactAdded: new EventHandler(),
			onContactUpdated: new EventHandler(),
			onContactDeleted: new EventHandler(),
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
			getQuotes: vi.fn(async () => ({ quotes: {}, pricedTokens: {}, tokenIcons: {}, bridgeIcons: {} })),
			refreshIfStale: vi.fn(async () => ({ quotes: {}, pricedTokens: {}, tokenIcons: {}, bridgeIcons: {} })),
		}
	}),
}))
vi.mock("@/wallet/services/transaction/client", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/wallet/services/transaction/client")>()),
	TransactionServiceClient: vi.fn(function () {
		return { connect: vi.fn(), disconnect: vi.fn(), onTransactionAdded: new EventHandler(), onTransactionUpdated: new EventHandler() }
	}),
}))
const { readFeePicks } = await vi.hoisted(() => import("../../../tests/helpers/ui-preference-fake"))
vi.mock("@/utils/core", () => ({
	managers: {
		uiPreference: {
			getFeePicks: (profileId: string) => readFeePicks(chrome.storage.local, profileId),
			saveFeePick: vi.fn(async () => true),
		},
		legal: {
			onAcceptanceChanged: new EventHandler(),
			onConnected: new EventHandler(),
			getStatus: mocks.legalStatus,
			accept: vi.fn(),
		},
	},
}))
vi.mock("@/composables/toast.js", () => ({
	useToast: () => ({ openToast: mocks.openToast, closeToast: mocks.closeToast, toast: snack }),
}))
const route = reactive({ name: "popup-send", path: "/popup/send", query: {} as Record<string, string>, meta: {} })
vi.mock("vue-router", () => ({
	useRoute: () => route,
	useRouter: () => ({ back: mocks.routerBack, replace: mocks.routerReplace, push: mocks.routerPush }),
	RouterLink: { template: "<a><slot /></a>" },
}))

import type { PayerKind, TransferSide, Visibility } from "@/utils/fee/publish-facts"
import { REVIEW_ARM_MS } from "@/composables/useSendReview"
import { CHAIN_IDS } from "@/utils/chain-ids"
import { sendFeePicksKey } from "@/utils/profile-ui-keys"
import { useAppStore } from "@/stores/app.store"
import { INIT_RETRY_BACKOFF_MS } from "@/stores/balances.store"
import { useCacheStore } from "@/stores/cache.store"
import { usePopupStore } from "@/stores/popup.store"
import { PriceServiceClient } from "@/wallet/services/price/client"
import { TokenServiceClient } from "@/wallet/services/token/client"
import { TokenBalanceServiceClient } from "@/wallet/services/token-balance/client"
import { TEST_PRICED_TOKENS, TEST_TOKENS } from "@/wallet/services/token-list/list.fixture"
import { TransferType } from "@/wallet/services/transaction/client"
import Popup from "@/components/Popup/Popup.vue"
import { installChromeStorage } from "../../../tests/helpers/chrome-storage-mock"
import { sendEvent } from "../../../tests/helpers/send-event"
import Send from "./send.vue"

const STUBS = {
	// Exposes its root as `wrapper`, as the real Flex does: the real `Popup` traps focus inside it.
	Flex: { template: '<div ref="wrapper" v-bind="$attrs"><slot /></div>', inheritAttrs: false, setup: () => ({ wrapper: ref() }) },
	Text: { template: "<span><slot /></span>" },
	Icon: { template: "<i />" },
	Skeleton: { template: "<span />" },
	Tooltip: { template: '<div><slot /><slot name="content" /></div>' },
	// The term's definition is its own test's; here only its key and its word.
	DottedTerm: { props: ["term", "testid"], template: '<span :data-testid="testid" :data-term="term"><slot /></span>' },
	Banner: { template: '<div data-testid="stub-banner"><slot /></div>' },
	Button: {
		template: '<button v-bind="$attrs" :disabled="disabled || loading" @click="$emit(\'click\', $event)"><slot /></button>',
		props: ["variant", "size", "disabled", "loading", "wide"],
		emits: ["click"],
		inheritAttrs: false,
	},
	SelectTokenCard: { template: '<div data-testid="stub-token-card" />', props: ["token", "loading"] },
	// The field's own wrapper testid is what the page focuses into on the way back to the person step.
	RecipientField: {
		template:
			'<div data-testid="send-destination-field"><input data-testid="stub-recipient" :value="searchTerm" @input="$emit(\'update:searchTerm\', $event.target.value)" /></div>',
		props: ["searchTerm", "selectedContact", "candidates"],
		emits: ["update:searchTerm", "update:selectedContact"],
	},
	AmountCard: {
		template: '<input data-testid="stub-amount" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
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
		methods: {
			refreezeQuote() {},
			focusAmount() {},
			exitFiat() {},
			convertNow() {},
		},
	},
	// The card's read-only rows, and the menu chrome around the real selector's items.
	FeeMethodRow: { template: '<div data-testid="stub-fee-method-row" />' },
	FeeCostReadout: {
		props: ["estimate", "isEstimating", "isQueued", "queuedCap", "payer"],
		template:
			'<div data-testid="stub-fee-cost" :data-usd="estimate?.usd" :data-queued="String(Boolean(isEstimating && isQueued))" :data-cap="queuedCap?.cap.amount" :data-payer="payer" />',
	},
	FeePriorityRow: { template: '<div data-testid="stub-fee-priority" />' },
	DropdownRoot: { template: '<div data-testid="stub-dropdown"><slot name="trigger" /><slot name="popup" /></div>' },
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
type Gas = { publicFeeJuice: string | null; privateFeeJuice: string | null }
type Funding = { gas: Gas; fpcs: unknown[]; storage?: Record<string, unknown> }

const HELD = "1000000000000000000"
const PRIVATE_FPC = { id: "p1", type: 2, name: "Private FPC", isProtocol: true }
const SPONSOR = { id: "s1", type: 1, name: "Sponsor", isProtocol: true }
const HAND_ADDED = { id: "s2", type: 1, name: "Mine", isProtocol: false }
const SEND_PICKS = sendFeePicksKey("p1")
/** A hand-added sponsor pays only once picked: saved for both origins. */
const HAND_ADDED_PICKED = { [ACCOUNT]: { private: { type: "fpc", fpc: { id: "s2" } }, public: { type: "fpc", fpc: { id: "s2" } } } }

const FUNDING = {
	"no gas, a sponsor": { gas: { publicFeeJuice: "0", privateFeeJuice: "0" }, fpcs: [PRIVATE_FPC, SPONSOR] },
	"public Fee Juice only": { gas: { publicFeeJuice: HELD, privateFeeJuice: "0" }, fpcs: [PRIVATE_FPC, SPONSOR] },
	"private Fee Juice only": { gas: { publicFeeJuice: "0", privateFeeJuice: HELD }, fpcs: [PRIVATE_FPC, SPONSOR] },
	"both Fee Juices": { gas: { publicFeeJuice: HELD, privateFeeJuice: HELD }, fpcs: [PRIVATE_FPC, SPONSOR] },
	"no gas, a hand-added sponsor picked": {
		gas: { publicFeeJuice: "0", privateFeeJuice: "0" },
		fpcs: [PRIVATE_FPC, HAND_ADDED],
		storage: { [SEND_PICKS]: HAND_ADDED_PICKED },
	},
} satisfies Record<string, Funding>

/** What a landed estimate answers when a test names none. */
const LANDED = { maxFee: "1000", gasDetails: {} }

/** Lets the current input's estimate land, a typed one's 800 ms pause included. */
async function estimateLands() {
	await vi.advanceTimersByTimeAsync(800)
	await flushPromises()
}

async function mountSend(
	funding: Funding,
	opts: {
		storage?: Record<string, unknown>
		holdGas?: boolean
		realTokenCard?: boolean
		realFeeRow?: boolean
		realAmountCard?: boolean
		realPopup?: boolean
		chainId?: number
		/** The popup document's stores, kept across a remount: Send opened again in the same popup. */
		pinia?: ReturnType<typeof createTestingPinia>
	} = {},
) {
	vi.useFakeTimers()
	installChromeStorage(opts.storage ?? funding.storage ?? {})
	mocks.getFpcs.mockResolvedValue(funding.fpcs)
	const gas = deferred<Gas>()
	if (opts.holdGas) mocks.getGasBalances.mockReturnValue(gas.promise)
	else mocks.getGasBalances.mockResolvedValue(funding.gas)
	const pinia = opts.pinia ?? createTestingPinia({ stubActions: false })
	const appStore = useAppStore(pinia)
	appStore.isLogined = true
	appStore.profile = { id: "p1" } as never
	appStore.network = { id: "n1", chainId: opts.chainId ?? TOKEN.chainId } as never
	appStore.account = { address: ACCOUNT } as never
	const cacheStore = useCacheStore(pinia)
	const popupStore = usePopupStore(pinia)
	// Nothing registers the auto-imported `Popup` here: the real one is handed in by name.
	const { Popup: _popupStub, ...unpopped } = STUBS
	const w = mount(Send, {
		attachTo: document.body,
		global: {
			plugins: [pinia],
			components: opts.realPopup ? { Popup } : {},
			stubs: {
				...(opts.realPopup ? unpopped : STUBS),
				...(opts.realTokenCard && { SelectTokenCard: false }),
				...(opts.realFeeRow && { FeeCostReadout: false }),
				...(opts.realAmountCard && { AmountCard: false }),
			},
		},
	})
	await flushPromises()
	return { w, appStore, cacheStore, popupStore, gas, pinia }
}

/** The person step's way to the form for a pasted address: the field takes it, then Pay this address. */
async function toForm(w: W, address = DESTINATION) {
	await w.get('[data-testid="stub-recipient"]').setValue(address)
	await w.get('[data-testid="send-pay-address"]').trigger("click")
	await flushPromises()
}

async function fillForm(w: W) {
	await toForm(w)
	await w.get('[data-testid="stub-amount"]').setValue("1.5")
}

const submit = (w: W) => w.get('[data-testid="send-submit"]')
/** The publish line's region, which carries the facts' `you` cell. */
const publishLine = (w: W) => w.get("[data-you]")
const warning = (w: W) => w.find('[data-testid="send-fee-warning"]')
/** The Fee sheet's block, inside the card the page keeps mounted while the sheet is closed. */
const sheetWarning = (w: W) => w.find('[data-testid="send-fee-sheet-warning"]')
const sheetOpen = (w: W) => w.get('[data-testid="send-review-sheet"]').attributes("data-open") === "true"
const closeSheet = (w: W) => w.getComponent({ name: "SendReviewSheet" }).get('[data-testid="popup-close-btn"]').trigger("click")
const sendNow = (w: W) => w.get('[data-testid="send-review-submit"]')
/** The review's wait before Send now can send. */
async function armed() {
	vi.advanceTimersByTime(REVIEW_ARM_MS)
	await nextTick()
}
const feeTrigger = (w: W) => w.get('[data-testid="send-fee-payers"]').attributes("data-fee-method")
/** The card's own pick names the account: public Fee Juice paying for a private send. */
const namesAccount = (w: W) =>
	w.get('[data-testid="fee-settings-card"]').attributes("data-origin") === "private" && feeTrigger(w) === "public"
/** A fee picked where a person picks it: its radio in the fee sheet, opened from the fee line, then Done. */
async function pickFee(w: W, subtitle: "public" | "private" | "sponsored") {
	await w.get('[data-testid="send-fee-change"]').trigger("click")
	await w.get(`[data-testid="send-fee-sheet"] [data-testid="send-fee-payer-${subtitle}"]`).setValue(true)
	await w.get('[data-testid="send-fee-sheet"] [data-testid="send-fee-done"]').trigger("click")
}
/** Both sides start private for a token that can do either. */
const setSide = (w: W, side: "from" | "to", want: TransferSide) => w.get(`[data-testid="send-${side}-${want}"]`).setValue(true)
const checkedSide = (w: W, side: "from" | "to") =>
	(["private", "public"] as const).filter((s) => (w.get(`[data-testid="send-${side}-${s}"]`).element as HTMLInputElement).checked)

/** The one reading a settled state must give everywhere at once: the publish line's `you`, its warning,
 *  the Fee sheet's and the card's own pick. */
function settled(w: W) {
	const you = publishLine(w).attributes("data-you")
	expect(warning(w).exists()).toBe(you === "exposed")
	expect(sheetWarning(w).exists()).toBe(you === "exposed")
	expect(namesAccount(w)).toBe(you === "exposed")
	return you
}
/** The open review's three "This send publishes" rows. */
const reviewCells = (w: W) => {
	const row = (id: string) => w.get(`[data-testid="send-review-row-${id}"]`).attributes("data-visibility")
	return { you: row("you"), to: row("to"), amount: row("amount") }
}
/** The review's fee row and the form's fee line, each as its figure, who pays, then its notes. */
const reviewFeeLines = (w: W) =>
	w
		.get('[data-testid="send-review-fee"]')
		.findAll(":scope > span:last-child > span")
		.map((el) => el.text())
const formFeeLines = (w: W) => [
	w.get('[data-testid="send-fee-line-value"] > :first-child').text(),
	...w.findAll('[data-testid="send-fee-line-method"]').map((m) => m.text()),
	...w.findAll('[data-testid="send-fee-line-note"] p').map((p) => p.text()),
]
/** The review's warning's shape, or undefined when it shows no warning. */
const reviewShape = (w: W) => {
	const box = w.find('[data-testid="send-review-warning"]')
	return box.exists() ? box.attributes("data-notice-shape") : undefined
}

function balanceUpdated() {
	const client = vi.mocked(TokenBalanceServiceClient).mock.results.at(-1)?.value as unknown as {
		onTokenBalanceUpdated: EventHandler<unknown>
	}
	return client.onTokenBalanceUpdated
}

const submittedFee = () => (mocks.executeTransfer.mock.calls[0]?.[7] as { paymentMethod: unknown } | undefined)?.paymentMethod
/** The submitted estimate id, queued cap and shown fee, in their positions. */
const submittedFigures = () => mocks.executeTransfer.mock.calls[0]?.slice(8)

beforeEach(() => {
	document.body.innerHTML = '<div id="popup"></div>'
	mocks.getTokens.mockResolvedValue([TOKEN])
	mocks.getSignedListedClasses.mockResolvedValue([])
	mocks.getTokenBalances.mockResolvedValue([BALANCE])
	mocks.getContacts.mockResolvedValue([])
	mocks.getOperations.mockResolvedValue([])
	mocks.executeTransfer.mockResolvedValue(undefined)
	mocks.estimateTransferFee.mockResolvedValue(LANDED)
	mocks.legalStatus.mockResolvedValue("current")
	snack.value = null
	let snackId = 0
	mocks.openToast.mockImplementation((options) => {
		snack.value = { ...options, id: ++snackId }
		return snackId
	})
	mocks.closeToast.mockImplementation(() => {
		snack.value = null
	})
	vi.spyOn(console, "error").mockImplementation(() => {})
	vi.spyOn(console, "debug").mockImplementation(() => {})
})
afterEach(() => {
	vi.clearAllMocks()
	vi.restoreAllMocks()
	vi.useRealTimers()
	document.body.innerHTML = ""
})

/** Funding × origin: who the wallet resolves as payer, and what that publishes about the account. */
const SWEEP: Array<[keyof typeof FUNDING, TransferSide, Visibility, PayerKind, { kind: string; fpcId?: string }]> = [
	["no gas, a sponsor", "private", "hidden", "contract", { kind: "fpc", fpcId: "s1" }],
	["no gas, a sponsor", "public", "public", "contract", { kind: "fpc", fpcId: "s1" }],
	["public Fee Juice only", "private", "exposed", "account", { kind: "fj" }],
	["public Fee Juice only", "public", "public", "account", { kind: "fj" }],
	["private Fee Juice only", "private", "hidden", "contract", { kind: "fpc", fpcId: "p1" }],
	["private Fee Juice only", "public", "public", "contract", { kind: "fpc", fpcId: "p1" }],
	["both Fee Juices", "private", "hidden", "contract", { kind: "fpc", fpcId: "p1" }],
	["both Fee Juices", "public", "public", "account", { kind: "fj" }],
	["no gas, a hand-added sponsor picked", "private", "unknown", "unvouched", { kind: "fpc", fpcId: "s2" }],
	["no gas, a hand-added sponsor picked", "public", "public", "unvouched", { kind: "fpc", fpcId: "s2" }],
]
const SIDE_CELLS = {
	"private→private": { to: "hidden", amount: "hidden" },
	"private→public": { to: "public", amount: "public" },
	"public→private": { to: "hidden", amount: "public" },
	"public→public": { to: "public", amount: "public" },
} as const

describe.each(SWEEP)("send page with the real fee card — %s, %s origin", (funding, origin, you, payer, fee) => {
	test.each<TransferSide>(["private", "public"])("→ %s destination", async (destination) => {
		const { w } = await mountSend(FUNDING[funding])
		await fillForm(w)
		await setSide(w, "from", origin)
		await setSide(w, "to", destination)
		await estimateLands()
		expect(mocks.getGasBalances).toHaveBeenCalledWith("n1", ACCOUNT, true)

		expect(settled(w)).toBe(you)
		expect(feeTrigger(w)).toBe(fee.kind === "fj" ? "public" : fee.fpcId === "p1" ? "private" : "sponsored")
		const shape = you === "exposed" ? `private-${destination}` : undefined

		await submit(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		expect(sheetOpen(w)).toBe(true)
		expect(reviewCells(w)).toEqual({ you, ...SIDE_CELLS[`${origin}→${destination}`] })
		expect(reviewShape(w)).toBe(shape)
		expect(w.get('[data-testid="send-review-fee"]').attributes("data-payer")).toBe(payer)

		await armed()
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		expect(submittedFee()).toMatchObject(fee)
		// Only a fee the person pays (Fee Juice, or the PrivateFPC `p1`) is held to the figure shown.
		const ownFee = fee.kind === "fj" || fee.fpcId === "p1"
		expect(submittedFigures()).toEqual([undefined, undefined, ownFee ? LANDED.maxFee : undefined])
		expect(sheetOpen(w)).toBe(false)
		w.unmount()
	})
})

describe("send page with the real fee card — nothing to send", () => {
	test("no sendable token with funded Fee Juice: no publish line, and the button stays off", async () => {
		mocks.getTokens.mockResolvedValue([])
		mocks.getTokenBalances.mockResolvedValue([])
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await toForm(w)
		expect(w.find("[data-you]").exists()).toBe(false)
		expect(submit(w).attributes("disabled")).toBeDefined()
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(false)
		w.unmount()
	})

	test.each([
		["no sponsor", [PRIVATE_FPC]],
		["only one added by hand, never picked", [PRIVATE_FPC, HAND_ADDED]],
	])("no gas and %s: the footer asks for Fee Juice, and the publish line vouches for nothing", async (_case, fpcs) => {
		const { w } = await mountSend({ gas: { publicFeeJuice: "0", privateFeeJuice: "0" }, fpcs })
		await fillForm(w)
		expect(w.find('[data-testid="send-submit"]').exists()).toBe(false)
		expect(w.get('[data-testid="send-get-fee-juice"]').text()).toBe("Get private Fee Juice")
		expect(settled(w)).toBe("unknown")
		w.unmount()
	})
})

describe("send page — the caveat under the token row for a token outside the validated classes", () => {
	const caveat = (w: W) => w.find('[data-testid="send-token-caveat"]')

	test.each([
		["another class", `0x${"1".repeat(64)}`],
		["no class", undefined],
	])("a token of %s carries the caveat under the token row", async (_case, classId) => {
		mocks.getTokens.mockResolvedValue([{ ...TOKEN, classId }])
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await toForm(w)
		expect(w.find("[data-you]").exists()).toBe(true)
		expect(caveat(w).text()).toBe("Nulo can't check this token's contract. What a send publishes depends on its code.")
		expect(caveat(w).element.previousElementSibling?.getAttribute("data-testid")).toBe("stub-token-card")
		w.unmount()
	})

	test.each([
		["runs from its signed file carries none", [`0x${"2".repeat(64)}`], false],
		["is held in another copy by the active store keeps it", [], true],
	])("a token of a listed class the store %s", async (_case, signed, caveated) => {
		const LISTED = `0x${"2".repeat(64)}`
		mocks.getSignedListedClasses.mockResolvedValue(signed)
		mocks.getTokens.mockResolvedValue([{ ...TOKEN, classId: LISTED }])
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await toForm(w)
		expect(mocks.getSignedListedClasses).toHaveBeenCalledWith("n1")
		expect(caveat(w).exists()).toBe(caveated)
		w.unmount()
	})

	describe("the signed set Send drops the caveat by", () => {
		const LISTED = `0x${"2".repeat(64)}`
		const tokenEvents = () =>
			vi.mocked(TokenServiceClient).mock.results.at(-1)?.value as unknown as { onSeedStatusChanged: EventHandler<unknown> }

		test("a failed read keeps the caveat", async () => {
			mocks.getSignedListedClasses.mockRejectedValue(new Error("offscreen gone"))
			mocks.getTokens.mockResolvedValue([{ ...TOKEN, classId: LISTED }])
			const { w } = await mountSend(FUNDING["public Fee Juice only"])
			await toForm(w)
			expect(caveat(w).exists()).toBe(true)
			w.unmount()
		})

		test("a network switch shows the caveat until the new network's own set is read", async () => {
			mocks.getSignedListedClasses.mockResolvedValue([LISTED])
			mocks.getTokens.mockResolvedValue([{ ...TOKEN, classId: LISTED }])
			const { w, appStore } = await mountSend(FUNDING["public Fee Juice only"])
			await toForm(w)
			expect(caveat(w).exists()).toBe(false)

			const read = deferred<string[]>()
			mocks.getSignedListedClasses.mockReturnValueOnce(read.promise)
			appStore.network = { id: "n2", chainId: TOKEN.chainId } as never
			await flushPromises()
			expect(mocks.getSignedListedClasses).toHaveBeenLastCalledWith("n2")
			expect(caveat(w).exists()).toBe(true)

			read.resolve([])
			await flushPromises()
			expect(caveat(w).exists()).toBe(true)
			w.unmount()
		})

		test("a list change while Send is open is read again, and an earlier read landing late is dropped", async () => {
			mocks.getTokens.mockResolvedValue([{ ...TOKEN, classId: LISTED }])
			const { w } = await mountSend(FUNDING["public Fee Juice only"])
			await toForm(w)
			expect(caveat(w).exists()).toBe(true)

			const late = deferred<string[]>()
			mocks.getSignedListedClasses.mockReturnValueOnce(late.promise).mockResolvedValueOnce([LISTED])
			tokenEvents().onSeedStatusChanged.invoke({})
			tokenEvents().onSeedStatusChanged.invoke({})
			await flushPromises()
			expect(caveat(w).exists()).toBe(false)

			late.resolve([])
			await flushPromises()
			expect(caveat(w).exists()).toBe(false)
			w.unmount()
		})
	})

	test("a token of a validated class carries none (control)", async () => {
		mocks.getTokens.mockResolvedValue([{ ...TOKEN, classId: BUNDLED_TOKEN_CLASS_IDS[0] }])
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await toForm(w)
		expect(w.find("[data-you]").exists()).toBe(true)
		expect(caveat(w).exists()).toBe(false)
		w.unmount()
	})

	test("the publish line and the caveat sit in the form above the pinned footer, which holds the fee line and the button; the card waits hidden", async () => {
		mocks.getTokens.mockResolvedValue([{ ...TOKEN, classId: undefined }])
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await toForm(w)
		const footer = w.get('[data-testid="send-footer"]').element
		for (const el of [publishLine(w).element, caveat(w).element]) {
			expect(footer.contains(el)).toBe(false)
			expect(el.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
		}
		expect(
			[...footer.children].map((el) => el.getAttribute("data-testid") ?? el.firstElementChild?.getAttribute("data-testid")),
		).toEqual(["send-fee-line", "send-submit"])
		expect(w.get('[data-testid="fee-settings-card"]').element.closest("[hidden]")).not.toBeNull()
		w.unmount()
	})

	test("a token that cannot send has no publish line and no caveat", async () => {
		mocks.getTokens.mockResolvedValue([{ ...TOKEN, hasPrivateTransfers: false, hasPublicTransfers: false }])
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await toForm(w)
		expect(w.find("[data-you]").exists()).toBe(false)
		expect(caveat(w).exists()).toBe(false)
		w.unmount()
	})
})

describe("send page with the real fee card — transitions", () => {
	test("balances still pending: unknown, no pick, nothing sendable; the read landing settles it", async () => {
		const { w, gas } = await mountSend(FUNDING["public Fee Juice only"], { holdGas: true })
		await fillForm(w)
		expect(settled(w)).toBe("unknown")
		expect(submit(w).attributes("disabled")).toBeDefined()
		expect(feeTrigger(w)).toBeUndefined()

		gas.resolve(FUNDING["public Fee Juice only"].gas)
		await flushPromises()
		expect(settled(w)).toBe("exposed")
		await estimateLands()
		expect(submit(w).attributes("disabled")).toBeUndefined()
		w.unmount()
	})

	test("Fee Juice picked by hand under a private origin raises the warning; the private FPC picked back clears it and pays", async () => {
		const { w } = await mountSend(FUNDING["both Fee Juices"])
		await fillForm(w)
		expect(settled(w)).toBe("hidden")

		await pickFee(w, "public")
		expect(feeTrigger(w)).toBe("public")
		expect(settled(w)).toBe("exposed")
		await estimateLands()
		await submit(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		expect(sheetOpen(w)).toBe(true)
		await closeSheet(w)

		await pickFee(w, "private")
		expect(settled(w)).toBe("hidden")
		await estimateLands()
		await submit(w).trigger("click")
		await armed()
		await sendNow(w).trigger("click")
		expect(submittedFee()).toEqual({ kind: "fpc", fpcId: "p1" })
		w.unmount()
	})

	test("the picked sponsor deleted: the walk moves on to the account, and the warning shows", async () => {
		const picks = { [ACCOUNT]: { private: { type: "fpc", fpc: { id: "s1", name: "Sponsor" } } } }
		const { w } = await mountSend(FUNDING["public Fee Juice only"], { storage: { [SEND_PICKS]: picks } })
		await fillForm(w)
		expect(feeTrigger(w)).toBe("sponsored")
		expect(settled(w)).toBe("hidden")

		fpcEvents.onFpcDeleted.invoke(SPONSOR)
		await nextTick()
		expect(mocks.openToast).toHaveBeenCalledWith({ kind: "success", label: "Selected FPC was deleted" })
		expect(feeTrigger(w)).toBe("public")
		expect(settled(w)).toBe("exposed")
		await submit(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		w.unmount()
	})

	test("a failed balance read pays through the sponsor; the store's retry lands and the walk reaches the account", async () => {
		vi.useFakeTimers()
		mocks.getGasBalances.mockRejectedValueOnce(new Error("boom"))
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await fillForm(w)
		expect(w.find('[data-testid="fee-init-degraded"]').exists()).toBe(true)
		expect(settled(w)).toBe("hidden")

		await vi.advanceTimersByTimeAsync(INIT_RETRY_BACKOFF_MS[0])
		await vi.advanceTimersByTimeAsync(0)
		expect(mocks.getGasBalances).toHaveBeenCalledTimes(2)
		expect(w.find('[data-testid="fee-init-degraded"]').exists()).toBe(false)
		expect(settled(w)).toBe("exposed")
		w.unmount()
	})

	test("a balance read that recovers after a failed estimate asks the estimate again, with the sponsor paying throughout", async () => {
		mocks.getGasBalances.mockRejectedValueOnce(new Error("boom"))
		mocks.estimateTransferFee.mockRejectedValueOnce(new Error("node down"))
		const { w } = await mountSend(FUNDING["no gas, a sponsor"], { realFeeRow: true })
		await fillForm(w)
		await estimateLands()
		expect(w.find('[data-testid="fee-init-degraded"]').exists()).toBe(true)
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)

		await vi.advanceTimersByTimeAsync(INIT_RETRY_BACKOFF_MS[0])
		await estimateLands()
		expect(mocks.getGasBalances).toHaveBeenCalledTimes(2)
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(2)
		const payers = mocks.estimateTransferFee.mock.calls.map((call) => (call[7] as { paymentMethod: unknown }).paymentMethod)
		expect(payers).toEqual([
			{ kind: "fpc", fpcId: "s1" },
			{ kind: "fpc", fpcId: "s1" },
		])
		expect(w.find('[data-testid="fee-init-degraded"]').exists()).toBe(false)
		expect(w.find('[data-testid="fee-estimate"]').exists()).toBe(true)
		w.unmount()
	})

	test("the picked protocol sponsor's row updated to a custom address under the same id: HIDDEN is withdrawn", async () => {
		const picks = { [ACCOUNT]: { private: { type: "fpc", fpc: { id: "s1", name: "Sponsor" } } } }
		const { w } = await mountSend(FUNDING["no gas, a sponsor"], { storage: { [SEND_PICKS]: picks } })
		await fillForm(w)
		expect(settled(w)).toBe("hidden")

		fpcEvents.onFpcUpdated.invoke({ ...SPONSOR, isProtocol: false })
		await nextTick()
		expect(settled(w)).toBe("unknown")
		await estimateLands()
		// The form dots each sentence's "FPC" and nothing else: two terms, the screen's cap.
		const terms = (root: Element) => [...root.querySelectorAll("[data-term]")].map((t) => t.getAttribute("data-term"))
		expect(terms(w.element)).toEqual(["fpc", "fpc"])
		await submit(w).trigger("click")
		expect(w.get('[data-testid="send-review-fee"]').attributes("data-payer")).toBe("unvouched")
		expect(w.get('[data-testid="send-review-row-you"]').text()).toContain("Nulo can't tell what this FPC publishes about you.")
		expect(terms(w.get('[data-testid="send-review"]').element)).toEqual(["fpc", "fpc"])
		w.unmount()
	})

	test("the default sponsor's row updated to a custom address under the same id: it no longer pays unasked", async () => {
		const { w } = await mountSend(FUNDING["no gas, a sponsor"])
		await fillForm(w)
		expect(settled(w)).toBe("hidden")

		fpcEvents.onFpcUpdated.invoke({ ...SPONSOR, isProtocol: false })
		await nextTick()
		expect(w.find('[data-testid="send-submit"]').exists()).toBe(false)
		expect(w.get('[data-testid="send-get-fee-juice"]').text()).toBe("Get private Fee Juice")
		expect(settled(w)).toBe("unknown")
		w.unmount()
	})

	test("a network switch reads unknown until the new scope commits, never the old scope's HIDDEN", async () => {
		const { w, appStore } = await mountSend(FUNDING["no gas, a sponsor"])
		await fillForm(w)
		expect(settled(w)).toBe("hidden")

		const gas = deferred<Gas>()
		mocks.getGasBalances.mockReturnValueOnce(gas.promise)
		appStore.network = { id: "n2", chainId: TOKEN.chainId } as never
		await flushPromises()
		expect(settled(w)).toBe("unknown")
		expect(submit(w).attributes("disabled")).toBeDefined()

		gas.resolve(FUNDING["public Fee Juice only"].gas)
		await flushPromises()
		expect(mocks.getGasBalances).toHaveBeenLastCalledWith("n2", ACCOUNT, true)
		expect(settled(w)).toBe("exposed")
		w.unmount()
	})

	test("origin and destination choices move the cells and the warning together, with the same payer", async () => {
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await fillForm(w)
		/** The cells as the review reads them, the sheet closed again after. */
		const cells = async () => {
			await estimateLands()
			await submit(w).trigger("click")
			const read = reviewCells(w)
			await closeSheet(w)
			return read
		}
		expect(settled(w)).toBe("exposed")
		expect(await cells()).toEqual({ you: "exposed", to: "hidden", amount: "hidden" })

		await setSide(w, "to", "public")
		expect(settled(w)).toBe("exposed")
		await estimateLands()
		await submit(w).trigger("click")
		expect(reviewShape(w)).toBe("private-public")
		expect(reviewCells(w)).toEqual({ you: "exposed", to: "public", amount: "public" })
		await closeSheet(w)

		await setSide(w, "from", "public")
		expect(settled(w)).toBe("public")
		expect(feeTrigger(w)).toBe("public")
		expect(await cells()).toEqual({ you: "public", to: "public", amount: "public" })

		await setSide(w, "from", "private")
		expect(settled(w)).toBe("exposed")
		expect(await cells()).toEqual({ you: "exposed", to: "public", amount: "public" })
		w.unmount()
	})

	test("a send the person pays that was not queued carries its estimate id and the fee the estimate showed", async () => {
		vi.useFakeTimers()
		mocks.estimateTransferFee.mockResolvedValue({ ...LANDED, estimateId: "est-9" })
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await fillForm(w)
		await estimateLands()
		await submit(w).trigger("click")
		vi.advanceTimersByTime(REVIEW_ARM_MS)
		await nextTick()
		await w.get('[data-testid="send-review-submit"]').trigger("click")
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		expect(submittedFigures()).toEqual(["est-9", undefined, LANDED.maxFee])
		w.unmount()
	})

	test("an account switch while the sheet is open closes it, and its send event then sends nothing", async () => {
		vi.useFakeTimers()
		const { w, appStore } = await mountSend(FUNDING["public Fee Juice only"])
		await fillForm(w)
		await estimateLands()
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(true)
		vi.advanceTimersByTime(REVIEW_ARM_MS)
		await nextTick()
		expect(w.get('[data-testid="send-review-submit"]').attributes("data-ready")).toBe("true")

		appStore.account = { address: "0xother" } as never
		await flushPromises()
		expect(sheetOpen(w)).toBe(false)
		w.findComponent({ name: "SendReviewSheet" }).vm.$emit("send")
		await flushPromises()
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		w.unmount()
	})

	test("closing the sheet leaves the hand-picked fee source and the rest of the form in place", async () => {
		const { w } = await mountSend(FUNDING["both Fee Juices"])
		await fillForm(w)
		await pickFee(w, "public")
		await estimateLands()
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(true)
		await closeSheet(w)
		expect(sheetOpen(w)).toBe(false)
		expect(feeTrigger(w)).toBe("public")
		expect((w.get('[data-testid="stub-amount"]').element as HTMLInputElement).value).toBe("1.5")
		expect(w.get('[data-testid="send-payee-address"]').text()).toBe(DESTINATION)
		expect(settled(w)).toBe("exposed")
		w.unmount()
	})
})

describe("send page with the real fee card — the card lives with the page, its sheet only shows it", () => {
	/** The card logs each mount, once per instance. */
	const cardMounts = () => vi.mocked(console.debug).mock.calls.filter(([line]) => /^\[fee:\w+\] mounting$/.test(String(line))).length
	const inSheet = (w: W) => w.find('[data-testid="send-fee-sheet"] [data-testid="fee-settings-card"]').exists()
	const sheetState = (w: W) => w.get('[data-testid="send-fee-change"]').attributes("aria-expanded")

	test("opening and closing the fee sheet twice keeps one card instance, and its models flow while it is closed", async () => {
		const picks = { [ACCOUNT]: { private: { type: "fpc", fpc: { id: "s1", name: "Sponsor" } } } }
		const { w } = await mountSend(FUNDING["public Fee Juice only"], { storage: { [SEND_PICKS]: picks } })
		await fillForm(w)
		const card = w.getComponent({ name: "FeeSettingsCard" }).vm.$.uid
		expect(inSheet(w)).toBe(false)
		const closes = [
			() => w.get('[data-testid="send-fee-sheet"] [data-testid="popup-close-btn"]').trigger("click"),
			// The page's own Popup, the fee sheet's, comes before the review's.
			() => w.getComponent({ name: "Popup" }).vm.$emit("onClose"),
		]
		for (const close of closes) {
			await w.get('[data-testid="send-fee-change"]').trigger("click")
			await nextTick()
			expect(sheetState(w)).toBe("true")
			expect(inSheet(w)).toBe(true)
			// The sheet speaks the warning from its own region; the page's, behind it, stays quiet.
			expect(publishLine(w).attributes("aria-live")).toBe("off")
			await close()
			await nextTick()
			expect(sheetState(w)).toBe("false")
			expect(inSheet(w)).toBe(false)
			expect(publishLine(w).attributes("aria-live")).toBe("polite")
			expect(w.get('[data-testid="fee-settings-card"]').element.closest("[hidden]")).not.toBeNull()
		}
		expect(cardMounts()).toBe(1)
		expect(w.findAllComponents({ name: "FeeSettingsCard" })).toHaveLength(1)
		expect(w.getComponent({ name: "FeeSettingsCard" }).vm.$.uid).toBe(card)

		// Closed, the card still hears its sponsor deleted and hands the page the account that pays now.
		expect(w.get('[data-testid="send-fee-line"]').attributes("data-payer")).toBe("sponsor")
		fpcEvents.onFpcDeleted.invoke(SPONSOR)
		await nextTick()
		expect(w.get('[data-testid="send-fee-line"]').attributes("data-payer")).toBe("fj")
		expect(settled(w)).toBe("exposed")
		w.unmount()
	})

	test("Escape closes the fee sheet, and the popup hands the focus back to Change", async () => {
		const { w } = await mountSend(FUNDING["both Fee Juices"], { realPopup: true })
		await fillForm(w)
		const change = w.get('[data-testid="send-fee-change"]').element as HTMLButtonElement
		change.focus()
		await w.get('[data-testid="send-fee-change"]').trigger("click")
		await flushPromises()
		await vi.advanceTimersByTimeAsync(0)
		const sheet = document.querySelector('[data-testid="send-fee-sheet"]')
		expect(sheet?.querySelector('[data-testid="fee-settings-card"]')).not.toBeNull()
		expect(document.getElementById("popup")?.contains(document.activeElement)).toBe(true)

		sendEvent(document.activeElement as HTMLElement, "keydown", { key: "Escape" })
		await flushPromises()
		await vi.advanceTimersByTimeAsync(0)
		expect(sheetState(w)).toBe("false")
		expect(document.querySelector('[data-testid="send-fee-sheet"]')).toBeNull()
		expect(document.activeElement).toBe(change)
		w.unmount()
	})
})

describe("send page with the real fee card — a sponsor that can't cover the fee", () => {
	const SPONSOR_AT = `0x${"0a".repeat(32)}`
	const PICKED_SPONSOR: Funding = {
		gas: { publicFeeJuice: HELD, privateFeeJuice: "0" },
		fpcs: [PRIVATE_FPC, { ...SPONSOR, address: SPONSOR_AT }],
		storage: { [SEND_PICKS]: { [ACCOUNT]: { private: { type: "fpc", fpc: { id: "s1" } } } } },
	}
	const ESTIMATE = { maxFee: "1000", gasDetails: {} }
	const SHORT = { ...ESTIMATE, sponsorFunding: { fpcId: "s1", address: SPONSOR_AT, funded: false } }
	const notice = (w: W) => w.find('[data-testid="fee-sponsor-short"]')
	const offered = (w: W, subtitle: "public" | "sponsored") =>
		!(w.get(`[data-testid="send-fee-payer-${subtitle}"]`).element as HTMLInputElement).disabled

	/** The picked sponsor's first estimate, held until `release`. */
	async function heldEstimate() {
		vi.useFakeTimers()
		const held = deferred<unknown>()
		mocks.estimateTransferFee.mockReturnValueOnce(held.promise).mockResolvedValue(ESTIMATE)
		const mounted = await mountSend(PICKED_SPONSOR)
		await fillForm(mounted.w)
		await vi.advanceTimersByTimeAsync(800)
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)
		expect(feeTrigger(mounted.w)).toBe("sponsored")
		const release = async () => {
			held.resolve(SHORT)
			await vi.advanceTimersByTimeAsync(0)
			await flushPromises()
		}
		return { ...mounted, release }
	}

	test("its verdict lands: the sponsor is set aside, the account's Fee Juice pays, and the send goes through review", async () => {
		const { w, release } = await heldEstimate()
		await release()
		expect(notice(w).text()).toBe("The sponsor you chose can't cover this fee right now. Public Fee Juice pays it instead.")
		expect(feeTrigger(w)).toBe("public")
		expect(offered(w, "sponsored")).toBe(false)
		expect(settled(w)).toBe("exposed")
		w.unmount()
	})

	test.each([
		["profile", { profile: { id: "p2" } }],
		["account", { account: { address: "0xother" } }],
		["network", { network: { id: "n2", chainId: TOKEN.chainId } }],
	])("the %s switched while its estimate was out: no notice, and both rows offered", async (_case, identity) => {
		const { w, appStore, release } = await heldEstimate()
		Object.assign(appStore, identity)
		await flushPromises()
		await release()
		expect(notice(w).exists()).toBe(false)
		expect(offered(w, "sponsored")).toBe(true)
		expect(offered(w, "public")).toBe(true)
		w.unmount()
	})
})

describe("send page with the real fee card — its price reads", () => {
	test("the page and its fee card each ask for a stale-on-connect refresh, at mount and after a reconnect", async () => {
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		const clients = vi.mocked(PriceServiceClient).mock.results.map(({ value }) => value)
		const refreshes = () => clients.map((client) => vi.mocked(client.refreshIfStale).mock.calls.length)
		// The page's own client, then the card's.
		expect(refreshes()).toEqual([1, 1])
		for (const client of clients) client.onConnected.invoke()
		await flushPromises()
		expect(refreshes()).toEqual([2, 2])
		w.unmount()
	})
})

describe("send page with the real fee card — the review sheet's fee", () => {
	test("repeats the card's dollars, never the page's own quote", async () => {
		mocks.estimateTransferFee.mockResolvedValue({ maxFee: HELD, gasDetails: {} })
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await fillForm(w)
		await estimateLands()
		// Every price client holds a different quote, as after a reconnect that refreshed only one.
		vi.mocked(PriceServiceClient).mock.results.forEach(({ value }, i) => {
			value.onQuotesUpdated.invoke({
				quotes: { aztec: { coingeckoId: "aztec", usd: 0.01 * (i + 1), fetchedAt: Date.now(), providerUpdatedAt: null } },
				pricedTokens: {},
				tokenIcons: {},
				bridgeIcons: {},
			})
		})
		await flushPromises()
		expect(vi.mocked(PriceServiceClient).mock.results.length).toBeGreaterThan(1)

		const shown = w.get('[data-testid="stub-fee-cost"]').attributes("data-usd")
		expect(shown).toMatch(/^\$0\.0\d0$/)
		await submit(w).trigger("click")
		expect(reviewFeeLines(w)).toEqual([`~1 FJ (${shown})`, "Public Fee Juice"])
		expect(reviewFeeLines(w)).toEqual(formFeeLines(w))
		w.unmount()
	})
})

describe("send page — the real token card while the tokens load", () => {
	test("a tap during the load opens nothing; once the tokens arrive, a tap opens the picker", async () => {
		const tokens = deferred<unknown[]>()
		mocks.getTokens.mockReturnValueOnce(tokens.promise)
		const { w, popupStore } = await mountSend(FUNDING["both Fee Juices"], { realTokenCard: true })
		await toForm(w)
		await w.get('[data-testid="send-token-trigger"]').trigger("click")
		expect(popupStore.isOpened("new_token")).toBe(false)
		expect(popupStore.isOpened("select_token")).toBe(false)

		tokens.resolve([TOKEN])
		await flushPromises()
		await w.get('[data-testid="send-token-trigger"]').trigger("click")
		expect(popupStore.isOpened("select_token")).toBe(true)
		w.unmount()
	})
})

describe("send page — an estimate queued behind an earlier send", () => {
	const ESTIMATE = { maxFee: "1000", gasDetails: {} }
	const QUEUED = { queued: true, tokenSpent: false }
	const queuedRow = (w: W) => w.get('[data-testid="stub-fee-cost"]').attributes("data-queued") === "true"
	const sendDisabled = (w: W) => submit(w).attributes("disabled") !== undefined

	async function filled() {
		vi.useFakeTimers()
		const mounted = await mountSend(FUNDING["both Fee Juices"])
		await fillForm(mounted.w)
		await setSide(mounted.w, "from", "public")
		await setSide(mounted.w, "to", "public")
		return mounted
	}

	test("the fee row reads queued and Send stays disabled until the real estimate lands", async () => {
		mocks.estimateTransferFee.mockResolvedValueOnce(QUEUED).mockResolvedValueOnce(QUEUED).mockResolvedValue(ESTIMATE)
		const { w } = await filled()
		await vi.advanceTimersByTimeAsync(800)
		await flushPromises()
		expect(queuedRow(w)).toBe(true)
		expect(sendDisabled(w)).toBe(true)
		await submit(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(2_000)
		await flushPromises()
		expect(queuedRow(w)).toBe(true)
		await vi.advanceTimersByTimeAsync(2_000)
		await flushPromises()
		expect(queuedRow(w)).toBe(false)
		expect(sendDisabled(w)).toBe(false)
		expect(mocks.openToast).not.toHaveBeenCalled()
		w.unmount()
	})

	const CAPPED = { ...QUEUED, cap: { basis: "3577824000000000000", cap: "4472280000000000000" } }
	const capShown = (w: W) => w.get('[data-testid="stub-fee-cost"]').attributes("data-cap")

	async function queuedPrivately(funding: Funding) {
		vi.useFakeTimers()
		mocks.estimateTransferFee.mockResolvedValue(CAPPED)
		const mounted = await mountSend(funding)
		await fillForm(mounted.w)
		await vi.advanceTimersByTimeAsync(800)
		await flushPromises()
		return mounted
	}

	test("the fee line quotes the queued cap in the card's own dollars, never the page's", async () => {
		const { w } = await queuedPrivately(FUNDING["private Fee Juice only"])
		// Every price client holds a different quote, as after a reconnect that refreshed only one.
		vi.mocked(PriceServiceClient).mock.results.forEach(({ value }, i) => {
			value.onQuotesUpdated.invoke({
				quotes: { aztec: { coingeckoId: "aztec", usd: 0.01 * (i + 1), fetchedAt: Date.now(), providerUpdatedAt: null } },
				pricedTokens: {},
				tokenIcons: {},
				bridgeIcons: {},
			})
		})
		await flushPromises()
		const card = w.getComponent({ name: "FeeSettingsCard" })
		const figures = card.emitted<[{ cap: { usd: string | null } } | null]>("update:queuedCapFigures")?.at(-1)?.[0]
		expect(figures?.cap.usd).toMatch(/^\$/)
		expect(w.get('[data-testid="send-fee-line-note"]').text()).toContain(`~4.47228 FJ (${figures?.cap.usd})`)
		w.unmount()
	})

	test("with a cap and Private Fee Juice: the review offers Queue send, and Send now sends the cap with no estimate to reuse", async () => {
		const { w } = await queuedPrivately(FUNDING["private Fee Juice only"])
		expect(capShown(w)).toBe("4.47228")
		expect(submit(w).text()).toBe("Review send")
		expect(sendDisabled(w)).toBe(false)
		await submit(w).trigger("click")
		expect(w.find('[data-testid="send-review-fee-cap"]').exists()).toBe(true)
		expect(reviewFeeLines(w)).toEqual(formFeeLines(w))
		expect(reviewFeeLines(w).slice(1)).toEqual(["Private Fee Juice", "Goes out after your earlier send, for at most ~4.47228 FJ."])
		expect(sendNow(w).text()).toBe("Queue send")
		await armed()
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		const args = mocks.executeTransfer.mock.calls[0] as unknown[]
		expect(args[8]).toBeUndefined()
		expect(args[9]).toBe("4472280000000000000")
		expect(args[10]).toBeUndefined()
		w.unmount()
	})

	test("once the wallet reports this estimate's run, the row leaves queued and its cap, and Send waits for the fee", async () => {
		const { w } = await queuedPrivately(FUNDING["private Fee Juice only"])
		expect(capShown(w)).toBe("4.47228")
		const run = deferred<unknown>()
		mocks.estimateTransferFee.mockReturnValueOnce(run.promise)
		await vi.advanceTimersByTimeAsync(2_000)
		await flushPromises()
		const calls = mocks.estimateTransferFee.mock.calls
		const token = (calls.at(-1) as unknown[])[8] as string
		expect((calls.at(-2) as unknown[])[8]).toBe(token)
		estimateEvents.onEstimateStarted.invoke({ estimateToken: "another-window" })
		await flushPromises()
		expect(queuedRow(w)).toBe(true)
		estimateEvents.onEstimateStarted.invoke({ estimateToken: token })
		await flushPromises()
		expect(queuedRow(w)).toBe(false)
		expect(capShown(w)).toBeUndefined()
		expect(sendDisabled(w)).toBe(true)
		run.resolve({ maxFee: "1000", gasDetails: {} })
		await flushPromises()
		expect(sendDisabled(w)).toBe(false)
		w.unmount()
	})

	test("Nulo's sponsor paying: the answered row and the review's Queue send, which sends no cap and no estimate to reuse", async () => {
		// The answer carries a cap, as one for a self-paid shape would: a send nobody caps must not take it.
		const { w } = await queuedPrivately(FUNDING["no gas, a sponsor"])
		expect(queuedRow(w)).toBe(true)
		expect(w.get('[data-testid="stub-fee-cost"]').attributes("data-payer")).toBe("sponsor")
		expect(capShown(w)).toBeUndefined()
		expect(submit(w).text()).toBe("Review send")
		expect(sendDisabled(w)).toBe(false)
		await submit(w).trigger("click")
		expect(w.find('[data-testid="send-review-fee-queued"]').exists()).toBe(true)
		expect(reviewFeeLines(w)).toEqual(["Nothing", "Sponsored", "Goes out after your earlier send."])
		expect(reviewFeeLines(w)).toEqual(formFeeLines(w))
		expect(sendNow(w).text()).toBe("Queue send")
		await armed()
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		const args = mocks.executeTransfer.mock.calls[0] as unknown[]
		expect(args[7]).toEqual({ paymentMethod: { kind: "fpc", fpcId: "s1" } })
		expect(args[8]).toBeUndefined()
		expect(args[9]).toBeUndefined()
		expect(args[10]).toBeUndefined()
		w.unmount()
	})

	test("a sponsor added by hand: the queued row stays, Send stays disabled, nothing is sent", async () => {
		const { w } = await queuedPrivately(FUNDING["no gas, a hand-added sponsor picked"])
		expect(queuedRow(w)).toBe(true)
		expect(w.get('[data-testid="stub-fee-cost"]').attributes("data-payer")).toBe("unvouched")
		// The held estimate is still the one the button waits for.
		expect(submit(w).text()).toBe("Estimating fee")
		expect(sendDisabled(w)).toBe(true)
		await submit(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		w.unmount()
	})

	test("a capped answer to a superseded estimate never offers Queue send", async () => {
		const stale = deferred<unknown>()
		const fresh = deferred<unknown>()
		mocks.estimateTransferFee.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise)
		vi.useFakeTimers()
		const { w } = await mountSend(FUNDING["private Fee Juice only"])
		await fillForm(w)
		await vi.advanceTimersByTimeAsync(800)
		await w.get('[data-testid="stub-amount"]').setValue("2")
		await vi.advanceTimersByTimeAsync(800)
		await flushPromises()
		stale.resolve(CAPPED)
		await vi.advanceTimersByTimeAsync(0)
		await flushPromises()
		expect(capShown(w)).toBeUndefined()
		expect(submit(w).text()).toBe("Estimating fee")
		expect(sendDisabled(w)).toBe(true)
		w.unmount()
	})

	test("a queued answer to a superseded estimate never marks the new one queued", async () => {
		const stale = deferred<unknown>()
		mocks.estimateTransferFee.mockReturnValueOnce(stale.promise).mockResolvedValue(ESTIMATE)
		const { w } = await filled()
		await vi.advanceTimersByTimeAsync(800)
		await w.get('[data-testid="stub-amount"]').setValue("2")
		await vi.advanceTimersByTimeAsync(800)
		await flushPromises()
		stale.resolve(QUEUED)
		await vi.advanceTimersByTimeAsync(0)
		await flushPromises()
		expect(queuedRow(w)).toBe(false)
		expect(sendDisabled(w)).toBe(false)
		w.unmount()
	})
})

describe("send page — an estimate that runs long", () => {
	const PRIVATE_FJ = FUNDING["both Fee Juices"]
	const slowRow = (w: W) => w.find('[data-testid="fee-estimate-slow"]')
	const neverAnswers = () => mocks.estimateTransferFee.mockImplementation(() => new Promise(() => {}))

	test("the button reads Estimating fee; at 20 s the bar gives way to the sentence and Try again, which asks again and restarts the clock", async () => {
		neverAnswers()
		const { w } = await mountSend(PRIVATE_FJ, { realFeeRow: true })
		await fillForm(w)
		expect(submit(w).text()).toBe("Estimating fee")
		await vi.advanceTimersByTimeAsync(19_900)
		expect(slowRow(w).exists()).toBe(false)
		await vi.advanceTimersByTimeAsync(100)
		expect(slowRow(w).text()).toBe("You payTaking longer than usual.Try again")
		expect(submit(w).text()).toBe("Estimating fee")

		await w.get('[data-testid="fee-estimate-retry"]').trigger("click")
		expect(slowRow(w).exists()).toBe(false)
		await vi.advanceTimersByTimeAsync(800)
		const [first, retry] = mocks.estimateTransferFee.mock.calls
		expect(retry?.slice(0, 8)).toEqual(first?.slice(0, 8))
		expect(retry?.[8]).not.toBe(first?.[8])
		await vi.advanceTimersByTimeAsync(19_000)
		expect(slowRow(w).exists()).toBe(false)
		await vi.advanceTimersByTimeAsync(200)
		expect(slowRow(w).exists()).toBe(true)
		w.unmount()
	})

	test("an estimate that lands first shows its figure and Review send, and its clock never fires", async () => {
		const held = deferred<unknown>()
		mocks.estimateTransferFee.mockReturnValueOnce(held.promise)
		const { w } = await mountSend(PRIVATE_FJ, { realFeeRow: true })
		await fillForm(w)
		await vi.advanceTimersByTimeAsync(5_000)
		held.resolve(LANDED)
		await flushPromises()
		await vi.advanceTimersByTimeAsync(30_000)
		expect(slowRow(w).exists()).toBe(false)
		expect(w.find('[data-testid="fee-estimate"]').exists()).toBe(true)
		expect(submit(w).text()).toBe("Review send")
		w.unmount()
	})

	test("the review open when its estimate is asked again: Send now reads Estimating fee, and at 20 s its fee line says so with Try again", async () => {
		const { w } = await mountSend(PRIVATE_FJ, { realFeeRow: true })
		await fillForm(w)
		await estimateLands()
		await submit(w).trigger("click")
		expect(sheetOpen(w)).toBe(true)
		const asked = mocks.estimateTransferFee.mock.calls.length
		neverAnswers()
		// The picked PrivateFPC deleted while the review is open: the card's walk moves on, and the fee is asked again.
		fpcEvents.onFpcDeleted.invoke(PRIVATE_FPC)
		await nextTick()
		expect(sheetOpen(w)).toBe(true)
		const fee = () => w.get('[data-testid="send-review-fee"]')
		expect(sendNow(w).text()).toBe("Estimating fee")
		expect(fee().text()).toBe("FeeSponsored")
		await vi.advanceTimersByTimeAsync(20_000)
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(asked + 1)
		expect(w.get('[data-testid="send-review-fee-slow"]').text()).toContain("Taking longer than usual.")
		expect(w.get('[data-testid="send-review-fee-slow"] [data-testid="send-review-fee-retry"]').text()).toBe("Try again")
		await w.get('[data-testid="send-review-fee-retry"]').trigger("click")
		await vi.advanceTimersByTimeAsync(800)
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(asked + 2)
		expect(fee().text()).toBe("FeeSponsored")
		w.unmount()
	})
})

describe("send page — the button waits for the current input's estimate", () => {
	const sendDisabled = (w: W) => submit(w).attributes("disabled") !== undefined
	const PUBLIC_FJ = FUNDING["public Fee Juice only"]
	const failedRow = (w: W) => w.find('[data-testid="fee-estimate-failed"]')

	test("off until the estimate lands; a press during the debounce sends nothing; a new input turns it off again", async () => {
		const { w } = await mountSend(FUNDING["both Fee Juices"])
		await fillForm(w)
		expect(sendDisabled(w)).toBe(true)
		await submit(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()

		await estimateLands()
		expect(sendDisabled(w)).toBe(false)
		await w.get('[data-testid="stub-amount"]').setValue("2")
		expect(sendDisabled(w)).toBe(true)
		await estimateLands()
		expect(sendDisabled(w)).toBe(false)
		await submit(w).trigger("click")
		await armed()
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		w.unmount()
	})

	test("two presses of the button in one task open one review; two of Send now in one task send once", async () => {
		const { w, popupStore } = await mountSend(FUNDING["both Fee Juices"])
		await fillForm(w)
		await estimateLands()
		expect(sendDisabled(w)).toBe(false)
		expect(sendEvent(submit(w).element, "click")).toBeDefined()
		expect(sendEvent(submit(w).element, "click")).toBeDefined()
		await flushPromises()
		expect(mocks.executeTransfer).not.toHaveBeenCalled()
		expect([popupStore.len, popupStore.popups.send_review?.order]).toEqual([1, 0])
		await armed()
		expect(sendEvent(sendNow(w).element, "click")).toBeDefined()
		expect(sendEvent(sendNow(w).element, "click")).toBeDefined()
		await flushPromises()
		expect(mocks.executeTransfer).toHaveBeenCalledTimes(1)
		w.unmount()
	})

	test("a failed estimate keeps it off and says so; the next input estimates again, and an emptied amount reads the hint", async () => {
		mocks.estimateTransferFee.mockRejectedValueOnce(new Error("node down"))
		const { w } = await mountSend(PUBLIC_FJ, { realFeeRow: true })
		await fillForm(w)
		await estimateLands()
		expect(mocks.openToast).toHaveBeenCalledWith({ kind: "error", label: "Couldn't estimate fee. Try again." })
		expect(failedRow(w).exists()).toBe(true)
		expect(sendDisabled(w)).toBe(true)
		await submit(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()

		// A later snack is someone else's: the next question leaves it on screen.
		mocks.openToast({ kind: "success", label: "Address is copied" })
		await w.get('[data-testid="stub-amount"]').setValue("2")
		expect(snack.value?.label).toBe("Address is copied")
		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(2)
		expect(sendDisabled(w)).toBe(false)

		mocks.estimateTransferFee.mockRejectedValueOnce(new Error("node down"))
		await w.get('[data-testid="stub-amount"]').setValue("3")
		await estimateLands()
		expect(failedRow(w).exists()).toBe(true)
		await w.get('[data-testid="stub-amount"]').setValue("")
		expect(failedRow(w).exists()).toBe(false)
		expect(w.getComponent({ name: "FeeCostReadout" }).text()).toBe("Enter an amount to see the fee.")
		w.unmount()
	})

	test("a failed estimate offers Try again on the fee row, which asks the same estimate and closes the failure's snack", async () => {
		mocks.estimateTransferFee.mockRejectedValueOnce(new Error("node down"))
		const { w } = await mountSend(PUBLIC_FJ, { realFeeRow: true })
		await fillForm(w)
		await estimateLands()
		expect(snack.value).toMatchObject({ kind: "error", label: "Couldn't estimate fee. Try again." })
		expect(failedRow(w).text()).toBe("You payCouldn't estimate fee.Try again")
		expect(sendDisabled(w)).toBe(true)

		await w.get('[data-testid="fee-estimate-retry"]').trigger("click")
		expect(snack.value).toBeNull()
		await estimateLands()
		const [first, retry] = mocks.estimateTransferFee.mock.calls
		expect(retry?.slice(0, 8)).toEqual(first?.slice(0, 8))
		expect(retry?.[8]).not.toBe(first?.[8])
		expect(w.find('[data-testid="fee-estimate"]').exists()).toBe(true)
		expect(sendDisabled(w)).toBe(false)
		w.unmount()
	})

	test("an estimate the account's own Fee Juice cannot cover keeps it off, and the card says by how much", async () => {
		mocks.estimateTransferFee.mockResolvedValueOnce({
			...LANDED,
			feeJuiceShortfall: { maxFee: "2100000000000000", balance: "1500000000000000" },
		})
		const { w } = await mountSend(PUBLIC_FJ)
		await fillForm(w)
		await estimateLands()
		expect(w.get('[data-testid="fee-juice-shortfall"]').text()).toBe("This send can cost up to ~0.0021 FJ. You have 0.0015 FJ.")
		expect(sendDisabled(w)).toBe(true)
		await submit(w).trigger("click")
		expect(mocks.executeTransfer).not.toHaveBeenCalled()

		await w.get('[data-testid="stub-amount"]').setValue("2")
		await estimateLands()
		expect(w.find('[data-testid="fee-juice-shortfall"]').exists()).toBe(false)
		expect(sendDisabled(w)).toBe(false)
		w.unmount()
	})

	test("an amount over the balance asks nothing; the balance rising to cover it asks for that amount and turns it on", async () => {
		const { w } = await mountSend(FUNDING["no gas, a sponsor"])
		await toForm(w)
		await w.get('[data-testid="stub-amount"]').setValue("6")
		await estimateLands()
		expect(mocks.estimateTransferFee).not.toHaveBeenCalled()
		expect(sendDisabled(w)).toBe(true)

		balanceUpdated().invoke({ ...BALANCE, privateBalance: "10000000", updatedAt: 2 })
		await flushPromises()
		await estimateLands()
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)
		expect(mocks.estimateTransferFee.mock.calls[0]?.[6]).toBe(6_000_000n)
		expect(sendDisabled(w)).toBe(false)
		w.unmount()
	})

	test("the fee row asks for an amount within the balance, whether one is typed over it or the balance falls below a landed one", async () => {
		const { w } = await mountSend(FUNDING["no gas, a sponsor"], { realFeeRow: true })
		const row = () => w.getComponent({ name: "FeeCostReadout" })
		await toForm(w)
		await w.get('[data-testid="stub-amount"]').setValue("6")
		await estimateLands()
		expect(row().text()).toBe("Enter an amount within your balance to see the fee.")

		await w.get('[data-testid="stub-amount"]').setValue("1.5")
		await estimateLands()
		expect(row().find('[data-testid="fee-estimate"]').exists()).toBe(true)

		balanceUpdated().invoke({ ...BALANCE, privateBalance: "1000000", updatedAt: 2 })
		await flushPromises()
		expect(row().find('[data-testid="fee-estimate"]').exists()).toBe(false)
		expect(row().text()).toBe("Enter an amount within your balance to see the fee.")
		w.unmount()
	})

	test("an estimate for the network just left never enables it", async () => {
		const held = deferred<unknown>()
		mocks.estimateTransferFee.mockReturnValueOnce(held.promise)
		const next = deferred<unknown>()
		mocks.estimateTransferFee.mockReturnValueOnce(next.promise)
		const { w, appStore } = await mountSend(PUBLIC_FJ)
		await fillForm(w)
		await vi.advanceTimersByTimeAsync(800)
		expect(mocks.estimateTransferFee).toHaveBeenCalledTimes(1)

		appStore.network = { id: "n2", chainId: TOKEN.chainId } as never
		await flushPromises()
		held.resolve(LANDED)
		await flushPromises()
		expect(sendDisabled(w)).toBe(true)
		await estimateLands()
		expect(mocks.estimateTransferFee.mock.calls.at(-1)?.[0]).toBe("n2")
		next.resolve(LANDED)
		await flushPromises()
		expect(sendDisabled(w)).toBe(false)
		w.unmount()
	})
})

describe("send page — Same as last time, over the real amount card", () => {
	/** Two decimals, so its amount reads in places of its own. */
	const OTHER = { ...TOKEN, id: 8, contract: `0x${"d".repeat(64)}`, symbol: "OTH", decimals: 2 }
	/** A succeeded popup transfer to `ANA`, as the journal keeps it. */
	const sent = (overrides: Record<string, unknown> = {}) => ({
		id: "op-1",
		kind: "transfer",
		origin: "popup",
		profileId: "p1",
		networkId: "n1",
		accountAddress: ACCOUNT,
		recipientAddress: ANA,
		amountRaw: "2500000",
		tokenId: TOKEN.id,
		transferType: TransferType.PrivateToPublic,
		progress: { stage: "succeeded" },
		error: null,
		terminalAt: 1_000,
		attempts: 0,
		createdAt: 900,
		updatedAt: 1_000,
		...overrides,
	})
	const amountText = () => (document.querySelector('[data-testid="send-amount-input"]') as HTMLInputElement | null)?.value
	const again = (w: W) => w.find('[data-testid="send-again"]')
	const payRecent = (w: W) => w.get('[data-testid="send-recent"]').trigger("click")

	test("a recent payee's last send fills its token, its amount in the token's places with no grouping, and its arrival, then goes", async () => {
		mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
		mocks.getTokenBalances.mockResolvedValue([BALANCE, { ...BALANCE, id: "b8", token: OTHER, privateBalance: "500000000" }])
		mocks.getOperations.mockResolvedValue([sent({ tokenId: OTHER.id, amountRaw: "123456750" })])
		const { w, cacheStore } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
		expect(w.get('[data-testid="send-recent"]').attributes("data-address")).toBe(ANA)
		await payRecent(w)
		expect(w.get('[data-testid="send-payee-address"]').text()).toBe(ANA)
		expect(w.find('[data-testid="send-payee-check"]').exists()).toBe(false)
		expect(again(w).text()).toBe("Same as last time: 1,234,567.5 OTH, publicly")
		expect(document.activeElement?.getAttribute("data-testid")).toBe("send-amount-input")

		await again(w).trigger("click")
		await flushPromises()
		expect(cacheStore.activeTokenIdx).toBe(OTHER.id)
		expect(amountText()).toBe("1234567.5")
		expect(checkedSide(w, "to")).toEqual(["public"])
		expect(again(w).exists()).toBe(false)
		expect(document.activeElement?.getAttribute("data-testid")).toBe("send-amount-input")
		w.unmount()
	})

	test.each([78, 1_000_000_000])(
		"a last send of a token with %i decimals, which the wallet cannot use, is told and offered with no amount",
		async (decimals) => {
			const BIG = { ...OTHER, decimals }
			mocks.getTokens.mockResolvedValue([TOKEN, BIG])
			mocks.getTokenBalances.mockResolvedValue([BALANCE, { ...BALANCE, id: "b8", token: BIG, privateBalance: "500000000" }])
			mocks.getOperations.mockResolvedValue([sent({ tokenId: BIG.id, amountRaw: "123456750" })])
			const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
			expect(w.get('[data-testid="send-recent"]').text()).not.toContain("OTH")
			await payRecent(w)
			expect(w.get('[data-testid="send-payee-address"]').text()).toBe(ANA)
			expect(again(w).exists()).toBe(false)
			w.unmount()
		},
	)

	describe("in USD mode", () => {
		const PRICED = { ...TOKEN, chainId: CHAIN_IDS.TESTNET, contract: TEST_TOKENS.USDC, symbol: "USDC" }
		const PLAIN = { ...OTHER, chainId: CHAIN_IDS.TESTNET }

		/** Ana picked with a live USDC quote, the last send in `last`. */
		async function pricedForm(last: typeof PRICED | typeof PLAIN, amountRaw: string) {
			mocks.getTokens.mockResolvedValue([PRICED, PLAIN])
			mocks.getTokenBalances.mockResolvedValue([
				{ ...BALANCE, token: PRICED },
				{ ...BALANCE, id: "b8", token: PLAIN, privateBalance: "500" },
			])
			mocks.getOperations.mockResolvedValue([sent({ tokenId: last.id, amountRaw })])
			const mounted = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true, chainId: CHAIN_IDS.TESTNET })
			for (const { value } of vi.mocked(PriceServiceClient).mock.results) {
				value.onQuotesUpdated.invoke({
					quotes: { "usd-coin": { coingeckoId: "usd-coin", usd: 1, fetchedAt: Date.now(), providerUpdatedAt: null } },
					pricedTokens: TEST_PRICED_TOKENS,
					tokenIcons: {},
					bridgeIcons: {},
				})
			}
			await payRecent(mounted.w)
			expect(mounted.cacheStore.activeTokenIdx).toBe(PRICED.id)
			await mounted.w.get('[data-testid="send-amount-fiat-toggle"]').trigger("click")
			return mounted
		}

		test.each([
			["the same token", PRICED, "2500000"],
			["another token", PLAIN, "250"],
		])("%s: a press with nothing typed ends the USD session and the amount it sets survives", async (_name, last, amountRaw) => {
			const { w, cacheStore } = await pricedForm(last, amountRaw)
			expect(w.find('[data-testid="send-amount-fiat-input"]').exists()).toBe(true)

			await again(w).trigger("click")
			await flushPromises()
			await vi.advanceTimersByTimeAsync(300)
			expect(w.find('[data-testid="send-amount-fiat-input"]').exists()).toBe(false)
			expect(cacheStore.activeTokenIdx).toBe(last.id)
			expect(amountText()).toBe("2.5")
			expect(checkedSide(w, "to")).toEqual(["public"])
			expect(again(w).exists()).toBe(false)
			w.unmount()
		})

		test("a dollar figure typed passes it over at once, before its conversion lands", async () => {
			const { w } = await pricedForm(PRICED, "2500000")
			expect(again(w).exists()).toBe(true)
			await w.get('[data-testid="send-amount-fiat-input"]').setValue("2")
			expect(w.find('[data-testid="send-amount-converting"]').exists()).toBe(true)
			expect(again(w).exists()).toBe(false)
			w.unmount()
		})
	})

	test("the words keep every place of the last amount, past eight", async () => {
		const FINE = { ...TOKEN, id: 9, contract: `0x${"e".repeat(64)}`, symbol: "FIN", decimals: 18 }
		mocks.getTokens.mockResolvedValue([TOKEN, FINE])
		mocks.getTokenBalances.mockResolvedValue([BALANCE, { ...BALANCE, id: "b9", token: FINE, privateBalance: "5000000000" }])
		mocks.getOperations.mockResolvedValue([sent({ tokenId: FINE.id, amountRaw: "1000000001" })])
		const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
		expect(w.get('[data-testid="send-recent"]').text()).toContain("0.000000001000000001 FIN")
		await payRecent(w)
		expect(again(w).text()).toBe("Same as last time: 0.000000001000000001 FIN, publicly")
	})

	test("a send recorded before the journal kept its sides lists in Recent, with no side, and offers no Same as last time", async () => {
		mocks.getOperations.mockResolvedValue([sent({ transferType: undefined })])
		const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
		const recent = w.get('[data-testid="send-recent"]')
		expect(recent.attributes("data-address")).toBe(ANA)
		expect(recent.text()).toContain("Last: 2.5 TST")
		expect(recent.text()).not.toMatch(/privately|publicly/)
		await payRecent(w)
		expect(w.get('[data-testid="send-payee-address"]').text()).toBe(ANA)
		expect(w.find('[data-testid="send-payee-check"]').exists()).toBe(false)
		expect(again(w).exists()).toBe(false)
		w.unmount()
	})

	describe("once used or passed over, gone for the rest of the visit", () => {
		/** A second payee the journal has paid, in the other token, so its words differ from Ana's. */
		const BEN = DESTINATION
		const typeAmount = (w: W, text: string) => w.get('[data-testid="send-amount-input"]').setValue(text)
		const back = (w: W) => w.get('[data-testid="subpage-back"]').trigger("click")
		const payRecentTo = (w: W, address: string) => w.get(`[data-testid="send-recent"][data-address="${address}"]`).trigger("click")

		test("an amount typed passes it over, and clearing the amount does not bring it back", async () => {
			mocks.getOperations.mockResolvedValue([sent()])
			const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
			await payRecent(w)
			expect(again(w).text()).toBe("Same as last time: 2.5 TST, publicly")
			await typeAmount(w, "40")
			expect(again(w).exists()).toBe(false)
			await typeAmount(w, "")
			expect(amountText()).toBe("")
			expect(again(w).exists()).toBe(false)
			w.unmount()
		})

		test("a token pick or an arrival change passes it over; the page's own switch to another token does not", async () => {
			mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
			mocks.getTokenBalances.mockResolvedValue([BALANCE, { ...BALANCE, id: "b8", token: OTHER, privateBalance: "500000000" }])
			mocks.getOperations.mockResolvedValue([sent({ tokenId: OTHER.id, amountRaw: "250" })])
			const picked = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true, realTokenCard: true })
			await payRecent(picked.w)
			expect(picked.cacheStore.activeTokenIdx).toBe(TOKEN.id)
			expect(again(picked.w).exists()).toBe(true)
			// The picker writes the shared selection and reports the pick to the card's opener, as
			// `SelectTokenPopup` does.
			await picked.w.get('[data-testid="send-token-trigger"]').trigger("click")
			picked.cacheStore.activeTokenIdx = OTHER.id
			;(picked.popupStore.getPayload("select_token") as { onPicked: (id: number) => void }).onPicked(OTHER.id)
			await flushPromises()
			expect(again(picked.w).exists()).toBe(false)
			picked.w.unmount()

			const sided = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
			await payRecent(sided.w)
			vi.mocked(TokenServiceClient).mock.results.at(-1)?.value.onTokenDeleted.invoke(TOKEN)
			await flushPromises()
			expect(sided.cacheStore.activeTokenIdx).toBe(OTHER.id)
			expect(again(sided.w).text()).toBe("Same as last time: 2.5 OTH, publicly")
			await setSide(sided.w, "to", "public")
			await flushPromises()
			expect(again(sided.w).exists()).toBe(false)
			sided.w.unmount()
		})

		/** Ana's last send in TOKEN, Ben's in OTHER, with both tokens held. */
		function twoPayees() {
			mocks.getTokens.mockResolvedValue([TOKEN, OTHER])
			mocks.getTokenBalances.mockResolvedValue([BALANCE, { ...BALANCE, id: "b8", token: OTHER, privateBalance: "500000000" }])
			mocks.getOperations.mockResolvedValue([
				sent(),
				sent({
					id: "op-2",
					recipientAddress: BEN,
					tokenId: OTHER.id,
					amountRaw: "1200",
					transferType: TransferType.Private,
					terminalAt: 900,
				}),
			])
		}
		const BEN_AGAIN = "Same as last time: 12 OTH, privately"

		test("back to the person step, a payee used or passed over offers nothing and another past payee is offered theirs", async () => {
			twoPayees()
			const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
			await payRecentTo(w, ANA)
			await again(w).trigger("click")
			await flushPromises()
			await back(w)
			await flushPromises()
			await payRecentTo(w, BEN)
			expect(again(w).text()).toBe(BEN_AGAIN)
			await typeAmount(w, "1.5")
			// Ana's values are no longer the form's, so only her press keeps her row away.
			await back(w)
			await flushPromises()
			await payRecentTo(w, ANA)
			expect(again(w).exists()).toBe(false)
			await back(w)
			await flushPromises()
			await payRecentTo(w, BEN)
			expect(again(w).exists()).toBe(false)
			w.unmount()
		})

		test("a token imported on one payee's form passes over that payee's, though its list read lands on another's", async () => {
			const NEW = { ...TOKEN, id: 10, contract: `0x${"f".repeat(64)}`, symbol: "NEW" }
			twoPayees()
			const { w, cacheStore } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true, realTokenCard: true })
			await payRecentTo(w, ANA)
			const reload = deferred<unknown[]>()
			mocks.getTokens.mockReturnValueOnce(reload.promise)
			const pick = w.findComponent({ name: "SelectTokenCard" }).props("onTokenAdded") as (token: unknown) => Promise<void>
			const imported = pick(NEW)
			await back(w)
			await flushPromises()
			await payRecentTo(w, BEN)
			reload.resolve([TOKEN, OTHER, NEW])
			await imported
			await flushPromises()
			expect(cacheStore.activeTokenIdx).toBe(NEW.id)
			expect(again(w).text()).toBe(BEN_AGAIN)
			await back(w)
			await flushPromises()
			await payRecentTo(w, ANA)
			expect(again(w).exists()).toBe(false)
			w.unmount()
		})

		test("with nothing to spend the form opens on the token row, though the header held the focus", async () => {
			mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, privateBalance: "0", publicBalance: "0" }])
			mocks.getOperations.mockResolvedValue([sent()])
			const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true, realTokenCard: true })
			;(w.get('[data-testid="subpage-back"]').element as HTMLElement).focus()
			await payRecent(w)
			await flushPromises()
			expect(again(w).exists()).toBe(true)
			expect(document.activeElement?.getAttribute("data-testid")).toBe("send-token-trigger")
			w.unmount()
		})

		test("Send opened again in the same popup offers the pressed payee's last send again", async () => {
			mocks.getOperations.mockResolvedValue([sent()])
			const first = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
			await payRecent(first.w)
			await again(first.w).trigger("click")
			await flushPromises()
			expect(again(first.w).exists()).toBe(false)
			first.w.unmount()

			const next = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true, pinia: first.pinia })
			await payRecent(next.w)
			expect(again(next.w).text()).toBe("Same as last time: 2.5 TST, publicly")
			next.w.unmount()
		})
	})
})

describe("send page — a token's decimals against the wallet's bound, over the real amount card", () => {
	const amountField = (w: W) => w.get('[data-testid="send-amount-input"]')
	const unsendable = (w: W) => w.find('[data-testid="send-amount-unsendable"]')

	/** The form for `DESTINATION`, with `token` the only one held, as the token service hands it over. */
	async function formWith(token: typeof TOKEN, privateBalance: string, opts: { priced?: boolean } = {}) {
		mocks.getTokens.mockResolvedValue([token])
		mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, token, privateBalance, publicBalance: "0" }])
		const mounted = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true, chainId: token.chainId })
		if (opts.priced) {
			for (const { value } of vi.mocked(PriceServiceClient).mock.results) {
				value.onQuotesUpdated.invoke({
					quotes: { "usd-coin": { coingeckoId: "usd-coin", usd: 1, fetchedAt: Date.now(), providerUpdatedAt: null } },
					pricedTokens: TEST_PRICED_TOKENS,
					tokenIcons: {},
					bridgeIcons: {},
				})
			}
		}
		await toForm(mounted.w)
		return mounted
	}

	test("24 decimals: an amount, its dollar figure, the unit switch both ways, Max, Review and the exact base units sent", async () => {
		const BIG = { ...TOKEN, chainId: CHAIN_IDS.TESTNET, contract: TEST_TOKENS.USDC, symbol: "USDC", decimals: 24 }
		const { w } = await formWith(BIG, "12345678901234567890123456", { priced: true })
		expect(unsendable(w).exists()).toBe(false)

		await amountField(w).setValue("1.5")
		expect(w.get('[data-testid="send-amount-fiat-label"]').text()).toBe("≈ $1.50")

		await w.get('[data-testid="send-amount-fiat-toggle"]').trigger("click")
		await w.get('[data-testid="send-amount-fiat-input"]').setValue("2")
		await vi.advanceTimersByTimeAsync(250)
		expect(w.get('[data-testid="send-amount-derived"]').text()).toBe("≈ 2 USDC")
		await w.get('[data-testid="send-amount-fiat-toggle"]').trigger("click")
		expect((amountField(w).element as HTMLInputElement).value).toBe("2")

		await w.get('[data-testid="send-amount-max"]').trigger("click")
		expect((amountField(w).element as HTMLInputElement).value).toBe("12.345678901234567890123456")
		await estimateLands()
		await submit(w).trigger("click")
		expect(w.get('[data-testid="send-review-amount"]').text()).toBe("12.345678901234567890123456USDC")
		await armed()
		await sendNow(w).trigger("click")
		expect(mocks.executeTransfer.mock.calls[0]?.[6]).toBe(12_345_678_901_234_567_890_123_456n)
		w.unmount()
	})

	test("78 decimals: the line says Nulo can't send it, Max fills nothing, typed text derives no amount, Review stays disabled", async () => {
		const BIG = { ...TOKEN, decimals: 78 }
		const { w } = await formWith(BIG, "5000000")
		expect(unsendable(w).text()).toBe("Nulo can't send this token.")
		await w.get('[data-testid="send-amount-max"]').trigger("click")
		expect((amountField(w).element as HTMLInputElement).value).toBe("")
		await amountField(w).setValue("1.5")
		expect(unsendable(w).text()).toBe("Nulo can't send this token.")
		await estimateLands()
		expect(submit(w).attributes("disabled")).toBeDefined()
		expect(mocks.estimateTransferFee).not.toHaveBeenCalled()
		w.unmount()
	})
})

describe("Send — when the fee estimate starts", () => {
	const asked = () => mocks.estimateTransferFee.mock.calls.length
	const amounts = () => mocks.estimateTransferFee.mock.calls.map((call) => call[6])
	/** Fake timers fire no timer between simulated actions: this runs the one that ends a task's mark. */
	const nextTask = () => vi.advanceTimersByTimeAsync(0)

	test("a typed amount waits the 800 ms pause; a side picked during it starts at once, with that amount", async () => {
		const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
		await toForm(w)
		await nextTask()
		await w.get('[data-testid="send-amount-input"]').setValue("1.5")
		await vi.advanceTimersByTimeAsync(799)
		expect(asked()).toBe(0)
		await vi.advanceTimersByTimeAsync(1)
		expect(amounts()).toEqual([1_500_000n])

		await w.get('[data-testid="send-amount-input"]').setValue("1.25")
		await vi.advanceTimersByTimeAsync(300)
		expect(asked()).toBe(1)
		await setSide(w, "to", "public")
		await vi.advanceTimersByTimeAsync(0)
		expect(amounts()).toEqual([1_500_000n, 1_250_000n])
		await vi.advanceTimersByTimeAsync(1000)
		expect(asked()).toBe(2)
		w.unmount()
	})

	test("Max on the amount already typed starts the waiting estimate at once; an address typed on the person step waits", async () => {
		const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
		await toForm(w)
		await nextTask()
		await w.get('[data-testid="send-amount-input"]').setValue("5")
		await vi.advanceTimersByTimeAsync(300)
		expect(asked()).toBe(0)
		await w.get('[data-testid="send-amount-max"]').trigger("click")
		await nextTask()
		expect(amounts()).toEqual([5_000_000n])

		// Back on the person step the amount stays, so a valid address typed there asks again.
		await w.get('[data-testid="subpage-back"]').trigger("click")
		await nextTask()
		await w.get('[data-testid="stub-recipient"]').setValue(DESTINATION)
		await vi.advanceTimersByTimeAsync(799)
		expect(asked()).toBe(1)
		await vi.advanceTimersByTimeAsync(1)
		expect(asked()).toBe(2)
		w.unmount()
	})

	test("Pay this address on the address just pasted starts its waiting estimate at once", async () => {
		const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
		await toForm(w)
		await nextTask()
		await w.get('[data-testid="send-amount-input"]').setValue("5")
		await estimateLands()
		await w.get('[data-testid="subpage-back"]').trigger("click")
		await nextTask()
		const pasted = `0x2${"c".repeat(63)}`
		await w.get('[data-testid="stub-recipient"]').setValue(pasted)
		await vi.advanceTimersByTimeAsync(300)
		expect(asked()).toBe(1)
		await w.get('[data-testid="send-pay-address"]').trigger("click")
		await flushPromises()
		expect(mocks.estimateTransferFee.mock.calls.map((call) => call[5])).toEqual([DESTINATION, pasted])
		w.unmount()
	})

	/** The form on a USDC balance of 1.234567 at $0.50, so the unit switch shows. */
	async function pricedForm() {
		const PRICED = { ...TOKEN, chainId: CHAIN_IDS.TESTNET, contract: TEST_TOKENS.USDC, symbol: "USDC" }
		mocks.getTokens.mockResolvedValue([PRICED])
		mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, token: PRICED, privateBalance: "1234567", publicBalance: "1234567" }])
		const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true, chainId: CHAIN_IDS.TESTNET })
		for (const { value } of vi.mocked(PriceServiceClient).mock.results) {
			value.onQuotesUpdated.invoke({
				quotes: { "usd-coin": { coingeckoId: "usd-coin", usd: 0.5, fetchedAt: Date.now(), providerUpdatedAt: null } },
				pricedTokens: TEST_PRICED_TOKENS,
				tokenIcons: {},
				bridgeIcons: {},
			})
		}
		await toForm(w)
		await nextTask()
		return w
	}

	describe("leaving the amount field, or Enter in it", () => {
		const field = (w: W, testid = "send-amount-input") => w.get(`[data-testid="${testid}"]`)
		const el = (w: W, testid?: string) => field(w, testid).element as HTMLInputElement
		/** The form with `text` typed 300 ms ago in the amount field, which has the focus; nothing asked yet. */
		async function typed(text: string) {
			const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
			await toForm(w)
			await nextTask()
			el(w).focus()
			await field(w).setValue(text)
			await vi.advanceTimersByTimeAsync(300)
			expect(asked()).toBe(0)
			return w
		}

		test("Shift+Tab to Max, pressing nothing, starts one estimate at once, for the amount the field rests on", async () => {
			const w = await typed("1.50")
			;(w.get('[data-testid="send-amount-max"]').element as HTMLElement).focus()
			await nextTask()
			expect(amounts()).toEqual([1_500_000n])
			expect(el(w).value).toBe("1.5")
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(1)
			w.unmount()
		})

		test("Tab to a side choice does the same", async () => {
			const w = await typed("1.50")
			;(w.get('[data-testid="send-from-private"]').element as HTMLElement).focus()
			await nextTask()
			expect(amounts()).toEqual([1_500_000n])
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(1)
			w.unmount()
		})

		test("a press elsewhere, which leaves no control with the focus, does the same", async () => {
			const w = await typed("1.50")
			el(w).blur()
			await nextTask()
			expect(amounts()).toEqual([1_500_000n])
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(1)
			w.unmount()
		})

		test("Enter on a text the field rests on starts it at once, a repeat Enter adds nothing, and leaving then adds nothing", async () => {
			const w = await typed("1.5")
			await field(w).trigger("keydown", { key: "Enter", repeat: true })
			await nextTask()
			expect(asked()).toBe(0)
			await field(w).trigger("keydown", { key: "Enter" })
			await nextTask()
			expect(amounts()).toEqual([1_500_000n])
			await field(w).trigger("keydown", { key: "Enter" })
			el(w).blur()
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(1)
			w.unmount()
		})

		test.each([
			["1000", "1,000", 1_000_000_000n],
			["1.50", "1.5", 1_500_000n],
		])(
			"Enter on %s shows %s, keeps the focus with the caret at its end, and starts one estimate at once; the Tab after it starts nothing more",
			async (text, rest, amount) => {
				mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, privateBalance: "5000000000" }])
				const w = await typed(text)
				await field(w).trigger("keydown", { key: "Enter", repeat: true })
				await field(w).trigger("keydown", { key: "Enter", isComposing: true })
				await nextTask()
				expect([el(w).value, asked()]).toEqual([text, 0])

				const enter = sendEvent(el(w), "keydown", { key: "Enter" })
				await nextTask()
				expect(enter?.defaultPrevented).toBe(false)
				expect(amounts()).toEqual([amount])
				expect(el(w).value).toBe(rest)
				expect(document.activeElement).toBe(el(w))
				expect([el(w).selectionStart, el(w).selectionEnd]).toEqual([rest.length, rest.length])
				await vi.advanceTimersByTimeAsync(1000)
				expect(asked()).toBe(1)

				;(w.get('[data-testid="send-from-private"]').element as HTMLElement).focus()
				await vi.advanceTimersByTimeAsync(1000)
				expect([el(w).value, asked()]).toEqual([rest, 1])
				w.unmount()
			},
		)

		test("Enter on an empty field or a text that does not read rewrites nothing and starts nothing, the waiting estimate of the text before it included", async () => {
			const w = await typed("1")
			await field(w).setValue("")
			await field(w).trigger("keydown", { key: "Enter" })
			await vi.advanceTimersByTimeAsync(1000)
			expect([el(w).value, asked()]).toEqual(["", 0])

			await field(w).setValue("2")
			el(w).value = "2 TST"
			await field(w).trigger("input", { inputType: "insertFromPaste" })
			await field(w).trigger("keydown", { key: "Enter" })
			await vi.advanceTimersByTimeAsync(1000)
			expect([el(w).value, asked()]).toEqual(["2 TST", 0])
			w.unmount()
		})

		test("a keystroke, a paste and a deletion in the focused field each wait the 800 ms pause, and a window losing focus keeps it", async () => {
			const w = await typed("1")
			el(w).value = "1.25"
			await field(w).trigger("input", { inputType: "insertFromPaste" })
			await vi.advanceTimersByTimeAsync(500)
			el(w).value = "1.2"
			await field(w).trigger("input", { inputType: "deleteContentBackward" })
			await vi.advanceTimersByTimeAsync(500)
			// The field stays the document's active element, as when the window loses focus.
			await field(w).trigger("blur")
			expect(document.activeElement).toBe(el(w))
			await vi.advanceTimersByTimeAsync(299)
			expect(asked()).toBe(0)
			await vi.advanceTimersByTimeAsync(1)
			expect(amounts()).toEqual([1_200_000n])
			w.unmount()
		})

		test("leaving with nothing waiting starts nothing: an estimate already asked, or an empty field", async () => {
			const w = await typed("1.5")
			await estimateLands()
			expect(asked()).toBe(1)
			el(w).blur()
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(1)

			el(w).focus()
			await field(w).setValue("")
			el(w).blur()
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(1)
			w.unmount()
		})

		test("Max pressed while the field has the focus: the leave on its press starts the typed amount, which Max's own amount replaces; a script's blur and press in one task start one", async () => {
			const w = await typed("1.5")
			const max = w.get('[data-testid="send-amount-max"]').element
			// A press blurs the field first, and its click comes in a later task.
			el(w).blur()
			await nextTask()
			sendEvent(max, "click")
			await nextTask()
			expect(amounts()).toEqual([1_500_000n, 5_000_000n])

			// A person's press always parts the two; only a script runs both before Vue's flush.
			el(w).focus()
			await field(w).setValue("2")
			el(w).blur()
			sendEvent(max, "click")
			await nextTask()
			expect(amounts()).toEqual([1_500_000n, 5_000_000n, 5_000_000n])
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(3)
			w.unmount()
		})

		test("the unit switch pressed on a typed amount starts its waiting estimate at once, as before", async () => {
			const w = await pricedForm()
			await field(w).setValue("0.3")
			await vi.advanceTimersByTimeAsync(300)
			expect(asked()).toBe(0)
			await w.get('[data-testid="send-amount-fiat-toggle"]').trigger("click")
			await nextTask()
			expect(amounts()).toEqual([300_000n])
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(1)
			w.unmount()
		})
	})

	describe("while a typed USD figure converts", () => {
		/** The form in USD mode on a USDC balance of 1.234567 at $0.50, with "0.3" typed 100 ms ago. */
		async function converting() {
			const w = await pricedForm()
			await w.get('[data-testid="send-amount-fiat-toggle"]').trigger("click")
			await nextTask()
			await w.get('[data-testid="send-amount-fiat-input"]').setValue("0.3")
			await vi.advanceTimersByTimeAsync(100)
			expect(asked()).toBe(0)
			return w
		}

		test("a side picked starts one estimate at once, for the converted amount", async () => {
			const w = await converting()
			await setSide(w, "to", "public")
			await vi.advanceTimersByTimeAsync(0)
			expect(amounts()).toEqual([600_000n])
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(1)
			w.unmount()
		})

		test("Max sends the exact balance, not its rounded dollars converted back, estimated once, at once", async () => {
			const w = await converting()
			await w.get('[data-testid="send-amount-max"]').trigger("click")
			await vi.advanceTimersByTimeAsync(0)
			expect(amounts()).toEqual([1_234_567n])
			await vi.advanceTimersByTimeAsync(1000)
			expect(asked()).toBe(1)
			w.unmount()
		})

		test("leaving the field, or Enter in it, lands the figure typed last and starts its estimate at once, once; a window losing focus keeps both waiting", async () => {
			const w = await converting()
			const usd = w.get('[data-testid="send-amount-fiat-input"]')
			const input = usd.element as HTMLInputElement
			// "0.3" has converted, and its estimate waits; "0.4" is typed and converting.
			await vi.advanceTimersByTimeAsync(200)
			input.focus()
			await usd.setValue("0.4")
			await vi.advanceTimersByTimeAsync(100)
			await usd.trigger("blur")
			await nextTask()
			expect(asked()).toBe(0)
			input.blur()
			await nextTask()
			expect(amounts()).toEqual([800_000n])
			await vi.advanceTimersByTimeAsync(1500)
			expect(asked()).toBe(1)

			input.focus()
			await usd.setValue("0.5")
			await vi.advanceTimersByTimeAsync(100)
			await usd.trigger("keydown", { key: "Enter" })
			await nextTask()
			expect(amounts()).toEqual([800_000n, 1_000_000n])
			await vi.advanceTimersByTimeAsync(1500)
			expect(asked()).toBe(2)
			w.unmount()
		})
	})
})

describe("Send — the estimate asks again only when its question changes", () => {
	const asked = () => mocks.estimateTransferFee.mock.calls.length
	const amounts = () => mocks.estimateTransferFee.mock.calls.map((call) => call[6])
	const nextTask = () => vi.advanceTimersByTimeAsync(0)
	const field = (w: W) => w.get('[data-testid="send-amount-input"]')
	const el = (w: W) => field(w).element as HTMLInputElement
	const feeFigure = (w: W) => w.get('[data-testid="send-fee-line-value"]').text()
	const sendDisabled = (w: W) => submit(w).attributes("disabled") !== undefined
	const leaveField = (w: W) => (w.get('[data-testid="send-from-private"]').element as HTMLElement).focus()
	function tokenUpdated() {
		const client = vi.mocked(TokenServiceClient).mock.results.at(-1)?.value as unknown as { onTokenUpdated: EventHandler<unknown> }
		return client.onTokenUpdated
	}

	/** The form with `text` typed in the focused amount field, on a balance of 5,000 TST. */
	async function typed(text: string) {
		mocks.getTokenBalances.mockResolvedValue([{ ...BALANCE, privateBalance: "5000000000" }])
		const { w } = await mountSend(FUNDING["both Fee Juices"], { realAmountCard: true })
		await toForm(w)
		await nextTask()
		el(w).focus()
		await field(w).setValue(text)
		return w
	}
	/** As `typed`, with its estimate landed: the figure the fee line shows for it. */
	async function landed(text: string) {
		const w = await typed(text)
		await estimateLands()
		const figure = feeFigure(w)
		expect([asked(), sendDisabled(w), figure]).toEqual([1, false, expect.stringMatching(/\S/)])
		return { w, figure }
	}
	/** After `act`, at once and past the pause: the landed figure stays, Send stays on, nothing is asked. */
	async function holds(w: W, figure: string, act: () => unknown) {
		await act()
		await nextTask()
		expect([feeFigure(w), sendDisabled(w), asked()]).toEqual([figure, false, 1])
		await vi.advanceTimersByTimeAsync(1000)
		expect([feeFigure(w), sendDisabled(w), asked()]).toEqual([figure, false, 1])
	}

	test("a token event that re-reads the same token keeps the fee; one that changes its decimals asks for the new base units", async () => {
		const { w, figure } = await landed("1.5")
		mocks.getTokens.mockResolvedValue([{ ...TOKEN }])
		await holds(w, figure, () => tokenUpdated().invoke({ ...TOKEN, profileId: "p1" }))

		mocks.getTokens.mockResolvedValue([{ ...TOKEN, decimals: 4 }])
		tokenUpdated().invoke({ ...TOKEN, decimals: 4, profileId: "p1" })
		await estimateLands()
		expect(amounts()).toEqual([1_500_000n, 15_000n])
		w.unmount()
	})

	test.each([
		["Enter", (w: W) => field(w).trigger("keydown", { key: "Enter" })],
		["leaving the field", leaveField],
	])("after the estimate landed, the regroup %s writes keeps the fee, and leaving after it asks nothing", async (_, act) => {
		const { w, figure } = await landed("1234.5")
		await holds(w, figure, () => act(w))
		expect(el(w).value).toBe("1,234.5")
		await holds(w, figure, () => leaveField(w))
		w.unmount()
	})

	test("once the fee landed, a keystroke that leaves the base units as they were keeps it; one that moves the last digit asks after the pause", async () => {
		const { w, figure } = await landed("1.5")
		await holds(w, figure, () => field(w).setValue("1.50"))
		await field(w).setValue("1.500001")
		expect(sendDisabled(w)).toBe(true)
		await vi.advanceTimersByTimeAsync(799)
		expect(asked()).toBe(1)
		await vi.advanceTimersByTimeAsync(1)
		expect(amounts()).toEqual([1_500_000n, 1_500_001n])
		w.unmount()
	})

	test("while an ask waits its pause, a keystroke that leaves the base units as they were restarts the pause", async () => {
		const w = await typed("1.5")
		await vi.advanceTimersByTimeAsync(500)
		await field(w).setValue("1.50")
		await vi.advanceTimersByTimeAsync(799)
		expect(asked()).toBe(0)
		await vi.advanceTimersByTimeAsync(1)
		expect(amounts()).toEqual([1_500_000n])
		w.unmount()
	})

	test("leaving's regroup during a requeue's pause keeps the queued row, its cap and Send on, and starts the requeue once", async () => {
		const cap = { basis: "3577824000000000000", cap: "4472280000000000000" }
		mocks.estimateTransferFee
			.mockResolvedValueOnce({ queued: true, tokenSpent: false, cap })
			.mockResolvedValueOnce({ queued: true, tokenSpent: true })
			.mockReturnValueOnce(new Promise(() => {}))
		const w = await typed("1234.5")
		const stub = () => w.get('[data-testid="stub-fee-cost"]').attributes()
		const queuedFee = () => [stub()["data-queued"], stub()["data-cap"], sendDisabled(w)]
		await estimateLands()
		await vi.advanceTimersByTimeAsync(2_000)
		expect([asked(), ...queuedFee()]).toEqual([2, "true", "4.47228", false])
		await vi.advanceTimersByTimeAsync(300)
		leaveField(w)
		await nextTask()
		// Leaving starts whatever ask waits its pause: here the requeue, with the question it held.
		expect([el(w).value, asked(), ...queuedFee()]).toEqual(["1,234.5", 3, "true", "4.47228", false])
		const calls = mocks.estimateTransferFee.mock.calls
		expect(calls[2]?.slice(0, 8)).toEqual(calls[0]?.slice(0, 8))
		await vi.advanceTimersByTimeAsync(1_000)
		expect([asked(), ...queuedFee()]).toEqual([3, "true", "4.47228", false])
		w.unmount()
	})

	test("a regroup while the estimate runs leaves it running, and its answer lands", async () => {
		const answer = deferred<typeof LANDED>()
		mocks.estimateTransferFee.mockReturnValueOnce(answer.promise)
		const w = await typed("1234.5")
		await vi.advanceTimersByTimeAsync(800)
		expect(asked()).toBe(1)
		leaveField(w)
		await vi.advanceTimersByTimeAsync(1000)
		expect([el(w).value, asked(), mocks.cancelEstimate.mock.calls.length]).toEqual(["1,234.5", 1, 0])
		answer.resolve(LANDED)
		await flushPromises()
		expect(sendDisabled(w)).toBe(false)
		w.unmount()
	})
})

describe("Send — the estimate asks again only when the fee settings change", () => {
	const asked = () => mocks.estimateTransferFee.mock.calls.length
	const payers = () => mocks.estimateTransferFee.mock.calls.map((call) => (call[7] as { paymentMethod: unknown }).paymentMethod)
	const feeFigure = (w: W) => w.get('[data-testid="send-fee-line-value"]').text()
	const sendDisabled = (w: W) => submit(w).attributes("disabled") !== undefined
	const NULO = { ...SPONSOR, address: `0x${"0a".repeat(32)}` }
	const MINE = { ...HAND_ADDED, address: `0x${"0b".repeat(32)}` }
	const SPONSORED: Funding = { gas: { publicFeeJuice: "0", privateFeeJuice: "0" }, fpcs: [PRIVATE_FPC, NULO, MINE] }

	/** The form with its estimate landed: the figure the fee line shows for it. */
	async function landed(funding: Funding) {
		const { w } = await mountSend(funding)
		await fillForm(w)
		await estimateLands()
		const figure = feeFigure(w)
		expect([asked(), sendDisabled(w), figure]).toEqual([1, false, expect.stringMatching(/\S/)])
		return { w, figure }
	}
	/** After `act`, at once and past the pause: the landed figure stays, Send stays on, nothing is asked. */
	async function holds(w: W, figure: string, act: () => unknown) {
		await act()
		await nextTick()
		expect([feeFigure(w), sendDisabled(w), asked()]).toEqual([figure, false, 1])
		await vi.advanceTimersByTimeAsync(1000)
		expect([feeFigure(w), sendDisabled(w), asked()]).toEqual([figure, false, 1])
	}

	test("a sponsor event about another sponsor, or a rename of the one paying, keeps the fee", async () => {
		const { w, figure } = await landed(SPONSORED)
		await holds(w, figure, () => fpcEvents.onFpcUpdated.invoke({ ...MINE, name: "Mine, renamed" }))
		await holds(w, figure, () => fpcEvents.onFpcUpdated.invoke({ ...NULO, name: "Nulo, renamed" }))
		expect(payers()).toEqual([{ kind: "fpc", fpcId: "s1" }])
		w.unmount()
	})

	test("a degraded balance read that recovers while a sponsor pays keeps the fee", async () => {
		mocks.getGasBalances.mockRejectedValueOnce(new Error("boom"))
		const { w, figure } = await landed(SPONSORED)
		expect(w.find('[data-testid="fee-init-degraded"]').exists()).toBe(true)
		await holds(w, figure, () => vi.advanceTimersByTimeAsync(INIT_RETRY_BACKOFF_MS[0]))
		expect(mocks.getGasBalances).toHaveBeenCalledTimes(2)
		expect(w.find('[data-testid="fee-init-degraded"]').exists()).toBe(false)
		w.unmount()
	})

	test("a recovered read that also moves the payer, after a failed estimate, asks once, for the new payer", async () => {
		mocks.getGasBalances.mockRejectedValueOnce(new Error("boom"))
		mocks.estimateTransferFee.mockRejectedValueOnce(new Error("node down"))
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await fillForm(w)
		await estimateLands()
		expect([asked(), w.find('[data-testid="fee-init-degraded"]').exists()]).toEqual([1, true])

		await vi.advanceTimersByTimeAsync(INIT_RETRY_BACKOFF_MS[0])
		await estimateLands()
		expect(payers()).toEqual([{ kind: "fpc", fpcId: "s1" }, { kind: "fj" }])
		expect(sendDisabled(w)).toBe(false)
		w.unmount()
	})

	test("the paying sponsor's address edited under its id, or another payer picked, drops the fee and asks again", async () => {
		const { w } = await landed({ ...SPONSORED, storage: { [SEND_PICKS]: HAND_ADDED_PICKED } })
		fpcEvents.onFpcUpdated.invoke({ ...MINE, address: ANA })
		await nextTick()
		expect(sendDisabled(w)).toBe(true)
		await estimateLands()
		expect(payers()).toEqual([
			{ kind: "fpc", fpcId: "s2" },
			{ kind: "fpc", fpcId: "s2" },
		])
		expect(sendDisabled(w)).toBe(false)
		w.unmount()

		mocks.estimateTransferFee.mockClear()
		const picked = await landed(FUNDING["both Fee Juices"])
		await pickFee(picked.w, "public")
		expect(sendDisabled(picked.w)).toBe(true)
		await estimateLands()
		expect(payers()).toEqual([{ kind: "fpc", fpcId: "p1" }, { kind: "fj" }])
		expect(sendDisabled(picked.w)).toBe(false)
		picked.w.unmount()
	})

	test("the card's re-read of its Fee Juice after a shortfall asks again, once the pause is out", async () => {
		const short = { maxFee: "2100000000000000", feeJuiceShortfall: { maxFee: "2100000000000000", balance: "1500000000000000" } }
		mocks.estimateTransferFee.mockResolvedValueOnce({ ...LANDED, ...short })
		const { w } = await mountSend(FUNDING["public Fee Juice only"])
		await fillForm(w)
		mocks.getGasBalances.mockResolvedValue({ publicFeeJuice: "1500000000000000", privateFeeJuice: "0" })
		await estimateLands()
		expect(mocks.getGasBalances).toHaveBeenCalledTimes(2)
		expect(asked()).toBe(1)
		await vi.advanceTimersByTimeAsync(799)
		expect(asked()).toBe(1)
		await vi.advanceTimersByTimeAsync(1)
		expect(payers()).toEqual([{ kind: "fj" }, { kind: "fj" }])
		w.unmount()
	})
})
