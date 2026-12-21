import { createTestingPinia } from "@pinia/testing"
import { Icon, Meter, RowAction, Toggle, Tooltip } from "@nulo/design"
import { flushPromises, mount } from "@vue/test-utils"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { isClientDisconnectRejection } from "@nulo/extension-messaging/errors"
import { consentFingerprint, type GrantedCapabilityRecord } from "@nulo/wallet-bridge"
import { installChromeStorage } from "../../../../../tests/helpers/chrome-storage-mock"
import DetailsTable from "@/components/composite/capabilities/DetailsTable.vue"
import PermissionRow from "@/components/composite/capabilities/PermissionRow.vue"
import { useAppStore } from "@/stores/app.store"
import { useCacheStore } from "@/stores/cache.store"
import { CHAIN_IDS } from "@/utils/chain-ids"
import { declarationsOf, parseSource } from "../../../../../scripts/type-roles/source-scan"
import ConnectedApp from "./[id].vue"

const mocks = vi.hoisted(() => ({
	openToast: vi.fn(),
	getDappSession: vi.fn(),
	getKnownContracts: vi.fn(),
	setAuthorizationsWithoutAsking: vi.fn(),
	getRegistrationUse: vi.fn(),
	setRegistrationShare: vi.fn(),
	getNetworks: vi.fn(),
	getAccount: vi.fn(),
	updated: [] as Array<(session: unknown) => void>,
	deleted: [] as Array<(session: unknown) => void>,
	routerGo: vi.fn(),
	routerPush: vi.fn(),
}))

/** Each client the page builds, as the real one behaves: `disconnect()` rejects its unsettled calls
 *  and drops a later answer, and a call after it goes through, as production opens a new port. An
 *  answer of `HOLD` waits in `held` until the test settles it, at once, as a response does. */
const clients = await vi.hoisted(async () => {
	const { CLIENT_DISCONNECTED_MESSAGE } = await import("@nulo/extension-messaging/errors")
	type Call = { resolve: (value: unknown) => void; reject: (error: unknown) => void }
	const HOLD = Symbol("hold")
	const built: Array<{ kind: string; disconnect: () => void }> = []
	const calls: string[] = []
	const held: Call[] = []
	const build = (kind: string, methods: Record<string, (...args: unknown[]) => unknown>, extra: object = {}) => {
		const unsettled = new Set<Call>()
		const client = {
			kind,
			disconnect: vi.fn(() => {
				for (const call of [...unsettled]) call.reject(new Error(CLIENT_DISCONNECTED_MESSAGE))
			}),
			...extra,
		}
		const wired = Object.entries(methods).map(([name, answer]) => [
			name,
			(...args: unknown[]) =>
				new Promise((resolve, reject) => {
					calls.push(`${kind}.${name}`)
					const call: Call = {
						resolve: (value) => unsettled.delete(call) && resolve(value),
						reject: (error) => unsettled.delete(call) && reject(error),
					}
					unsettled.add(call)
					const answered = answer(...args)
					if (answered === HOLD) held.push(call)
					else Promise.resolve(answered).then(call.resolve, call.reject)
				}),
		])
		built.push(client)
		return Object.assign(client, Object.fromEntries(wired))
	}
	return { HOLD, built, calls, held, build }
})

vi.mock("@/composables/toast.js", () => ({ useToast: () => ({ openToast: mocks.openToast }) }))
vi.mock("vue-router", () => ({
	useRoute: () => ({ params: { id: "s1" } }),
	useRouter: () => ({ push: mocks.routerPush, go: mocks.routerGo }),
}))
vi.mock("@/wallet/services/account/client", () => ({
	AccountServiceClient: vi.fn(function () {
		return clients.build("account", { getAccount: mocks.getAccount })
	}),
}))
vi.mock("@/wallet/services/network/client", () => ({
	NetworkServiceClient: vi.fn(function () {
		return clients.build("network", { getNetworks: mocks.getNetworks })
	}),
}))
vi.mock("@/wallet/services/dapp-interaction/client", () => ({
	DappInteractionServiceClient: vi.fn(function () {
		return clients.build("interaction", { getKnownContracts: mocks.getKnownContracts })
	}),
}))
vi.mock("@/wallet/services/dapp-session/client", () => ({
	DappSessionServiceClient: vi.fn(function () {
		return clients.build(
			"session",
			{
				getDappSession: mocks.getDappSession,
				setAuthorizationsWithoutAsking: mocks.setAuthorizationsWithoutAsking,
				getRegistrationUse: mocks.getRegistrationUse,
				setRegistrationShare: mocks.setRegistrationShare,
			},
			{
				onDappSessionUpdated: { add: (fn: (session: unknown) => void) => mocks.updated.push(fn) },
				onDappSessionDeleted: { add: (fn: (session: unknown) => void) => mocks.deleted.push(fn) },
			},
		)
	}),
}))

// The stores read `chrome.storage.local` through the migration-aware facade on setup.
beforeEach(() => {
	vi.stubGlobal("chrome", {
		storage: {},
		runtime: { connect: vi.fn(), onMessage: { addListener: vi.fn(), removeListener: vi.fn() } },
	})
	installChromeStorage({}, { persist: false })
	mocks.getKnownContracts.mockResolvedValue([])
})

afterEach(() => {
	vi.unstubAllGlobals()
	vi.clearAllMocks()
	mocks.updated.length = 0
	mocks.deleted.length = 0
	clients.built.length = 0
	clients.calls.length = 0
	clients.held.length = 0
})

// Wire-shaped: 0x + 64 hex, below the field modulus.
const TOKEN = `0x${"1b".repeat(32)}`
const accounts = (canCreateAuthWit: boolean) => ({ type: "accounts", canGet: true, canCreateAuthWit })
const txListed = { type: "transaction", scope: [{ contract: TOKEN, function: "transfer_public_to_public" }] }
const txAny = { type: "transaction", scope: "*" }
const contracts = { type: "contracts", contracts: [TOKEN], canRegister: true, canGetMetadata: true }

const session = (grants: unknown[], consent?: { broad: boolean }) => ({
	id: "s1",
	dappMetadata: { name: "nulo-playground", url: "http://localhost:5173" },
	accounts: [] as string[],
	permissions: [{ methods: [] }],
	chainId: 1,
	capabilityGrants: grants.map((capability) => ({ capability, grantedAt: 1 })),
	...(consent ? { authorizationsWithoutAsking: consent } : {}),
})

type StoredSession = ReturnType<typeof session> & { verificationHash?: string; expiry?: number }

/** The fingerprint of the row the page showed, which every write of the switch carries. */
const shown = (row: StoredSession) =>
	consentFingerprint({
		grants: row.capabilityGrants as GrantedCapabilityRecord[],
		accounts: row.accounts,
		consent: row.authorizationsWithoutAsking,
	})

async function mountPage(initial: StoredSession, errorHandler?: (error: unknown) => void, attachTo?: HTMLElement) {
	mocks.getDappSession.mockResolvedValue(initial)
	const w = mount(ConnectedApp, {
		attachTo,
		global: {
			plugins: [createTestingPinia({ createSpy: vi.fn, initialState: { app: { profile: { id: "p1" } } } })],
			config: errorHandler ? { errorHandler } : {},
			components: { Icon, Meter, RowAction, Toggle, Tooltip },
			mocks: { confirmationPolicies: [] },
			stubs: {
				SettingsPageShell: { template: "<div><slot /></div>" },
				Dropdown: true,
				Flex: { inheritAttrs: false, template: "<div v-bind='$attrs'><slot /></div>" },
				Text: { template: "<span><slot /></span>" },
				SectionLabel: { props: ["label"], template: "<h2>{{ label }}</h2>" },
				ItemsContainer: { template: "<div><slot /></div>" },
				Button: {
					props: ["disabled", "variant", "size"],
					emits: ["click"],
					template: `<button type="button" :disabled="disabled" @click="$emit('click')"><slot /></button>`,
				},
			},
		},
	})
	await flushPromises()
	return w
}

const row = (w: Awaited<ReturnType<typeof mountPage>>) => w.find('[data-testid="connected-app-authorizations"]')
const toggle = (w: Awaited<ReturnType<typeof mountPage>>) => w.find('[data-testid="connected-app-authorizations-toggle"]')
/** The switch row's line as read: the dotted term's always-mounted definition copy is `hidden`. */
const line = (w: Awaited<ReturnType<typeof mountPage>>) => {
	const copy = row(w).find('[data-testid="cap-row-sub"]').element.cloneNode(true) as HTMLElement
	for (const hidden of copy.querySelectorAll("[hidden]")) hidden.remove()
	return copy.textContent?.replace(/\s+/g, " ").trim()
}
const FLAGGED = (PermissionRow as unknown as { __cssModules: { $style: Record<string, string> } }).__cssModules.$style.flagged

describe("Settings › Connected app › the act-for-you switch", () => {
	test("the row shows the consent, with the dotted term, and its switch writes it", async () => {
		const initial = session([accounts(true), txListed], { broad: false })
		const w = await mountPage(initial)
		expect(w.text()).not.toContain("If you allow, it can")
		expect(row(w).text()).toContain("Act for you in transactions you approve")
		expect(toggle(w).attributes("aria-checked")).toBe("true")
		expect(toggle(w).attributes("aria-label")).toBe("Authorizations without asking")
		expect(line(w)).toBe("Nulo signs its authorizations without asking.")
		expect(w.find('[data-testid="cap-auth-term"]').text()).toBe("authorizations")

		mocks.setAuthorizationsWithoutAsking.mockResolvedValueOnce(session([accounts(true), txListed]))
		await toggle(w).trigger("click")
		await flushPromises()
		expect(mocks.setAuthorizationsWithoutAsking).toHaveBeenCalledWith("s1", false, shown(initial))
		expect(toggle(w).attributes("aria-checked")).toBe("false")
		expect(line(w)).toBe("You confirm each authorization first.")
		expect(w.find('[data-testid="cap-auth-term"]').text()).toBe("authorization")
	})

	test("an On carries the fingerprint of the row it was given against", async () => {
		const initial = session([accounts(true), txListed])
		const w = await mountPage(initial)
		expect(toggle(w).attributes("aria-checked")).toBe("false")
		mocks.setAuthorizationsWithoutAsking.mockResolvedValueOnce(session([accounts(true), txListed], { broad: false }))
		await toggle(w).trigger("click")
		await flushPromises()
		expect(mocks.setAuthorizationsWithoutAsking).toHaveBeenCalledWith("s1", true, shown(initial))
	})

	test("absent when the app cannot ask for authorizations", async () => {
		const w = await mountPage(session([accounts(false), txListed]))
		expect(row(w).exists()).toBe(false)
	})

	test("with no transaction or simulation scope: no switch, and the off line", async () => {
		const w = await mountPage(session([accounts(true), contracts]))
		expect(row(w).exists()).toBe(true)
		expect(toggle(w).exists()).toBe(false)
		expect(line(w)).toBe("You confirm each authorization first.")
	})

	test("a widening to any contract refreshes the row: Off, flagged, the broad lines, still a switch", async () => {
		const w = await mountPage(session([accounts(true), txListed], { broad: false }))
		expect(toggle(w).attributes("aria-checked")).toBe("true")
		const widened = session([accounts(true), txAny], { broad: false })
		for (const notify of mocks.updated) notify(widened)
		await flushPromises()
		expect(toggle(w).attributes("aria-checked")).toBe("false")
		expect(row(w).classes()).toContain(FLAGGED)
		expect(line(w)).toBe("You confirm each authorization first. Off because it listed any contract.")

		mocks.setAuthorizationsWithoutAsking.mockResolvedValueOnce(session([accounts(true), txAny], { broad: true }))
		await toggle(w).trigger("click")
		await flushPromises()
		expect(mocks.setAuthorizationsWithoutAsking).toHaveBeenCalledWith("s1", true, shown(widened))
		expect(line(w)).toBe("For any call, on any contract.")
	})

	test("a failed write puts the switch back and says so", async () => {
		const w = await mountPage(session([accounts(true), txListed], { broad: false }))
		mocks.setAuthorizationsWithoutAsking.mockRejectedValueOnce(new Error("storage unavailable"))
		await toggle(w).trigger("click")
		await flushPromises()
		expect(toggle(w).attributes("aria-checked")).toBe("true")
		expect(line(w)).toBe("Nulo signs its authorizations without asking.")
		expect(mocks.openToast).toHaveBeenCalledWith({ kind: "error", label: "Couldn't save this setting" })
	})

	test("an account shared while the page is open is listed before an On can consent over it", async () => {
		const first = `aztec:1:0x${"2a".repeat(32)}`
		const second = `aztec:1:0x${"2b".repeat(32)}`
		mocks.getNetworks.mockImplementation(async (id: number) => [{ chainId: id }])
		mocks.getAccount.mockImplementation(async (_profileId: string, id: number, at: string) => ({
			chainId: id,
			address: at,
			name: "Main",
		}))
		const w = await mountPage({ ...session([accounts(true), txListed]), accounts: [first] })
		let release = () => {}
		mocks.getAccount.mockImplementation(
			(_profileId: string, id: number, at: string) =>
				new Promise((resolve) => {
					release = () => resolve({ chainId: id, address: at, name: "Main" })
				}),
		)
		const shared = { ...session([accounts(true), txListed]), accounts: [first, second] }
		mocks.getDappSession.mockResolvedValue(shared)
		for (const notify of mocks.updated) notify(shared)
		await flushPromises()

		// Still reading the shared account: the On names only the account listed, so the row refuses it.
		mocks.setAuthorizationsWithoutAsking.mockRejectedValueOnce(new Error("The app's permissions changed since they were shown"))
		await toggle(w).trigger("click")
		await flushPromises()
		expect(mocks.setAuthorizationsWithoutAsking).toHaveBeenLastCalledWith("s1", true, shown({ ...shared, accounts: [first] }))

		for (const _read of [first, second]) {
			release()
			await flushPromises()
		}
		expect(w.findAll('[data-testid="connected-app-account-row"]')).toHaveLength(2)
		mocks.setAuthorizationsWithoutAsking.mockResolvedValueOnce({ ...shared, authorizationsWithoutAsking: { broad: false } })
		await toggle(w).trigger("click")
		await flushPromises()
		expect(mocks.setAuthorizationsWithoutAsking).toHaveBeenLastCalledWith("s1", true, shown(shared))
	})

	test("a write refused because the row moved re-reads it, so the switch shows the row as it is", async () => {
		const w = await mountPage(session([accounts(true), txListed], { broad: false }))
		const moved = session([accounts(true), txAny], { broad: false })
		mocks.getDappSession.mockResolvedValue(moved)
		mocks.setAuthorizationsWithoutAsking.mockRejectedValueOnce(new Error("The app's permissions changed since they were shown"))
		await toggle(w).trigger("click")
		await flushPromises()
		expect(toggle(w).attributes("aria-checked")).toBe("false")
		expect(line(w)).toBe("You confirm each authorization first. Off because it listed any contract.")
	})
})

const TABLE = (DetailsTable as unknown as { __cssModules: { $style: Record<string, string> } }).__cssModules.$style
const ROW_STYLE = (PermissionRow as unknown as { __cssModules: { $style: Record<string, string> } }).__cssModules.$style

describe("Settings › Connected app › Permissions", () => {
	const SPONSORED = `0x${"0c".repeat(32)}`
	const CLASS_ID = `0x${"2e".repeat(32)}`
	const NAMES = [{ address: SPONSORED, name: "Sponsored fee payer" }]
	const many = [
		accounts(true),
		txListed,
		{
			type: "simulation",
			transactions: {
				scope: [
					{ contract: TOKEN, function: "*" },
					{ contract: SPONSORED, function: "sponsor_unconditionally" },
				],
			},
			utilities: { scope: "*" },
		},
		contracts,
		{ type: "contractClasses", classes: [CLASS_ID], canGetMetadata: true },
		{ type: "data", addressBook: true, privateEvents: { contracts: [TOKEN] } },
	]
	const readOnly = { type: "contracts", contracts: "*", canRegister: false, canGetMetadata: true }

	type Page = Awaited<ReturnType<typeof mountPage>>
	const section = (w: Page) => w.find('[data-testid="connected-app-permissions"]')
	const kindTitles = (w: Page) =>
		section(w)
			.findAll(`.${ROW_STYLE.title}`)
			.map((title) => title.text())
	const tableRows = (w: Page) => w.findAll('[data-testid="cap-details-row"]').map((target) => target.attributes("data-details-key"))
	const legend = (w: Page) => {
		const line = section(w).find('[data-testid="cap-details-legend"]')
		const glyphs = w.findAllComponents(Icon).filter((glyph) => line.element.contains(glyph.element))
		return glyphs.map((glyph) => [glyph.props("name"), glyph.element.parentElement?.textContent])
	}
	const LEGEND = [
		["play", "Simulate"],
		["add", "Add"],
		["send", "Transact"],
		["search", "Details"],
		["mail-lock", "Events"],
		["code", "Code"],
	]
	const shownNames = (w: Page) =>
		w
			.findAll('[data-testid="cap-details-row"]')
			.map((target) => target.element.parentElement?.querySelector(`.${TABLE.name}, .${TABLE.address_text}`)?.textContent)

	test("the many-permission grant: three kind rows, then the window's table under its tag", async () => {
		mocks.getKnownContracts.mockResolvedValue(NAMES)
		const w = await mountPage(session(many, { broad: false }))
		expect(mocks.getKnownContracts).toHaveBeenCalledWith("s1")
		expect(section(w).find("h2").text()).toBe("Permissions · any contract")
		expect(kindTitles(w)).toEqual([
			"Let this app list all your accounts",
			"Act for you in transactions you approve",
			"See your address book",
		])
		expect(section(w).find('[data-kind-row="address-book"]').classes()).toContain(FLAGGED)

		expect(section(w).find(`.${TABLE.head}`).text()).toBe("Contract")
		expect(
			section(w)
				.findAll(`.${TABLE.sub}`)
				.map((sub) => sub.text()),
		).toEqual(["Nulo knows", "Nulo doesn't know", "Contract classes"])
		expect(tableRows(w)).toEqual(["known-0", "unknown-0", "classes-0", "any"])
		expect(shownNames(w)).toEqual(["Sponsored fee payer", "0x1b1b…1b1b", "0x2e2e…2e2e", "Any contract"])
		expect(w.find('[data-testid="cap-detail-toggle"]').exists()).toBe(false)
		expect(legend(w)).toEqual(LEGEND)
		expect(w.find(`.${TABLE.foot}`).exists()).toBe(true)
		expect(w.text()).not.toMatch(/Granted permissions|Account access|Contract registration/)

		await w.find('[data-testid="cap-details-row"][data-details-key="unknown-0"]').trigger("click")
		const lines = w
			.findAll(`[data-testid="cap-details-fns"] .${TABLE.fn}`)
			.map((line) => line.findAll("span").map((cell) => cell.text()))
		expect(lines).toEqual([
			["Simulate", "Any function"],
			["Transact", "transfer_public_to_public"],
		])
	})

	test("the read-only grant: one Any contract row with the Details mark, no kind row, no footnote", async () => {
		const w = await mountPage(session([readOnly]))
		expect(section(w).find("h2").text()).toBe("Permissions · any contract")
		expect(kindTitles(w)).toEqual([])
		expect(tableRows(w)).toEqual(["any"])
		const marks = [...(w.find('[data-testid="cap-details-row"]').element.parentElement?.children ?? [])]
			.filter((el) => el.classList.contains(TABLE.yes) || el.classList.contains(TABLE.no))
			.map((el) => el.classList.contains(TABLE.yes))
		expect(marks).toEqual([false, false, false, true, false, false])
		expect(legend(w)).toEqual(LEGEND)
		expect(w.find(`.${TABLE.foot}`).exists()).toBe(false)
		expect(w.text()).not.toContain("Contract registration")
	})

	test("a refused names read lists every contract by its address, under Nulo doesn't know", async () => {
		mocks.getKnownContracts.mockRejectedValue(new Error("Invalid id"))
		const w = await mountPage(session(many))
		expect(tableRows(w)).toEqual(["unknown-0", "unknown-1", "classes-0", "any"])
		expect(shownNames(w)).toEqual(["0x1b1b…1b1b", "0x0c0c…0c0c", "0x2e2e…2e2e", "Any contract"])
	})

	test("the table waits for the names read; the kind rows and the switch do not", async () => {
		mocks.getKnownContracts.mockImplementationOnce(() => clients.HOLD)
		const w = await mountPage(session(many, { broad: false }))
		expect(toggle(w).exists()).toBe(true)
		expect(section(w).find("h2").text()).toBe("Permissions · any contract")
		expect(tableRows(w)).toEqual([])

		clients.held[0].resolve(NAMES)
		await flushPromises()
		expect(tableRows(w)).toEqual(["known-0", "unknown-0", "classes-0", "any"])
	})

	test("the kind rows and the table stand 24 px apart, the gap between the page's sections", async () => {
		const w = await mountPage(session(many))
		expect(section(w).attributes("gap")).toBe("10")
		const column = section(w).find('[gap="24"]')
		expect(column.element.children).toHaveLength(2)
		expect(column.element.children[0].querySelector('[data-testid="connected-app-kind-row"]')).not.toBeNull()
		expect(column.element.children[1].querySelector(`.${TABLE.head}`)).not.toBeNull()
	})

	test("a stored simulation grant it cannot read still draws, flagged as any contract; a listed one is not", async () => {
		const book = { type: "data", addressBook: true }
		const unreadable = await mountPage(session([{ type: "simulation", utilities: null }, book]))
		expect(section(unreadable).find('[data-kind-row="address-book"]').classes()).toContain(FLAGGED)
		const listed = { type: "simulation", utilities: { scope: [{ contract: TOKEN, function: "balance_of_public" }] } }
		const control = await mountPage(session([listed, book]))
		expect(section(control).find('[data-kind-row="address-book"]').classes()).not.toContain(FLAGGED)
	})

	test("a type Nulo doesn't recognize draws the window's row for it; no grant draws no section", async () => {
		const w = await mountPage(session([readOnly, { type: "teleport" }]))
		expect(kindTitles(w)).toEqual(["Use 1 permission Nulo doesn't recognize"])
		expect(section(await mountPage(session([]))).exists()).toBe(false)
	})
})

describe("Settings › Connected app › the Network line", () => {
	const network = (w: Awaited<ReturnType<typeof mountPage>>) => {
		const label = w.findAll("span").find((span) => span.text() === "Network:")
		return label?.element.nextElementSibling?.textContent?.trim()
	}

	test.each([
		{ chainId: "2904119610", reads: "Testnet V6-RC.1" },
		{ chainId: "677692", reads: "Aztec:677692" },
	])("a session on chain $chainId, which has no network row, reads $reads", async ({ chainId, reads }) => {
		const w = await mountPage({
			...session([accounts(false)]),
			chainId,
			permissions: [{ methods: ["aztec_sendTx"] }],
		} as unknown as StoredSession)
		expect(network(w)).toBe(reads)
	})

	test.each([
		{ chainId: CHAIN_IDS.TESTNET, name: "Staging", row: "STAGING" },
		{ chainId: 31337, name: "My Devnet", row: "MY DEVNET" },
		{ chainId: CHAIN_IDS.SANDBOX, name: "Local Network", row: "LOCAL NETWORK" },
		{ chainId: 31337, name: "Mainnet Fork Wide Network", row: "MAINNET FORK WIDE NETWORK" },
		{ chainId: 31337, name: "W".repeat(25), row: "W".repeat(25) },
		{ chainId: 31337, name: "شبكة الاختبار الخاصة", row: "شبكة الاختبار الخاصة" },
	])("a session on a network named $name reads it on the Network line and $row on its account rows", async ({ chainId, name, row }) => {
		const address = `0x${"2a".repeat(32)}`
		mocks.getNetworks.mockImplementation(async (id: number) => [{ chainId: id }])
		mocks.getAccount.mockImplementation(async (_profileId: string, id: number, at: string) => ({
			chainId: id,
			address: at,
			name: "Main",
		}))
		const w = await mountPage({
			...session([accounts(false)]),
			chainId: String(chainId),
			accounts: [`aztec:${chainId}:${address}`],
			permissions: [{ methods: ["aztec_sendTx"] }],
		} as unknown as StoredSession)
		useAppStore().networks = [{ chainId, name }] as never
		await flushPromises()
		expect(network(w)).toBe(name)
		const value = w.findAll("span").find((span) => span.text() === "Network:")?.element.nextElementSibling
		// A name with no space breaks on both lines rather than run past the view.
		expect(value?.className).toMatch(/network_value/)
		const parsed = parseSource("apps/extension/src/popup/pages/settings/connected-apps/[id].vue")
		expect(declarationsOf(parsed, ".network_value")).toEqual({ "overflow-wrap": "anywhere" })
		const accountRow = w.get('[data-testid="connected-app-account-row"]')
		// FSI and PDI keep the name's direction inside it, so a right-to-left name cannot pull the address's
		// leading digit into its run; neither draws a glyph.
		expect(accountRow.attributes("description")).toBe(`\u2068${row}\u2069 · 0x2a2a...2a2a`)
		// Wrapping puts the address under a name too long to share its line; a short one reads as before.
		expect(accountRow.attributes("wrapdescription")).toBeDefined()
	})
})

describe("Settings › Connected app › its row deleted elsewhere", () => {
	test("a delete naming another row keeps the page; one naming this row leaves it", async () => {
		await mountPage(session([accounts(false)]))
		for (const fn of mocks.deleted) fn({ id: "s2" })
		expect(mocks.routerGo).not.toHaveBeenCalled()
		for (const fn of mocks.deleted) fn({ id: "s1" })
		expect(mocks.routerGo).toHaveBeenCalledWith(-1)
	})
})

describe("Settings › Connected app › its first read", () => {
	test.each([
		{ order: "while it is out", answeredFirst: false },
		{ order: "after it answered empty, before the page resumes", answeredFirst: true },
	])("leaving $order opens no page of its own", async ({ answeredFirst }) => {
		mocks.getDappSession.mockImplementationOnce(() => clients.HOLD)
		const w = await mountPage(session([]))
		expect(clients.held).toHaveLength(1)

		if (answeredFirst) clients.held[0].resolve(undefined)
		w.unmount()
		await flushPromises()

		expect(mocks.routerPush).not.toHaveBeenCalled()
	})

	test("a read refused while the page is open opens Connected apps", async () => {
		mocks.getDappSession.mockRejectedValueOnce(new Error("Invalid id"))
		await mountPage(session([]))
		expect(mocks.routerPush).toHaveBeenCalledExactlyOnceWith("/popup/settings/connected-apps")
	})

	test("a session that loads stays on its page", async () => {
		const w = await mountPage(session([]))
		expect(w.find('[data-testid="connected-app-not-connected"]').exists()).toBe(true)
		expect(mocks.routerPush).not.toHaveBeenCalled()
	})
})

describe("Settings › Connected app › a row no connection reached", () => {
	const NOT_CONNECTED = '[data-testid="connected-app-not-connected"]'

	test("says it was allowed and is not connected; the hash a connection writes takes the line away", async () => {
		const w = await mountPage(session([]))
		expect(w.find(NOT_CONNECTED).text().replace(/\s+/g, " ")).toBe(
			"You allowed this app, but it has not finished connecting. Nothing is shared with it. Its next connection starts with the emoji check.",
		)

		mocks.updated[0]({ ...session([]), verificationHash: "ab".repeat(32) })
		await flushPromises()
		expect(w.find(NOT_CONNECTED).exists()).toBe(false)
	})
})

describe("Settings › Connected app › a connected row", () => {
	test("draws no connection check and nothing under its expiry", async () => {
		const w = await mountPage({ ...session([accounts(false)]), verificationHash: "ab".repeat(32), expiry: Date.now() + 86_400_000 })
		expect(w.find('[data-testid="connected-app-page"]').exists()).toBe(true)
		expect(w.text()).toMatch(/Expires \S/)
		expect(w.text()).not.toMatch(/connection check|emoji|connected after/i)
	})
})

describe("Settings › Connected app › leaving the page", () => {
	const ACCOUNT_ROW = '[data-testid="connected-app-account-row"]'
	// Two chains, so one account client has to serve both.
	const [A1, A2] = [`0x${"0a".repeat(32)}`, `0x${"1b".repeat(32)}`]
	const shared = () => ({ ...session([accounts(false)]), accounts: [`aztec:1:${A1}`, `aztec:2:${A2}`] })
	const account = (chainId: number, address: string) => ({ chainId, address, name: "Main" })

	beforeEach(() => {
		mocks.getNetworks.mockImplementation(async (chainId: number) => [{ chainId }])
		mocks.getAccount.mockImplementation(async (_profileId: string, chainId: number, address: string) => account(chainId, address))
	})

	test("every client the page builds is disconnected once", async () => {
		const w = await mountPage(shared())
		expect(w.findAll(ACCOUNT_ROW)).toHaveLength(2)

		w.unmount()
		expect(clients.built.map((c) => c.kind).sort()).toEqual(["account", "interaction", "network", "session"])
		for (const c of clients.built) expect(c.disconnect, c.kind).toHaveBeenCalledOnce()
	})

	test.each([
		{ order: "while an account read is out", held: "getAccount", settledFirst: false, disconnectErrors: 1 },
		{ order: "after an account read settled, before the page resumes", held: "getAccount", settledFirst: true, disconnectErrors: 0 },
		{ order: "after a network read settled, before the page resumes", held: "getNetworks", settledFirst: true, disconnectErrors: 0 },
		{
			order: "after the session read settled, before the page resumes",
			held: "getDappSession",
			settledFirst: true,
			disconnectErrors: 0,
		},
	] as const)("leaving $order makes no call after it", async ({ held, settledFirst, disconnectErrors }) => {
		const answers = { getDappSession: shared(), getNetworks: [{ chainId: 1 }], getAccount: account(1, A1) }
		mocks[held].mockImplementationOnce(() => clients.HOLD)
		const errors: unknown[] = []
		const w = await mountPage(shared(), (error) => errors.push(error))
		expect(clients.held).toHaveLength(1)

		if (settledFirst) clients.held[0].resolve(answers[held])
		w.unmount()
		const callsAtUnmount = clients.calls.length
		// A worker that never saw the port close still answers; a disconnected client drops it.
		if (!settledFirst) clients.held[0].resolve(answers[held])
		await flushPromises()

		expect(clients.calls.slice(callsAtUnmount)).toEqual([])
		expect(errors).toHaveLength(disconnectErrors)
		expect(errors.every(isClientDisconnectRejection)).toBe(true)
	})
})

describe("Settings › Connected app › Registrations", () => {
	const SECTION = '[data-testid="connected-app-registrations"]'
	const RAISE = '[data-testid="connected-app-registrations-raise"]'
	const LOWER = '[data-testid="connected-app-registrations-lower"]'
	const COST =
		"Balances take about twice as long to update at 32 registrations as with none, and 5 to 7 times as long at 128. Lowering the limit later removes no registrations."
	const use = (used: number, limit: number, networkUsed: number) => ({ used, limit, networkUsed, networkTotal: 128 })
	type Page = Awaited<ReturnType<typeof mountPage>>
	/** The section's sentence as read: the dotted term's always-mounted definition copy is `hidden`. */
	const sentence = (w: Page) => {
		const copy = w.find('[data-testid="connected-app-registrations-used"]').element.cloneNode(true) as HTMLElement
		for (const hidden of copy.querySelectorAll("[hidden]")) hidden.remove()
		return copy.textContent?.replace(/\s+/g, " ").trim()
	}
	const status = (w: Page, meter: "app" | "network") => w.find(`[data-testid="connected-app-registrations-${meter}-status"]`).text()
	const shows = (w: Page, testid: string) => w.find(`[data-testid="connected-app-registrations-${testid}"]`).exists()
	const mountWith = async (registrations: ReturnType<typeof use>) => {
		mocks.getRegistrationUse.mockResolvedValue(registrations)
		const w = await mountPage(session([accounts(true), txListed]))
		expect(mocks.getRegistrationUse).toHaveBeenCalledWith("s1")
		return w
	}

	test("with room: the one-paragraph sentence with its dotted term, both meters and the raise", async () => {
		const w = await mountWith(use(30, 32, 41))
		expect(sentence(w)).toBe(
			"This app has used 30 of its 32 registrations on this network, and all your apps have used 41 of the 128 they share.",
		)
		expect(w.find('[data-testid="connected-app-registrations-term"]').text()).toBe("registrations")
		expect([status(w, "app"), status(w, "network")]).toEqual(["2 left", "87 left"])
		expect(w.find('[data-testid="connected-app-registrations-app-meter"]').attributes("aria-valuetext")).toBe("30 of 32 used, 2 left")
		expect(w.find(RAISE).text()).toBe("Raise limit by 32")
		expect(w.find(RAISE).attributes("disabled")).toBeUndefined()
		expect([shows(w, "lower"), shows(w, "network-full"), shows(w, "most")]).toEqual([false, false, false])
		expect(w.findAll(".dotted, [data-testid$='-term']").length).toBeLessThanOrEqual(2)
	})

	test("the raise asks first with the cost, and writes the next limit only on Raise", async () => {
		const w = await mountWith(use(32, 32, 43))
		expect(status(w, "app")).toBe("Used up")
		await w.find(RAISE).trigger("click")
		await flushPromises()
		const cache = useCacheStore()
		expect(cache.confirm).toMatchObject({ title: "Raise this app's limit to 64?", description: COST, confirm_text: "Raise to 64" })
		expect(cache.confirm).not.toHaveProperty("irreversible")
		expect(mocks.setRegistrationShare).not.toHaveBeenCalled()

		mocks.setRegistrationShare.mockResolvedValueOnce(use(32, 64, 43))
		cache.confirm.callback?.()
		await flushPromises()
		expect(mocks.setRegistrationShare).toHaveBeenCalledWith("s1", 64)
		expect(sentence(w)).toMatch(/^This app has used 32 of its 64 registrations/)
		expect(status(w, "app")).toBe("32 left")
		expect(w.find(LOWER).text()).toBe("Set back to 32")
	})

	test("a raise the person cancels writes nothing", async () => {
		const w = await mountWith(use(30, 32, 41))
		await w.find(RAISE).trigger("click")
		await flushPromises()
		expect(useCacheStore().confirm).toHaveProperty("title")
		useCacheStore().confirm = {}
		await flushPromises()
		expect(mocks.setRegistrationShare).not.toHaveBeenCalled()
	})

	test("the raise reads the counts again first: with the network's 128 used by then, it asks nothing and shows why", async () => {
		const w = await mountWith(use(30, 32, 127))
		const cache = useCacheStore()
		const before = cache.confirm
		mocks.getRegistrationUse.mockResolvedValue(use(30, 32, 128))
		await w.find(RAISE).trigger("click")
		await flushPromises()
		expect(cache.confirm).toBe(before)
		expect(mocks.setRegistrationShare).not.toHaveBeenCalled()
		expect(w.find(RAISE).attributes("disabled")).toBeDefined()
		expect(shows(w, "network-full")).toBe(true)
	})

	test("a set back that lands during the raise's read stands: the older read neither replaces it nor asks", async () => {
		const w = await mountWith(use(40, 64, 51))
		const cache = useCacheStore()
		const before = cache.confirm
		mocks.getRegistrationUse.mockImplementationOnce(() => clients.HOLD)
		await w.find(RAISE).trigger("click")
		expect(clients.held).toHaveLength(1)
		mocks.setRegistrationShare.mockResolvedValueOnce(use(40, 32, 51))
		await w.find(LOWER).trigger("click")
		await flushPromises()
		clients.held[0].resolve(use(40, 64, 51))
		await flushPromises()
		expect(sentence(w)).toMatch(/of its 32 registrations/)
		expect(cache.confirm).toBe(before)
		expect(mocks.setRegistrationShare).toHaveBeenCalledTimes(1)
	})

	test("setting back applies at once; past the lowered limit the sentence keeps the true figures and the meter reads used up", async () => {
		const w = await mountWith(use(45, 64, 60))
		const cache = useCacheStore()
		const before = cache.confirm
		mocks.setRegistrationShare.mockResolvedValueOnce(use(45, 32, 60))
		await w.find(LOWER).trigger("click")
		await flushPromises()
		expect(cache.confirm).toBe(before)
		expect(mocks.setRegistrationShare).toHaveBeenCalledWith("s1", 32)
		expect(sentence(w)).toMatch(/^This app has used 45 of its 32 registrations/)
		expect(status(w, "app")).toBe("Used up")
		expect(w.find('[data-testid="connected-app-registrations-app-meter"]').attributes("aria-valuenow")).toBe("32")
		expect(shows(w, "lower")).toBe(false)
	})

	test("with the network's 128 used: the raise is off with its line, the app's rest is locked, setting back stays", async () => {
		const w = await mountWith(use(30, 64, 128))
		expect(w.find(RAISE).attributes("disabled")).toBeDefined()
		expect(w.find('[data-testid="connected-app-registrations-network-full"]').text()).toBe(
			"No limit can be raised while this network's 128 are used.",
		)
		expect([status(w, "app"), status(w, "network")]).toEqual(["0 left", "Used up"])
		expect(w.find(LOWER).attributes("disabled")).toBeUndefined()
	})

	test("at 128 the raise goes and the line says it is the most a network allows", async () => {
		const w = await mountWith(use(100, 128, 110))
		expect(shows(w, "raise")).toBe(false)
		expect(shows(w, "network-full")).toBe(false)
		expect(w.find('[data-testid="connected-app-registrations-most"]').text()).toBe(
			"This app's limit is 128, the most a network allows.",
		)
		expect(shows(w, "lower")).toBe(true)
	})

	test("a refused write keeps the shown limit and says so", async () => {
		const w = await mountWith(use(40, 64, 60))
		mocks.setRegistrationShare.mockRejectedValueOnce(new Error("Session expired"))
		await w.find(LOWER).trigger("click")
		await flushPromises()
		expect(mocks.openToast).toHaveBeenCalledWith({ kind: "error", label: "Couldn't save this setting" })
		expect(sentence(w)).toMatch(/of its 64 registrations/)
	})

	test("a raise whose read fails asks nothing on the old figures and says the setting was not saved", async () => {
		const w = await mountWith(use(30, 32, 127))
		const cache = useCacheStore()
		const before = cache.confirm
		mocks.getRegistrationUse.mockRejectedValueOnce(new Error("Session expired"))
		await w.find(RAISE).trigger("click")
		await flushPromises()
		expect(cache.confirm).toBe(before)
		expect(mocks.openToast).toHaveBeenCalledWith({ kind: "error", label: "Couldn't save this setting" })
	})

	describe("focus stays on a control when new counts take its own away", () => {
		const focused = async (registrations: ReturnType<typeof use>, testid: string) => {
			mocks.getRegistrationUse.mockResolvedValue(registrations)
			const w = await mountPage(session([accounts(true), txListed]), undefined, document.body)
			;(w.find(testid).element as HTMLButtonElement).focus()
			return w
		}

		test("a set back removes its button: focus moves to the raise", async () => {
			const w = await focused(use(40, 64, 51), LOWER)
			mocks.setRegistrationShare.mockResolvedValueOnce(use(40, 32, 51))
			await w.find(LOWER).trigger("click")
			await flushPromises()
			expect(document.activeElement).toBe(w.find(RAISE).element)
			w.unmount()
		})

		test("a raise to 128 removes the raise before the closed confirm hands focus back: focus moves to the set back", async () => {
			const w = await focused(use(90, 96, 100), RAISE)
			await w.find(RAISE).trigger("click")
			await flushPromises()
			;(document.activeElement as HTMLElement).blur()
			mocks.setRegistrationShare.mockResolvedValueOnce(use(90, 128, 100))
			useCacheStore().confirm.callback?.()
			await flushPromises()
			expect(mocks.setRegistrationShare).toHaveBeenCalledWith("s1", 128)
			expect(document.activeElement).toBe(w.find(LOWER).element)
			w.unmount()
		})

		test("a write that answers after the person moved focus within the page leaves it there", async () => {
			const w = await focused(use(40, 64, 51), LOWER)
			mocks.setRegistrationShare.mockImplementationOnce(() => clients.HOLD)
			await w.find(LOWER).trigger("click")
			expect(clients.held).toHaveLength(1)
			;(toggle(w).element as HTMLElement).focus()
			clients.held[0].resolve(use(40, 32, 51))
			await flushPromises()
			expect(shows(w, "lower")).toBe(false)
			expect(document.activeElement).toBe(toggle(w).element)
			w.unmount()
		})

		test("a raise whose read finds the network's 128 used turns off: focus moves to the set back", async () => {
			const w = await focused(use(40, 64, 127), RAISE)
			mocks.getRegistrationUse.mockResolvedValue(use(40, 64, 128))
			await w.find(RAISE).trigger("click")
			await flushPromises()
			expect(w.find(RAISE).attributes("disabled")).toBeDefined()
			expect(document.activeElement).toBe(w.find(LOWER).element)
			w.unmount()
		})
	})

	test("a session the service counts nothing for shows no section", async () => {
		mocks.getRegistrationUse.mockRejectedValue(new Error("This session names no app or chain to count registrations for"))
		const w = await mountPage(session([accounts(true), txListed]))
		expect(w.find(SECTION).exists()).toBe(false)
	})
})
