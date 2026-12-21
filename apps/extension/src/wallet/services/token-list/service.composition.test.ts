// @vitest-environment node
// Node, not jsdom: the fetch fake answers with real `Response` streams, which the size cap reads.
/**
 * Composition test: the REAL TokenListService and LegalAcceptanceService in one ServiceCollection,
 * on FakeBrowserApi storage and alarms, against a scripted `fetch` and per-run Ed25519 keys. No PXE,
 * no bb, no network. See `apps/extension/tests/COMPOSITION-TESTS.md`.
 */
import type { ListedClassSet } from "@nulo/aztec-runtime/listed-artifacts"
import { BUNDLED_TOKEN_CLASS_IDS, type PinnedKey, SEQUENCE_FLOOR } from "@nulo/token-list"
import { importSeed, publicKeyOf, signEnvelope } from "@nulo/token-list/envelope"
import { FakeBrowserApi } from "@nulo/wallet-core/testing"
import { fakeBrowser } from "@webext-core/fake-browser"
import { afterEach, describe, expect, test, vi } from "vitest"
import { ServiceCollection } from "@/wallet/base"
import { ConfigStore } from "@/wallet/config"
import { LoggerStore } from "@/wallet/logger"
import { LegalAcceptanceService } from "@/wallet/services/legal/service"
import {
	FAILURE_BACKOFF_MS,
	type FetchLike,
	type RefreshOutcome,
	TOKEN_LIST_REFRESH_ALARM_NAME,
	TokenListService,
	type TokenListSnapshot,
	decodeTokenListState,
	nextAttemptAt,
} from "./service"

const URL = "https://tokens.example/v1/list.json"
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const T0 = 1_760_000_000_000
const aboveFloor = (n: number) => SEQUENCE_FLOOR + n
const FLAGGED = [{ chainId: 7, address: `0x${"2".padStart(64, "0")}` }]

async function signer(keyId = "nulo-ci-1") {
	const seed = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("")
	const privateKey = await importSeed(seed)
	const pinned: PinnedKey = { keyId, publicKey: await publicKeyOf(privateKey) }
	const sign = async (sequence: number, symbol = "USDC", extra: Record<string, unknown> = {}) => {
		const payload = {
			format: "nulo-token-list/1",
			sequence,
			issuedAt: new Date(T0).toISOString(),
			tokens: [
				{
					chainId: 7,
					address: `0x${"1".padStart(64, "0")}`,
					classId: BUNDLED_TOKEN_CLASS_IDS[0],
					symbol,
					decimals: 6,
					name: "Test",
				},
			],
			flagged: FLAGGED,
			...extra,
		}
		return JSON.stringify(await signEnvelope(new TextEncoder().encode(JSON.stringify(payload)), privateKey, keyId))
	}
	return { pinned, sign }
}

/** `"stall"` answers only when the request is aborted. */
type Served = { body: string; status?: number } | Error | "stall"

function scriptedFetch(answers: Served[]) {
	const calls: { url: string; init: RequestInit }[] = []
	const fetchFn: FetchLike = async (url, init) => {
		calls.push({ url, init })
		const answer = answers.shift() ?? new Error("no scripted answer")
		if (answer instanceof Error) throw answer
		if (answer === "stall") {
			return new Promise<Response>((_, reject) =>
				init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
			)
		}
		return new Response(answer.body, { status: answer.status ?? 200 })
	}
	return { fetchFn, calls }
}

async function makeHarness(opts: {
	keys: PinnedKey[]
	answers?: Served[]
	api?: FakeBrowserApi
	accepted?: boolean
	push?: (set: ListedClassSet) => Promise<void>
}) {
	const pushed: ListedClassSet[] = []
	const api = opts.api ?? new FakeBrowserApi()
	if (!opts.api) api.reset()
	const clock = { now: T0 }
	const logger = new LoggerStore(new ConfigStore())
	const outcomes: unknown[] = []
	vi.spyOn(logger, "log").mockImplementation((_source, _level, message, data) => {
		if (message === "token list refresh") outcomes.push((data as { outcome: unknown }).outcome)
	})
	const legal = new LegalAcceptanceService(logger, api, () => clock.now)
	if (opts.accepted) await legal.accept("onboarding")
	const net = scriptedFetch(opts.answers ?? [])
	const service = new TokenListService(logger, api, {
		getSource: async () => ({ url: URL, keys: opts.keys }),
		fetchFn: net.fetchFn,
		now: () => clock.now,
		random: () => 0.5,
		pushListedClasses: async (set) => {
			pushed.push(set)
			await opts.push?.(set)
		},
	})
	const changes: TokenListSnapshot[] = []
	service.onListChanged.add((snapshot) => changes.push(snapshot))
	const collection = new ServiceCollection()
	collection.add(legal)
	collection.add(service)
	await collection.start()
	await service.booted
	const stored = async () => JSON.parse((await api.storage.local.get("nulo:core:token-list"))["nulo:core:token-list"] as string)
	const alarm = () => fakeBrowser.alarms.get(TOKEN_LIST_REFRESH_ALARM_NAME)
	return { api, legal, service, clock, calls: net.calls, changes, outcomes, stored, alarm, pushed }
}

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
})

describe("TokenListService admission", () => {
	test("requests nothing before the Terms are accepted, then fetches on acceptance with no credentials, referrer or HTTP cache", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({ keys: [pinned], answers: [{ body: await sign(aboveFloor(10)) }] })
		await h.service.onAlarmTick()
		expect(await h.service.refresh()).toBe("terms-not-current")
		expect(h.calls).toEqual([])
		expect(await h.alarm()).toBeUndefined()

		await h.legal.accept("onboarding")
		await vi.waitFor(() => expect(h.service.getSnapshot()?.sequence).toBe(aboveFloor(10)))

		expect(h.calls).toEqual([
			{
				url: URL,
				init: expect.objectContaining({ credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store" }),
			},
		])
		expect(h.calls[0].init.headers).toBeUndefined()
		expect(h.service.getSnapshot()).toMatchObject({ sequence: aboveFloor(10), flagged: FLAGGED })
		expect(h.changes.map((c) => c.sequence)).toEqual([aboveFloor(10)])
	})
})

describe("TokenListService commit", () => {
	test("keeps only the entries and feeds of bundled classes from a list that names a class file", async () => {
		const { pinned, sign } = await signer()
		const listedClass = `0x${"9".padStart(64, "0")}`
		const listed = {
			chainId: 7,
			address: `0x${"3".padStart(64, "0")}`,
			classId: listedClass,
			symbol: "NEW",
			decimals: 6,
			name: "New",
			priceId: "new-coin",
		}
		const body = await sign(aboveFloor(1), "USDC", {
			tokens: [
				{
					chainId: 7,
					address: `0x${"1".padStart(64, "0")}`,
					classId: BUNDLED_TOKEN_CLASS_IDS[0],
					symbol: "USDC",
					decimals: 6,
					name: "Test",
				},
				listed,
			],
			priceFeeds: { "new-coin": { min: 0.2, max: 5, ticker: "NEW" } },
			classes: [{ classId: listedClass, sha256: "ab".repeat(32), bytes: 1000, oracleMajor: 33 }],
		})
		const { service } = await makeHarness({ keys: [pinned], answers: [{ body }], accepted: true })
		expect(service.getSnapshot()?.entries.map((e) => e.symbol)).toEqual(["USDC"])
		expect(service.getSnapshot()?.priceFeeds).toEqual({})
	})

	test("keeps the held list against an equal, a lower and a forged sequence", async () => {
		const { pinned, sign } = await signer()
		const forger = await signer()
		const h = await makeHarness({
			keys: [pinned],
			accepted: true,
			answers: [
				{ body: await sign(aboveFloor(10)) },
				{ body: await sign(aboveFloor(10), "SAME") },
				{ body: await sign(aboveFloor(9), "OLD") },
				{ body: await forger.sign(aboveFloor(99)) },
			],
		})
		expect(h.service.getSnapshot()?.sequence).toBe(aboveFloor(10))
		const kept = (await h.stored()).envelope
		const results = []
		for (let i = 0; i < 3; i++) results.push(await h.service.refresh())
		expect(results).toEqual(["unchanged", "older-sequence", "refused"])

		expect((await h.stored()).envelope).toBe(kept)
		expect(h.service.getSnapshot()?.entries[0].symbol).toBe("USDC")
		expect(h.changes.map((c) => c.sequence)).toEqual([aboveFloor(10)])
		expect(h.outcomes).toEqual(["accepted", "unchanged", "older-sequence", "refused"])
		expect((await h.stored()).failures).toBe(2)
	})

	test("drops a stored list whose key is no longer pinned, and refetches at boot", async () => {
		const old = await signer("nulo-ci-1")
		const next = await signer("nulo-ci-2")
		const first = await makeHarness({ keys: [old.pinned], accepted: true, answers: [{ body: await old.sign(aboveFloor(10)) }] })
		expect(first.service.getSnapshot()?.sequence).toBe(aboveFloor(10))

		const h = await makeHarness({ keys: [next.pinned], api: first.api, answers: [{ body: await next.sign(aboveFloor(5)) }] })
		expect(h.calls).toHaveLength(1)
		expect(h.service.getSnapshot()).toMatchObject({ sequence: aboveFloor(5), keyId: "nulo-ci-2" })
	})

	test("drops a stored list whose payload no longer matches its signature, and refetches at boot", async () => {
		const { pinned, sign } = await signer()
		const first = await makeHarness({ keys: [pinned], accepted: true, answers: [{ body: await sign(aboveFloor(10)) }] })
		const state = await first.stored()
		const swapped = { ...JSON.parse(state.envelope), payload: JSON.parse(await sign(aboveFloor(10), "EVIL")).payload }
		await first.api.storage.local.set({ "nulo:core:token-list": JSON.stringify({ ...state, envelope: JSON.stringify(swapped) }) })

		const h = await makeHarness({ keys: [pinned], api: first.api, answers: [{ body: await sign(aboveFloor(11)) }] })
		expect(h.calls).toHaveLength(1)
		expect(h.service.getSnapshot()).toMatchObject({ sequence: aboveFloor(11), entries: [expect.objectContaining({ symbol: "USDC" })] })
	})

	test("a fresh install refuses a list below the compiled floor, keeps nothing, and takes one at the floor at its next deadline", async () => {
		const { pinned, sign } = await signer()
		const below = { body: await sign(SEQUENCE_FLOOR - 1) }
		const h = await makeHarness({ keys: [pinned], accepted: true, answers: [below, { body: await sign(SEQUENCE_FLOOR) }] })
		expect(h.calls).toHaveLength(1)
		expect(h.outcomes).toEqual(["refused"])
		expect(h.service.getSnapshot()).toBeUndefined()
		expect(await h.stored()).toEqual({ failures: 1, nextAttemptAt: T0 + FAILURE_BACKOFF_MS[0] })

		h.clock.now = T0 + FAILURE_BACKOFF_MS[0]
		await h.service.onAlarmTick()
		expect(h.service.getSnapshot()?.sequence).toBe(SEQUENCE_FLOOR)
		expect(h.outcomes).toEqual(["refused", "accepted"])
	})

	test("drops a stored list below the compiled floor despite a pending deadline, and refetches at boot", async () => {
		const { pinned, sign } = await signer()
		const api = new FakeBrowserApi()
		api.reset()
		const store = async (sequence: number) => {
			const state = { envelope: await sign(sequence), failures: 0, nextAttemptAt: T0 + HOUR }
			await api.storage.local.set({ "nulo:core:token-list": JSON.stringify(state) })
		}
		await store(SEQUENCE_FLOOR)
		const kept = await makeHarness({ keys: [pinned], api, accepted: true })
		expect(kept.calls).toEqual([])
		expect(kept.service.getSnapshot()?.sequence).toBe(SEQUENCE_FLOOR)

		await store(SEQUENCE_FLOOR - 1)
		const h = await makeHarness({ keys: [pinned], api, answers: [{ body: await sign(aboveFloor(1)) }] })
		expect(h.calls).toHaveLength(1)
		expect(h.service.getSnapshot()?.sequence).toBe(aboveFloor(1))
		expect(h.outcomes).toEqual(["accepted"])
	})

	test("refuses a body over 64 KiB without keeping it", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({
			keys: [pinned],
			accepted: true,
			answers: [{ body: await sign(aboveFloor(10)) }, { body: "x".repeat(64 * 1024 + 1) }],
		})
		await h.service.refresh()
		expect(h.service.getSnapshot()?.sequence).toBe(aboveFloor(10))
		expect(h.outcomes).toEqual(["accepted", "oversize"])
	})
})

describe("TokenListService listed classes", () => {
	const CLASS = `0x${"9".padStart(64, "0")}`
	const withClass = (sha256: string) => ({
		tokens: [
			{
				chainId: 7,
				address: `0x${"1".padStart(64, "0")}`,
				classId: BUNDLED_TOKEN_CLASS_IDS[0],
				symbol: "USDC",
				decimals: 6,
				name: "Test",
			},
			{ chainId: 7, address: `0x${"3".padStart(64, "0")}`, classId: CLASS, symbol: "NEW", decimals: 6, name: "New" },
		],
		classes: [{ classId: CLASS, sha256, bytes: 1000, oracleMajor: 33 }],
	})
	const pair = (sha256: string, keyId = "nulo-ci-1") => ({ classId: CLASS, sha256, bytes: 1000, keyId })

	test("pushes the class to the host with its served path, records only the file the host verified, and only then keeps its token", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({
			keys: [pinned],
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		const set = {
			baseUrl: "https://tokens.example/v1/artifacts/",
			download: true,
			classes: [{ ...pair("ab".repeat(32)), oracleMajor: 33 }],
		}
		const symbols = () => h.service.getSnapshot()?.entries.map((e) => e.symbol)
		const changes: string[][] = []
		h.service.onListChanged.add((list) => changes.push(list.entries.map((e) => e.symbol)))
		await h.service.listedPushed()
		expect(h.pushed).toEqual([set])
		expect(await h.service.getListedClasses()).toEqual(set)
		expect(symbols()).toEqual(["USDC"])
		expect(await h.service.reportListedClass(pair("ef".repeat(32)))).toBe(false)
		expect(await h.service.reportListedClass(pair("ab".repeat(32), "nulo-recovery-1"))).toBe(false)
		expect(await h.service.reportListedClass(null as never)).toBe(false)
		expect(changes).toEqual([])
		expect(await h.service.reportListedClass(pair("ab".repeat(32)))).toBe(true)
		expect(symbols()).toEqual(["USDC", "NEW"])
		expect(changes).toEqual([["USDC", "NEW"]])
		const record = (await h.api.storage.local.get("nulo:core:listed-classes"))["nulo:core:listed-classes"]
		expect(JSON.parse(record as string)).toEqual({ classes: { [CLASS]: { sha256: "ab".repeat(32), bytes: 1000, keyId: "nulo-ci-1" } } })
	})

	test("a listed class's tokens are awaited until its file is recorded, and the host's state changes are announced", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({
			keys: [pinned],
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		await h.service.listedPushed()
		expect(h.service.awaitedEntries().map((e) => [e.symbol, e.classId])).toEqual([["NEW", CLASS]])
		const heard = vi.fn()
		h.service.onListedStatesChanged.add(heard)
		await h.service.listedStatesChanged()
		expect(heard).toHaveBeenCalledOnce()

		expect(await h.service.reportListedClass(pair("ab".repeat(32)))).toBe(true)
		expect(h.service.awaitedEntries()).toEqual([])
	})

	test("listedPushed settles once the host took the set of the change a listener hears, and rejects when that push failed", async () => {
		const { pinned, sign } = await signer()
		let land: (failure?: Error) => void = () => {}
		const h = await makeHarness({
			keys: [pinned],
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
			push: () =>
				new Promise<void>((resolve, reject) => {
					land = (failure) => (failure ? reject(failure) : resolve())
				}),
		})
		await vi.waitFor(() => expect(h.pushed.length).toBe(1))
		land()
		await h.service.listedPushed()
		const heard: Promise<void>[] = []
		h.service.onListChanged.add(() => heard.push(h.service.listedPushed()))
		let settled: string | undefined
		expect(await h.service.reportListedClass(pair("ab".repeat(32)))).toBe(true)
		heard[0]?.then(
			() => {
				settled = "landed"
			},
			() => {
				settled = "failed"
			},
		)
		await new Promise((resolve) => setTimeout(resolve, 20))
		expect(settled).toBeUndefined()
		land(new Error("host gone"))
		await vi.waitFor(() => expect(settled).toBe("failed"))
	})

	test("without current Terms the host is told to download nothing, and to download once they are accepted", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({
			keys: [pinned],
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		const status = vi.spyOn(h.legal, "getStatus").mockResolvedValue("stale")
		expect(await h.service.getListedClasses()).toMatchObject({ download: false, classes: [{ classId: CLASS }] })
		status.mockRestore()
		const pushes = h.pushed.length
		await h.legal.accept("onboarding")
		await vi.waitFor(() => expect(h.pushed.length).toBeGreaterThan(pushes))
		expect(h.pushed.at(-1)).toMatchObject({ download: true, classes: [{ classId: CLASS }] })
	})

	test("after a failed read of the record nothing is recorded until a read succeeds, so its pins survive", async () => {
		const { pinned, sign } = await signer()
		const OTHER = `0x${"8".padStart(64, "0")}`
		const api = new FakeBrowserApi()
		api.reset()
		const KEY = "nulo:core:listed-classes"
		await api.storage.local.set({
			[KEY]: JSON.stringify({ classes: { [OTHER]: { sha256: "cd".repeat(32), bytes: 1000, keyId: "nulo-ci-1" } } }),
		})
		const area = api.storage.local
		const realGet = area.get.bind(area)
		let failing = true
		vi.spyOn(area, "get").mockImplementation(async (...args: Parameters<typeof area.get>) => {
			if (args[0] === KEY && failing) throw new Error("IO error")
			return realGet(...args)
		})
		const h = await makeHarness({
			keys: [pinned],
			api,
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		await expect(h.service.reportListedClass(pair("ab".repeat(32)))).rejects.toThrow()
		failing = false
		expect(await h.service.reportListedClass(pair("ab".repeat(32)))).toBe(true)
		const record = JSON.parse((await realGet(KEY))[KEY] as string)
		expect(Object.keys(record.classes).sort()).toEqual([CLASS, OTHER].sort())
	})

	test("while the record is unread no listed class is admitted, so a list moving a pinned class gets nowhere", async () => {
		const { pinned, sign } = await signer()
		const api = new FakeBrowserApi()
		api.reset()
		const KEY = "nulo:core:listed-classes"
		await api.storage.local.set({
			[KEY]: JSON.stringify({ classes: { [CLASS]: { sha256: "cd".repeat(32), bytes: 1000, keyId: "nulo-ci-1" } } }),
		})
		const area = api.storage.local
		const realGet = area.get.bind(area)
		let failing = true
		vi.spyOn(area, "get").mockImplementation(async (...args: Parameters<typeof area.get>) => {
			if (args[0] === KEY && failing) throw new Error("IO error")
			return realGet(...args)
		})
		const h = await makeHarness({
			keys: [pinned],
			api,
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		await expect(h.service.getListedClasses()).rejects.toThrow()
		expect(h.service.getSnapshot()?.entries.map((e) => e.symbol)).toEqual(["USDC"])
		failing = false
		expect((await h.service.getListedClasses())?.classes).toEqual([])
		expect(await h.service.reportListedClass(pair("ab".repeat(32)))).toBe(false)
	})

	test("a slow read of the record that overlaps a report cannot put back a record without the new pin", async () => {
		const { pinned, sign } = await signer()
		const api = new FakeBrowserApi()
		api.reset()
		const KEY = "nulo:core:listed-classes"
		const area = api.storage.local
		const realGet = area.get.bind(area)
		let reads = 0
		let release = () => {}
		const gate = new Promise<void>((resolve) => (release = resolve))
		vi.spyOn(area, "get").mockImplementation(async (...args: Parameters<typeof area.get>) => {
			if (args[0] === KEY) {
				reads++
				// The start's read and the boot refresh's fail; the next one is slow.
				if (reads <= 2) throw new Error("IO error")
				if (reads === 3) {
					const value = await realGet(...args)
					await gate
					return value
				}
			}
			return realGet(...args)
		})
		const h = await makeHarness({
			keys: [pinned],
			api,
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		const pause = () => new Promise((resolve) => setTimeout(resolve, 50))
		const pulled = h.service.getListedClasses()
		await vi.waitFor(() => expect(reads).toBeGreaterThanOrEqual(3))
		const reported = h.service.reportListedClass(pair("ab".repeat(32)))
		// Time for a report that does not wait on the slow read to read, record and adopt first, and then
		// for the slow read to end.
		await pause()
		release()
		await pulled
		expect(await reported).toBe(true)
		await pause()
		expect(h.service.getSnapshot()?.entries.map((e) => e.symbol)).toEqual(["USDC", "NEW"])
		expect(Object.keys(JSON.parse((await realGet(KEY))[KEY] as string).classes)).toEqual([CLASS])
	})

	test("a class recorded while a refresh writes its state is kept in the list that refresh adopts", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({
			keys: [pinned],
			answers: [
				{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) },
				{ body: await sign(aboveFloor(2), "USDC", withClass("ab".repeat(32))) },
			],
			accepted: true,
		})
		const area = h.api.storage.local
		const realSet = area.set.bind(area)
		let release = () => {}
		const gate = new Promise<void>((resolve) => (release = resolve))
		let paused = false
		vi.spyOn(area, "set").mockImplementation(async (...args: Parameters<typeof area.set>) => {
			if ("nulo:core:token-list" in args[0]) {
				paused = true
				await gate
			}
			return realSet(...args)
		})
		const refreshed = h.service.refresh()
		await vi.waitFor(() => expect(paused).toBe(true))
		expect(await h.service.reportListedClass(pair("ab".repeat(32)))).toBe(true)
		release()
		expect(await refreshed).toBe("accepted")
		expect(h.service.getSnapshot()?.entries.map((e) => e.symbol)).toEqual(["USDC", "NEW"])
	})

	test("a later list naming another file for a recorded class drops the class, after a delisting and a restart too", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({
			keys: [pinned],
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		await h.service.reportListedClass(pair("ab".repeat(32)))
		const delisted = await sign(aboveFloor(2))
		const moved = await sign(aboveFloor(3), "USDC", withClass("ef".repeat(32)))
		const again = await makeHarness({ keys: [pinned], api: h.api, answers: [{ body: delisted }] })
		await again.service.refresh()
		expect(again.service.getSnapshot()?.sequence).toBe(aboveFloor(2))
		expect((await again.service.getListedClasses())?.classes).toEqual([])
		const restarted = await makeHarness({ keys: [pinned], api: h.api, answers: [{ body: moved }] })
		await restarted.service.refresh()
		expect(restarted.service.getSnapshot()?.sequence).toBe(aboveFloor(3))
		expect((await restarted.service.getListedClasses())?.classes).toEqual([])
	})

	test("a release that unpins a key drops that key's pairs, and the genuine file of the same class is then accepted", async () => {
		const old = await signer("nulo-old-1")
		const h = await makeHarness({
			keys: [old.pinned],
			answers: [{ body: await old.sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		expect(await h.service.reportListedClass(pair("ab".repeat(32), "nulo-old-1"))).toBe(true)
		const current = await signer()
		const body = await current.sign(aboveFloor(2), "USDC", withClass("ef".repeat(32)))
		const released = await makeHarness({ keys: [current.pinned], api: h.api, answers: [{ body }] })
		await released.service.refresh()
		expect((await released.service.getListedClasses())?.classes.map((c) => c.sha256)).toEqual(["ef".repeat(32)])
		expect(await released.service.reportListedClass(pair("ef".repeat(32)))).toBe(true)
	})

	test("with no list held a report is thrown back, so the host retries it once a list is", async () => {
		const { pinned } = await signer()
		const h = await makeHarness({ keys: [pinned], accepted: true })
		expect(h.service.getSnapshot()).toBeUndefined()
		await expect(h.service.reportListedClass(pair("ab".repeat(32)))).rejects.toThrow()
	})

	/** A record holding an unpinned key's pair, read only after the boot's read failed. */
	async function recovering(release: { set?: Promise<void>; setFails?: boolean } = {}) {
		const { pinned, sign } = await signer()
		const api = new FakeBrowserApi()
		api.reset()
		const KEY = "nulo:core:listed-classes"
		await api.storage.local.set({
			[KEY]: JSON.stringify({ classes: { [CLASS]: { sha256: "cd".repeat(32), bytes: 1000, keyId: "nulo-gone-1" } } }),
		})
		const area = api.storage.local
		const [realGet, realSet] = [area.get.bind(area), area.set.bind(area)]
		const state = { failing: release.setFails !== true, writes: 0 }
		vi.spyOn(area, "get").mockImplementation(async (...args: Parameters<typeof area.get>) => {
			if (args[0] === KEY && state.failing) throw new Error("IO error")
			return realGet(...args)
		})
		vi.spyOn(area, "set").mockImplementation(async (items: Record<string, unknown>) => {
			if (!(KEY in items)) return realSet(items)
			state.writes++
			if (release.setFails) throw new Error("IO error")
			await release.set
			return realSet(items)
		})
		const body = await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32)))
		const h = await makeHarness({ keys: [pinned], api, answers: [{ body }], accepted: true })
		return { h, state }
	}

	test("a caller arriving while the record's recovery read prunes waits for the classes it admits", async () => {
		let release = () => {}
		const { h, state } = await recovering({ set: new Promise<void>((resolve) => (release = resolve)) })
		await expect(h.service.getListedClasses()).rejects.toThrow()
		state.failing = false
		const first = h.service.getListedClasses()
		await vi.waitFor(() => expect(state.writes).toBe(1))
		const second = h.service.getListedClasses()
		release()
		const sha = (set: ListedClassSet | null) => set?.classes.map((c) => c.sha256)
		expect([sha(await first), sha(await second)]).toEqual([["ab".repeat(32)], ["ab".repeat(32)]])
	})

	test("a stored list unread at boot is never answered as no list: the host asks until it is read", async () => {
		const { pinned, sign } = await signer()
		const first = await makeHarness({
			keys: [pinned],
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		const area = first.api.storage.local
		const realGet = area.get.bind(area)
		let failing = true
		vi.spyOn(area, "get").mockImplementation(async (...args: Parameters<typeof area.get>) => {
			if (args[0] === "nulo:core:token-list" && failing) throw new Error("IO error")
			return realGet(...args)
		})
		const restarted = await makeHarness({ keys: [pinned], api: first.api })
		expect(restarted.service.getSnapshot()).toBeUndefined()
		await expect(restarted.service.getListedClasses()).rejects.toThrow()
		failing = false
		expect((await restarted.service.getListedClasses())?.classes.map((c) => c.classId)).toEqual([CLASS])
		expect(restarted.service.getSnapshot()?.sequence).toBe(aboveFloor(1))
	})

	test("a caller arriving while the recovered stored list is still being verified waits for it", async () => {
		const { pinned, sign } = await signer()
		const first = await makeHarness({
			keys: [pinned],
			answers: [{ body: await sign(aboveFloor(1), "USDC", withClass("ab".repeat(32))) }],
			accepted: true,
		})
		const area = first.api.storage.local
		const realGet = area.get.bind(area)
		let failing = true
		vi.spyOn(area, "get").mockImplementation(async (...args: Parameters<typeof area.get>) => {
			if (args[0] === "nulo:core:token-list" && failing) throw new Error("IO error")
			return realGet(...args)
		})
		const restarted = await makeHarness({ keys: [pinned], api: first.api })
		failing = false
		const realVerify = crypto.subtle.verify.bind(crypto.subtle)
		let release = () => {}
		const gate = new Promise<void>((resolve) => (release = resolve))
		const verify = vi.spyOn(crypto.subtle, "verify").mockImplementation(async (...args: Parameters<SubtleCrypto["verify"]>) => {
			await gate
			return realVerify(...args)
		})
		const recovering = restarted.service.getListedClasses()
		await vi.waitFor(() => expect(verify).toHaveBeenCalled())
		const arriving = restarted.service.getListedClasses()
		release()
		const ids = (set: ListedClassSet | null) => set?.classes.map((c) => c.classId)
		expect([ids(await recovering), ids(await arriving)]).toEqual([[CLASS], [CLASS]])
	})

	test("a failed prune at boot leaves the service up, and its classes are still admitted", async () => {
		const { h, state } = await recovering({ setFails: true })
		expect(state.writes).toBe(1)
		expect(h.service.getSnapshot()?.entries.map((e) => e.symbol)).toEqual(["USDC"])
		expect((await h.service.getListedClasses())?.classes.map((c) => c.sha256)).toEqual(["ab".repeat(32)])
	})
})

describe("TokenListService timing", () => {
	test("one deadline: six hours plus jitter after a list, the backoff ladder after failures", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({
			keys: [pinned],
			accepted: true,
			answers: [{ body: await sign(aboveFloor(10)) }, new TypeError("offline"), { body: "", status: 503 }],
		})
		const regular = T0 + 6 * HOUR + 15 * MINUTE
		expect((await h.stored()).nextAttemptAt).toBe(regular)
		expect((await h.alarm())?.scheduledTime).toBe(regular)

		expect(await h.service.refresh()).toBe("network")
		expect((await h.stored()).nextAttemptAt).toBe(T0 + FAILURE_BACKOFF_MS[0])
		expect(await h.service.refresh()).toBe("http-status")
		expect(await h.stored()).toMatchObject({ failures: 2, nextAttemptAt: T0 + FAILURE_BACKOFF_MS[1] })
		expect((await h.alarm())?.scheduledTime).toBe(T0 + FAILURE_BACKOFF_MS[1])
	})

	test("boot honours a pending backoff, and runs once it has passed", async () => {
		const { pinned, sign } = await signer()
		const first = await makeHarness({ keys: [pinned], accepted: true, answers: [new TypeError("offline")] })
		expect((await first.stored()).nextAttemptAt).toBe(T0 + FAILURE_BACKOFF_MS[0])

		const waiting = await makeHarness({ keys: [pinned], api: first.api, answers: [{ body: await sign(aboveFloor(10)) }] })
		expect(waiting.calls).toEqual([])
		expect((await waiting.alarm())?.scheduledTime).toBe(T0 + FAILURE_BACKOFF_MS[0])

		waiting.clock.now = T0 + FAILURE_BACKOFF_MS[0]
		await waiting.service.onAlarmTick()
		expect(waiting.service.getSnapshot()?.sequence).toBe(aboveFloor(10))
	})

	test("an alarm tick after the boot refresh has finished waits for the deadline that refresh set", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({
			keys: [pinned],
			accepted: true,
			answers: [{ body: "", status: 503 }, { body: await sign(aboveFloor(10)) }],
		})
		expect(h.calls).toHaveLength(1)

		await h.service.onAlarmTick()
		expect(h.calls).toHaveLength(1)
		expect((await h.stored()).failures).toBe(1)
	})

	test("a download that stalls is abandoned after 10 s and counts as a failure", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({ keys: [pinned], accepted: true, answers: [{ body: await sign(aboveFloor(10)) }, "stall"] })
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
		const pending = h.service.refresh()
		await vi.advanceTimersByTimeAsync(10_000)
		await pending

		expect(h.outcomes).toEqual(["accepted", "network"])
		expect(await h.stored()).toMatchObject({ failures: 1, nextAttemptAt: T0 + FAILURE_BACKOFF_MS[0] })
	})

	test("a usable answer waits six hours plus up to half an hour", () => {
		expect(nextAttemptAt("accepted", 0, T0, () => 0)).toBe(T0 + 6 * HOUR)
		expect(nextAttemptAt("unchanged", 0, T0, () => 1 - Number.EPSILON)).toBe(T0 + 6 * HOUR + 30 * MINUTE - 1)
	})

	test("a stored deadline up to 26 hours away reads as written, one past it reads as due", () => {
		const read = (due: number) => decodeTokenListState({ nextAttemptAt: due, failures: 0 }, T0).nextAttemptAt
		expect(read(T0 + 26 * HOUR)).toBe(T0 + 26 * HOUR)
		expect(read(T0 + 26 * HOUR + 1)).toBeUndefined()
	})

	test("every deadline the service writes reads back as written", () => {
		const failed: RefreshOutcome[] = ["older-sequence", "refused", "oversize", "http-status", "network"]
		const written = [
			...(["accepted", "unchanged", "verify-unsupported"] as const).map((outcome) =>
				nextAttemptAt(outcome, 0, T0, () => 1 - Number.EPSILON),
			),
			...failed.flatMap((outcome) => [1, 2, 3, 4, 5, 6].map((failures) => nextAttemptAt(outcome, failures, T0, () => 0))),
		]
		for (const due of written) expect(decodeTokenListState({ nextAttemptAt: due, failures: 0 }, T0).nextAttemptAt).toBe(due)
	})

	test("a runtime without Ed25519 waits the regular six hours instead of retrying", async () => {
		const { pinned, sign } = await signer()
		const body = await sign(aboveFloor(10))
		vi.spyOn(crypto.subtle, "importKey").mockRejectedValue(Object.assign(new Error("no Ed25519"), { name: "NotSupportedError" }))
		const h = await makeHarness({ keys: [pinned], accepted: true, answers: [{ body }] })
		expect(h.service.getSnapshot()).toBeUndefined()
		expect(await h.stored()).toMatchObject({ failures: 0, nextAttemptAt: T0 + 6 * HOUR + 15 * MINUTE })
	})

	test("overlapping triggers share one request and its result", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({ keys: [pinned], answers: [{ body: await sign(aboveFloor(10)) }] })
		await h.legal.accept("onboarding")
		const [first, , second] = await Promise.all([h.service.refresh(), h.service.onAlarmTick(), h.service.refresh()])
		expect(h.calls).toHaveLength(1)
		expect([first, second]).toEqual(["accepted", "accepted"])
	})
})

describe("TokenListService — a failed state read never feeds a write", () => {
	const KEY = "nulo:core:token-list"

	/** Counts reads of the stored state; each `arm()` makes the next one reject. */
	function stateReads(api: FakeBrowserApi) {
		const area = api.storage.local
		const realGet = area.get.bind(area)
		const reads = {
			count: 0,
			armed: false,
			arm: () => {
				reads.armed = true
			},
		}
		vi.spyOn(area, "get").mockImplementation(async (...args: Parameters<typeof area.get>) => {
			if (args[0] === KEY) {
				reads.count++
				if (reads.armed) {
					reads.armed = false
					throw new Error("IO error")
				}
			}
			return realGet(...args)
		})
		return reads
	}

	test("a refresh whose read fails fetches and writes nothing, and the next one runs", async () => {
		const { pinned, sign } = await signer()
		const h = await makeHarness({
			keys: [pinned],
			accepted: true,
			answers: [{ body: await sign(aboveFloor(10)) }, { body: await sign(aboveFloor(10)) }],
		})
		const kept = (await h.stored()).envelope
		const reads = stateReads(h.api)

		reads.arm()
		expect(await h.service.refresh()).toBe("error")
		expect(h.calls).toHaveLength(1)
		expect((await h.stored()).envelope).toBe(kept)

		await h.service.refresh()
		expect(h.calls).toHaveLength(2)
		expect(h.outcomes).toEqual(["accepted", "unchanged"])
		expect((await h.stored()).envelope).toBe(kept)
	})

	test("after a failed boot read, a refresh adopts the stored list from one read and refuses an older one", async () => {
		const { pinned, sign } = await signer()
		const first = await makeHarness({ keys: [pinned], accepted: true, answers: [{ body: await sign(aboveFloor(10)) }] })
		const kept = (await first.stored()).envelope
		const reads = stateReads(first.api)
		reads.arm()

		const h = await makeHarness({ keys: [pinned], api: first.api, answers: [{ body: await sign(aboveFloor(9), "OLD") }] })
		expect(h.service.getSnapshot()).toBeUndefined()
		const before = reads.count
		await h.service.refresh()

		expect(reads.count - before).toBe(1)
		expect(h.outcomes).toEqual(["older-sequence"])
		expect(h.service.getSnapshot()).toMatchObject({ sequence: aboveFloor(10), entries: [expect.objectContaining({ symbol: "USDC" })] })
		expect(h.changes.map((c) => c.sequence)).toEqual([aboveFloor(10)])
		expect((await h.stored()).envelope).toBe(kept)
	})
})
