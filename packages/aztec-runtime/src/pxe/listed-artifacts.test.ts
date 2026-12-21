import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { loadContractArtifact } from "@aztec-labs/stdlib/abi"
import { getContractClassFromArtifact } from "@aztec-labs/stdlib/contract"
import type { NoirCompiledContract } from "@aztec-labs/stdlib/noir"
import { resolvePackageAsset } from "@nulo/resolve-asset"
import { afterEach, describe, expect, test, vi } from "vitest"
import { STANDARDS_TOKEN_FILES } from "./held-artifacts"
import {
	type ListedClassEntry,
	ListedClassSetSchema,
	type ListedFileStore,
	ListedArtifacts,
	type VerifiedListedClass,
	listedClassId,
	verifyListedFile,
} from "./listed-artifacts"
import { PXE_ORACLE_MAJOR } from "./oracle-major"
import { MAX_CLASS_BYTES, MAX_LISTED_CLASSES } from "@nulo/token-list/parse"

const file = (path: string) => readFileSync(resolvePackageAsset(STANDARDS_TOKEN_FILES.pkg, path, { from: import.meta.url }))
const DRIPPER = file("artifacts/target/dripper-Dripper.json")
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const classIdOfBytes = async (bytes: Uint8Array) =>
	(
		await getContractClassFromArtifact(loadContractArtifact(JSON.parse(Buffer.from(bytes).toString("utf8")) as NoirCompiledContract))
	).id.toString()

/** The Dripper's bytes standing in for any class, its oracle major set and trailing spaces added: its
 *  "class id" is whatever the injected check says. */
const fakeFile = (major = PXE_ORACLE_MAJOR, extra = "") =>
	new TextEncoder().encode(
		`${DRIPPER.toString("utf8").replace(/(ORACLE_VERSION_MAJOR: Field = )\d+/, (_, head) => `${head}${major}`)}${extra}`,
	)
const FAKE_CLASS = `0x${"0".repeat(63)}7`
const entryOf = (bytes: Uint8Array, over: Partial<ListedClassEntry> = {}): ListedClassEntry => ({
	classId: FAKE_CLASS,
	sha256: sha256(bytes),
	bytes: bytes.length,
	oracleMajor: PXE_ORACLE_MAJOR,
	keyId: "nulo-ci-1",
	...over,
})

class MemoryStore implements ListedFileStore {
	public readonly files = new Map<string, Uint8Array>()
	public read = async (digest: string) => this.files.get(digest)
	public write = async (digest: string, bytes: Uint8Array) => void this.files.set(digest, bytes)
	public remove = async (digest: string) => void this.files.delete(digest)
	public list = async () => [...this.files.keys()]
}

const BASE = "https://tokens.example/v1/artifacts/"

function host(
	serve: (url: string, init: RequestInit) => Response | Promise<Response>,
	over: Partial<ConstructorParameters<typeof ListedArtifacts>[0]> = {},
) {
	const store = new MemoryStore()
	const reported: VerifiedListedClass[] = []
	const requests: string[] = []
	const listed = new ListedArtifacts({
		store,
		fetch: async (url, init) => {
			requests.push(url)
			return serve(url, init)
		},
		oracleMajor: PXE_ORACLE_MAJOR,
		backoffMs: [60_000],
		report: async (pair) => void reported.push(pair),
		classIdOf: async () => FAKE_CLASS,
		...over,
	})
	return { listed, store, reported, requests }
}

afterEach(() => vi.useRealTimers())

describe("the class id, computed a function at a time", () => {
	test.each([
		["the 6.0.0 Dripper", DRIPPER],
		["the 6.0.0 Token", file(STANDARDS_TOKEN_FILES.artifact)],
	])("is %s's upstream class id, and yields between functions", async (_, bytes) => {
		const artifact = loadContractArtifact(JSON.parse(bytes.toString("utf8")) as NoirCompiledContract)
		let pauses = 0
		const id = await listedClassId(artifact, async () => void pauses++)
		expect(id).toBe((await getContractClassFromArtifact(artifact)).id.toString())
		expect(pauses).toBeGreaterThan(artifact.functions.filter((f) => f.functionType !== "public").length)
	})
})

test("a set over a ceiling never reaches the host: a file over 16 MiB, or a ninth class", () => {
	const entry = {
		classId: `0x${"9".padStart(64, "0")}`,
		sha256: "0".repeat(64),
		bytes: MAX_CLASS_BYTES,
		oracleMajor: PXE_ORACLE_MAJOR,
		keyId: "k",
	}
	const set = (classes: (typeof entry)[]) => ({ baseUrl: "https://tokens.example/v1/artifacts/", download: true, classes })
	expect(ListedClassSetSchema.safeParse(set(Array(MAX_LISTED_CLASSES).fill(entry))).success).toBe(true)
	expect(ListedClassSetSchema.safeParse(set([{ ...entry, bytes: MAX_CLASS_BYTES + 1 }])).success).toBe(false)
	expect(ListedClassSetSchema.safeParse(set(Array(MAX_LISTED_CLASSES + 1).fill(entry))).success).toBe(false)
})

describe("a file is checked before any of it is used", () => {
	const deps = { oracleMajor: PXE_ORACLE_MAJOR, classIdOf: async () => FAKE_CLASS }

	test.each([
		["a wrong length", (b: Uint8Array) => entryOf(b, { bytes: b.length + 1 }), "length"],
		["a wrong digest", (b: Uint8Array) => entryOf(b, { sha256: "0".repeat(64) }), "digest"],
		["another class id", (b: Uint8Array) => entryOf(b, { classId: `0x${"0".repeat(63)}8` }), "class-id"],
		[
			"an entry naming another oracle major than the file",
			(b: Uint8Array) => entryOf(b, { oracleMajor: PXE_ORACLE_MAJOR + 1 }),
			"oracle",
		],
	])("refuses %s", async (_, entry, reason) => {
		const bytes = fakeFile()
		expect(await verifyListedFile(bytes, entry(bytes), deps)).toEqual({ ok: false, reason })
	})

	test("refuses a file for another oracle major even when its entry says so, and malformed JSON with a matching digest", async () => {
		const later = fakeFile(PXE_ORACLE_MAJOR + 1)
		expect(await verifyListedFile(later, entryOf(later, { oracleMajor: PXE_ORACLE_MAJOR + 1 }), deps)).toEqual({
			ok: false,
			reason: "oracle",
		})
		const broken = new TextEncoder().encode("{")
		expect(await verifyListedFile(broken, entryOf(broken), deps)).toEqual({ ok: false, reason: "parse" })
	})

	test("accepts the real Dripper as the class its bytes compute, without its debug info", async () => {
		const result = await verifyListedFile(DRIPPER, entryOf(DRIPPER, { classId: await classIdOfBytes(DRIPPER) }), {
			oracleMajor: PXE_ORACLE_MAJOR,
		})
		if (!result.ok) throw new Error(result.reason)
		expect(result.artifact.name).toBe("Dripper")
		expect(result.artifact.functions.every((fn) => fn.debugSymbols === "")).toBe(true)
		expect(result.artifact.fileMap).toEqual({})
	})
})

describe("the host's downloads", () => {
	test("no state is trusted before a set arrives, and the service worker's empty answer is one", async () => {
		const { listed } = host(() => new Response(fakeFile()))
		expect([listed.hasSet(), await listed.known(5)]).toEqual([false, false])
		const waiting = listed.known(60_000)
		listed.adopt(undefined)
		expect([listed.hasSet(), await waiting, listed.state(FAKE_CLASS)]).toEqual([true, true, "unlisted"])
		// A push that lands first wins over the pulled answer.
		listed.setClasses({ baseUrl: BASE, download: false, classes: [entryOf(fakeFile())] })
		listed.adopt(undefined)
		expect(listed.state(FAKE_CLASS)).toBe("pending")
	})

	test("downloads, verifies, stores, reports and resolves a real class, with no credentials or referrer", async () => {
		const classId = await classIdOfBytes(DRIPPER)
		const fetched: RequestInit[] = []
		const { listed, store, reported } = host(
			(_url, init) => {
				fetched.push(init)
				return new Response(DRIPPER)
			},
			{ classIdOf: undefined },
		)
		const entry = entryOf(DRIPPER, { classId })
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entry] })
		expect(listed.state(classId)).toBe("pending")
		await listed.idle()
		expect(listed.state(classId)).toBe("verified")
		expect(listed.artifact(classId)?.name).toBe("Dripper")
		expect(store.files.get(entry.sha256)).toEqual(new Uint8Array(DRIPPER))
		expect(reported).toEqual([{ classId, sha256: entry.sha256, bytes: entry.bytes, keyId: "nulo-ci-1" }])
		expect(fetched[0]).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store" })
	}, 60_000)

	test("a refused file is never stored or reported, and a class for another oracle major is never requested", async () => {
		const bytes = fakeFile()
		const { listed, store, reported, requests } = host(() => new Response(bytes), { classIdOf: async () => "0x01" })
		const later = entryOf(fakeFile(PXE_ORACLE_MAJOR + 1), { classId: `0x${"0".repeat(63)}9`, oracleMajor: PXE_ORACLE_MAJOR + 1 })
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes), later] })
		await listed.idle()
		expect([listed.state(FAKE_CLASS), listed.state(later.classId)]).toEqual(["unrunnable", "unrunnable"])
		expect(listed.artifact(FAKE_CLASS)).toBeUndefined()
		expect([store.files.size, reported.length, requests.length]).toEqual([0, 0, 1])
	})

	test.each([
		["a body over the entry's size", () => new Response(new Uint8Array(fakeFile().length + 1))],
		["another file", () => new Response(fakeFile(PXE_ORACLE_MAJOR, " "))],
		["an error status", () => new Response("", { status: 503 })],
		["a refused connection", () => Promise.reject(new TypeError("Failed to fetch"))],
	])("%s fails the class until a retry after the backoff succeeds", async (_, first) => {
		vi.useFakeTimers()
		const bytes = fakeFile()
		let calls = 0
		const { listed, reported } = host(() => (calls++ === 0 ? first() : new Response(bytes)))
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		await vi.waitFor(() => expect(listed.state(FAKE_CLASS)).toBe("failed"))
		expect(reported).toEqual([])
		await vi.advanceTimersByTimeAsync(60_000)
		await vi.waitFor(() => expect(listed.state(FAKE_CLASS)).toBe("verified"))
	})

	test("a stalled body ends at its deadline and the host goes on", async () => {
		const bytes = fakeFile(PXE_ORACLE_MAJOR, " ")
		// As fetch does, the request's signal errors a body still being read.
		const stalled = (url: string, init: RequestInit) =>
			url.includes(sha256(bytes))
				? new Response(
						new ReadableStream({ start: (c) => init.signal?.addEventListener("abort", () => c.error(init.signal?.reason)) }),
					)
				: new Response(DRIPPER)
		const other = entryOf(DRIPPER, { classId: `0x${"0".repeat(63)}a` })
		const { listed } = host(stalled, { requestTimeoutMs: 1_000, classIdOf: async () => other.classId })
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes), other] })
		await listed.idle()
		expect([listed.state(FAKE_CLASS), listed.state(other.classId)]).toEqual(["failed", "verified"])
	}, 30_000)

	test("a stored file is used after a restart without a request; a stored file that no longer matches is replaced", async () => {
		const bytes = fakeFile()
		const first = host(() => new Response(bytes))
		first.listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		await first.listed.idle()
		const again = host(() => new Response(bytes), {})
		again.store.files.set(sha256(bytes), bytes)
		again.listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		await again.listed.idle()
		expect([again.listed.state(FAKE_CLASS), again.requests.length]).toEqual(["verified", 0])
		const torn = host(() => new Response(bytes))
		torn.store.files.set(sha256(bytes), bytes.subarray(0, 10))
		torn.listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		await torn.listed.idle()
		expect([torn.listed.state(FAKE_CLASS), torn.requests.length, torn.store.files.get(sha256(bytes))]).toEqual(["verified", 1, bytes])
	}, 60_000)

	test("a set that moves a class to another file mid-verification: the old file is neither stored nor reported, the new one is fetched in the same run", async () => {
		const old = fakeFile()
		const moved = fakeFile(PXE_ORACLE_MAJOR, " ")
		let release = () => {}
		const gate = new Promise<void>((resolve) => (release = resolve))
		const { listed, store, reported, requests } = host(() => new Response(requests.length === 1 ? old : moved), {
			classIdOf: async () => {
				await gate
				return FAKE_CLASS
			},
		})
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(old)] })
		await vi.waitFor(() => expect(requests).toHaveLength(1))
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(moved)] })
		release()
		await vi.waitFor(() => expect(listed.state(FAKE_CLASS)).toBe("verified"))
		await listed.idle()
		expect([...store.files.keys()]).toEqual([sha256(moved)])
		expect(reported.map((pair) => pair.sha256)).toEqual([sha256(moved)])
	})

	test("without download a held file is read and none is requested; a missing one stays pending until downloads are allowed", async () => {
		const held = fakeFile()
		const missing = fakeFile(PXE_ORACLE_MAJOR, " ")
		const MISSING = `0x${"0".repeat(63)}8`
		const { listed, store, requests } = host(() => new Response(missing))
		store.files.set(sha256(held), held)
		const set = (download: boolean) => ({
			baseUrl: BASE,
			download,
			classes: [entryOf(held), entryOf(missing, { classId: MISSING })],
		})
		listed.setClasses(set(false))
		await listed.idle()
		expect(requests).toEqual([])
		expect([listed.state(FAKE_CLASS), listed.state(MISSING)]).toEqual(["verified", "pending"])
		expect(await listed.settled(MISSING, 60_000)).toBe("pending")
		listed.setClasses(set(true))
		await listed.idle()
		expect(requests).toHaveLength(1)
	})

	test("a failed download is not retried while downloads are off, and resumes when they are allowed", async () => {
		vi.useFakeTimers()
		const bytes = fakeFile()
		let calls = 0
		const { listed, store, requests } = host(() => (calls++ === 0 ? new Response("", { status: 503 }) : new Response(bytes)))
		const reads = vi.spyOn(store, "read")
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		await vi.waitFor(() => expect(listed.state(FAKE_CLASS)).toBe("failed"))
		listed.setClasses({ baseUrl: BASE, download: false, classes: [entryOf(bytes)] })
		await vi.advanceTimersByTimeAsync(180_000)
		expect([requests.length, reads.mock.calls.length]).toEqual([1, 1])
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		await vi.waitFor(() => expect(listed.state(FAKE_CLASS)).toBe("verified"))
	})

	test("a retry downloads a failed file again at once, past its backoff; every outcome, and every class a set adds or drops, is announced", async () => {
		vi.useFakeTimers()
		const bytes = fakeFile()
		let calls = 0
		const changed = vi.fn()
		const { listed, requests } = host(() => (calls++ === 0 ? new Response("", { status: 503 }) : new Response(bytes)), { changed })
		expect(listed.retryNow(FAKE_CLASS)).toBe(false)
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		await vi.waitFor(() => expect(listed.state(FAKE_CLASS)).toBe("failed"))
		expect(changed).toHaveBeenCalledTimes(2)

		expect(listed.retryNow(FAKE_CLASS)).toBe(true)
		expect(listed.state(FAKE_CLASS)).toBe("pending")
		await vi.waitFor(() => expect(listed.state(FAKE_CLASS)).toBe("verified"))
		expect(requests).toHaveLength(2)
		expect(changed).toHaveBeenCalledTimes(4)
		expect(listed.retryNow(FAKE_CLASS)).toBe(false)

		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		expect(changed).toHaveBeenCalledTimes(4)
		listed.setClasses({ baseUrl: BASE, download: true, classes: [] })
		expect(changed).toHaveBeenCalledTimes(5)
		expect(listed.state(FAKE_CLASS)).toBe("unlisted")
	})

	test("a retry is refused while downloads are off", async () => {
		const bytes = fakeFile()
		const { listed, requests } = host(() => new Response("", { status: 503 }))
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		await vi.waitFor(() => expect(listed.state(FAKE_CLASS)).toBe("failed"))
		listed.setClasses({ baseUrl: BASE, download: false, classes: [entryOf(bytes)] })
		expect(listed.retryNow(FAKE_CLASS)).toBe(false)
		expect([listed.state(FAKE_CLASS), requests.length]).toEqual(["failed", 1])
	})

	test("with downloads off, a registration that starts waiting mid-pass is answered when the pass ends", async () => {
		const held = fakeFile()
		const MISSING = `0x${"0".repeat(63)}8`
		let release = () => {}
		const gate = new Promise<void>((resolve) => (release = resolve))
		let verifying = false
		const { listed, store } = host(() => new Response(""), {
			classIdOf: async () => {
				verifying = true
				await gate
				return FAKE_CLASS
			},
		})
		store.files.set(sha256(held), held)
		const missing = entryOf(fakeFile(PXE_ORACLE_MAJOR, " "), { classId: MISSING })
		listed.setClasses({ baseUrl: BASE, download: false, classes: [missing, entryOf(held)] })
		await vi.waitFor(() => expect(verifying).toBe(true))
		const waiting = listed.settled(MISSING, 60_000)
		release()
		expect(await waiting).toBe("pending")
	})

	test("with downloads off, a registration arriving at any turn of the passes' end is answered at once", async () => {
		vi.useFakeTimers()
		const MISSING = `0x${"0".repeat(63)}8`
		for (let turns = 0; turns < 40; turns++) {
			const { listed } = host(() => new Response(""))
			listed.setClasses({ baseUrl: BASE, download: false, classes: [entryOf(fakeFile(), { classId: MISSING })] })
			for (let i = 0; i < turns; i++) await Promise.resolve()
			let answer: string | undefined
			void listed.settled(MISSING, 60_000).then((state) => {
				answer = state
			})
			await vi.advanceTimersByTimeAsync(1_000)
			expect(answer, `after ${turns} turns`).toBe("pending")
		}
	})

	test("a report that fails is retried after the backoff with no second download, and a new signing key reports again", async () => {
		vi.useFakeTimers()
		const bytes = fakeFile()
		const reported: VerifiedListedClass[] = []
		let refuse = true
		const { listed, requests } = host(() => new Response(bytes), {
			report: async (pair) => {
				if (refuse) throw new Error("worker gone")
				reported.push(pair)
			},
		})
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		await vi.waitFor(() => expect(listed.state(FAKE_CLASS)).toBe("verified"))
		refuse = false
		await vi.advanceTimersByTimeAsync(60_000)
		await vi.waitFor(() => expect(reported.map((pair) => pair.keyId)).toEqual(["nulo-ci-1"]))
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes, { keyId: "nulo-recovery-1" })] })
		await vi.waitFor(() => expect(reported.map((pair) => pair.keyId)).toEqual(["nulo-ci-1", "nulo-recovery-1"]))
		expect(requests).toHaveLength(1)
	})

	test("a file no current class names is removed, and a waiting registration settles with the class", async () => {
		const bytes = fakeFile()
		let release = () => {}
		const gate = new Promise<void>((resolve) => (release = resolve))
		const { listed, store } = host(async () => {
			await gate
			return new Response(bytes)
		})
		store.files.set("f".repeat(64), new Uint8Array([1]))
		listed.setClasses({ baseUrl: BASE, download: true, classes: [entryOf(bytes)] })
		expect(await listed.settled(FAKE_CLASS, 10)).toBe("pending")
		const waiting = listed.settled(FAKE_CLASS, 60_000)
		release()
		expect(await waiting).toBe("verified")
		expect([...store.files.keys()]).toEqual([sha256(bytes)])
		listed.setClasses({ baseUrl: BASE, download: true, classes: [] })
		await listed.idle()
		expect([listed.state(FAKE_CLASS), store.files.size]).toEqual(["unlisted", 0])
	})
})
