import { describe, expect, test } from "vitest"
import { type Capability, GRANTS_CEILING_BYTES, grantsBytes, joinGrants } from "@nulo/wallet-bridge"
import { buildCapabilityItems, buildGrant, type CapabilityWindowParams, currentLine, type WindowRow, windowParamsOf } from "./build-items"
import { plainText } from "./permission-rows"

const A = `0x${"0a".repeat(32)}`
const B = `0x${"0b".repeat(32)}`
const C = `0x${"0c".repeat(32)}`
const cap = (value: object) => value as Capability
const accounts = (canCreateAuthWit: boolean) => cap({ type: "accounts", canGet: true, canCreateAuthWit })
const txAny = cap({ type: "transaction", scope: "*" })
const txListed = cap({ type: "transaction", scope: [{ contract: A, function: "transfer" }] })
const txKeyed = cap({ type: "transaction", scope: [{ contract: B, function: "claim", additionalScopes: [C] }] })
const simListed = cap({ type: "simulation", transactions: { scope: [{ contract: A, function: "transfer" }] } })
const contracts = cap({ type: "contracts", contracts: "*", canRegister: true, canGetMetadata: true })
const unknownA = cap({ type: "experimental_v2" })
const unknownB = cap({ type: "experimental_v3" })

function params(overrides: Partial<CapabilityWindowParams>): CapabilityWindowParams {
	return {
		delta: [],
		existingGrants: [],
		heldGrants: [],
		reRequested: new Set(),
		accountsMembershipOnly: false,
		offersAccount: false,
		consent: undefined,
		networkName: "Testnet",
		knownContracts: [],
		...overrides,
	}
}

function grant(rows: WindowRow[], p: CapabilityWindowParams, accountsSelected = true) {
	return buildGrant({ rows, delta: p.delta, accountsSelected })
}

const fresh = (rows: WindowRow[]) => rows.filter((row) => row.isNew)
const held = (rows: WindowRow[]) => rows.filter((row) => !row.isNew)
const keys = (rows: WindowRow[]) => rows.map((row) => row.entry.key)
const line = (row: WindowRow) => plainText(currentLine(row))
const newRow = (rows: WindowRow[], key: string) => {
	const found = fresh(rows).find((row) => row.entry.key === key)
	if (!found) throw new Error(`no new ${key} row`)
	return found
}
const setSwitch = (rows: WindowRow[], key: string, on: boolean) => {
	newRow(rows, key).selected = on
}

describe("the new rows", () => {
	test("switchless rows are granted as requested, carry no switch, and follow the row list's order", () => {
		const rows = buildCapabilityItems(params({ delta: [txAny, contracts, simListed] }))
		expect(rows.map((row) => [row.entry.key, row.entry.switchLabel, row.selected, row.isNew])).toEqual([
			["simulation", undefined, true, true],
			["contracts", undefined, true, true],
			["transaction", undefined, true, true],
		])
	})

	test("accounts give the address row and, with canCreateAuthWit, the authorizations row with its switch", () => {
		const rows = buildCapabilityItems(params({ delta: [accounts(true), txListed] }))
		expect(keys(rows)).toEqual(["account-address", "authorizations", "transaction"])
		const row = newRow(rows, "authorizations")
		expect(row).toMatchObject({ capId: "accounts", isNew: true, selected: true })
		expect(row.entry).toMatchObject({
			group: "if-you-allow",
			title: "Act for you in transactions you approve",
			switchLabel: "Authorizations without asking",
		})
		expect(line(row)).toBe("Nulo signs its authorizations without asking.")
		row.selected = false
		expect(line(row)).toBe("You confirm each authorization first.")
		expect(newRow(rows, "account-address")).toMatchObject({ capId: "accounts", selected: true })
	})

	test("accounts without canGet give no address row, and without canCreateAuthWit no authorizations row", () => {
		expect(keys(buildCapabilityItems(params({ delta: [cap({ ...accounts(true), canGet: false }), txListed] })))).toEqual([
			"authorizations",
			"transaction",
		])
		expect(keys(buildCapabilityItems(params({ delta: [accounts(false), txListed] })))).toEqual(["account-address", "transaction"])
	})

	test("any contract starts the authorizations switch Off, with the broad lines, flagged", () => {
		const row = newRow(buildCapabilityItems(params({ delta: [accounts(true), txAny] })), "authorizations")
		expect(row.selected).toBe(false)
		expect(row.entry.flagged).toBe(true)
		expect(line(row)).toBe("You confirm each authorization first. Off because it listed any contract.")
		row.selected = true
		expect(line(row)).toBe("For any call, on any contract.")
	})

	test("with no transaction or simulation scope the authorizations row always asks: no switch, the off line", () => {
		const row = newRow(buildCapabilityItems(params({ delta: [accounts(true), contracts] })), "authorizations")
		expect(row.entry.group).toBe("always-asks")
		expect(row.entry.switchLabel).toBeUndefined()
		expect(line(row)).toBe("You confirm each authorization first.")
	})

	test("contract classes name the dApp's network", () => {
		const [row] = buildCapabilityItems(params({ delta: [cap({ type: "contractClasses", classes: "*" })], networkName: "Sandbox" }))
		expect(row.entry.title).toBe("Look up contract code on Sandbox")
	})

	test("new and held rows name a contract only from the wallet's names", () => {
		const knownContracts = [{ address: A, name: "Test USDC" }]
		const heldTx = cap({ type: "transaction", scope: [{ contract: B, function: "transfer" }] })
		const rows = buildCapabilityItems(params({ delta: [txListed], heldGrants: [heldTx], existingGrants: [heldTx], knownContracts }))
		expect(rows.map((row) => [row.isNew, row.entry.title])).toEqual([
			[true, "Every transaction, on Test USDC"],
			[false, "Every transaction, on 1 contract"],
		])
	})

	test("a contracts permission with neither flag draws no row", () => {
		expect(buildCapabilityItems(params({ delta: [cap({ type: "contracts", contracts: [A] })] }))).toEqual([])
	})

	test("a re-request starts from the snapshot's consent over the grants after Allow", () => {
		const heldGrants = [accounts(true), txListed]
		const delta = [cap({ ...accounts(true), canGet: false })]
		const on = buildCapabilityItems(params({ delta, heldGrants, consent: { broad: false } }))
		expect(newRow(on, "authorizations").selected).toBe(true)
		const off = buildCapabilityItems(params({ delta, heldGrants }))
		expect(newRow(off, "authorizations").selected).toBe(false)
	})

	test("a narrow consent widened to any contract comes back as a new row, Off, broad", () => {
		const rows = buildCapabilityItems(params({ delta: [txAny], heldGrants: [accounts(true), txListed], consent: { broad: false } }))
		expect(keys(fresh(rows))).toEqual(["authorizations", "transaction"])
		const row = newRow(rows, "authorizations")
		expect(row).toMatchObject({ capId: "accounts", selected: false })
		expect(row.entry).toMatchObject({ switchLabel: "Authorizations without asking", flagged: true })
		expect(line(row)).toBe("You confirm each authorization first. Off because it listed any contract.")
	})

	test("a consent On that new listed calls would reach comes back among the new rows, On as left", () => {
		const wider = cap({
			type: "transaction",
			scope: [
				{ contract: A, function: "transfer" },
				{ contract: B, function: "*" },
			],
		})
		const rows = buildCapabilityItems(params({ delta: [wider], heldGrants: [accounts(true), txListed], consent: { broad: false } }))
		expect(keys(fresh(rows))).toEqual(["authorizations", "transaction"])
		const row = newRow(rows, "authorizations")
		expect(row).toMatchObject({ capId: "accounts", selected: true })
		expect(line(row)).toBe("Nulo signs its authorizations without asking.")
	})

	test("a consent that is asking, or a request adding no call or signer, brings no row back", () => {
		const wider = cap({ type: "transaction", scope: [{ contract: B, function: "bid" }] })
		const asking = buildCapabilityItems(params({ delta: [wider], heldGrants: [accounts(true), txListed] }))
		expect(keys(fresh(asking))).toEqual(["transaction"])
		const book = cap({ type: "data", addressBook: true })
		const noCall = buildCapabilityItems(params({ delta: [book], heldGrants: [accounts(true), txListed], consent: { broad: false } }))
		expect(keys(fresh(noCall))).toEqual(["address-book"])
	})

	describe("a narrow new call pattern asked beside account listing, the authorizations held", () => {
		const heldGrants = [cap({ type: "accounts", canGet: false, canCreateAuthWit: true }), txListed]
		const listing = cap({ type: "accounts", canGet: true })
		const toB = [{ contract: B, function: "bid" }]

		test.each([
			["transaction", cap({ type: "transaction", scope: toB }), ["account-address", "authorizations", "transaction"]],
			["simulation", cap({ type: "simulation", transactions: { scope: toB } }), ["account-address", "simulation", "authorizations"]],
		])(
			"a %s pattern under a consent On: the authorizations row is among the new rows, On, its switch sent",
			(_type, pattern, expected) => {
				const p = params({ delta: [listing, pattern], heldGrants, existingGrants: heldGrants, consent: { broad: false } })
				const rows = buildCapabilityItems(p)
				expect(keys(fresh(rows))).toEqual(expected)
				const row = newRow(rows, "authorizations")
				expect(row).toMatchObject({ capId: "accounts", selected: true })
				expect(line(row)).toBe("Nulo signs its authorizations without asking.")
				expect(grant(rows, p).authorizationsWithoutAsking).toBe(true)
			},
		)

		test("under a consent that is asking: no authorizations row, and no switch sent", () => {
			const p = params({ delta: [listing, cap({ type: "transaction", scope: toB })], heldGrants, existingGrants: heldGrants })
			const rows = buildCapabilityItems(p)
			expect(keys(fresh(rows))).toEqual(["account-address", "transaction"])
			expect(grant(rows, p)).toEqual({ granted: [{ type: "accounts" }, { type: "transaction" }], rejected: [] })
		})
	})

	test("a membership-only widening shares an account the consent would sign for, so its row comes back On", () => {
		const rows = buildCapabilityItems(
			params({
				delta: [accounts(true)],
				heldGrants: [accounts(true), txListed],
				accountsMembershipOnly: true,
				offersAccount: true,
				consent: { broad: false },
			}),
		)
		expect(keys(fresh(rows))).toEqual(["account-address", "authorizations"])
		expect(newRow(rows, "authorizations").selected).toBe(true)
	})

	test("a request that also adds a flag, while the picker offers an account to share, brings the consent back On", () => {
		const heldGrants = [cap({ type: "accounts", canCreateAuthWit: true }), txListed]
		const p = params({ delta: [cap({ type: "accounts", canGet: true })], heldGrants, offersAccount: true, consent: { broad: false } })
		const rows = buildCapabilityItems(p)
		expect(keys(fresh(rows))).toEqual(["account-address", "authorizations"])
		expect(newRow(rows, "authorizations").selected).toBe(true)
		expect(keys(fresh(buildCapabilityItems({ ...p, offersAccount: false })))).toEqual(["account-address"])
	})

	test("a data request with an empty private-events list shows only the address book", () => {
		const rows = buildCapabilityItems(params({ delta: [cap({ type: "data", addressBook: true, privateEvents: { contracts: [] } })] }))
		expect(keys(fresh(rows))).toEqual(["address-book"])
	})

	test("the picker offers an account to share only when one is not held, however its address is cased", () => {
		const held = `0x${"2a".repeat(32)}`
		const other = `0x${"2b".repeat(32)}`
		const ask = (available: string[]) =>
			windowParamsOf(
				{
					sessionId: "s1",
					manifest: {},
					delta: [],
					existingGrants: [],
					availableAccounts: available.map((address) => ({ address, name: "Main", chainId: 1 })),
					grantedAccounts: [held.toUpperCase().replace("0X", "0x")],
				},
				"Testnet",
			).offersAccount
		expect(ask([held])).toBe(false)
		expect(ask([held, other])).toBe(true)
		expect(ask([])).toBe(false)
	})

	test("adding an account while the scopes widen to any contract brings the narrow consent back, Off", () => {
		const heldGrants = [accounts(true), txListed]
		const p = params({
			delta: [txAny, accounts(true)],
			existingGrants: heldGrants,
			heldGrants,
			accountsMembershipOnly: true,
			offersAccount: true,
			consent: { broad: false },
		})
		const rows = buildCapabilityItems(p)
		expect(keys(fresh(rows))).toEqual(["account-address", "authorizations", "transaction"])
		const row = newRow(rows, "authorizations")
		expect(row).toMatchObject({ selected: false })
		expect(line(row)).toBe("You confirm each authorization first. Off because it listed any contract.")
		expect(grant(rows, p)).toEqual({
			granted: [{ type: "transaction" }, { type: "accounts" }],
			rejected: [],
			authorizationsWithoutAsking: false,
		})
	})

	test("data is two rows; private events on any contract start Off", () => {
		const data = cap({ type: "data", addressBook: true, privateEvents: { contracts: "*" } })
		const rows = buildCapabilityItems(params({ delta: [data] }))
		expect(rows.map((row) => [row.entry.key, row.entry.title, row.selected, row.capId])).toEqual([
			["address-book", "See your address book", true, "data"],
			["private-events", "See private events from any contract", false, "data"],
		])
		expect(rows.map(line)).toEqual(["Every name and address you saved.", "Not shared. The app may ask again later."])
	})

	test("private events from contracts outside every call scope start Off", () => {
		const [row] = buildCapabilityItems(params({ delta: [cap({ type: "data", privateEvents: { contracts: [A] } })] }))
		expect([row.entry.title, row.selected, line(row)]).toEqual([
			"See private events from 1 contract",
			false,
			"Not shared. The app may ask again later.",
		])
	})

	test("private events from contracts its calls reach start On, from the request or a held grant", () => {
		const events = cap({ type: "data", privateEvents: { contracts: [A] } })
		const asked = newRow(buildCapabilityItems(params({ delta: [events, simListed] })), "private-events")
		const held = newRow(
			buildCapabilityItems(params({ delta: [events], heldGrants: [txListed], existingGrants: [txListed] })),
			"private-events",
		)
		expect([asked.selected, line(asked)]).toEqual([
			true,
			"Private messages its contracts sent to your accounts, like a transfer you received.",
		])
		expect(held.selected).toBe(true)
	})

	test("private events held in another case add no row: only the address book is new", () => {
		const heldData = cap({ type: "data", privateEvents: { contracts: [`0x${A.slice(2).toUpperCase()}`] } })
		const asked = cap({ type: "data", addressBook: true, privateEvents: { contracts: [A] } })
		const rows = buildCapabilityItems(params({ delta: [asked], heldGrants: [heldData] }))
		expect(keys(fresh(rows))).toEqual(["address-book"])
	})

	test("the address book and unknown rows are flagged when the grants after Allow reach any contract", () => {
		const data = cap({ type: "data", addressBook: true })
		const broad = buildCapabilityItems(params({ delta: [data, unknownA], heldGrants: [txAny] }))
		expect(fresh(broad).map((row) => [row.entry.key, row.entry.flagged])).toEqual([
			["address-book", true],
			["unknown", true],
		])
		const listed = buildCapabilityItems(params({ delta: [data, unknownA], heldGrants: [txListed] }))
		expect(fresh(listed).map((row) => row.entry.flagged)).toEqual([false, false])
	})

	test("unknown types are one row, Off, with the counted title, its switch and no type of its own", () => {
		const rows = buildCapabilityItems(params({ delta: [unknownA, txListed, unknownB], reRequested: new Set(["experimental_v3"]) }))
		const row = newRow(rows, "unknown")
		expect(row).toMatchObject({ selected: false, reRequested: true })
		expect(row.entry).toMatchObject({ title: "Use 2 permissions Nulo doesn't recognize", switchLabel: "Unknown permission" })
		expect(row.capId).toBeUndefined()
		expect(line(row)).toBe("Nulo can't tell you what it allows.")
	})

	test("the re-requested mark sits on each new row of a type with a stored rejection", () => {
		const data = cap({ type: "data", addressBook: true, privateEvents: { contracts: [A] } })
		const rows = buildCapabilityItems(params({ delta: [data, txListed], reRequested: new Set(["data"]) }))
		expect(rows.map((row) => [row.entry.key, row.reRequested])).toEqual([
			["address-book", true],
			["private-events", true],
			["transaction", false],
		])
	})
})

describe("the held rows", () => {
	const toolsApp = [accounts(true), simListed, cap({ type: "contracts", contracts: [A], canRegister: true }), txListed]

	test("every stored grant folds, read-only, in the row list's order: four permissions, five rows", () => {
		const rows = buildCapabilityItems(
			params({
				delta: [cap({ type: "data", addressBook: true })],
				heldGrants: toolsApp,
				consent: { broad: false },
			}),
		)
		expect(keys(fresh(rows))).toEqual(["address-book"])
		expect(held(rows).map((row) => [row.entry.key, row.entry.title, line(row)])).toEqual([
			["account-address", "Let this app list all your accounts", "It always knows the account you connect with."],
			["simulation", "Run simulations and read the results", "Results can include your private balances."],
			["contracts", "Add contracts to your wallet", ""],
			["authorizations", "Act for you in transactions you approve", "Nulo signs its authorizations without asking."],
			["transaction", "Every transaction, on 1 contract", ""],
		])
		expect(held(rows).every((row) => row.entry.switchLabel === undefined && row.selected && !row.reRequested)).toBe(true)
	})

	test.each([
		["the first", [txKeyed, txListed]],
		["the second", [txListed, txKeyed]],
	])(
		"two held transaction records fold into one row, with the keyed-funds line when %s lists additional scopes",
		(_which, heldGrants) => {
			const rows = buildCapabilityItems(params({ heldGrants }))
			expect(held(rows).map((row) => [row.entry.key, row.entry.title, line(row)])).toEqual([
				[
					"transaction",
					"Every transaction, on 2 contracts",
					"Can also use funds held in contracts this app added with their own keys.",
				],
			])
		},
	)

	test("a held accounts grant without canGet folds no address row", () => {
		const rows = buildCapabilityItems(params({ heldGrants: [cap({ ...accounts(true), canGet: false }), txListed] }))
		expect(keys(held(rows))).toEqual(["authorizations", "transaction"])
	})

	test("the folded authorizations row reads the snapshot's consent over the held grants", () => {
		const off = held(buildCapabilityItems(params({ heldGrants: [accounts(true), txListed] })))
		expect(line(off.find((row) => row.entry.key === "authorizations")!)).toBe("You confirm each authorization first.")
		const broad = held(buildCapabilityItems(params({ heldGrants: [accounts(true), txAny], consent: { broad: true } })))
		expect(line(broad.find((row) => row.entry.key === "authorizations")!)).toBe("For any call, on any contract.")
	})

	test("a held data half the request does not newly ask for folds, and so does the half it widens", () => {
		const heldData = cap({ type: "data", addressBook: true, privateEvents: { contracts: [A] } })
		const asked = cap({ type: "data", addressBook: true, privateEvents: { contracts: "*" } })
		const rows = buildCapabilityItems(params({ delta: [asked], heldGrants: [heldData], reRequested: new Set(["data"]) }))
		expect(rows.map((row) => [row.entry.key, row.entry.title, row.isNew, row.reRequested])).toEqual([
			["private-events", "See private events from any contract", true, true],
			["address-book", "See your address book", false, false],
			["private-events", "See private events from 1 contract", false, false],
		])
	})

	test("the held rows come from every stored grant, never from the echo list", () => {
		const heldData = cap({ type: "data", addressBook: true, privateEvents: { contracts: [A] } })
		const rows = buildCapabilityItems(params({ delta: [txAny], existingGrants: [heldData, txListed], heldGrants: [heldData] }))
		expect(keys(held(rows))).toEqual(["address-book", "private-events"])
	})

	test("held unknown types fold as one unknown row", () => {
		const rows = buildCapabilityItems(params({ heldGrants: [unknownA, unknownB] }))
		expect(rows).toHaveLength(1)
		expect(rows[0].isNew).toBe(false)
		expect(rows[0].entry.title).toBe("Use 2 permissions Nulo doesn't recognize")
		expect(rows[0].capId).toBeUndefined()
	})
})

describe("the grant", () => {
	test("the grant selects delta types only: no content, and no held grant echoed", () => {
		const p = params({ delta: [txAny, contracts], existingGrants: [txListed, simListed], heldGrants: [txListed, simListed] })
		expect(grant(buildCapabilityItems(p), p)).toEqual({ granted: [{ type: "transaction" }, { type: "contracts" }], rejected: [] })
	})

	test("the selection names types and data fields only, though the delta carries accounts, contracts, functions and scopes", () => {
		const delta = [
			cap({ type: "accounts", canGet: true, canCreateAuthWit: true, accounts: [{ alias: "Alice", item: A }] }),
			cap({ type: "contracts", contracts: [A, B], canRegister: true, canGetMetadata: true }),
			cap({ type: "contractClasses", classes: [C], canGetMetadata: true }),
			cap({
				type: "simulation",
				transactions: { scope: [{ contract: A, function: "transfer" }] },
				utilities: { scope: [{ contract: B, function: "balance_of_private" }] },
			}),
			txKeyed,
			cap({ type: "data", addressBook: true, privateEvents: { contracts: [A] } }),
		]
		const p = params({ delta })
		expect(grant(buildCapabilityItems(p), p)).toEqual({
			granted: [
				{ type: "accounts" },
				{ type: "contracts" },
				{ type: "contractClasses" },
				{ type: "simulation" },
				{ type: "transaction" },
				{ type: "data", addressBook: true, privateEvents: true },
			],
			rejected: [],
			authorizationsWithoutAsking: true,
		})
	})

	test("canCreateAuthWit is granted as requested with the switch Off; the switch rides beside it", () => {
		const p = params({ delta: [accounts(true), txListed] })
		const rows = buildCapabilityItems(p)
		setSwitch(rows, "authorizations", false)
		expect(grant(rows, p)).toEqual({
			granted: [{ type: "accounts" }, { type: "transaction" }],
			rejected: [],
			authorizationsWithoutAsking: false,
		})
		setSwitch(rows, "authorizations", true)
		expect(grant(rows, p).authorizationsWithoutAsking).toBe(true)
	})

	test("no switch shown, no switch value sent: no scope, and a membership-only widening while asking", () => {
		const noScope = params({ delta: [accounts(true), contracts] })
		expect(grant(buildCapabilityItems(noScope), noScope)).not.toHaveProperty("authorizationsWithoutAsking")
		const membership = params({
			delta: [accounts(true)],
			heldGrants: [accounts(true), txListed],
			accountsMembershipOnly: true,
			offersAccount: true,
		})
		expect(grant(buildCapabilityItems(membership), membership)).toEqual({ granted: [{ type: "accounts" }], rejected: [] })
	})

	test("the widened consent's row sends its switch although accounts are not asked for", () => {
		const p = params({ delta: [txAny], heldGrants: [accounts(true), txListed], consent: { broad: false } })
		expect(grant(buildCapabilityItems(p), p)).toEqual({
			granted: [{ type: "transaction" }],
			rejected: [],
			authorizationsWithoutAsking: false,
		})
	})

	test("accounts go only once the picker has a selection", () => {
		const p = params({ delta: [accounts(false)] })
		expect(grant(buildCapabilityItems(p), p, false)).toEqual({ granted: [], rejected: ["accounts"] })
	})

	test("unknown types are granted all or none", () => {
		const p = params({ delta: [unknownA, unknownB] })
		const rows = buildCapabilityItems(p)
		expect(grant(rows, p)).toEqual({ granted: [], rejected: ["experimental_v2", "experimental_v3"] })
		setSwitch(rows, "unknown", true)
		expect(grant(rows, p)).toEqual({ granted: [{ type: "experimental_v2" }, { type: "experimental_v3" }], rejected: [] })
	})

	test("a first data grant with both rows Off is rejected; never a data grant with neither field", () => {
		const p = params({ delta: [cap({ type: "data", addressBook: true, privateEvents: { contracts: [A] } })] })
		const rows = buildCapabilityItems(p)
		setSwitch(rows, "address-book", false)
		setSwitch(rows, "private-events", false)
		expect(grant(rows, p)).toEqual({ granted: [], rejected: ["data"] })
	})

	test("a first data grant selects only the rows left On", () => {
		const p = params({ delta: [cap({ type: "data", addressBook: true, privateEvents: { contracts: "*" } })] })
		expect(grant(buildCapabilityItems(p), p)).toEqual({ granted: [{ type: "data", addressBook: true }], rejected: [] })
	})

	describe("a data record held with the address book and private events from A, asked for any contract", () => {
		const heldData = cap({ type: "data", addressBook: true, privateEvents: { contracts: [A] } })
		const asked = cap({ type: "data", addressBook: true, privateEvents: { contracts: "*" } })
		const p = params({ delta: [asked], existingGrants: [heldData], heldGrants: [heldData] })

		test("private events left Off: the type is rejected and the held record stays", () => {
			expect(grant(buildCapabilityItems(p), p)).toEqual({ granted: [], rejected: ["data"] })
		})

		test("private events On: only that field is selected; the held address book is not a new row", () => {
			const rows = buildCapabilityItems(p)
			setSwitch(rows, "private-events", true)
			expect(grant(rows, p)).toEqual({ granted: [{ type: "data", privateEvents: true }], rejected: [] })
		})
	})

	describe("a data record held with private events from A, asked for the address book and A and B", () => {
		const heldData = cap({ type: "data", privateEvents: { contracts: [A] } })
		const p = params({
			delta: [cap({ type: "data", addressBook: true, privateEvents: { contracts: [A, B] } })],
			existingGrants: [heldData],
			heldGrants: [heldData],
		})
		const decide = (book: boolean, events: boolean) => {
			const rows = buildCapabilityItems(p)
			setSwitch(rows, "address-book", book)
			setSwitch(rows, "private-events", events)
			return grant(rows, p)
		}

		test.each([
			[true, false, { type: "data", addressBook: true }],
			[false, true, { type: "data", privateEvents: true }],
			[true, true, { type: "data", addressBook: true, privateEvents: true }],
		])("address book %s, private events %s", (book, events, selected) => {
			expect(decide(book, events)).toEqual({ granted: [selected], rejected: [] })
		})

		test("both Off: the type is rejected", () => {
			expect(decide(false, false)).toEqual({ granted: [], rejected: ["data"] })
		})
	})
})

describe("the stored size", () => {
	// Copied from apps/playground/src/lib/bundles.ts: its two largest once stored.
	const TOKEN = `0x${"1b".repeat(32)}`
	const listed = [{ contract: TOKEN, function: "transfer_public_to_public" }]
	const BUNDLES: Array<[string, unknown[]]> = [
		[
			"full",
			[
				{ type: "accounts", canGet: true, canCreateAuthWit: true },
				{ type: "contracts", contracts: "*", canRegister: true, canGetMetadata: true },
				{ type: "contractClasses", classes: "*", canGetMetadata: true },
				{ type: "simulation", transactions: { scope: "*" }, utilities: { scope: "*" } },
				{ type: "transaction", scope: "*" },
				{ type: "data", addressBook: true, privateEvents: { contracts: "*" } },
			],
		],
		[
			"transaction-listed",
			[
				{ type: "accounts", canGet: true, canCreateAuthWit: true },
				{ type: "transaction", scope: listed },
				{ type: "simulation", transactions: { scope: listed } },
				{ type: "contracts", contracts: [TOKEN], canRegister: true, canGetMetadata: true },
			],
		],
	]

	test.each(BUNDLES)("the playground's %s bundle, approved on a fresh row, stores well under the ceiling", (_id, capabilities) => {
		const stored = joinGrants([], capabilities, 1_765_000_000_000)
		expect(stored.length).toBeGreaterThanOrEqual(capabilities.length)
		expect(grantsBytes(stored, [])).toBeLessThan(GRANTS_CEILING_BYTES)
	})
})
