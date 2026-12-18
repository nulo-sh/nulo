import fc from "fast-check"
import { describe, expect, test } from "vitest"
import { PermissionsFullError } from "@nulo/extension-messaging/errors"
import { applyCapabilityDecisionTo } from "./capability-decision"
import type { Capability, GrantedCapabilityRecord } from "./capabilities"
import {
	addsCallsOrSigners,
	admits,
	consentFingerprint,
	coversRequest,
	foldForDisplay,
	GRANTS_CEILING_BYTES,
	grantsBytes,
	grantsChanged,
	joinGrants,
} from "./grant-join"
import type { MethodName } from "./method-descriptors"
import { enforceScopeWithSession } from "./scope-enforcement"

const hex = (byte: string) => `0x${byte.repeat(32)}`
const C1 = hex("0a")
const C2 = hex("0b")
const C3 = hex("0c")
const FRESH = hex("0d")
const E1 = hex("1e")
const E2 = hex("2e")
// Every probe address is a field element: one above the modulus is refused by every grant and so tells two apart by nothing.
const E3 = hex("1f")
const S1 = "aztec:0:0x01"
const S2 = "aztec:0:0x02"
const S3 = "aztec:0:0x03"
const cap = (value: object) => value as Capability
const record = (capability: Capability, grantedAt = 1): GrantedCapabilityRecord => ({ capability, grantedAt })
const caps = (held: readonly Capability[], additions: readonly unknown[] = []) =>
	joinGrants(
		held.map((c) => record(c)),
		additions,
		2,
	).map((g) => g.capability)

// ── The checkers as the oracle ─────────────────────────────────────────

type Probe = { method: MethodName; args: unknown[] }

const CALLS = [C1, C2, C3, FRESH].flatMap((to) => ["f", "g", "h"].map((name) => ({ to, name })))
const CALL_LISTS = [...CALLS.map((call) => [call]), ...CALLS.flatMap((a, i) => CALLS.slice(i + 1).map((b) => [a, b]))]
const KEYED_SETS = [[], [E1], [E2], [E3], [E1, E2], [E1, E3], [E2, E3]]

const callProbes = (method: "sendTx" | "simulateTx"): Probe[] =>
	CALL_LISTS.flatMap((calls) => KEYED_SETS.map((keyed) => ({ method, args: [{ calls }, { additionalScopes: keyed }] })))

/** A transaction or simulation-transactions record, even an empty one, narrows `createAuthWit` to the
 *  call scopes held, so these probe what a record takes away as well as what it gives. */
const authWitProbes: Probe[] = [
	...CALLS.map((call) => ({ method: "createAuthWit" as const, args: [S1, { caller: C3, call }] })),
	...[C1, C2, C3, FRESH].map((consumer) => ({ method: "createAuthWit" as const, args: [S1, { consumer, innerHash: "0x01" }] })),
]
const SIGNER = cap({ type: "accounts", canCreateAuthWit: true })

const PROBES: Record<Capability["type"], Probe[]> = {
	transaction: [...callProbes("sendTx"), ...authWitProbes],
	simulation: [
		...callProbes("simulateTx"),
		...authWitProbes,
		...CALLS.flatMap((call) => KEYED_SETS.map((keyed) => ({ method: "executeUtility" as const, args: [call, { scopes: keyed }] }))),
	],
	contracts: [C1, C2, C3, FRESH].flatMap((address) => [
		{ method: "registerContract" as const, args: [{ address }] },
		{ method: "getContractMetadata" as const, args: [address] },
	]),
	contractClasses: [C1, C2, C3, FRESH].map((id) => ({ method: "getContractClassMetadata" as const, args: [id] })),
	data: [
		{ method: "getAddressBook", args: [] },
		...[C1, C2, C3, FRESH].map((contractAddress) => ({ method: "getPrivateEvents" as const, args: [{}, { contractAddress }] })),
	],
	accounts: [
		{ method: "getAccounts", args: [] },
		...[S1, S2, S3].map((from) => ({ method: "createAuthWit" as const, args: [from, { caller: C3, call: { to: C1, name: "f" } }] })),
	],
}

function admitted(grants: readonly Capability[], probe: Probe): boolean {
	const signs = probe.method === "createAuthWit" && !grants.some((c) => c.type === "accounts")
	try {
		enforceScopeWithSession(
			probe.method,
			probe.args,
			(signs ? [...grants, SIGNER] : grants).map((c) => record(c)),
			new Set(),
			[E1, E2, E3],
		)
		return true
	} catch {
		return false
	}
}

/** What the checkers admit over `grants`, a type's probes at a time. */
const rights = (type: Capability["type"], grants: readonly Capability[]) =>
	PROBES[type].filter((probe) => admitted(grants, probe)).map((probe) => JSON.stringify(probe))

// ── Generators ─────────────────────────────────────────────────────────

const address = fc.constantFrom(C1, C2, C3, C1.toUpperCase().replace("0X", "0x"))
const list = fc.oneof(fc.constant("*" as const), fc.uniqueArray(address, { maxLength: 3 }))
const keyedList = fc.option(fc.oneof(fc.constant("*" as const), fc.subarray([E1, E2])), { nil: undefined })
const pattern = fc
	.record({ contract: fc.oneof(fc.constant("*"), address), function: fc.constantFrom("*", "f", "g"), listed: keyedList })
	.map(({ contract, function: fn, listed }) => ({
		contract,
		function: fn,
		...(listed !== undefined ? { additionalScopes: listed } : {}),
	}))
const scope = fc.oneof({ weight: 1, arbitrary: fc.constant("*" as const) }, { weight: 4, arbitrary: fc.array(pattern, { maxLength: 3 }) })
const flag = fc.option(fc.boolean(), { nil: undefined })
const defined = (entries: Record<string, unknown>) => Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== undefined))

const ARBITRARY: Record<Capability["type"], fc.Arbitrary<Capability>> = {
	transaction: scope.map((s) => cap({ type: "transaction", scope: s })),
	simulation: fc
		.record({ transactions: fc.option(scope, { nil: undefined }), utilities: fc.option(scope, { nil: undefined }) })
		.map(({ transactions, utilities }) =>
			cap(
				defined({
					type: "simulation",
					transactions: transactions && { scope: transactions },
					utilities: utilities && { scope: utilities },
				}),
			),
		),
	// A contracts record with neither flag is never stored: the dispatcher answers it as asked.
	contracts: fc
		.record({ contracts: list, canRegister: flag, canGetMetadata: flag })
		.filter((r) => r.canRegister === true || r.canGetMetadata === true)
		.map((r) => cap(defined({ type: "contracts", ...r }))),
	contractClasses: fc.record({ classes: list, canGetMetadata: fc.boolean() }).map((r) => cap({ type: "contractClasses", ...r })),
	data: fc
		.record({ addressBook: flag, events: fc.option(list, { nil: undefined }) })
		.filter((r) => r.addressBook === true || r.events === "*" || (r.events?.length ?? 0) > 0)
		.map((r) => cap(defined({ type: "data", addressBook: r.addressBook, privateEvents: r.events && { contracts: r.events } }))),
	accounts: fc.record({ canGet: flag, canCreateAuthWit: flag, signers: fc.option(fc.subarray([S1, S2]), { nil: undefined }) }).map((r) =>
		cap(
			defined({
				type: "accounts",
				canGet: r.canGet,
				canCreateAuthWit: r.canCreateAuthWit,
				accounts: r.signers?.map((item) => ({ alias: "x", item })),
			}),
		),
	),
}

const TYPES = Object.keys(ARBITRARY) as Capability["type"][]
const RUNS = { numRuns: 500 }
// Each run walks every probe of its type through the checkers; 500 runs take seconds, not milliseconds.
const PROPERTY_TIMEOUT_MS = 120_000

// ── Properties ─────────────────────────────────────────────────────────

describe.each(TYPES)("the join of %s records", (type) => {
	const records = fc.array(ARBITRARY[type], { minLength: 1, maxLength: 4 })

	test(
		"admits exactly what the records admit apart: nothing taken away (J1), nothing unshown added (J2)",
		() => {
			fc.assert(
				fc.property(records, (held) => {
					expect(rights(type, caps(held))).toEqual(rights(type, held))
				}),
				RUNS,
			)
		},
		PROPERTY_TIMEOUT_MS,
	)

	test(
		"stores the same records whatever order the approvals land in, and adding one twice changes nothing (J3)",
		() => {
			fc.assert(
				fc.property(records, records, records, (a, b, c) => {
					const left = caps(caps(caps(a), b), c)
					expect(caps(caps(caps(c), a), b)).toEqual(left)
					expect(caps(a, caps(b, c))).toEqual(left)
					expect(caps(left, left)).toEqual(left)
				}),
				RUNS,
			)
		},
		PROPERTY_TIMEOUT_MS,
	)

	test(
		"`admits` says what the checkers say: holding the request beside the record changes no right",
		() => {
			fc.assert(
				fc.property(ARBITRARY[type], ARBITRARY[type], (held, requested) => {
					const unchanged = JSON.stringify(rights(type, [held, requested])) === JSON.stringify(rights(type, [held]))
					expect(admits(held, requested)).toBe(unchanged)
				}),
				RUNS,
			)
		},
		PROPERTY_TIMEOUT_MS,
	)

	test(
		"a covered request gives no right the held records do not (J4)",
		() => {
			fc.assert(
				fc.property(records, ARBITRARY[type], (held, requested) => {
					fc.pre(coversRequest(held, requested))
					const heldRights = new Set(rights(type, held))
					expect(rights(type, [...held, requested]).every((probe) => heldRights.has(probe))).toBe(true)
				}),
				RUNS,
			)
		},
		PROPERTY_TIMEOUT_MS,
	)
})

// ── The normal form, one case per rule ─────────────────────────────────

describe("the normal form", () => {
	test("simulation: a record without a transactions branch never stands in for an empty one, which narrows signing", () => {
		const empty = cap({ type: "simulation", transactions: { scope: [] } })
		const joined = caps([SIGNER, empty], [{ type: "simulation", utilities: { scope: [{ contract: C1, function: "u" }] } }])
		expect(joined).toContainEqual(empty)
		const intent = [S1, { caller: C3, call: { to: C2, name: "g" } }]
		expect(admitted(joined, { method: "createAuthWit", args: intent })).toBe(false)
	})

	test("accounts: one record; flags joined; the signer list kept beside canCreateAuthWit only, aliases dropped, [] kept", () => {
		expect(
			caps(
				[cap({ type: "accounts", canGet: true, accounts: [{ alias: "a", item: S1 }] })],
				[{ type: "accounts", canCreateAuthWit: true, accounts: [] }],
			),
		).toEqual([{ type: "accounts", canGet: true, canCreateAuthWit: true, accounts: [] }])
		expect(
			caps(
				[cap({ type: "accounts", canCreateAuthWit: true, accounts: [{ item: S2 }] })],
				[{ type: "accounts", canCreateAuthWit: true }],
			),
		).toEqual([{ type: "accounts", canCreateAuthWit: true }])
		expect(caps([cap({ type: "accounts", canGet: false, canCreateAuthWit: false })])).toEqual([
			{ type: "accounts", canGet: false, canCreateAuthWit: false },
		])
	})

	test("contracts: one address set per flag, merged when both flags hold the same set", () => {
		expect(
			caps(
				[cap({ type: "contracts", contracts: [C2], canRegister: true })],
				[{ type: "contracts", contracts: [C1], canGetMetadata: true }],
			),
		).toEqual([
			{ type: "contracts", contracts: [C1], canGetMetadata: true },
			{ type: "contracts", contracts: [C2], canRegister: true },
		])
		expect(
			caps(
				[cap({ type: "contracts", contracts: [C1.toUpperCase().replace("0X", "0x")], canRegister: true, canGetMetadata: true })],
				[{ type: "contracts", contracts: [C1], canRegister: true }],
			),
		).toEqual([{ type: "contracts", contracts: [C1], canRegister: true, canGetMetadata: true }])
	})

	test("contract classes: the union of classes held with the flag; with none, one inert record", () => {
		expect(caps([cap({ type: "contractClasses", classes: [C1], canGetMetadata: false })])).toEqual([
			{ type: "contractClasses", classes: [], canGetMetadata: false },
		])
		expect(
			caps(
				[cap({ type: "contractClasses", classes: [C2], canGetMetadata: true })],
				[{ type: "contractClasses", classes: "*", canGetMetadata: true }],
			),
		).toEqual([{ type: "contractClasses", classes: "*", canGetMetadata: true }])
	})

	test("data: one record, the address book either, private events the union", () => {
		expect(
			caps(
				[cap({ type: "data", privateEvents: { contracts: [C2] } })],
				[{ type: "data", addressBook: true, privateEvents: { contracts: [C1] } }],
			),
		).toEqual([{ type: "data", addressBook: true, privateEvents: { contracts: [C1, C2] } }])
	})

	test("transaction: one record per window; a record another admits is dropped; an empty scope stays alone", () => {
		const narrow = cap({ type: "transaction", scope: [{ contract: C1, function: "f" }] })
		const wide = cap({ type: "transaction", scope: [{ contract: C1, function: "*" }] })
		const other = cap({ type: "transaction", scope: [{ contract: C2, function: "g" }] })
		expect(caps([narrow, other], [wide])).toEqual([wide, other])
		expect(caps([cap({ type: "transaction", scope: [] })])).toEqual([{ type: "transaction", scope: [] }])
		expect(caps([cap({ type: "transaction", scope: [] })], [narrow])).toEqual([narrow])
	})

	test("transaction: records admitting each other keep the one whose JSON sorts first, in any order", () => {
		const star = cap({ type: "transaction", scope: "*" })
		const pattern = cap({ type: "transaction", scope: [{ contract: "*", function: "*" }] })
		expect(caps([star], [pattern])).toEqual(caps([pattern], [star]))
		expect(caps([star], [pattern])).toHaveLength(1)
	})

	test("simulation: one record per branch; a bare record stays only alone", () => {
		const both = cap({
			type: "simulation",
			transactions: { scope: [{ contract: C1, function: "f" }] },
			utilities: { scope: [{ contract: C2, function: "g" }] },
		})
		expect(caps([both])).toEqual([
			{ type: "simulation", transactions: { scope: [{ contract: C1, function: "f" }] } },
			{ type: "simulation", utilities: { scope: [{ contract: C2, function: "g" }] } },
		])
		expect(caps([cap({ type: "simulation" })])).toEqual([{ type: "simulation" }])
		expect(caps([cap({ type: "simulation" })], [both])).toHaveLength(2)
	})

	test("an unknown type is stored as asked, replacing a held record of the same type string", () => {
		const held = [record(cap({ type: "x-vendor", v: 1 })), record(cap({ type: "x-other" }))]
		expect(joinGrants(held, [{ type: "x-vendor", v: 2 }], 5).map((g) => g.capability)).toEqual([
			{ type: "x-other" },
			{ type: "x-vendor", v: 2 },
		])
	})

	test("a merged record that adds nothing keeps its held stamp, so a covered join changes nothing", () => {
		const held = [record(cap({ type: "data", addressBook: true }), 7)]
		const joined = joinGrants(held, [{ type: "data", addressBook: true }], 9)
		expect(joined).toEqual(held)
		expect(grantsChanged(held, joined)).toBe(false)
	})
})

describe("coverage", () => {
	test("several held records that admit a request only together do not cover it: the window asks (J4)", () => {
		const r1 = cap({
			type: "transaction",
			scope: [
				{ contract: C1, function: "f", additionalScopes: [E1] },
				{ contract: C2, function: "g" },
			],
		})
		const r2 = cap({
			type: "transaction",
			scope: [
				{ contract: C1, function: "f" },
				{ contract: C2, function: "g", additionalScopes: [E2] },
			],
		})
		const asked = cap({
			type: "transaction",
			scope: [
				{ contract: C1, function: "f", additionalScopes: [E1] },
				{ contract: C2, function: "g", additionalScopes: [E2] },
			],
		})
		expect(rights("transaction", [asked]).every((probe) => rights("transaction", [r1, r2]).includes(probe))).toBe(true)
		expect(coversRequest([r1, r2], asked)).toBe(false)
		expect(caps([r1, r2], [asked])).toEqual([asked])
	})

	test("a simulation request is covered branch by branch, a contracts request flag by flag", () => {
		const tx = cap({ type: "simulation", transactions: { scope: [{ contract: C1, function: "f" }] } })
		const util = cap({ type: "simulation", utilities: { scope: [{ contract: C2, function: "g" }] } })
		const both = cap({ ...tx, utilities: { scope: [{ contract: C2, function: "g" }] } } as object)
		expect(coversRequest([tx, util], both)).toBe(true)
		const register = cap({ type: "contracts", contracts: [C1], canRegister: true })
		const details = cap({ type: "contracts", contracts: [C1, C2], canGetMetadata: true })
		expect(
			coversRequest([register, details], cap({ type: "contracts", contracts: [C1], canRegister: true, canGetMetadata: true })),
		).toBe(true)
		expect(coversRequest([register, details], cap({ type: "contracts", contracts: [C2], canRegister: true }))).toBe(false)
	})
})

describe("the consent", () => {
	const authWit = cap({ type: "accounts", canGet: true, canCreateAuthWit: true })
	const tx = cap({ type: "transaction", scope: [{ contract: C1, function: "f" }] })

	test("a call scope, canCreateAuthWit or a signer is an addition; a flag or a covered call is not", () => {
		expect(
			addsCallsOrSigners([authWit, tx], [authWit, tx, cap({ type: "transaction", scope: [{ contract: C2, function: "g" }] })]),
		).toBe(true)
		expect(addsCallsOrSigners([cap({ type: "accounts", canGet: true }), tx], [authWit, tx])).toBe(true)
		const listed = cap({ type: "accounts", canCreateAuthWit: true, accounts: [{ item: S1 }] })
		expect(
			addsCallsOrSigners([listed], [cap({ type: "accounts", canCreateAuthWit: true, accounts: [{ item: S1 }, { item: S2 }] })]),
		).toBe(true)
		expect(addsCallsOrSigners([authWit, tx], [authWit, tx, cap({ type: "data", addressBook: true })])).toBe(false)
		expect(addsCallsOrSigners([cap({ type: "accounts", canCreateAuthWit: true }), tx], [authWit, tx])).toBe(false)
	})

	test("the fingerprint reads the normal form: a write that only normalises the row moves nothing", () => {
		const combined = cap({ type: "simulation", transactions: { scope: [{ contract: C1, function: "f" }] }, utilities: { scope: "*" } })
		const raw = [record(authWit), record(combined)]
		const normal = joinGrants(raw, [], 5)
		const fingerprint = (grants: GrantedCapabilityRecord[], accounts = [S1]) =>
			consentFingerprint({ grants, accounts, consent: { broad: false } })
		expect(fingerprint(normal)).toBe(fingerprint(raw))
		expect(fingerprint(raw, [S1, S2])).not.toBe(fingerprint(raw))
		expect(fingerprint(joinGrants(raw, [{ type: "transaction", scope: "*" }], 5))).not.toBe(fingerprint(raw))
	})
})

describe("the ceiling", () => {
	test("counts UTF-8 bytes of the grants and the marks as the row stores them", () => {
		const grants = [record(cap({ type: "x-é" }))]
		const marks = [{ capabilityType: "data", rejectedAt: 1 }]
		const expected = new TextEncoder().encode(JSON.stringify(grants)).length + new TextEncoder().encode(JSON.stringify(marks)).length
		expect(grantsBytes(grants, marks)).toBe(expected)
		expect(grantsBytes(grants, marks)).toBe(JSON.stringify(grants).length + JSON.stringify(marks).length + 1)
	})

	test("a decision landing exactly on the ceiling, counted in UTF-8 bytes, is stored; one byte more is refused (J5)", () => {
		const decide = (name: string) =>
			applyCapabilityDecisionTo(
				{ capabilityGrants: [] },
				{ addAccounts: [], aliasPatch: {}, additions: [{ type: name }], approvedTypes: [name], rejectedTypes: [] },
				1_700_000_000_000,
			)
		const room = GRANTS_CEILING_BYTES - grantsBytes([record(cap({ type: "" }), 1_700_000_000_000)], [])
		const exact = `${"é".repeat(Math.floor(room / 2))}${"a".repeat(room % 2)}`
		expect(grantsBytes(decide(exact).capabilityGrants, [])).toBe(GRANTS_CEILING_BYTES)
		expect(() => decide(`${exact}a`)).toThrow(PermissionsFullError)
	})

	test("a decision that changes no grant keeps an older row's records as stored, so normalising never passes the ceiling", () => {
		const combined = cap({
			type: "simulation",
			transactions: { scope: [{ contract: C1, function: "f" }] },
			utilities: { scope: "*" },
		})
		const pad = (n: number) => record(cap({ type: "x-pad", v: "x".repeat(n) } as object), 1_700_000_000_000)
		const base = grantsBytes([record(combined, 1_700_000_000_000), pad(0)], [])
		const row = { capabilityGrants: [record(combined, 1_700_000_000_000), pad(GRANTS_CEILING_BYTES - base)] }
		expect(grantsBytes(row.capabilityGrants, [])).toBe(GRANTS_CEILING_BYTES)
		const declined = applyCapabilityDecisionTo(
			row,
			{ addAccounts: [], aliasPatch: {}, additions: [], approvedTypes: [], rejectedTypes: ["x-new"] },
			1_700_000_000_001,
		)
		expect(declined.capabilityGrants.map((g) => g.capability)).toEqual(row.capabilityGrants.map((g) => g.capability))
		expect(grantsBytes(declined.capabilityGrants, declined.capabilityRejections)).toBeLessThanOrEqual(GRANTS_CEILING_BYTES)
	})

	test("one record per window stays near linear at the ceiling", () => {
		const records: GrantedCapabilityRecord[] = []
		for (let i = 1; grantsBytes(records, []) <= GRANTS_CEILING_BYTES; i++) {
			const contract = `0x${i.toString(16).padStart(64, "0")}`
			records.push(
				record(cap({ type: "transaction", scope: [{ contract, function: "bid", additionalScopes: [E1] }] }), 1_700_000_000_000),
			)
		}
		const started = performance.now()
		expect(joinGrants(records, [], 2)).toHaveLength(records.length)
		// About 7 ms measured on the lane host; quadratic comparison took 60.
		expect(performance.now() - started).toBeLessThan(1000)
	})
})

describe("the display fold", () => {
	test("call-scope records show as one row each type; `*` reads as {*, *}, so a listed scope still shows", () => {
		const a = cap({ type: "transaction", scope: [{ contract: C1, function: "f", additionalScopes: [E1] }] })
		const any = cap({ type: "transaction", scope: "*" })
		const contracts = [
			cap({ type: "contracts", contracts: [C1], canRegister: true }),
			cap({ type: "contracts", contracts: [C2], canGetMetadata: true }),
		]
		expect(foldForDisplay([a, ...contracts, any])).toEqual([
			{
				type: "transaction",
				scope: [
					{ contract: C1, function: "f", additionalScopes: [E1] },
					{ contract: "*", function: "*" },
				],
			},
			...contracts,
		])
	})
})
