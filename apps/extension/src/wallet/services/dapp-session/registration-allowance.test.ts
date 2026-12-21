import { describe, expect, test, vi } from "vitest"
import { RegistrationsUsedUpError, ValidationError } from "@nulo/extension-messaging/errors"
import { MemoryStorageArea } from "@nulo/wallet-core/storage"
import { isSealedText } from "@/wallet/storage/sealed-entity-storage"
import { rowKeysForEveryProfile } from "@/wallet/storage/sealed-entity-storage.testing"
import { sealedEntityStorage } from "@/wallet/storage/stores"
import { APP_REGISTRATIONS_PER_CHAIN, DAPP_REGISTRATIONS_PER_CHAIN, RegistrationAllowance } from "./registration-allowance"

const APP = "https://app.example"
const OTHER = "https://other.example"
const KEY = "nulo:core:dappRegistrations@p1"
const ESCROW = `0x${"0e".repeat(32)}`
const SENDER = `0x${"05".repeat(32)}`
const keyed = (address = ESCROW) => ({ kind: "keyed" as const, address })
const sender = (address = SENDER) => ({ kind: "senders" as const, address })

/** One key for every profile, as an unlocked worker holds it. */
const ROW_KEYS = await rowKeysForEveryProfile()

function setup() {
	const area = new MemoryStorageArea()
	const rows = sealedEntityStorage("dappRegistrations", area, ROW_KEYS.rowKeys)
	const allowance = new RegistrationAllowance(rows)
	// biome-ignore lint/suspicious/noExplicitAny: the counts are asserted field by field
	const stored = async (profileId = "p1"): Promise<any> => rows.get(profileId)
	const spend = async (times: number, origin = APP, chainId = 1, profileId = "p1") => {
		for (let i = 0; i < times; i++) await allowance.admit(profileId, chainId, origin)
	}
	const refusal = (origin = APP, chainId = 1, profileId = "p1") =>
		allowance.admit(profileId, chainId, origin).then(
			() => undefined,
			(e: unknown) => e,
		)
	return { area, allowance, stored, spend, refusal }
}

function expectUsedUp(error: unknown) {
	expect(error).toBeInstanceOf(RegistrationsUsedUpError)
}

describe("RegistrationAllowance", () => {
	test(`an app is admitted ${APP_REGISTRATIONS_PER_CHAIN} times on a chain, then refused with nothing written`, async () => {
		const { spend, refusal, stored } = setup()
		await spend(APP_REGISTRATIONS_PER_CHAIN)
		const before = await stored()
		expectUsedUp(await refusal())
		expect(await stored()).toEqual(before)
		expect(before).toEqual({ "1": { total: APP_REGISTRATIONS_PER_CHAIN, apps: { [APP]: APP_REGISTRATIONS_PER_CHAIN } } })
	})

	test(`apps together are admitted ${DAPP_REGISTRATIONS_PER_CHAIN} times on a chain, then a fresh app is refused`, async () => {
		const { spend, refusal } = setup()
		const apps = DAPP_REGISTRATIONS_PER_CHAIN / APP_REGISTRATIONS_PER_CHAIN
		for (let i = 0; i < apps; i++) await spend(APP_REGISTRATIONS_PER_CHAIN, `https://app${i}.example`)
		expectUsedUp(await refusal("https://fresh.example"))
	})

	test("another chain and another profile keep their own counts", async () => {
		const { spend, refusal } = setup()
		await spend(APP_REGISTRATIONS_PER_CHAIN)
		expect(await refusal(APP, 2)).toBeUndefined()
		expect(await refusal(APP, 1, "p2")).toBeUndefined()
	})

	test("two calls racing for the last registration admit exactly one", async () => {
		const { allowance, spend, stored } = setup()
		await spend(APP_REGISTRATIONS_PER_CHAIN - 1)
		const outcomes = await Promise.allSettled([allowance.admit("p1", 1, APP), allowance.admit("p1", 1, APP)])
		expect(outcomes.map((o) => o.status).sort()).toEqual(["fulfilled", "rejected"])
		expect((await stored())["1"].total).toBe(APP_REGISTRATIONS_PER_CHAIN)
	})

	test("a failed storage read refuses the call and keeps the stored counts", async () => {
		const { area, spend, refusal, stored } = setup()
		await spend(2)
		vi.spyOn(area, "get").mockImplementationOnce(async () => {
			throw new Error("storage unavailable")
		})
		expect(await refusal()).toBeInstanceOf(Error)
		expect(await stored()).toEqual({ "1": { total: 2, apps: { [APP]: 2 } } })
	})

	test("a value that does not parse reads as no registrations; a chain's bad entry drops alone", async () => {
		const { area, spend, stored } = setup()
		await area.set({ [KEY]: "not json" })
		await spend(1)
		expect(await stored()).toEqual({ "1": { total: 1, apps: { [APP]: 1 } } })

		await area.set({ [KEY]: JSON.stringify({ "1": { total: -1, apps: {} }, "2": { total: 3, apps: { [APP]: 3 } } }) })
		await spend(1)
		expect(await stored()).toEqual({ "1": { total: 1, apps: { [APP]: 1 } }, "2": { total: 3, apps: { [APP]: 3 } } })
	})

	test("a keyed registration joins the app's list on its chain; a repeat of it spends nothing, even used up", async () => {
		const { allowance, spend, stored, refusal } = setup()
		await allowance.admit("p1", 1, APP, undefined, keyed())
		await spend(APP_REGISTRATIONS_PER_CHAIN - 1)
		expectUsedUp(await refusal())

		await allowance.admit("p1", 1, APP, undefined, keyed())

		expect(await stored()).toEqual({
			"1": { total: APP_REGISTRATIONS_PER_CHAIN, apps: { [APP]: APP_REGISTRATIONS_PER_CHAIN }, keyed: { [APP]: [ESCROW] } },
		})
		expect(await allowance.keyedOf("p1", 1, APP)).toEqual([ESCROW])
		expect(await allowance.keyedOf("p1", 1, "https://other.example")).toEqual([])
		expect(await allowance.keyedOf("p1", 2, APP)).toEqual([])
	})

	test("a sender joins the app's own list: its repeat spends nothing, even used up; another app's first one spends", async () => {
		const { allowance, spend, stored, refusal } = setup()
		await allowance.admit("p1", 1, APP, undefined, sender())
		await spend(APP_REGISTRATIONS_PER_CHAIN - 1)
		expectUsedUp(await refusal())

		await allowance.admit("p1", 1, APP, undefined, sender())
		await allowance.admit("p1", 1, OTHER, undefined, sender())
		expect(await allowance.keyedOf("p1", 1, APP)).toEqual([])
		expect(await stored()).toEqual({
			"1": {
				total: APP_REGISTRATIONS_PER_CHAIN + 1,
				apps: { [APP]: APP_REGISTRATIONS_PER_CHAIN, [OTHER]: 1 },
				senders: { [APP]: [SENDER], [OTHER]: [SENDER] },
			},
		})
	})

	test("two calls racing to register one new sender spend once", async () => {
		const { allowance, stored } = setup()
		await Promise.all([allowance.admit("p1", 1, APP, undefined, sender()), allowance.admit("p1", 1, APP, undefined, sender())])
		expect(await stored()).toEqual({ "1": { total: 1, apps: { [APP]: 1 }, senders: { [APP]: [SENDER] } } })
	})

	test("a removed sender gives each app that spent on it its count back, and nothing else", async () => {
		const { allowance, spend, stored } = setup()
		const kept = `0x${"06".repeat(32)}`
		await allowance.admit("p1", 1, APP, undefined, sender())
		await allowance.admit("p1", 1, APP, undefined, sender(kept))
		await allowance.admit("p1", 1, APP, undefined, keyed(SENDER))
		await allowance.admit("p1", 1, OTHER, undefined, sender())
		await spend(1, APP, 2)

		await allowance.returnSender("p1", 1, SENDER)

		expect(await stored()).toEqual({
			"1": { total: 2, apps: { [APP]: 2, [OTHER]: 0 }, keyed: { [APP]: [SENDER] }, senders: { [APP]: [kept] } },
			"2": { total: 1, apps: { [APP]: 1 } },
		})
		const before = await stored()
		await allowance.returnSender("p1", 1, SENDER)
		await allowance.returnSender("p1", 3, SENDER)
		expect(await stored()).toEqual(before)
		await allowance.admit("p1", 1, APP, undefined, sender())
		expect((await stored())["1"].apps[APP]).toBe(3)
	})

	test("a return its liveness check refuses writes nothing", async () => {
		const { allowance, stored } = setup()
		await allowance.admit("p1", 1, APP, undefined, sender())
		const before = await stored()
		const refused = await allowance
			.returnSender("p1", 1, SENDER, () => {
				throw new Error("deleted")
			})
			.catch((e: unknown) => e)
		expect(refused).toBeInstanceOf(Error)
		expect(await stored()).toEqual(before)
	})

	test("a return never takes a count below zero, and the total drops only by what an app gave back", async () => {
		const { area, allowance, stored } = setup()
		await sealedEntityStorage("dappRegistrations", area, ROW_KEYS.rowKeys).set("p1", {
			"1": { total: 5, apps: { [OTHER]: 5 }, senders: { [APP]: [SENDER] } },
		})
		await allowance.returnSender("p1", 1, SENDER)
		expect(await stored()).toEqual({ "1": { total: 5, apps: { [OTHER]: 5, [APP]: 0 } } })
	})

	test("a plaintext row's lists are never read nor sealed; its counts are, and a write drops them", async () => {
		const { area, allowance, spend, stored } = setup()
		await area.set({
			[KEY]: JSON.stringify({ "1": { total: 1, apps: { [APP]: 1 }, keyed: { [APP]: [ESCROW] }, senders: { [APP]: [SENDER] } } }),
		})
		expect(await allowance.keyedOf("p1", 1, APP)).toEqual([])
		await allowance.returnSender("p1", 1, SENDER)
		expect(await allowance.sealLegacy("p1")).toBe(0)
		expect(isSealedText((await area.get(KEY))[KEY])).toBe(false)
		expect(await allowance.keyedOf("p1", 1, APP)).toEqual([])
		await spend(1)
		expect(isSealedText((await area.get(KEY))[KEY])).toBe(true)
		expect(await stored()).toEqual({ "1": { total: 2, apps: { [APP]: 2 } } })
	})

	test("clearChain removes one chain's counts and purgeProfile one profile's", async () => {
		const { allowance, spend, stored } = setup()
		await spend(2, APP, 1)
		await allowance.admit("p1", 1, APP, undefined, keyed())
		await spend(1, APP, 2)
		await spend(1, APP, 1, "p2")
		await allowance.clearChain("p1", 1)
		expect(await allowance.keyedOf("p1", 1, APP)).toEqual([])
		expect(await stored()).toEqual({ "2": { total: 1, apps: { [APP]: 1 } } })
		await allowance.clearChain("p1", 2)
		expect(await stored()).toBeUndefined()
		await allowance.purgeProfile("p2")
		expect(await stored("p2")).toBeUndefined()
	})

	test("a profile's plaintext counts seal at its unlock and read the same; a write seals too", async () => {
		const { area, allowance, spend, stored } = setup()
		const counts = { "1": { total: 2, apps: { [APP]: 2 } } }
		await area.set({ [KEY]: JSON.stringify(counts) })
		expect(await allowance.sealLegacy("p1")).toBe(1)
		expect(isSealedText((await area.get(KEY))[KEY])).toBe(true)
		expect(await stored()).toEqual(counts)
		await spend(1, APP, 1, "p2")
		expect(isSealedText((await area.get("nulo:core:dappRegistrations@p2"))["nulo:core:dappRegistrations@p2"])).toBe(true)
	})
})

describe("a person's limit for one app", () => {
	const raise = (allowance: RegistrationAllowance, limit: number, origin = APP, chainId = 1) =>
		allowance.setShare("p1", chainId, origin, limit)

	test("a raised limit admits the app up to it, then refuses; a row with no limit refuses at the standard", async () => {
		const { allowance, spend, refusal } = setup()
		await spend(APP_REGISTRATIONS_PER_CHAIN, OTHER)
		expectUsedUp(await refusal(OTHER))

		expect(await raise(allowance, 64)).toEqual({ used: 0, limit: 64, networkUsed: 32, networkTotal: DAPP_REGISTRATIONS_PER_CHAIN })
		await spend(64)
		expectUsedUp(await refusal())
		expect(await allowance.useOf("p1", 1, APP)).toEqual({ used: 64, limit: 64, networkUsed: 96, networkTotal: 128 })
	})

	test("limits only bound: two apps at 128 still stop at the chain's total", async () => {
		const { allowance, spend, refusal, stored } = setup()
		await raise(allowance, 128)
		await raise(allowance, 128, OTHER)
		await spend(100)
		await spend(DAPP_REGISTRATIONS_PER_CHAIN - 100, OTHER)
		expectUsedUp(await refusal(OTHER))
		expectUsedUp(await refusal())
		expect((await stored())["1"].total).toBe(DAPP_REGISTRATIONS_PER_CHAIN)
	})

	test("an admit and a returned sender leave the limits as they were", async () => {
		const { allowance, stored } = setup()
		await raise(allowance, 96)
		await raise(allowance, 64, OTHER, 2)
		const before = JSON.stringify([(await stored())["1"].shares, (await stored())["2"].shares])
		await allowance.admit("p1", 1, APP, undefined, sender())
		await allowance.admit("p1", 2, OTHER, undefined, keyed())
		await allowance.returnSender("p1", 1, SENDER)
		expect(JSON.stringify([(await stored())["1"].shares, (await stored())["2"].shares])).toBe(before)
	})

	test.each([
		["below the standard", 31],
		["past the chain's total", 160],
		["not an integer", 64.5],
		["not a step of the standard", 48],
		["zero", 0],
		["not a number", "64"],
	])("a limit %s is refused and writes nothing", async (_, limit) => {
		const { allowance, area } = setup()
		await expect(allowance.setShare("p1", 1, APP, limit as number)).rejects.toBeInstanceOf(ValidationError)
		expect(await area.get()).toEqual({})
	})

	test("setting the standard back removes the app's entry, and the map once empty; lowering below its use refuses the next", async () => {
		const { allowance, spend, refusal, stored } = setup()
		await raise(allowance, 64)
		await raise(allowance, 64, OTHER)
		await spend(40)
		expect(await raise(allowance, APP_REGISTRATIONS_PER_CHAIN)).toEqual({ used: 40, limit: 32, networkUsed: 40, networkTotal: 128 })
		expect((await stored())["1"].shares).toEqual({ [OTHER]: 64 })
		expectUsedUp(await refusal())
		await raise(allowance, APP_REGISTRATIONS_PER_CHAIN, OTHER)
		expect(await stored()).toEqual({ "1": { total: 40, apps: { [APP]: 40 } } })
	})

	test("setting the standard on a chain with no counts writes nothing", async () => {
		const { allowance, area } = setup()
		await raise(allowance, APP_REGISTRATIONS_PER_CHAIN)
		expect(await area.get()).toEqual({})
	})

	test("a write its liveness check refuses writes nothing", async () => {
		const { allowance, area } = setup()
		const refused = allowance
			.setShare("p1", 1, APP, 64, () => {
				throw new Error("deleted")
			})
			.catch((e: unknown) => e)
		expect(await refused).toBeInstanceOf(Error)
		expect(await area.get()).toEqual({})
	})

	test("clearChain and purgeProfile remove the limits with the counts", async () => {
		const { allowance, stored } = setup()
		await raise(allowance, 64)
		await raise(allowance, 64, APP, 2)
		await allowance.clearChain("p1", 1)
		expect(await allowance.useOf("p1", 1, APP)).toEqual({ used: 0, limit: 32, networkUsed: 0, networkTotal: 128 })
		expect(await stored()).toEqual({ "2": { total: 0, apps: {}, shares: { [APP]: 64 } } })
		await allowance.purgeProfile("p1")
		expect(await allowance.useOf("p1", 2, APP)).toEqual({ used: 0, limit: 32, networkUsed: 0, networkTotal: 128 })
	})

	test("a stored limit past the total acts as the total, one below the standard as the standard, an inherited name as none", async () => {
		const { area, allowance, spend, refusal } = setup()
		await sealedEntityStorage("dappRegistrations", area, ROW_KEYS.rowKeys).set("p1", {
			"1": { total: 0, apps: {}, shares: { [APP]: 500, [OTHER]: 1 } },
		})
		expect((await allowance.useOf("p1", 1, APP)).limit).toBe(DAPP_REGISTRATIONS_PER_CHAIN)
		expect((await allowance.useOf("p1", 1, OTHER)).limit).toBe(APP_REGISTRATIONS_PER_CHAIN)
		expect((await allowance.useOf("p1", 1, "toString")).limit).toBe(APP_REGISTRATIONS_PER_CHAIN)
		await spend(APP_REGISTRATIONS_PER_CHAIN, OTHER)
		expectUsedUp(await refusal(OTHER))
		await spend(APP_REGISTRATIONS_PER_CHAIN, "toString")
		expectUsedUp(await refusal("toString"))
	})

	test("an admit and a limit racing in either order keep both writes", async () => {
		for (const order of ["admit first", "limit first"]) {
			const { allowance, stored } = setup()
			const admit = () => allowance.admit("p1", 1, APP)
			const limit = () => raise(allowance, 64)
			await Promise.all(order === "admit first" ? [admit(), limit()] : [limit(), admit()])
			expect(await stored(), order).toEqual({ "1": { total: 1, apps: { [APP]: 1 }, shares: { [APP]: 64 } } })
		}
	})

	test("a plaintext row's limits are never read nor sealed, even planted after the seal pass first read the row", async () => {
		const { area, allowance, spend, stored } = setup()
		await area.set({ [KEY]: JSON.stringify({ "1": { total: 1, apps: { [APP]: 1 }, shares: { [APP]: 128 } } }) })
		expect((await allowance.useOf("p1", 1, APP)).limit).toBe(APP_REGISTRATIONS_PER_CHAIN)
		expect(await allowance.sealLegacy("p1")).toBe(0)
		expect(isSealedText((await area.get(KEY))[KEY])).toBe(false)

		await area.set({ [KEY]: JSON.stringify({ "1": { total: 1, apps: { [APP]: 1 } } }) })
		const get = area.get.bind(area)
		let planted = false
		vi.spyOn(area, "get").mockImplementation(async (keys) => {
			const read = await get(keys)
			if (!planted) {
				planted = true
				await area.set({
					[KEY]: JSON.stringify({ "1": { total: 1, apps: { [APP]: 1 }, keyed: { [APP]: [ESCROW] }, shares: { [APP]: 128 } } }),
				})
			}
			return read
		})
		await allowance.sealLegacy("p1")
		expect(isSealedText((await area.get(KEY))[KEY])).toBe(false)
		expect(await allowance.useOf("p1", 1, APP)).toEqual({ used: 1, limit: 32, networkUsed: 1, networkTotal: 128 })
		expect(await allowance.keyedOf("p1", 1, APP)).toEqual([])
		await spend(1)
		expect(await stored()).toEqual({ "1": { total: 2, apps: { [APP]: 2 } } })
	})
})
