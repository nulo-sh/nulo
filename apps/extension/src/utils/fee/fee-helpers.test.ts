import { afterEach, describe, expect, test, vi } from "vitest"
import { CHAIN_IDS } from "@/utils/chain-ids"
import { FpcType } from "@/wallet/services/fpc/spec"
import {
	buildFeeMethods,
	buildSettings,
	defaultSponsor,
	type FeeMethodOption,
	feeJuiceBridgeUrl,
	feePayerOf,
	feeQuestionKey,
	type GasBalances,
	feeScopeKey,
	formatGasBalance,
	isLiveFeeScope,
	liveFeeScope,
	menuOrder,
	resolveSavedSelection,
	settingsForMethod,
	shortfallFigures,
} from "./fee-helpers"

describe("fee-helpers/formatGasBalance", () => {
	test("returns '0' for zero raw value", () => {
		expect(formatGasBalance("0")).toBe("0")
	})

	test("scales by 1e18 for non-zero values", () => {
		expect(formatGasBalance(`${10 ** 18}`)).toBe("1")
	})

	test("handles null + undefined as zero", () => {
		expect(formatGasBalance(null)).toBe("0")
		expect(formatGasBalance(undefined)).toBe("0")
	})
})

describe("fee-helpers/buildSettings", () => {
	test("returns undefined when paymentMethod is missing", () => {
		expect(buildSettings(undefined)).toBeUndefined()
	})

	test("emits priorityLevel for non-default priorities", () => {
		const r = buildSettings({ kind: "fj" }, "fast")
		expect(r).toEqual({ paymentMethod: { kind: "fj" }, priorityLevel: "fast" })
	})

	test("omits priorityLevel for 'normal' priority", () => {
		const r = buildSettings({ kind: "fj" }, "normal")
		expect(r).toEqual({ paymentMethod: { kind: "fj" } })
	})

	test("omits priorityLevel when priority is undefined", () => {
		const r = buildSettings({ kind: "fj" })
		expect(r).toEqual({ paymentMethod: { kind: "fj" } })
	})
})

describe("fee-helpers/settingsForMethod", () => {
	const known = (publicFeeJuice: string, privateFeeJuice: string | null = null) => ({ publicFeeJuice, privateFeeJuice })

	test("undefined method yields undefined settings", () => {
		expect(settingsForMethod(undefined, "normal", known("1"))).toBeUndefined()
	})

	test("'fj' with zero public Fee Juice yields undefined", () => {
		expect(settingsForMethod({ type: "fj", title: "x", subtitle: "y" }, "normal", known("0"))).toBeUndefined()
	})

	test("'fj' with non-zero balance yields the FJ settings", () => {
		expect(settingsForMethod({ type: "fj", title: "x", subtitle: "y" }, "normal", known("1"))).toEqual({
			paymentMethod: { kind: "fj" },
		})
	})

	test("'fj' with non-default priority surfaces priorityLevel", () => {
		expect(settingsForMethod({ type: "fj", title: "x", subtitle: "y" }, "fast", known("1"))).toEqual({
			paymentMethod: { kind: "fj" },
			priorityLevel: "fast",
		})
	})

	test("'private_fpc' without fpc yields undefined", () => {
		expect(settingsForMethod({ type: "private_fpc", title: "x", subtitle: "y" }, "normal", known("1"))).toBeUndefined()
	})

	test("'private_fpc' with fpc but zero private balance yields undefined", () => {
		const m = { type: "private_fpc" as const, title: "x", subtitle: "y", fpc: { id: "p1", type: FpcType.PrivateFpc } }
		expect(settingsForMethod(m, "normal", known("1", "0"))).toBeUndefined()
	})

	test("'private_fpc' with fpc but null private balance yields undefined", () => {
		const m = { type: "private_fpc" as const, title: "x", subtitle: "y", fpc: { id: "p1", type: FpcType.PrivateFpc } }
		expect(settingsForMethod(m, "normal", known("1", null))).toBeUndefined()
	})

	test("'private_fpc' with fpc and non-zero private balance yields fpc settings", () => {
		const m = { type: "private_fpc" as const, title: "x", subtitle: "y", fpc: { id: "p1", type: FpcType.PrivateFpc } }
		expect(settingsForMethod(m, "normal", known("1", "1000"))).toEqual({
			paymentMethod: { kind: "fpc", fpcId: "p1" },
		})
	})

	test("Sponsored FPC encodes only the kind+fpcId", () => {
		const m = {
			type: "fpc" as const,
			title: "x",
			subtitle: "sponsored",
			fpc: { id: "s1", type: FpcType.DefaultSponsoredFpc },
		}
		expect(settingsForMethod(m, "normal", known("1"))).toEqual({
			paymentMethod: { kind: "fpc", fpcId: "s1" },
		})
	})
})

describe("fee-helpers/feeQuestionKey", () => {
	const ADDRESS = `0x${"0a".repeat(32)}`
	const sponsor = (over = {}): FeeMethodOption => ({
		type: "fpc",
		title: "Mine",
		subtitle: "sponsored",
		fpc: { id: "s2", type: FpcType.DefaultSponsoredFpc, name: "Mine", isProtocol: false, address: ADDRESS, ...over },
	})
	const fj: FeeMethodOption = { type: "fj", title: "Fee Juice", subtitle: "public" }
	const privateFj: FeeMethodOption = {
		type: "private_fpc",
		title: "Private",
		subtitle: "private",
		fpc: { id: "p1", type: FpcType.PrivateFpc },
	}
	const gas = (publicFeeJuice: string | null, privateFeeJuice: string | null): GasBalances => ({ publicFeeJuice, privateFeeJuice })
	const key = (m: FeeMethodOption, priority: string, balances: GasBalances | undefined) =>
		feeQuestionKey(m, settingsForMethod(m, priority, balances)!, balances)

	test("a sponsor's question ignores its name and the account's balances", () => {
		const asked = key(sponsor(), "normal", gas("5", "5"))
		expect(key(sponsor({ name: "Renamed" }), "normal", gas("5", "5"))).toBe(asked)
		expect(key(sponsor(), "normal", undefined)).toBe(asked)
		expect(key(sponsor(), "normal", gas("0", null))).toBe(asked)
	})

	test.each([
		["another priority", sponsor(), "fast", gas("5", "5")],
		["another row", sponsor({ id: "s3" }), "normal", gas("5", "5")],
		["the row's address edited", sponsor({ address: `0x${"0b".repeat(32)}` }), "normal", gas("5", "5")],
		["the row's protocol mark flipped", sponsor({ isProtocol: true }), "normal", gas("5", "5")],
	])("%s asks another estimate", (_, method, priority, balances) => {
		expect(key(method, priority, balances)).not.toBe(key(sponsor(), "normal", gas("5", "5")))
	})

	test("the account's own payers ask again when the balance they pay from changes, never the other one", () => {
		expect(key(fj, "normal", gas("5", "1"))).not.toBe(key(fj, "normal", gas("4", "1")))
		expect(key(fj, "normal", gas("5", "1"))).toBe(key(fj, "normal", gas("5", "2")))
		expect(key(privateFj, "normal", gas("1", "5"))).not.toBe(key(privateFj, "normal", gas("1", "4")))
		expect(key(privateFj, "normal", gas("1", "5"))).toBe(key(privateFj, "normal", gas("2", "5")))
	})
})

describe("fee-helpers/settingsForMethod — unknown balances (degraded init)", () => {
	// `undefined` balances = the read failed or timed out and a silent retry is
	// pending. Self-paid methods fail CLOSED on unknown: estimation simulates
	// with skipFeeEnforcement, so it would NOT catch an actually-zero balance —
	// an unverified self-paid send could reach proving only to be dropped at
	// the sequencer. Sponsored FPCs need no user balance and stay usable.
	test("'fj' with UNKNOWN balances fails closed", () => {
		expect(settingsForMethod({ type: "fj", title: "x", subtitle: "y" }, "normal", undefined)).toBeUndefined()
	})

	test("'private_fpc' with UNKNOWN balances fails closed even when a PrivateFPC is registered", () => {
		const m = { type: "private_fpc" as const, title: "x", subtitle: "y", fpc: { id: "p1", type: FpcType.PrivateFpc } }
		expect(settingsForMethod(m, "normal", undefined)).toBeUndefined()
	})

	test("Sponsored FPC is unaffected by unknown balances", () => {
		const m = { type: "fpc" as const, title: "x", subtitle: "sponsored", fpc: { id: "s1", type: FpcType.DefaultSponsoredFpc } }
		expect(settingsForMethod(m, "normal", undefined)).toEqual({
			paymentMethod: { kind: "fpc", fpcId: "s1" },
		})
	})
})

describe("fee-helpers/buildFeeMethods", () => {
	test("emits exactly FJ + private_fpc placeholders when no fpcs are registered", () => {
		const m = buildFeeMethods([])
		expect(m.map((x) => x.type)).toEqual(["fj", "private_fpc"])
	})

	test("private_fpc carries the registered PrivateFpc when present", () => {
		const fpcs = [{ id: "p1", type: FpcType.PrivateFpc, name: "MyPrivate", isProtocol: true }]
		const m = buildFeeMethods(fpcs)
		const priv = m.find((x) => x.type === "private_fpc")
		expect(priv?.title).toBe("MyPrivate")
		expect(priv?.fpc?.id).toBe("p1")
	})

	test("appends DefaultSponsoredFpc with 'sponsored' subtitle", () => {
		const fpcs = [{ id: "s1", type: FpcType.DefaultSponsoredFpc, name: "Sponsor" }]
		const m = buildFeeMethods(fpcs)
		const fpc = m.find((x) => x.fpc?.id === "s1")
		expect(fpc?.subtitle).toBe("sponsored")
		expect(fpc?.title).toBe("Sponsor")
	})

	test("does NOT emit any token_fpc / coming-soon placeholder", () => {
		const m = buildFeeMethods([])
		expect(m.find((x) => x.subtitle === "coming soon")).toBeUndefined()
	})

	test("PrivateFpc is not duplicated as a regular fpc entry", () => {
		const fpcs = [{ id: "p1", type: FpcType.PrivateFpc, name: "Private", isProtocol: true }]
		const m = buildFeeMethods(fpcs)
		const priv = m.filter((x) => x.fpc?.id === "p1")
		expect(priv).toHaveLength(1)
		expect(priv[0].type).toBe("private_fpc")
	})

	test("without gasBalances, fj + private_fpc are NOT marked disabled (loading state)", () => {
		const fpcs = [{ id: "p1", type: FpcType.PrivateFpc, name: "Private", isProtocol: true }]
		const m = buildFeeMethods(fpcs)
		const fj = m.find((x) => x.type === "fj")
		const priv = m.find((x) => x.type === "private_fpc")
		expect(fj?.disabled).toBeUndefined()
		expect(priv?.disabled).toBeUndefined()
	})

	test("with zero public balance, fj is disabled with 'no balance' reason", () => {
		const m = buildFeeMethods([], { publicFeeJuice: "0", privateFeeJuice: null })
		const fj = m.find((x) => x.type === "fj")
		expect(fj?.disabled).toBe(true)
		expect(fj?.disabledReason).toBe("no balance")
		expect(fj?.subtitle).toBe("public")
	})

	test("with non-zero public balance, fj is enabled", () => {
		const m = buildFeeMethods([], { publicFeeJuice: "1000", privateFeeJuice: null })
		const fj = m.find((x) => x.type === "fj")
		expect(fj?.disabled).toBeUndefined()
	})

	test("private_fpc without registered FPC is disabled with 'not available' reason", () => {
		const m = buildFeeMethods([], { publicFeeJuice: "1000", privateFeeJuice: "1000" })
		const priv = m.find((x) => x.type === "private_fpc")
		expect(priv?.disabled).toBe(true)
		expect(priv?.disabledReason).toBe("not available")
	})

	test("private_fpc with registered FPC but null private balance is disabled with the honest reason", () => {
		const fpcs = [{ id: "p1", type: FpcType.PrivateFpc, name: "Private", isProtocol: true }]
		const m = buildFeeMethods(fpcs, { publicFeeJuice: "1000", privateFeeJuice: null })
		const priv = m.find((x) => x.type === "private_fpc")
		expect(priv?.disabled).toBe(true)
		expect(priv?.disabledReason).toBe("couldn't check balance")
		expect(priv?.subtitle).toBe("private")
	})

	test("private_fpc with registered FPC but zero private balance is disabled with 'no balance'", () => {
		const fpcs = [{ id: "p1", type: FpcType.PrivateFpc, name: "Private", isProtocol: true }]
		const m = buildFeeMethods(fpcs, { publicFeeJuice: "1000", privateFeeJuice: "0" })
		const priv = m.find((x) => x.type === "private_fpc")
		expect(priv?.disabled).toBe(true)
		expect(priv?.disabledReason).toBe("no balance")
	})

	test("private_fpc with registered FPC and non-zero private balance is enabled", () => {
		const fpcs = [{ id: "p1", type: FpcType.PrivateFpc, name: "Private", isProtocol: true }]
		const m = buildFeeMethods(fpcs, { publicFeeJuice: "1000", privateFeeJuice: "1000" })
		const priv = m.find((x) => x.type === "private_fpc")
		expect(priv?.disabled).toBeUndefined()
	})
})

describe("fee-helpers/buildFeeMethods — what each row can spend", () => {
	const PRIVATE = { id: "p1", type: FpcType.PrivateFpc, name: "Private Fee Juice", isProtocol: true }
	const NULO_SPONSOR = { id: "s1", type: FpcType.DefaultSponsoredFpc, name: "Sponsored", isProtocol: true }
	const HAND_ADDED = { id: "s2", type: FpcType.DefaultSponsoredFpc, name: "Dev sponsor", isProtocol: false }
	/** Hundredths of a Fee Juice, in base units. */
	const FJ = (hundredths: string) => `${hundredths}${"0".repeat(16)}`
	const column = (m: FeeMethodOption) => (m.disabled && m.disabledReason ? m.disabledReason : m.spend)

	test.each([
		["not known yet", [PRIVATE], undefined, ["— FJ", "— FJ"]],
		["private unreadable", [PRIVATE], { publicFeeJuice: FJ("120"), privateFeeJuice: null }, ["1.2 FJ", "couldn't check balance"]],
		["public unreadable", [PRIVATE], { publicFeeJuice: null, privateFeeJuice: FJ("42") }, ["couldn't check balance", "0.42 FJ"]],
		["zero", [PRIVATE], { publicFeeJuice: "0", privateFeeJuice: "0" }, ["no balance", "no balance"]],
		["positive", [PRIVATE], { publicFeeJuice: FJ("120"), privateFeeJuice: FJ("42") }, ["1.2 FJ", "0.42 FJ"]],
		["no PrivateFPC, not known yet", [], undefined, ["— FJ", "not available"]],
		["no PrivateFPC", [], { publicFeeJuice: FJ("120"), privateFeeJuice: null }, ["1.2 FJ", "not available"]],
	] as const)("%s", (_, fpcs, balances, expected) => {
		const methods = buildFeeMethods([...fpcs, NULO_SPONSOR, HAND_ADDED], balances)
		expect(methods.map(column)).toEqual([...expected, "free", "—"])
	})

	test("each Fee Juice row keeps its balance as read; none for a leg that failed or before the read", () => {
		const balances = (gas?: GasBalances) => buildFeeMethods([PRIVATE, NULO_SPONSOR], gas).map((m) => m.balance)
		expect(balances({ publicFeeJuice: FJ("120"), privateFeeJuice: FJ("42") })).toEqual([FJ("120"), FJ("42"), undefined])
		expect(balances({ publicFeeJuice: null, privateFeeJuice: FJ("42") })).toEqual([undefined, FJ("42"), undefined])
		expect(balances(undefined)).toEqual([undefined, undefined, undefined])
	})

	test("titles: Public Fee Juice, then the FPCs' names, else Private Fee Juice and Sponsored", () => {
		const unnamed = { id: "s3", type: FpcType.DefaultSponsoredFpc, isProtocol: true }
		expect(buildFeeMethods([PRIVATE, NULO_SPONSOR, HAND_ADDED]).map((m) => m.title)).toEqual([
			"Public Fee Juice",
			"Private Fee Juice",
			"Sponsored",
			"Dev sponsor",
		])
		expect(buildFeeMethods([{ ...PRIVATE, name: undefined }, unnamed]).map((m) => m.title)).toEqual([
			"Public Fee Juice",
			"Private Fee Juice",
			"Sponsored",
		])
	})

	test("the menu lists Nulo's sponsor before hand-added ones; only the menu is reordered", () => {
		const second = { ...HAND_ADDED, id: "s4", name: "Other sponsor" }
		const methods = buildFeeMethods([PRIVATE, HAND_ADDED, NULO_SPONSOR, second])
		expect(menuOrder(methods).map((m) => m.title)).toEqual([
			"Public Fee Juice",
			"Private Fee Juice",
			"Sponsored",
			"Dev sponsor",
			"Other sponsor",
		])
		expect(methods.map((m) => m.title)).toEqual(["Public Fee Juice", "Private Fee Juice", "Dev sponsor", "Sponsored", "Other sponsor"])
	})

	test("the default sponsor is Nulo's wherever it is listed, and never one added by hand", () => {
		const second = { ...HAND_ADDED, id: "s4", name: "Other sponsor" }
		expect(defaultSponsor(buildFeeMethods([HAND_ADDED, NULO_SPONSOR, second]))?.fpc?.id).toBe("s1")
		expect(defaultSponsor(buildFeeMethods([HAND_ADDED, second]))).toBeUndefined()
		expect(defaultSponsor(buildFeeMethods([PRIVATE]))).toBeUndefined()
	})
})

describe("fee-helpers — sponsors a verdict found short", () => {
	const NULO_SPONSOR = { id: "s1", type: FpcType.DefaultSponsoredFpc, name: "Sponsored", isProtocol: true }
	const HAND_ADDED = { id: "s2", type: FpcType.DefaultSponsoredFpc, name: "Dev sponsor", isProtocol: false }
	const FUNDED = { publicFeeJuice: "9", privateFeeJuice: "9" }
	const build = (options?: Parameters<typeof buildFeeMethods>[2]) => buildFeeMethods([NULO_SPONSOR, HAND_ADDED], FUNDED, options)
	const sponsor = (methods: FeeMethodOption[], id: string) => methods.find((m) => m.fpc?.id === id)

	test("a short row is disabled with its reason, a set-aside row is marked, and every other row is as built", () => {
		const plain = build()
		const marked = build({ shortSponsorIds: new Set(["s1"]), setAsideSponsorIds: new Set(["s1"]) })
		expect(sponsor(marked, "s1")).toEqual({ ...sponsor(plain, "s1"), disabled: true, disabledReason: "can't pay now", setAside: true })
		expect(marked.filter((m) => m.fpc?.id !== "s1")).toEqual(plain.filter((m) => m.fpc?.id !== "s1"))

		const setAside = build({ setAsideSponsorIds: new Set(["s2"]) })
		expect(sponsor(setAside, "s2")).toEqual({ ...sponsor(plain, "s2"), setAside: true })
		expect(setAside.filter((m) => m.fpc?.id !== "s2")).toEqual(plain.filter((m) => m.fpc?.id !== "s2"))
	})

	test.each([
		["short", { shortSponsorIds: new Set(["s1", "s2"]), setAsideSponsorIds: new Set(["s1", "s2"]) }],
		["set aside", { setAsideSponsorIds: new Set(["s1", "s2"]) }],
	])("%s: never the default sponsor, and a saved pick of it resolves to nothing", (_case, verdicts) => {
		expect(defaultSponsor(build())?.fpc?.id).toBe("s1")
		expect(resolveSavedSelection({ type: "fpc", fpc: { id: "s2" } }, build())?.fpc?.id).toBe("s2")

		const methods = build(verdicts)
		expect(defaultSponsor(methods)).toBeUndefined()
		expect(resolveSavedSelection({ type: "fpc", fpc: { id: "s1" } }, methods)).toBeUndefined()
		expect(resolveSavedSelection({ type: "fpc", fpc: { id: "s2" } }, methods)).toBeUndefined()
		expect(resolveSavedSelection({ type: "fj" }, methods)?.type).toBe("fj")
	})
})

describe("fee-helpers/buildFeeMethods — rows whose read has not landed", () => {
	const PRIVATE = { id: "p1", type: FpcType.PrivateFpc, name: "Private Fee Juice", isProtocol: true }
	const NULO_SPONSOR = { id: "s1", type: FpcType.DefaultSponsoredFpc, name: "Sponsored", isProtocol: true }
	const HAND_ADDED = { id: "s2", type: FpcType.DefaultSponsoredFpc, name: "Dev sponsor", isProtocol: false }
	const NEITHER = { balancesPending: true, fpcsPending: true, offersSponsor: true }
	const BALANCES = { balancesPending: true, fpcsPending: false }

	test("with neither read in, every row loads with its title alone, and Nulo's sponsor holds its place", () => {
		expect(buildFeeMethods([], undefined, NEITHER)).toEqual([
			{ type: "fj", title: "Public Fee Juice", subtitle: "public", checking: true },
			{ type: "private_fpc", title: "Private Fee Juice", subtitle: "private", fpc: null, checking: true },
			{ type: "fpc", title: "Sponsored", subtitle: "sponsored", fpc: null, checking: true },
		])
	})

	test("on a chain with no sponsor, nothing holds a sponsor's place while the FPC list loads", () => {
		expect(buildFeeMethods([], undefined, { ...NEITHER, offersSponsor: false }).map((m) => m.type)).toEqual(["fj", "private_fpc"])
	})

	test("a list handed in while the FPC read is pending loads too, and needs no placeholder once it names Nulo's sponsor", () => {
		const m = buildFeeMethods([PRIVATE, HAND_ADDED, NULO_SPONSOR], undefined, NEITHER)
		expect(m.every((row) => row.checking && row.spend === undefined && row.disabled === undefined)).toBe(true)
		expect(m.map((row) => row.fpc?.id ?? null)).toEqual([null, "p1", "s2", "s1"])
	})

	test("with the FPC list in, sponsors are answered and only the balance rows load", () => {
		const m = buildFeeMethods([PRIVATE, NULO_SPONSOR, HAND_ADDED], undefined, BALANCES)
		expect(m.map(({ type, checking, spend }) => ({ type, checking: checking === true, spend }))).toEqual([
			{ type: "fj", checking: true, spend: undefined },
			{ type: "private_fpc", checking: true, spend: undefined },
			{ type: "fpc", checking: false, spend: "free" },
			{ type: "fpc", checking: false, spend: "—" },
		])
	})

	test("a list without the PrivateFPC has answered its row: not available, not loading", () => {
		const priv = buildFeeMethods([NULO_SPONSOR], undefined, BALANCES).find((m) => m.type === "private_fpc")
		expect(priv).toMatchObject({ disabled: true, disabledReason: "not available" })
		expect(priv?.checking).toBeUndefined()
	})

	test("a loading sponsor is never the default; an answered one is", () => {
		expect(defaultSponsor(buildFeeMethods([NULO_SPONSOR], undefined, NEITHER))).toBeUndefined()
		expect(defaultSponsor(buildFeeMethods([NULO_SPONSOR], undefined, BALANCES))?.fpc?.id).toBe("s1")
	})
})

describe("fee-helpers/shortfallFigures", () => {
	test("the cost rounds up and the balance down, so a shortfall never reads as enough", () => {
		expect(shortfallFigures({ maxFee: "2100000000000001", balance: "2099999999999999" }, undefined)).toEqual({
			cost: { amount: "0.002101", usd: null },
			balance: "0.002099",
		})
	})

	test("the cost's dollars price the rounded-up figure, and a whole readout unit stays as it is", () => {
		expect(shortfallFigures({ maxFee: "2000000000000000", balance: "0" }, 1).cost).toEqual({ amount: "0.002", usd: "$0.002" })
		expect(shortfallFigures({ maxFee: "2000000000000001", balance: "0" }, 1000).cost).toEqual({ amount: "0.002001", usd: "$2.001" })
	})
})

describe("fee-helpers/feeJuiceBridgeUrl", () => {
	const SHIELD = "https://shield.human.tech/fee-juice"
	const UNLEASHED = "https://testnet.app.unleashed.systems"
	afterEach(() => vi.unstubAllEnvs())

	test.each([
		{ chain: "Mainnet", chainId: CHAIN_IDS.MAINNET, url: SHIELD },
		{ chain: "Testnet", chainId: CHAIN_IDS.TESTNET, url: UNLEASHED },
		{ chain: "the Local Network", chainId: CHAIN_IDS.SANDBOX, url: UNLEASHED },
		{ chain: "a custom chain", chainId: 424242, url: UNLEASHED },
		{ chain: "no network yet", chainId: undefined, url: UNLEASHED },
	])("$chain opens $url", ({ chainId, url }) => {
		expect(feeJuiceBridgeUrl(chainId)).toBe(url)
	})

	test("a build's override wins on every chain, Mainnet included", () => {
		vi.stubEnv("VITE_FEE_JUICE_BRIDGE_URL", "https://bridge.example")
		expect(feeJuiceBridgeUrl(CHAIN_IDS.MAINNET)).toBe("https://bridge.example")
		expect(feeJuiceBridgeUrl(CHAIN_IDS.TESTNET)).toBe("https://bridge.example")
	})
})

describe("fee-helpers - null public balance (unknown wire slot)", () => {
	test("'fj' with NULL public Fee Juice fails closed (settingsForMethod)", () => {
		// The load-bearing guard: without it, flipping the producer to null turns
		// today's accidental fail-closed ("0" fabricated on failure) into fail-open.
		expect(
			settingsForMethod({ type: "fj", title: "x", subtitle: "y" }, "normal", { publicFeeJuice: null, privateFeeJuice: null }),
		).toBeUndefined()
	})

	test("buildFeeMethods disables fj on NULL public balance with the honest reason", () => {
		const m = buildFeeMethods([], { publicFeeJuice: null, privateFeeJuice: null })
		const fj = m.find((x) => x.type === "fj")
		expect(fj?.disabled).toBe(true)
		expect(fj?.disabledReason).toBe("couldn't check balance")
	})

	test("buildFeeMethods keeps 'no balance' for a CONFIRMED zero", () => {
		const m = buildFeeMethods([], { publicFeeJuice: "0", privateFeeJuice: null })
		expect(m.find((x) => x.type === "fj")?.disabledReason).toBe("no balance")
	})
})

describe("fee-helpers/buildFeeMethods — only the protocol PrivateFPC is offered", () => {
	const poisoned = { id: "f-bad", type: FpcType.PrivateFpc, name: "Private Fee Juice", isProtocol: false }
	const canonical = { id: "f-ok", type: FpcType.PrivateFpc, name: "Private Fee Juice", isProtocol: true }
	const balances = { publicFeeJuice: "1", privateFeeJuice: "1" }

	test("a non-protocol PrivateFpc row sorted first is skipped; the canonical row is the single private option", () => {
		const methods = buildFeeMethods([poisoned, canonical], balances)
		const privateOptions = methods.filter((m) => m.type === "private_fpc")
		expect(privateOptions).toHaveLength(1)
		expect(privateOptions[0].fpc?.id).toBe("f-ok")
		expect(privateOptions[0].disabled).toBeUndefined()
		expect(methods.some((m) => m.fpc?.id === "f-bad")).toBe(false)
	})

	test("only a non-protocol PrivateFpc row registered → the private slot is 'not available', never that row", () => {
		const methods = buildFeeMethods([poisoned], balances)
		const privateOption = methods.find((m) => m.type === "private_fpc")
		expect(privateOption?.fpc).toBeNull()
		expect(privateOption?.disabled).toBe(true)
		expect(privateOption?.disabledReason).toBe("not available")
	})
})

describe("fee-helpers/fee scope", () => {
	test("feeScopeKey renders every field, chain id 0 included", () => {
		expect(feeScopeKey({ profileId: "p1", networkId: "n1", chainId: 0, accountAddress: "0xabc" })).toBe("p1|n1|0|0xabc")
	})

	test("an absent identity keys as the literal undefined in every segment", () => {
		expect(feeScopeKey(liveFeeScope({}))).toBe("undefined|undefined|undefined|undefined")
	})

	test("isLiveFeeScope stops reading the live props at the first mismatched field", () => {
		const reads: string[] = []
		const recording = <T extends object>(name: string, value: T): T =>
			new Proxy(value, {
				get: (target, key) => {
					reads.push(`${name}.${String(key)}`)
					return Reflect.get(target, key)
				},
			})
		const live = {
			get profile() {
				return recording("profile", { id: "p1" })
			},
			get network() {
				return recording("network", { id: "n1", chainId: 7 })
			},
			get account() {
				return recording("account", { address: "0xabc" })
			},
		}
		const scope = { profileId: "p1", networkId: "n1", chainId: 8, accountAddress: "0xabc" }
		expect(isLiveFeeScope(live, scope)).toBe(false)
		expect(reads).toEqual(["profile.id", "network.id", "network.chainId"])
		expect(isLiveFeeScope(live, { ...scope, chainId: 7 })).toBe(true)
	})

	test("isLiveFeeScope compares strictly: a chain id of another type is another chain", () => {
		const live = { profile: { id: "p1" }, network: { id: "n1", chainId: 7 }, account: { address: "0xabc" } }
		const scope = { profileId: "p1", networkId: "n1", chainId: "7" as unknown as number, accountAddress: "0xabc" }
		expect(isLiveFeeScope(live, scope)).toBe(false)
	})
})

describe("fee-helpers/feePayerOf", () => {
	test("Fee Juice, public or private, is the person's; a sponsor pays only when it is Nulo's own", () => {
		expect(feePayerOf({ type: "fj" })).toBe("self")
		expect(feePayerOf({ type: "private_fpc", isProtocol: true })).toBe("self")
		expect(feePayerOf({ type: "fpc", isProtocol: true })).toBe("sponsor")
		expect(feePayerOf({ type: "fpc", isProtocol: false })).toBe("unvouched")
		expect(feePayerOf({ type: "fpc" })).toBe("unvouched")
	})

	test("nobody pays while no method is chosen", () => {
		expect(feePayerOf(null)).toBeNull()
		expect(feePayerOf(undefined)).toBeNull()
	})
})
