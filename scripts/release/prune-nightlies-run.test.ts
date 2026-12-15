import { describe, expect, spyOn, test } from "bun:test"
import { main, nextPage, type PruneIO, READ_BACK_WAITS_MS, realPruneIO } from "./prune-nightlies-run"

const nights = (count: number, start = 26200): string[] => Array.from({ length: count }, (_, i) => `v0.30.2-nightly.${start + i}`)

interface World {
	releases: Map<number, string>
	tags: Set<string>
	calls: string[]
	logs: string[]
	sleeps: number[]
	/** Overrides one call, keyed `<method> <target>`. */
	fail?: Record<string, () => unknown>
}

function world(tags: readonly string[]): World {
	return { releases: new Map(tags.map((tag, i) => [i + 1, tag])), tags: new Set(tags), calls: [], logs: [], sleeps: [] }
}

function io(w: World): PruneIO {
	const record = <T>(key: string, act: () => T): T => {
		w.calls.push(key)
		const override = w.fail?.[key]
		return (override ? override() : act()) as T
	}
	return {
		releases: async () => [...w.releases].map(([id, tag]) => ({ id, tag })),
		tags: async () => [...w.tags],
		releaseTag: async (id) => record(`read release ${id}`, () => w.releases.get(id) ?? null),
		tagExists: async (tag) => record(`read tag ${tag}`, () => w.tags.has(tag)),
		deleteRelease: async (id) => record(`delete release ${id}`, () => void w.releases.delete(id)),
		deleteTag: async (tag) => record(`delete tag ${tag}`, () => void w.tags.delete(tag)),
		sleep: async (ms) => void w.sleeps.push(ms),
		log: (message) => void w.logs.push(message),
	}
}

describe("prune-nightlies-run", () => {
	test("a dry run by default: it names what it would delete and deletes nothing", async () => {
		const w = world(nights(16))
		expect(await main([], io(w))).toBe(0)
		expect(w.calls).toEqual([])
		expect(w.logs.join("\n")).toContain("2 nightly name(s) past the newest 14: v0.30.2-nightly.26200, v0.30.2-nightly.26201")
		expect(w.releases.size).toBe(16)
	})

	test("--apply re-reads each release, deletes it, reads it back, then does the same for its tag", async () => {
		const tags = nights(15)
		const w = world(tags)
		expect(await main(["--apply"], io(w))).toBe(0)
		expect(w.calls).toEqual([
			"read release 1",
			"delete release 1",
			"read release 1",
			"read tag v0.30.2-nightly.26200",
			"delete tag v0.30.2-nightly.26200",
			"read tag v0.30.2-nightly.26200",
		])
		expect([...w.tags]).toEqual(tags.slice(1))
		expect([...w.releases.values()]).toEqual(tags.slice(1))
		expect(w.sleeps).toEqual([])
		expect(w.logs).toEqual(["1 nightly name(s) past the newest 14: v0.30.2-nightly.26200", "deleted v0.30.2-nightly.26200"])
	})

	test("finishes a tag an interrupted run left without its release", async () => {
		const tags = nights(15)
		const w = world(tags)
		w.releases.delete(1)
		expect(await main(["--apply"], io(w))).toBe(0)
		expect(w.calls).toEqual(["read tag v0.30.2-nightly.26200", "delete tag v0.30.2-nightly.26200", "read tag v0.30.2-nightly.26200"])
	})

	test("stops at the first refusal and touches nothing after it", async () => {
		const w = world(nights(16))
		w.fail = {
			"delete tag v0.30.2-nightly.26200": () => {
				throw new Error("DELETE git/refs/tags/v0.30.2-nightly.26200: HTTP 422: Repository rule violations found")
			},
		}
		expect(await main(["--apply"], io(w))).toBe(1)
		expect(w.calls.at(-1)).toBe("delete tag v0.30.2-nightly.26200")
		expect(w.calls.some((call) => call.includes("26201"))).toBe(false)
		expect(w.logs.at(-1)).toStartWith("::error::prune stopped at v0.30.2-nightly.26200: DELETE git/refs/tags/")
	})

	test("refuses a release retagged after the listing, deleting nothing of it", async () => {
		const w = world(nights(15))
		w.fail = { "read release 1": () => "v0.30.2" }
		expect(await main(["--apply"], io(w))).toBe(1)
		expect(w.calls).toEqual(["read release 1"])
		expect(w.logs.at(-1)).toBe("::error::prune stopped at v0.30.2-nightly.26200: release 1 now holds v0.30.2")
	})

	test("waits out a read-back that trails an accepted delete, through the last read", async () => {
		const tag = "v0.30.2-nightly.26200"
		for (const { read, what, present, gone, stale } of [
			{ read: `read tag ${tag}`, what: tag, present: true, gone: false, stale: 2 },
			{ read: `read tag ${tag}`, what: tag, present: true, gone: false, stale: READ_BACK_WAITS_MS.length },
			{ read: "read release 1", what: "release 1", present: tag, gone: null, stale: 1 },
		]) {
			const w = world(nights(15))
			const deletion = read.replace("read", "delete")
			// Present until the delete, then `stale` reads that answer from before it, then gone.
			let trailing = stale
			w.fail = { [read]: () => (!w.calls.includes(deletion) || trailing-- > 0 ? present : gone) }
			expect(await main(["--apply"], io(w)), `${read} ${stale}`).toBe(0)
			const waits = READ_BACK_WAITS_MS.slice(0, stale)
			expect(w.sleeps, `${read} ${stale}`).toEqual(waits)
			expect(w.logs.slice(1), `${read} ${stale}`).toEqual([
				`${what} still read present after its deletion, then gone after waiting ${waits.reduce((sum, ms) => sum + ms) / 1000} s`,
				`deleted ${tag}`,
			])
		}
	})

	test("fails when a deleted release or tag still reads present past a minute", async () => {
		for (const [key, reads] of [
			["delete release 1", "read release 1"],
			["delete tag v0.30.2-nightly.26200", "read tag v0.30.2-nightly.26200"],
		]) {
			const w = world(nights(15))
			w.fail = { [key]: () => undefined }
			expect(await main(["--apply"], io(w)), key).toBe(1)
			expect(w.logs.at(-1), key).toMatch(/still exists after its deletion$/)
			expect(w.sleeps, key).toEqual([...READ_BACK_WAITS_MS])
			expect(w.calls.slice(w.calls.indexOf(key) + 1), key).toEqual(Array(READ_BACK_WAITS_MS.length + 1).fill(reads))
		}
		// The last two reads come a minute or more after the first.
		expect(READ_BACK_WAITS_MS.slice(0, -1).reduce((sum, ms) => sum + ms)).toBeGreaterThanOrEqual(60_000)
	})

	test("a failed read-back stops the run at once, never read as present", async () => {
		const tag = "v0.30.2-nightly.26200"
		const w = world(nights(15))
		w.fail = {
			[`read tag ${tag}`]: () => {
				if (w.calls.includes(`delete tag ${tag}`)) throw new Error(`GET git/ref/tags/${tag}: HTTP 502`)
				return true
			},
		}
		expect(await main(["--apply"], io(w))).toBe(1)
		expect(w.sleeps).toEqual([])
		expect(w.logs.at(-1)).toBe(`::error::prune stopped at ${tag}: GET git/ref/tags/${tag}: HTTP 502`)
	})

	test("refuses an unknown argument before reading anything", async () => {
		const w = world(nights(15))
		expect(await main(["--aply"], io(w))).toBe(1)
		expect(w.calls).toEqual([])
		expect(w.releases.size).toBe(15)
	})
})

describe("nextPage", () => {
	test("follows rel=next on the API host only", () => {
		const next = "https://api.github.com/repositories/1/releases?per_page=100&page=2"
		expect(nextPage(`<${next}>; rel="next", <https://api.github.com/repositories/1/releases?page=9>; rel="last"`)).toBe(next)
		expect(nextPage('<https://api.github.com/repositories/1/releases?page=1>; rel="prev"')).toBeNull()
		expect(nextPage(null)).toBeNull()
		expect(() => nextPage('<https://example.com/steal?page=2>; rel="next"')).toThrow("outside https://api.github.com/")
	})
})

describe("the REST transport", () => {
	test("a refused delete carries GitHub's message, sent with the token, no redirects and 60 s", async () => {
		const timeouts = spyOn(AbortSignal, "timeout")
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () =>
			Response.json({ message: "Reference does not exist" }, { status: 422 })) as unknown as typeof fetch)
		try {
			const error = await realPruneIO("o/r", "t")
				.deleteTag("v1")
				.catch((e: Error) => e.message)
			expect(error).toBe("DELETE git/refs/tags/v1: HTTP 422: Reference does not exist")
			expect(fetchSpy.mock.calls.map(([url, init]) => [String(url), init?.method, init?.redirect, init?.headers])).toEqual([
				[
					"https://api.github.com/repos/o/r/git/refs/tags/v1",
					"DELETE",
					"manual",
					{ Authorization: "Bearer t", Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
				],
			])
			expect(timeouts.mock.calls).toEqual([[60_000]])
		} finally {
			fetchSpy.mockRestore()
			timeouts.mockRestore()
		}
	})
})
