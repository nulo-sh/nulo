/**
 * TokensView: the section refresh dot, Home order and cap, and the loading contract — the empty
 * state is a claim ("you have no tokens") that only two LOADED snapshots (balances + seed status)
 * may make; until then the list shows named placeholders or, after a short delay, anonymous rows.
 *
 * Mounted shallow so `TokenCard` / `TokenSeedRow` are stubs whose props are read directly.
 */
import { deferred } from "@nulo/wallet-core/utils"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { flushPromises, mount } from "@vue/test-utils"
import { effect, nextTick, ref, stop } from "vue"
import { createMemoryHistory, createRouter } from "vue-router"
import { createAppStoreHarness } from "../../../../../tests/helpers/app-store-harness"
import { installChromeStorage } from "../../../../../tests/helpers/chrome-storage-mock"
import { TEST_ICONS, TEST_PRICED_TOKENS, TEST_TOKENS } from "@/wallet/services/token-list/list.fixture"
import { listKeyOf } from "@/utils/token-flag"
import { declarationsOf, parseSource } from "../../../../../scripts/type-roles/source-scan"

const H = vi.hoisted(() => {
	const makeEvent = () => {
		const handlers = new Set<(x?: unknown) => void>()
		return {
			add: (fn: (x?: unknown) => void) => handlers.add(fn),
			remove: (fn: (x?: unknown) => void) => handlers.delete(fn),
			clear: () => handlers.clear(),
			emit: (x?: unknown) => {
				for (const fn of [...handlers]) fn(x)
			},
		}
	}
	return {
		makeEvent,
		ContentKind: { Step: 0, BalanceUpdate: 1 },
		getTasks: vi.fn(),
		getOperations: vi.fn(),
		getTokenBalances: vi.fn(),
		parseTokenInterface: vi.fn(),
		addToken: vi.fn(),
		getListedClassStates: vi.fn(async (_ids: string[]) => ({}) as Record<string, string>),
		removeParkedAdd: vi.fn(async (_opId: string) => true),
		retryListedDownload: vi.fn(async (_classId: string) => true),
		listedStatesChanged: makeEvent(),
		tokenConnected: makeEvent(),
		balanceConnected: makeEvent(),
		balanceAdded: makeEvent(),
		balanceUpdated: makeEvent(),
		balanceDeleted: makeEvent(),
		taskCreated: makeEvent(),
		taskUpdated: makeEvent(),
		taskDeleted: makeEvent(),
		taskConnected: makeEvent(),
		journalAdded: makeEvent(),
		journalUpdated: makeEvent(),
		journalDeleted: makeEvent(),
		journalConnected: makeEvent(),
		quotesUpdated: makeEvent(),
		priceConnected: makeEvent(),
		quotes: { current: {} as Record<string, unknown> },
		icons: { current: {} as Record<string, string> },
		store: { current: null as unknown as ReturnType<typeof createAppStoreHarness> },
	}
})

vi.mock("@/utils/core", async (importOriginal) => {
	const { chromeUiPreferences } = await import("../../../../../tests/helpers/ui-preference-fake")
	return { ...(await importOriginal<typeof import("@/utils/core")>()), managers: { uiPreference: chromeUiPreferences() } }
})
vi.mock("@/wallet/services/task/client", () => ({
	TaskServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			onTaskCreated: H.taskCreated,
			onTaskUpdated: H.taskUpdated,
			onTaskDeleted: H.taskDeleted,
			onConnected: H.taskConnected,
			getTasks: H.getTasks,
		}
	}),
}))
vi.mock("@/wallet/services/token-balance/client", () => ({
	TokenBalanceServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			onConnected: H.balanceConnected,
			onTokenBalanceAdded: H.balanceAdded,
			onTokenBalanceUpdated: H.balanceUpdated,
			onTokenBalanceDeleted: H.balanceDeleted,
			getTokenBalances: H.getTokenBalances,
			refreshTokenBalance: vi.fn(),
		}
	}),
}))
vi.mock("@/wallet/services/operation-journal/client", () => ({
	OperationJournalServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			onConnected: H.journalConnected,
			onOperationAdded: H.journalAdded,
			onOperationUpdated: H.journalUpdated,
			onOperationDeleted: H.journalDeleted,
			getOperations: H.getOperations,
		}
	}),
}))
vi.mock("@/wallet/services/token/client", () => ({
	TokenServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			parseTokenInterface: H.parseTokenInterface,
			addToken: H.addToken,
			getListedClassStates: H.getListedClassStates,
			removeParkedAdd: H.removeParkedAdd,
			retryListedDownload: H.retryListedDownload,
			onListedStatesChanged: H.listedStatesChanged,
			onConnected: H.tokenConnected,
		}
	}),
}))
// The view orders rows by price: `usePrices` calls `refreshIfStale()` at construction, so the
// client must answer. Tests seed `H.quotes` to price a token.
vi.mock("@/wallet/services/price/client", () => ({
	PriceServiceClient: vi.fn(function () {
		return {
			disconnect: vi.fn(),
			onQuotesUpdated: H.quotesUpdated,
			onConnected: H.priceConnected,
			getQuotes: vi.fn(async () => ({ quotes: {}, pricedTokens: TEST_PRICED_TOKENS, tokenIcons: H.icons.current, bridgeIcons: {} })),
			refreshIfStale: vi.fn().mockImplementation(async () => ({
				quotes: H.quotes.current,
				pricedTokens: TEST_PRICED_TOKENS,
				tokenIcons: H.icons.current,
				bridgeIcons: {},
			})),
		}
	}),
}))
vi.mock("@/wallet/services/task/spec", () => ({ ContentKind: H.ContentKind }))
vi.mock("@/stores/app.store", () => ({ useAppStore: () => H.store.current }))
vi.mock("@/stores/popup.store", () => ({ usePopupStore: () => ({ open: vi.fn() }) }))
vi.mock("vue-router", async (importOriginal) => {
	const mod = await importOriginal<typeof import("vue-router")>()
	return { ...mod, useRouter: () => ({ push: vi.fn() }) }
})

import { CHAIN_IDS } from "@/utils/chain-ids"
import TokenCard from "./TokenCard.vue"
import TokenSeedRow from "./TokenSeedRow.vue"
import TokensView from "./TokensView.vue"

// The pinned-token composable reads storage at mount and subscribes to onChanged.
beforeEach(() => {
	installChromeStorage()
})

const CONTRACT = "0xtokenA"
const balanceRow = (contract = CONTRACT) => ({
	id: 1,
	token: { id: 1, chainId: 1, contract, name: "Token A", symbol: "TKA", decimals: 18, hasDecimals: true },
	account: "0xacct",
	publicBalance: "1",
	privateBalance: "0",
	updatedAt: 1,
})
/** A distinct row; `over` patches the token and the balance in one call. */
const namedRow = (id: number, symbol: string, over: Partial<{ chainId: number; contract: string; publicBalance: string }> = {}) => ({
	...balanceRow(over.contract ?? `0x${symbol.toLowerCase()}`),
	id,
	token: {
		id,
		chainId: over.chainId ?? 1,
		contract: over.contract ?? `0x${symbol.toLowerCase()}`,
		name: `${symbol} Token`,
		symbol,
		decimals: 18,
		hasDecimals: true,
	},
	publicBalance: over.publicBalance ?? "1",
})
const cardSymbols = (wrapper: ReturnType<typeof mount>) =>
	wrapper.findAllComponents(TokenCard).map((c) => (c.props("tokenBalance") as { token: { symbol: string } }).token.symbol)

/** Shared mount-time answers: one loaded token row, nothing in flight. */
function resetHarness() {
	// `useTicker` is an auto-imported custom composable (only the token-import retention filter uses it)
	// — not injected into the test transform, so stub it. Per test: the shared setup unstubs globals.
	vi.stubGlobal("useTicker", () => ({ value: Date.now() }))
	H.store.current = createAppStoreHarness()
	H.quotes.current = {}
	H.getTasks.mockReset().mockResolvedValue([])
	H.getOperations.mockReset().mockResolvedValue([])
	H.getTokenBalances.mockReset().mockResolvedValue([balanceRow()])
	H.parseTokenInterface.mockReset()
	H.addToken.mockReset()
}

describe("TokensView — Retry on an import a restart ended", () => {
	beforeEach(resetHarness)

	const interrupted = (over: Record<string, unknown> = {}) => ({
		id: "lost",
		kind: "token_import",
		origin: "popup",
		profileId: "p1",
		accountAddress: "0xacct",
		networkId: "net-1",
		contractAddress: "0xlost",
		createdAt: 1,
		terminalAt: Date.now(),
		progress: { stage: "failed" },
		error: { kind: "interrupted_by_restart", message: "Job declared lost", normalizedRaw: null },
		...over,
	})
	const rows = (wrapper: ReturnType<typeof mount>) =>
		wrapper.findAllComponents({ name: "TokenImportRow" }).map((c) => [(c.props("op") as { id: string }).id, c.props("retrying")])
	const pressRetry = async (wrapper: ReturnType<typeof mount>) => {
		wrapper.getComponent({ name: "TokenImportRow" }).vm.$emit("retry")
		await nextTick()
	}

	test("a refused parse adds nothing and returns the row to failed; the next press adds it and its own record replaces the row", async () => {
		const refused = deferred<unknown>()
		H.parseTokenInterface.mockReturnValueOnce(refused.promise)
		H.getOperations.mockResolvedValue([interrupted()])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(rows(wrapper)).toEqual([["lost", false]])

		await pressRetry(wrapper)
		expect(rows(wrapper)).toEqual([["lost", true]])
		expect(H.parseTokenInterface.mock.calls).toEqual([["net-1", "0xlost"]])
		refused.reject(new Error("node unreachable"))
		await flushPromises()
		expect([rows(wrapper), H.addToken.mock.calls.length]).toEqual([[["lost", false]], 0])

		const tokenInterface = { chainId: 1, contract: "0xlost", isComplete: true }
		const added = deferred<unknown>()
		H.parseTokenInterface.mockResolvedValueOnce(tokenInterface)
		H.addToken.mockReturnValueOnce(added.promise)
		await pressRetry(wrapper)
		await flushPromises()
		expect(H.addToken.mock.calls).toEqual([["p1", "net-1", "0xacct", tokenInterface, { origin: "popup" }]])
		H.journalAdded.emit(interrupted({ id: "again", createdAt: 2, terminalAt: null, progress: { stage: "pending" }, error: null }))
		await nextTick()
		expect(rows(wrapper)).toEqual([["again", false]])
		added.resolve({ id: 1 })
		await flushPromises()
		expect(rows(wrapper)).toEqual([["again", false]])
	})

	test("a retry refused after the failure's window keeps the row from the refusal on; one that adds no record ends it", async () => {
		const start = Date.now()
		const tick = ref(start)
		vi.stubGlobal("useTicker", () => tick)
		const refused = deferred<unknown>()
		H.parseTokenInterface.mockReturnValueOnce(refused.promise)
		H.getOperations.mockResolvedValue([interrupted({ terminalAt: start - 29_000 })])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		await pressRetry(wrapper)
		tick.value = start + 5_000
		await nextTick()
		expect(rows(wrapper)).toEqual([["lost", true]])
		refused.reject(new Error("node unreachable"))
		await flushPromises()
		expect(rows(wrapper)).toEqual([["lost", false]])
		tick.value = Date.now() + 31_000
		await nextTick()
		expect(rows(wrapper)).toEqual([])

		H.getOperations.mockResolvedValue([interrupted({ terminalAt: Date.now() })])
		tick.value = Date.now()
		H.parseTokenInterface.mockResolvedValueOnce({ chainId: 1, contract: "0xlost", isComplete: true })
		H.addToken.mockResolvedValueOnce({ id: 1 })
		const already = mount(TokensView, { shallow: true })
		await flushPromises()
		await pressRetry(already)
		await flushPromises()
		expect([rows(already), H.addToken.mock.calls.length]).toEqual([[], 1])
	})
})

describe("TokensView — section refresh dot", () => {
	beforeEach(resetHarness)

	const balanceTask = (id: string, tbId: number, finishedAt: number | null = null) => ({
		id,
		content: { kind: H.ContentKind.BalanceUpdate, tbId, account: "0xacct" },
		finishedAt,
	})
	const sectionDot = (wrapper: ReturnType<typeof mount>) => wrapper.find('[data-testid="tokens-refreshing"]').exists()
	const cardRow = (wrapper: ReturnType<typeof mount>) =>
		wrapper.findComponent(TokenCard).props("tokenBalance") as { isUpdating?: boolean; publicBalance: string }

	test("a BalanceUpdate task in flight shows the SECTION refresh dot; completion clears it", async () => {
		// The one activity signal for routine refreshes (per-row indication is silent by design).
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(sectionDot(wrapper)).toBe(false)

		H.taskCreated.emit(balanceTask("t1", 1))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(true)

		H.taskUpdated.emit(balanceTask("t1", 1, 123))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(false)
	})

	test("a completed refresh can't strand the dot across an A→B→A scope round-trip (stale-snapshot regression)", async () => {
		// The mount-time task snapshot must be MAINTAINED: fetchTokenBalances re-derives isUpdating
		// from it on every scope change, so a finished task lingering in the snapshot would
		// resurrect isUpdating and strand the section dot ON.
		H.getTasks.mockResolvedValue([balanceTask("t1", 1)])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(sectionDot(wrapper)).toBe(true) // in flight at mount

		H.taskUpdated.emit(balanceTask("t1", 1, 123))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(false)

		H.getTasks.mockResolvedValue([])
		H.store.current.network = { id: "net-2", chainId: 2 }
		await flushPromises()
		H.store.current.network = { id: "net-1", chainId: 1 }
		await flushPromises()
		expect(sectionDot(wrapper)).toBe(false) // NOT resurrected by the round-trip refetch
	})

	test("two concurrent refreshes: the dot survives the first completion, clears on the last", async () => {
		H.getTokenBalances.mockResolvedValue([balanceRow(), { ...balanceRow("0xtokenB"), id: 2 }])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()

		H.taskCreated.emit(balanceTask("t1", 1))
		H.taskCreated.emit(balanceTask("t2", 2))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(true)

		H.taskUpdated.emit(balanceTask("t1", 1, 123))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(true) // t2 still running — the batch contract

		H.taskUpdated.emit(balanceTask("t2", 2, 124))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(false)
	})

	test("a deleted older refresh leaves the row lit while a newer one runs; the newer one's finish puts it out", async () => {
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		H.taskCreated.emit(balanceTask("old", 1))
		H.taskUpdated.emit(balanceTask("old", 1, 100))
		H.taskCreated.emit(balanceTask("new", 1))

		// The task service expires a retained finished task while another reader lists them.
		H.taskDeleted.emit(balanceTask("old", 1, 100))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(true)
		expect(cardRow(wrapper).isUpdating).toBe(true)

		H.taskUpdated.emit(balanceTask("new", 1, 200))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(false)
	})

	test("an older refresh finishing after a newer one started leaves the row lit; the last finish puts it out", async () => {
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		H.taskCreated.emit(balanceTask("old", 1))
		H.taskCreated.emit(balanceTask("new", 1))

		H.taskUpdated.emit(balanceTask("old", 1, 100))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(true)

		H.taskUpdated.emit(balanceTask("new", 1, 200))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(false)
	})

	test("a balance update during a refresh keeps the row lit; the refresh's finish puts it out", async () => {
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		H.taskCreated.emit(balanceTask("t1", 1))

		// A token's metadata change re-sends its row while the running refresh absorbs the new one.
		H.balanceUpdated.emit({ ...balanceRow(), publicBalance: "2" })
		await nextTick()
		expect(sectionDot(wrapper)).toBe(true)
		expect(cardRow(wrapper)).toMatchObject({ publicBalance: "2", isUpdating: true })

		H.taskUpdated.emit(balanceTask("t1", 1, 100))
		await nextTick()
		expect(sectionDot(wrapper)).toBe(false)
	})

	test("a reconnect resnapshot clears a completion missed while disconnected", async () => {
		H.getTasks.mockResolvedValue([balanceTask("t1", 1)])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(sectionDot(wrapper)).toBe(true)

		// The completion event was dropped (SW restart); the reconnect resnapshot is the repair path.
		H.getTasks.mockResolvedValue([])
		H.taskConnected.emit()
		await flushPromises()
		expect(sectionDot(wrapper)).toBe(false)
	})
})

describe("TokensView — Home order and cap", () => {
	// Test USDC is price-mapped on the testnet; with a `usd-coin` quote seeded it is the one priced row.
	const TEST_USDC = TEST_TOKENS.USDC
	const CHAIN = CHAIN_IDS.TESTNET

	beforeEach(() => {
		resetHarness()
		H.store.current.network = { id: "net-main", chainId: CHAIN }
	})

	test("a priced token ranks first; unpriced held tokens follow by name; an empty row is last", async () => {
		H.quotes.current = { "usd-coin": { coingeckoId: "usd-coin", usd: 1, fetchedAt: Date.now(), providerUpdatedAt: null } }
		H.getTokenBalances.mockResolvedValue([
			namedRow(3, "ZED", { chainId: CHAIN }),
			namedRow(1, "PRICED", { contract: TEST_USDC, chainId: CHAIN }),
			namedRow(4, "EMPTY", { chainId: CHAIN, publicBalance: "0" }),
			namedRow(2, "ALPHA", { chainId: CHAIN }),
		])
		// The count lives inside the design package's SectionLabel; let it render.
		const wrapper = mount(TokensView, { shallow: true, global: { stubs: { SectionLabel: false } } })
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual(["PRICED", "ALPHA", "ZED"])
		expect(wrapper.find('[data-testid="tokens-count"]').text()).toBe("4")
	})

	test("Home shows at most three rows and a View-all link to Holdings with the overflow", async () => {
		H.getTokenBalances.mockResolvedValue([1, 2, 3, 4, 5].map((i) => namedRow(i, `T${i}`, { chainId: CHAIN })))
		const router = createRouter({
			history: createMemoryHistory(),
			routes: [{ path: "/:pathMatch(.*)*", component: { template: "<div />" } }],
		})
		const wrapper = mount(TokensView, { shallow: true, global: { plugins: [router], stubs: { RouterLink: false } } })
		await flushPromises()

		expect(cardSymbols(wrapper)).toHaveLength(3)
		const link = wrapper.find('[data-testid="tokens-view-all"]')
		expect(link.element.tagName).toBe("A")
		expect(link.attributes("href")).toBe("/popup/holdings")
		expect(link.text()).toBe("View all")
	})

	test("three or fewer tokens: every row shows and there is no View-all link", async () => {
		H.getTokenBalances.mockResolvedValue([namedRow(1, "A", { chainId: CHAIN }), namedRow(2, "B", { chainId: CHAIN })])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()

		expect(cardSymbols(wrapper)).toHaveLength(2)
		expect(wrapper.find('[data-testid="tokens-view-all"]').exists()).toBe(false)
	})

	test("a token_import op stamped with ANOTHER profile's id for the active address is hidden; the active profile's shows", async () => {
		const op = (id: string, profileId: string) => ({
			id,
			kind: "token_import",
			profileId,
			accountAddress: H.store.current.account?.address,
			terminalAt: null,
			progress: { stage: "pending" },
		})
		H.getOperations.mockResolvedValue([op("mine", "p1"), op("theirs", "p2")])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		const rows = () => wrapper.findAllComponents({ name: "TokenImportRow" }).map((c) => (c.props("op") as { id: string }).id)
		expect(rows()).toEqual(["mine"])

		H.journalAdded.emit(op("late-theirs", "p2"))
		H.journalAdded.emit(op("late-mine", "p1"))
		await nextTick()
		expect(rows()).toEqual(["mine", "late-mine"])
	})

	test("with no active profile a token_import op stamped with one is hidden; it shows once that profile is active", async () => {
		H.store.current.profile = null
		H.getOperations.mockResolvedValue([
			{
				id: "mine",
				kind: "token_import",
				profileId: "p1",
				accountAddress: H.store.current.account?.address,
				terminalAt: null,
				progress: { stage: "pending" },
			},
		])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		const rows = () => wrapper.findAllComponents({ name: "TokenImportRow" }).map((c) => (c.props("op") as { id: string }).id)
		expect(rows()).toEqual([])

		H.store.current.profile = { id: "p1" }
		await flushPromises()
		expect(rows()).toEqual(["mine"])
	})

	test("a token_import op from ANOTHER network never shows, not even in a default's slot", async () => {
		const op = (id: string, networkId: string) => ({
			id,
			kind: "token_import",
			profileId: "p1",
			networkId,
			accountAddress: H.store.current.account?.address,
			contractAddress: TEST_USDC.toLowerCase(),
			terminalAt: null,
			progress: { stage: "pending" },
		})
		H.getTokenBalances.mockResolvedValue([])
		H.getOperations.mockResolvedValue([op("there", "net-other")])
		const entry = { chainId: CHAIN, contract: TEST_USDC, symbol: "USDC", displayName: "Test USDC", status: "seeding" }
		const wrapper = mount(TokensView, { shallow: true, props: { seedEntries: [entry], seedReady: true } })
		await flushPromises()
		expect(wrapper.findAllComponents({ name: "TokenImportRow" })).toHaveLength(0)
		expect(wrapper.findAllComponents(TokenSeedRow)).toHaveLength(1)

		H.journalAdded.emit(op("here", "net-main"))
		await nextTick()
		expect(wrapper.findAllComponents({ name: "TokenImportRow" }).map((c) => (c.props("op") as { id: string }).id)).toEqual(["here"])
		expect(wrapper.findAllComponents(TokenSeedRow)).toHaveLength(0)
	})

	test("a same-address row from ANOTHER chain is not rendered (fetch and live add)", async () => {
		H.getTokenBalances.mockResolvedValue([namedRow(1, "A", { chainId: CHAIN }), namedRow(2, "FOREIGN", { chainId: 1 })])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual(["A"])

		H.balanceAdded.emit(namedRow(3, "LATE", { chainId: 1 }))
		await nextTick()
		expect(cardSymbols(wrapper)).toEqual(["A"])
	})

	test("a scope change clears the previous rows before the new fetch resolves; a rejected fetch leaves none", async () => {
		H.getTokenBalances.mockResolvedValue([namedRow(1, "OLD", { chainId: CHAIN })])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual(["OLD"])

		// The task snapshot is awaited before the balances: rows must already be gone while it hangs.
		const tasksPending = deferred<unknown[]>()
		H.getTasks.mockReturnValue(tasksPending.promise)
		const pending = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValue(pending.promise)
		H.store.current.network = { id: "net-other", chainId: CHAIN + 1 }
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual([])

		tasksPending.resolve([])
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual([])
		pending.resolve([namedRow(2, "NEW", { chainId: CHAIN + 1 })])
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual(["NEW"])

		// A task snapshot that rejects does not block the balances.
		H.getTasks.mockRejectedValueOnce(new Error("port closed"))
		H.getTokenBalances.mockResolvedValue([namedRow(3, "AFTER", { chainId: CHAIN + 2 })])
		H.store.current.network = { id: "net-third", chainId: CHAIN + 2 }
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual(["AFTER"])

		H.getTokenBalances.mockRejectedValue(new Error("port closed"))
		H.store.current.network = { id: "net-main", chainId: CHAIN }
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual([])
		// The rejection armed the timed retry; unmounting cancels it before it can reach another test.
		wrapper.unmount()
	})

	test("an unmount during the scope watcher's task snapshot stops the balance fetch that would reconnect", async () => {
		H.getTokenBalances.mockResolvedValue([namedRow(1, "OLD", { chainId: CHAIN })])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		const fetchesBefore = H.getTokenBalances.mock.calls.length

		const tasksPending = deferred<unknown[]>()
		H.getTasks.mockReturnValue(tasksPending.promise)
		H.store.current.network = { id: "net-other", chainId: CHAIN + 1 }
		await flushPromises()
		wrapper.unmount()
		tasksPending.resolve([])
		await flushPromises()
		expect(H.getTokenBalances.mock.calls.length).toBe(fetchesBefore)
	})

	test("an unmount during the MOUNT's own awaits stops the balance fetch too", async () => {
		const tasksPending = deferred<unknown[]>()
		H.getTasks.mockReturnValue(tasksPending.promise)
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		wrapper.unmount()
		tasksPending.resolve([])
		await flushPromises()
		expect(H.getTokenBalances).not.toHaveBeenCalled()
		expect(H.getOperations).not.toHaveBeenCalled()
	})

	test("a profile-only switch (same address, same network) is a new scope: the other profile's rows go at once", async () => {
		H.getTokenBalances.mockResolvedValue([namedRow(1, "MINE", { chainId: CHAIN })])
		const wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual(["MINE"])

		const pending = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValue(pending.promise)
		H.store.current.profile = { ...H.store.current.profile, id: "p-other" } as never
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual([])
		pending.resolve([])
		await flushPromises()
		wrapper.unmount()
	})

	test("hostile rows reach the REAL card without throwing: a dash for the malformed ones, the good row intact", async () => {
		H.getTokenBalances.mockResolvedValue([
			namedRow(1, "GOOD", { chainId: CHAIN }),
			namedRow(2, "FRACTION", { chainId: CHAIN, publicBalance: "1.5" }),
			{
				...namedRow(3, "DECIMALS", { chainId: CHAIN }),
				token: { ...namedRow(3, "DECIMALS").token, chainId: CHAIN, decimals: 500 },
			},
		])
		// The card renders its row inside RouterLink's `custom` slot, which a shallow stub leaves empty.
		const RouterLink = { template: '<slot :href="to" :navigate="() => {}" />', props: { to: [String, Object], custom: Boolean } }
		const wrapper = mount(TokensView, { shallow: true, global: { stubs: { TokenCard: false, RouterLink } } })
		await flushPromises()

		const cards = wrapper.findAll('[data-testid="tokens-card"]')
		expect(cards).toHaveLength(3)
		expect(cards.map((c) => c.find('[data-testid="token-symbol"]').attributes("data-symbol"))).toEqual(["GOOD", "DECIMALS", "FRACTION"])
		expect(cards.filter((c) => c.find("[data-malformed]").exists())).toHaveLength(2)
	})
})

describe("TokensView — loading, placeholders and the empty state", () => {
	const SEED_CONTRACT = "0xSeedAAAA"
	const seedEntry = (status = "pending", contract = SEED_CONTRACT) => ({
		chainId: 1,
		contract,
		symbol: "cUSDC",
		displayName: "Clean USDC",
		status,
	})
	const emptyState = (w: ReturnType<typeof mount>) => w.find('[data-testid="tokens-empty-import-link"]').exists()
	const ghostRows = (w: ReturnType<typeof mount>) => w.findAll('[data-testid="tokens-skeleton-row"]').length
	/** What the e2e suites wait on before measuring anything below the list. */
	const settled = (w: ReturnType<typeof mount>) => w.find('[data-testid="tokens-list"]').attributes("data-settled")
	const seedRows = (w: ReturnType<typeof mount>) =>
		w.findAllComponents(TokenSeedRow).map((c) => (c.props("entry") as { contract: string }).contract)
	let wrapper: ReturnType<typeof mount>

	beforeEach(() => {
		resetHarness()
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
	})
	afterEach(() => {
		wrapper?.unmount()
		vi.useRealTimers()
	})

	test("a SEEDED default with no balance row yet still stands in the list — no empty state — until its row lands", async () => {
		H.getTokenBalances.mockResolvedValue([])
		wrapper = mount(TokensView, { shallow: true, props: { seedEntries: [seedEntry("seeded")], seedReady: true } })
		await flushPromises()
		expect(seedRows(wrapper)).toEqual([SEED_CONTRACT])
		expect(emptyState(wrapper)).toBe(false)
		// However long the row takes — or if it never comes — the list does not turn into "no tokens".
		await vi.advanceTimersByTimeAsync(600_000)
		expect(seedRows(wrapper)).toEqual([SEED_CONTRACT])
		expect(emptyState(wrapper)).toBe(false)

		H.balanceAdded.emit(namedRow(1, "cUSDC", { chainId: 1, contract: SEED_CONTRACT.toLowerCase() }))
		await flushPromises()
		expect(seedRows(wrapper)).toEqual([])
		expect(cardSymbols(wrapper)).toEqual(["cUSDC"])
	})

	test("the empty state needs BOTH snapshots loaded — whichever lands first, it waits for the other", async () => {
		H.getTokenBalances.mockResolvedValue([])
		wrapper = mount(TokensView, { shallow: true, props: { seedEntries: [], seedReady: false } })
		await flushPromises()
		expect(emptyState(wrapper)).toBe(false)
		expect(settled(wrapper)).toBe("false")
		await wrapper.setProps({ seedReady: true })
		expect(emptyState(wrapper)).toBe(true)
		expect(settled(wrapper)).toBe("true")

		// The other order: seed status first, balances still in flight.
		const pending = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValue(pending.promise)
		const second = mount(TokensView, { shallow: true, props: { seedEntries: [], seedReady: true } })
		await flushPromises()
		expect(emptyState(second)).toBe(false)
		expect(settled(second)).toBe("false")
		pending.resolve([])
		await flushPromises()
		expect(emptyState(second)).toBe(true)
		expect(settled(second)).toBe("true")
		second.unmount()
	})

	test("rows shown before the seed status loads leave the list unsettled: more rows are still to come", async () => {
		H.getTokenBalances.mockResolvedValue([balanceRow()])
		wrapper = mount(TokensView, { shallow: true, props: { seedEntries: [], seedReady: false } })
		await flushPromises()
		expect(wrapper.findAllComponents(TokenCard)).toHaveLength(1)
		expect(settled(wrapper)).toBe("false")
		await wrapper.setProps({ seedEntries: [seedEntry("failed")], seedReady: true })
		expect(seedRows(wrapper)).toEqual([SEED_CONTRACT])
		expect(settled(wrapper)).toBe("true")
	})

	/** Four defaults: USDT, last by name, in status `usdt`, the other three seeded. A landed row holds nothing. */
	const fourDefaults = (usdt: string) =>
		["USDC", "USDT", "EURC", "GBPC"].map((s) => ({
			...seedEntry(s === "USDT" ? usdt : "seeded", `0xSeed${s}`),
			symbol: s,
			displayName: `Test ${s}`,
		}))
	const landed = (symbol: string, id: number) => {
		const row = namedRow(id, symbol, { contract: `0xseed${symbol.toLowerCase()}`, publicBalance: "0" })
		return { ...row, token: { ...row.token, name: `Test ${symbol}` } }
	}
	const threeLanded = () => ["USDC", "EURC", "GBPC"].map((s, i) => landed(s, i + 1))
	const viewAll = (w: ReturnType<typeof mount>) => w.find('[data-testid="tokens-view-all"]').exists()

	test("a default past the cap keeps the list unsettled; stopped or retried it shows, landed it goes", async () => {
		H.getTokenBalances.mockResolvedValue(threeLanded())
		wrapper = mount(TokensView, { shallow: true, props: { seedEntries: fourDefaults("pending"), seedReady: true } })
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual(["EURC", "GBPC", "USDC"])
		expect([seedRows(wrapper), viewAll(wrapper), settled(wrapper)]).toEqual([[], true, "false"])

		await wrapper.setProps({ seedEntries: fourDefaults("failed") })
		expect([seedRows(wrapper), viewAll(wrapper), settled(wrapper)]).toEqual([["0xSeedUSDT"], false, "true"])

		wrapper.findComponent(TokenSeedRow).vm.$emit("retry")
		await wrapper.setProps({ seedEntries: fourDefaults("seeding") })
		expect([seedRows(wrapper), viewAll(wrapper), settled(wrapper)]).toEqual([["0xSeedUSDT"], false, "false"])

		H.balanceAdded.emit(landed("USDT", 4))
		await wrapper.setProps({ seedEntries: fourDefaults("seeded") })
		expect(cardSymbols(wrapper)).toEqual(["EURC", "GBPC", "USDC"])
		expect([seedRows(wrapper), viewAll(wrapper), settled(wrapper)]).toEqual([[], true, "true"])
	})

	test("a retry is forgotten on a profile switch: the next profile's default past the cap stays hidden", async () => {
		H.getTokenBalances.mockResolvedValue(threeLanded())
		wrapper = mount(TokensView, { shallow: true, props: { seedEntries: fourDefaults("failed"), seedReady: true } })
		await flushPromises()
		wrapper.findComponent(TokenSeedRow).vm.$emit("retry")
		await wrapper.setProps({ seedEntries: fourDefaults("seeding") })
		expect(seedRows(wrapper)).toEqual(["0xSeedUSDT"])

		H.store.current.profile = { ...H.store.current.profile, id: "p-other" } as never
		await flushPromises()
		expect([cardSymbols(wrapper), seedRows(wrapper), viewAll(wrapper)]).toEqual([["EURC", "GBPC", "USDC"], [], true])
	})

	test("anonymous rows appear only after 300 ms of a blank wait, and leave when anything real shows", async () => {
		const pending = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValue(pending.promise)
		wrapper = mount(TokensView, { shallow: true, props: { seedEntries: [], seedReady: false } })
		await flushPromises()
		expect(ghostRows(wrapper)).toBe(0)
		await vi.advanceTimersByTimeAsync(299)
		expect(ghostRows(wrapper)).toBe(0)
		await vi.advanceTimersByTimeAsync(1)
		expect(ghostRows(wrapper)).toBe(2)
		expect(emptyState(wrapper)).toBe(false)

		await wrapper.setProps({ seedEntries: [seedEntry()], seedReady: true })
		expect(ghostRows(wrapper)).toBe(0)
		expect(seedRows(wrapper)).toEqual([SEED_CONTRACT])
	})

	test("an anonymous row leads with a 32 px round skeleton where a row's mark stands", async () => {
		H.getTokenBalances.mockReturnValue(deferred<unknown[]>().promise)
		wrapper = mount(TokensView, { shallow: true, props: { seedEntries: [], seedReady: false } })
		await vi.advanceTimersByTimeAsync(300)
		const MARK = (TokensView as unknown as { __cssModules: { $style: Record<string, string> } }).__cssModules.$style.mark_skeleton
		for (const row of wrapper.findAll('[data-testid="tokens-skeleton-row"]')) {
			const first = row.find("skeleton-stub")
			expect([first.attributes("width"), first.attributes("height"), first.classes()]).toEqual(["32", "32", [MARK]])
		}
		expect(ghostRows(wrapper)).toBe(2)
		const source = parseSource("apps/extension/src/popup/components/modules/general/TokensView.vue")
		expect(declarationsOf(source, ".mark_skeleton")).toEqual({ "border-radius": "50%" })
	})

	test("a default's placeholder draws the list's picture for its chain and contract; one of the same symbol on another contract none", async () => {
		H.getTokenBalances.mockResolvedValue([])
		H.icons.current = { [listKeyOf(1, SEED_CONTRACT)]: TEST_ICONS.USDC }
		try {
			wrapper = mount(TokensView, {
				shallow: true,
				props: { seedEntries: [seedEntry("seeding"), seedEntry("pending", "0xSeedBBBB")], seedReady: true },
			})
			await flushPromises()
			const icons = wrapper
				.findAllComponents(TokenSeedRow)
				.map((c) => [(c.props("entry") as { contract: string }).contract, c.props("icon")])
			expect(icons).toEqual([
				[SEED_CONTRACT, TEST_ICONS.USDC],
				["0xSeedBBBB", undefined],
			])
		} finally {
			H.icons.current = {}
		}
	})

	test("an import row draws the list's picture for a contract the list names on its record's network; an unlisted or unstamped one none", async () => {
		const LISTED = "0xListedCCCC"
		const importOp = (id: string, contractAddress: string, stamp: { networkId?: string } = { networkId: "net-1" }) => ({
			id,
			kind: "token_import",
			profileId: H.store.current.profile?.id,
			accountAddress: H.store.current.account?.address,
			...stamp,
			contractAddress,
			terminalAt: null,
			progress: { stage: "pending" },
		})
		H.getTokenBalances.mockResolvedValue([])
		H.getOperations.mockResolvedValue([
			importOp("op-default", SEED_CONTRACT.toLowerCase()),
			importOp("op-listed", LISTED),
			importOp("op-unlisted", "0xNotListed"),
			importOp("op-unstamped", LISTED, {}),
		])
		H.icons.current = { [listKeyOf(1, SEED_CONTRACT)]: TEST_ICONS.USDC, [listKeyOf(1, LISTED)]: TEST_ICONS.GBPC }
		try {
			wrapper = mount(TokensView, { shallow: true, props: { seedEntries: [seedEntry("seeding")], seedReady: true } })
			await flushPromises()
			const icons = wrapper
				.findAllComponents({ name: "TokenImportRow" })
				.map((c) => [(c.props("op") as { id: string }).id, c.props("icon")])
			expect(icons).toEqual([
				["op-listed", TEST_ICONS.GBPC],
				["op-unlisted", undefined],
				["op-unstamped", undefined],
				["op-default", TEST_ICONS.USDC],
			])
		} finally {
			H.icons.current = {}
		}
	})

	test("a rejected balances fetch is never an empty list: rows keep waiting, the timed retry recovers", async () => {
		H.getTokenBalances.mockRejectedValueOnce(new Error("port closed")).mockResolvedValue([balanceRow()])
		wrapper = mount(TokensView, { shallow: true, props: { seedEntries: [], seedReady: true } })
		await flushPromises()
		await vi.advanceTimersByTimeAsync(300)
		expect(emptyState(wrapper)).toBe(false)
		expect(ghostRows(wrapper)).toBe(2)

		await vi.advanceTimersByTimeAsync(2_000)
		expect(cardSymbols(wrapper)).toEqual(["TKA"])
		expect(ghostRows(wrapper)).toBe(0)
	})

	test("a reconnect recovers a rejected fetch, and keeps the rows already shown while it refetches", async () => {
		H.getTokenBalances.mockRejectedValue(new Error("port closed"))
		wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		H.balanceConnected.emit() // the mount's own connect
		H.getTokenBalances.mockResolvedValue([balanceRow()])
		H.balanceConnected.emit()
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual(["TKA"])

		const pending = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValue(pending.promise)
		H.balanceConnected.emit()
		await flushPromises()
		expect(cardSymbols(wrapper)).toEqual(["TKA"])
		expect(emptyState(wrapper)).toBe(false)
	})

	test("an event landing during an in-flight snapshot makes it refetch instead of overwriting the event", async () => {
		const stale = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(stale.promise).mockResolvedValue([balanceRow(), { ...balanceRow("0xtokenB"), id: 2 }])
		wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		H.balanceAdded.emit({ ...balanceRow("0xtokenB"), id: 2 })
		stale.resolve([balanceRow()]) // answered BEFORE the add: applying it would drop the new row
		await flushPromises()
		expect(wrapper.findAllComponents(TokenCard)).toHaveLength(2)
		expect(H.getTokenBalances).toHaveBeenCalledTimes(2)
	})

	test("a placeholder yields to its real row and to its import row — matched by contract, any case", async () => {
		H.getTokenBalances.mockResolvedValue([])
		wrapper = mount(TokensView, {
			shallow: true,
			props: { seedEntries: [seedEntry("seeding"), seedEntry("pending", "0xSeedBBBB")], seedReady: true },
			global: { stubs: { SectionLabel: false } },
		})
		await flushPromises()
		expect(seedRows(wrapper)).toEqual([SEED_CONTRACT, "0xSeedBBBB"])
		expect(wrapper.find('[data-testid="tokens-count"]').text()).toBe("2")

		H.journalAdded.emit({
			id: "op-seed",
			kind: "token_import",
			profileId: "p1",
			accountAddress: H.store.current.account?.address,
			contractAddress: "0xseedbbbb",
			terminalAt: null,
			progress: { stage: "pending" },
		})
		H.balanceAdded.emit(balanceRow(SEED_CONTRACT.toLowerCase()))
		await nextTick()
		expect(seedRows(wrapper)).toEqual([])
		// Each default keeps its one slot from placeholder to import row to token row.
		expect(wrapper.findAllComponents({ name: "TokenImportRow" }).map((c) => (c.props("op") as { id: string }).id)).toEqual(["op-seed"])
		expect(wrapper.find('[data-testid="tokens-count"]').text()).toBe("2")
	})

	test("four defaults on their way fill Home's three slots and link the fourth, as their rows will", async () => {
		H.getTokenBalances.mockResolvedValue([])
		const entries = ["USDC", "USDT", "EURC", "GBPC"].map((symbol) => ({
			...seedEntry("seeding", `0xSeed${symbol}`),
			symbol,
			displayName: `Test ${symbol}`,
		}))
		wrapper = mount(TokensView, {
			shallow: true,
			props: { seedEntries: entries, seedReady: true },
			global: { stubs: { SectionLabel: false } },
		})
		await flushPromises()
		expect(wrapper.findAllComponents(TokenSeedRow).map((c) => (c.props("entry") as { symbol: string }).symbol)).toEqual([
			"EURC",
			"GBPC",
			"USDC",
		])
		expect(wrapper.find('[data-testid="tokens-view-all"]').exists()).toBe(true)
		expect(wrapper.find('[data-testid="tokens-count"]').text()).toBe("4")
	})

	test("another chain's seed entries are not shown; a retry bubbles up with its entry", async () => {
		H.getTokenBalances.mockResolvedValue([])
		const failed = seedEntry("failed")
		wrapper = mount(TokensView, {
			shallow: true,
			props: { seedEntries: [failed, { ...seedEntry("pending", "0xForeign"), chainId: 99 }], seedReady: true },
		})
		await flushPromises()
		expect(seedRows(wrapper)).toEqual([SEED_CONTRACT])

		wrapper.findComponent(TokenSeedRow).vm.$emit("retry")
		expect(wrapper.emitted("retry-seed")).toEqual([[failed]])
	})

	test("a scope change goes back to waiting: no empty state until the new scope's snapshot loads", async () => {
		H.getTokenBalances.mockResolvedValue([])
		wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(emptyState(wrapper)).toBe(true)

		const pending = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValue(pending.promise)
		H.store.current.network = { id: "net-2", chainId: 2 }
		await flushPromises()
		expect(emptyState(wrapper)).toBe(false)
		pending.resolve([])
		await flushPromises()
		expect(emptyState(wrapper)).toBe(true)
	})
})

describe("TokensView — the balance snapshot's fences", () => {
	const OTHER = "0xother"
	const emptyState = (w: ReturnType<typeof mount>) => w.find('[data-testid="tokens-empty-import-link"]').exists()
	const calls = () => H.getTokenBalances.mock.calls.length
	/** A refetch on demand: the first connect is the mount's own, so later ones refetch. */
	let connects = 0
	const reconnect = () => {
		if (connects++ === 0) H.balanceConnected.emit()
		H.balanceConnected.emit()
	}
	let wrapper: ReturnType<typeof mount> | undefined

	beforeEach(() => {
		resetHarness()
		// Views mounted by earlier cases are never unmounted and still hold handlers on these events.
		for (const ev of [H.balanceConnected, H.balanceAdded, H.balanceUpdated, H.balanceDeleted, H.taskConnected]) ev.clear()
		// The harness copies its defaults shallowly: own objects keep in-place edits inside this case.
		H.store.current.network = { id: "net-1", chainId: 1 }
		H.store.current.account = { address: "0xacct" }
		connects = 0
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
	})
	afterEach(() => {
		wrapper?.unmount()
		wrapper = undefined
		vi.useRealTimers()
	})
	async function mountView() {
		wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		return wrapper
	}

	test("account A's snapshot answered during B's task wait never renders under B", async () => {
		const aFetch = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(aFetch.promise)
		const w = await mountView()
		expect(H.getTokenBalances).toHaveBeenLastCalledWith(undefined, "0xacct")

		const bTasks = deferred<unknown[]>()
		H.getTasks.mockReturnValueOnce(bTasks.promise)
		H.store.current.account = { address: "0xB" }
		await flushPromises()
		aFetch.resolve([namedRow(1, "AONLY")])
		await flushPromises()
		expect(cardSymbols(w)).toEqual([])

		H.getTokenBalances.mockResolvedValueOnce([{ ...namedRow(2, "BONLY"), account: "0xB" }])
		bTasks.resolve([])
		await flushPromises()
		expect(H.getTokenBalances).toHaveBeenCalledTimes(2)
		expect(H.getTokenBalances).toHaveBeenLastCalledWith(undefined, "0xB")
		expect(cardSymbols(w)).toEqual(["BONLY"])
	})

	test("A's snapshot rejected during B's task wait arms no retry", async () => {
		const aFetch = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(aFetch.promise)
		await mountView()
		H.getTasks.mockReturnValueOnce(deferred<unknown[]>().promise)
		H.store.current.account = { address: "0xB" }
		await flushPromises()
		aFetch.reject(new Error("port closed"))
		await flushPromises()
		await vi.advanceTimersByTimeAsync(2_100)
		expect(calls()).toBe(1)
	})

	test("a retry armed in A fires during B's task wait and asks for B", async () => {
		H.getTokenBalances.mockRejectedValueOnce(new Error("port closed"))
		await mountView()
		H.getTasks.mockReturnValueOnce(deferred<unknown[]>().promise)
		H.store.current.account = { address: "0xB" }
		await flushPromises()
		expect(calls()).toBe(1)
		await vi.advanceTimersByTimeAsync(2_000)
		expect(calls()).toBe(2)
		expect(H.getTokenBalances).toHaveBeenLastCalledWith(undefined, "0xB")
	})

	test("an older run in the same scope answering last never overwrites the newer one", async () => {
		const run1 = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(run1.promise)
		const w = await mountView()
		H.store.current.account = { address: "0xB" }
		await flushPromises()
		const run2 = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(run2.promise)
		H.store.current.account = { address: "0xacct" }
		await flushPromises()
		run2.resolve([namedRow(2, "NEW")])
		await flushPromises()
		run1.resolve([namedRow(1, "OLD")])
		await flushPromises()
		expect(cardSymbols(w)).toEqual(["NEW"])
	})

	test("with no account there is no request, and the list may say it is empty", async () => {
		H.store.current.account = null
		const w = await mountView()
		expect(H.getTokenBalances).not.toHaveBeenCalled()
		expect(emptyState(w)).toBe(true)
	})

	test("a rejected snapshot is retried once, and the retry's own rejection arms none", async () => {
		H.getTokenBalances.mockRejectedValue(new Error("port closed"))
		await mountView()
		expect(calls()).toBe(1)
		await vi.advanceTimersByTimeAsync(2_000)
		expect(calls()).toBe(2)
		await vi.advanceTimersByTimeAsync(4_100)
		expect(calls()).toBe(2)
	})

	test("a run started before the timed retry cancels it", async () => {
		H.getTokenBalances.mockRejectedValueOnce(new Error("port closed"))
		await mountView()
		await vi.advanceTimersByTimeAsync(1_000)
		reconnect()
		await flushPromises()
		expect(calls()).toBe(2)
		await vi.advanceTimersByTimeAsync(1_100)
		expect(calls()).toBe(2)
	})

	test("only an in-scope update marks a run in flight stale, displayed or not", async () => {
		await mountView()
		const quiet = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(quiet.promise)
		reconnect()
		H.balanceUpdated.emit(namedRow(50, "FOREIGN_CHAIN", { chainId: 2 }))
		H.balanceUpdated.emit({ ...namedRow(51, "FOREIGN_ACCOUNT"), account: OTHER })
		quiet.resolve([balanceRow()])
		await flushPromises()
		expect(calls()).toBe(2)

		const shown = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(shown.promise)
		reconnect()
		H.balanceUpdated.emit(balanceRow())
		shown.resolve([balanceRow()])
		await flushPromises()
		expect(calls()).toBe(4)

		const unseen = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(unseen.promise)
		reconnect()
		H.balanceUpdated.emit(namedRow(99, "UNSEEN"))
		unseen.resolve([balanceRow()])
		await flushPromises()
		expect(calls()).toBe(6)
	})

	test("an update for a shown id replaces the row whatever account it now carries", async () => {
		const w = await mountView()
		H.balanceUpdated.emit({ ...balanceRow(), account: OTHER, token: { ...balanceRow().token, symbol: "MOVED" } })
		await nextTick()
		expect(cardSymbols(w)).toEqual(["MOVED"])
	})

	test("an account replaced by an equal-address object (a rename) clears the rows and refetches", async () => {
		const w = await mountView()
		const pending = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(pending.promise)
		H.store.current.account = { address: "0xacct", name: "renamed" }
		await flushPromises()
		expect(calls()).toBe(2)
		expect(cardSymbols(w)).toEqual([])
		pending.resolve([balanceRow()])
		await flushPromises()
	})

	test("an in-place chain id change is not a scope change; the run lands on the chain it started on", async () => {
		const w = await mountView()
		const pending = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(pending.promise)
		reconnect()
		;(H.store.current.network as { chainId: number }).chainId = 2
		await flushPromises()
		expect(calls()).toBe(2)
		expect(H.getTokenBalances).toHaveBeenLastCalledWith(undefined, "0xacct")
		pending.resolve([namedRow(1, "STARTCHAIN"), namedRow(2, "NEWCHAIN", { chainId: 2 })])
		await flushPromises()
		expect(cardSymbols(w)).toEqual(["STARTCHAIN"])
	})

	test("an in-place network id change is a scope change", async () => {
		await mountView()
		;(H.store.current.network as { id: string }).id = "net-renamed"
		await flushPromises()
		expect(calls()).toBe(2)
	})

	test("after unmount neither the armed retry nor a reconnect asks again", async () => {
		H.getTokenBalances.mockRejectedValueOnce(new Error("port closed"))
		const w = await mountView()
		w.unmount()
		wrapper = undefined
		await vi.advanceTimersByTimeAsync(2_100)
		H.balanceConnected.emit()
		H.balanceConnected.emit()
		await flushPromises()
		expect(calls()).toBe(1)
	})

	test("a live add on the active chain from another account is ignored", async () => {
		const w = await mountView()
		H.balanceAdded.emit({ ...namedRow(5, "OTHER"), account: OTHER })
		await nextTick()
		expect(cardSymbols(w)).toEqual(["TKA"])
	})

	test("an add for a row already shown still marks the run in flight stale", async () => {
		await mountView()
		const pending = deferred<unknown[]>()
		H.getTokenBalances.mockReturnValueOnce(pending.promise)
		reconnect()
		H.balanceAdded.emit(balanceRow())
		pending.resolve([balanceRow()])
		await flushPromises()
		expect(calls()).toBe(3)
	})

	test("a snapshot whose request already answered lands one microtask later, ahead of a later event", async () => {
		await mountView()
		H.getTokenBalances.mockReturnValueOnce(Promise.resolve([balanceRow()]))
		reconnect()
		await Promise.resolve()
		H.balanceUpdated.emit(balanceRow())
		await flushPromises()
		expect(calls()).toBe(2)
	})

	test("the scope check reads the network only once the account matches", async () => {
		await mountView()
		let runs = 0
		const foreign = effect(() => {
			runs++
			H.balanceUpdated.emit({ ...namedRow(77, "X"), account: OTHER })
		})
		;(H.store.current.network as { chainId: number }).chainId = 9
		H.store.current.network = { id: "net-1", chainId: 9 }
		expect(runs).toBe(1)
		stop(foreign)

		let ownRuns = 0
		const own = effect(() => {
			ownRuns++
			H.balanceUpdated.emit(namedRow(78, "Y"))
		})
		;(H.store.current.network as { chainId: number }).chainId = 10
		expect(ownRuns).toBe(2)
		stop(own)
	})
})

describe("TokensView — the token-import rows' events and reads", () => {
	let wrapper: ReturnType<typeof mount> | undefined
	beforeEach(() => {
		resetHarness()
		// Views mounted by earlier cases are never unmounted and still hold handlers on these events.
		for (const ev of [H.journalAdded, H.journalUpdated, H.journalDeleted, H.journalConnected]) ev.clear()
	})
	afterEach(() => {
		wrapper?.unmount()
		wrapper = undefined
	})

	const imp = (id: string, over: Record<string, unknown> = {}) => ({
		id,
		kind: "token_import",
		profileId: "p1",
		accountAddress: H.store.current.account?.address,
		contractAddress: `0x${id}`,
		terminalAt: null,
		progress: { stage: "pending" },
		...over,
	})
	const importRows = () =>
		(wrapper as ReturnType<typeof mount>)
			.findAllComponents({ name: "TokenImportRow" })
			.map((c) => c.props("op") as { id: string; progress: { stage: string } })

	test("an update keeps a listed import where it is, an unseen one goes last, and a delete removes it", async () => {
		H.getOperations.mockResolvedValue([imp("a"), imp("b")])
		wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		H.journalUpdated.emit(imp("b", { progress: { stage: "simulating" } }))
		H.journalUpdated.emit(imp("c"))
		await nextTick()
		expect(importRows().map((op) => [op.id, op.progress.stage])).toEqual([
			["a", "pending"],
			["b", "simulating"],
			["c", "pending"],
		])

		H.journalDeleted.emit(imp("a"))
		H.journalUpdated.emit(imp("b", { kind: "transfer" }))
		await nextTick()
		expect(importRows().map((op) => op.id)).toEqual(["b", "c"])
	})

	test("an add for a listed import replaces it where it is, and its end reaches the one row", async () => {
		// A read can answer with a record whose add the worker has not delivered yet.
		H.getOperations.mockResolvedValue([imp("a"), imp("b")])
		wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		H.journalAdded.emit(imp("a", { progress: { stage: "simulating" } }))
		await nextTick()
		expect(importRows().map((op) => [op.id, op.progress.stage])).toEqual([
			["a", "simulating"],
			["b", "pending"],
		])

		H.journalUpdated.emit(imp("a", { terminalAt: 2, progress: { stage: "succeeded" } }))
		await nextTick()
		expect(importRows().map((op) => op.id)).toEqual(["b"])
	})

	test("a reconnect's read supersedes the mount's, and a refused one is read again after 2 s", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
		try {
			const mountRead = deferred<unknown[]>()
			const reconnectRead = deferred<unknown[]>()
			H.getOperations.mockReturnValueOnce(mountRead.promise).mockReturnValueOnce(reconnectRead.promise)
			wrapper = mount(TokensView, { shallow: true })
			await flushPromises()
			H.journalConnected.emit()
			mountRead.resolve([imp("a")])
			await flushPromises()
			expect(importRows()).toEqual([])

			reconnectRead.reject(new Error("port closed"))
			await flushPromises()
			expect(importRows()).toEqual([])

			H.getOperations.mockResolvedValueOnce([imp("a"), imp("b")])
			await vi.advanceTimersByTimeAsync(2_000)
			expect(importRows().map((op) => op.id)).toEqual(["a", "b"])
		} finally {
			vi.useRealTimers()
		}
	})
})

describe("TokensView — the person's adds waiting on their contract", () => {
	let wrapper: ReturnType<typeof mount> | undefined
	beforeEach(() => {
		resetHarness()
		for (const ev of [H.journalAdded, H.journalUpdated, H.journalDeleted, H.journalConnected, H.listedStatesChanged]) ev.clear()
		H.getListedClassStates.mockReset().mockResolvedValue({})
		H.removeParkedAdd.mockClear()
		H.retryListedDownload.mockClear()
	})
	afterEach(() => {
		wrapper?.unmount()
		wrapper = undefined
	})

	const CLASS = `0x${"c1".repeat(32)}`
	const parkedOp = (over: Record<string, unknown> = {}) => ({
		id: "parked-1",
		kind: "token_import",
		origin: "popup",
		profileId: "p1",
		accountAddress: H.store.current.account?.address,
		contractAddress: `0x${"ab".repeat(32)}`,
		createdAt: 1,
		terminalAt: null,
		progress: { stage: "awaiting_contract", classId: CLASS },
		...over,
	})
	const pendingRows = () => (wrapper as ReturnType<typeof mount>).findAllComponents({ name: "PendingAddRow" })

	test("shows above the list, outside the count, never as an import row, and follows its file's state", async () => {
		H.getOperations.mockResolvedValue([parkedOp()])
		H.getListedClassStates.mockResolvedValue({ [CLASS]: "pending" })
		wrapper = mount(TokensView, { shallow: true, global: { stubs: { SectionLabel: false } } })
		await flushPromises()

		expect(pendingRows().map((row) => row.props("state"))).toEqual(["waiting"])
		expect(wrapper.findAllComponents({ name: "TokenImportRow" })).toHaveLength(0)
		expect(wrapper.get('[data-testid="tokens-count"]').text()).toBe("1")
		expect(H.getListedClassStates).toHaveBeenLastCalledWith([CLASS])

		H.getListedClassStates.mockResolvedValue({ [CLASS]: "failed" })
		H.listedStatesChanged.emit(1)
		await flushPromises()
		expect(pendingRows().map((row) => row.props("state"))).toEqual(["failed"])

		pendingRows()[0].vm.$emit("retry")
		pendingRows()[0].vm.$emit("remove")
		await flushPromises()
		expect(H.retryListedDownload).toHaveBeenCalledWith(CLASS)
		expect(H.removeParkedAdd).toHaveBeenCalledWith("parked-1")
	})

	test("another profile's parked add shows once that profile becomes the active one", async () => {
		H.getOperations.mockResolvedValue([])
		wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(pendingRows()).toHaveLength(0)
		H.getOperations.mockResolvedValue([parkedOp({ profileId: "p2" })])
		H.store.current.profile = { id: "p2" }
		await flushPromises()
		expect(pendingRows()).toHaveLength(1)
	})

	test("an add its file refused stays a pending row past the failed rows' retention, never an import row", async () => {
		H.getOperations.mockResolvedValue([
			parkedOp({
				progress: { stage: "failed", from: "simulating" },
				terminalAt: 1,
				error: { kind: "contract_unrunnable", message: "x", normalizedRaw: null },
			}),
		])
		wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(pendingRows().map((row) => row.props("state"))).toEqual(["newer"])
		expect(wrapper.findAllComponents({ name: "TokenImportRow" })).toHaveLength(0)
	})

	test("a claimed add leaves the pending row for its import row", async () => {
		H.getOperations.mockResolvedValue([parkedOp()])
		wrapper = mount(TokensView, { shallow: true })
		await flushPromises()
		expect(pendingRows()).toHaveLength(1)

		H.journalUpdated.emit(parkedOp({ progress: { stage: "simulating" } }))
		await nextTick()
		expect(pendingRows()).toHaveLength(0)
		expect(wrapper.findAllComponents({ name: "TokenImportRow" })).toHaveLength(1)
	})
})
