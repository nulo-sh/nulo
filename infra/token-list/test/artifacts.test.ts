// @vitest-environment node
import { spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { gunzipSync, gzipSync } from "node:zlib"
import { afterAll, describe, expect, test } from "vitest"
import { addArtifact } from "../scripts/add-artifact"
import { ARTIFACTS_DIR, artifactRows, sha512Integrity, tarballFiles, tarballUrl } from "../scripts/artifacts"
import { HOST_ROOT, README, sha256Hex } from "../scripts/check"
import { tarballCheck } from "../scripts/tarball-check"

const work = mkdtempSync(join(tmpdir(), "token-list-artifacts-"))
afterAll(() => rmSync(work, { recursive: true, force: true }))

const CLASS_ID = `0x${"0".repeat(60)}1234`
const PATH = "artifacts/target/token_contract-Token.json"
const slot = (n: number) => ({
	fields: [{ name: "slot", value: { kind: "integer", sign: false, value: n.toString(16).padStart(64, "0") } }],
	kind: "struct",
})
const ARTIFACT = JSON.stringify({
	name: "Token",
	file_map: { "1": { path: "/deps/aztec/src/oracle/version.nr", source: "pub global ORACLE_VERSION_MAJOR: Field = 33;" } },
	outputs: {
		globals: {
			storage: [
				{
					name: "STORAGE_LAYOUT_Token",
					value: {
						fields: [
							{
								name: "fields",
								value: {
									fields: [
										{ name: "symbol", value: slot(3) },
										{ name: "decimals", value: slot(5) },
									],
								},
							},
						],
					},
				},
			],
		},
	},
})

/** An npm-shaped tarball made by the system's `tar`, as `npm pack` lays one out. */
function tarball(name: string, files: Record<string, string>, args: string[] = ["package"]): Uint8Array {
	const dir = join(work, name)
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, "package", path)), { recursive: true })
		writeFileSync(join(dir, "package", path), text)
	}
	const out = join(work, `${name}.tgz`)
	const run = spawnSync("tar", ["-czf", out, "-C", dir, ...args], { encoding: "utf8" })
	if (run.status !== 0) throw new Error(run.stderr)
	return readFileSync(out)
}

/** A tar written header by header, each with its checksum, for layouts the system's `tar` never writes. */
function rawTar(entries: { name: string; type: string; body?: string }[]): Uint8Array {
	const blocks: Uint8Array[] = []
	for (const { name, type, body = "" } of entries) {
		const header = new Uint8Array(512)
		const put = (at: number, text: string) => header.set(new TextEncoder().encode(text), at)
		const data = new TextEncoder().encode(body)
		put(0, name)
		put(100, "0000644\0")
		put(124, `${data.length.toString(8).padStart(11, "0")}\0`)
		put(156, type)
		put(257, "ustar\u000000")
		header.fill(0x20, 148, 156)
		put(
			148,
			`${header
				.reduce((a, b) => a + b, 0)
				.toString(8)
				.padStart(6, "0")}\0 `,
		)
		blocks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512))
	}
	blocks.push(new Uint8Array(1024))
	return gzipSync(Buffer.concat(blocks))
}
const pax = (records: Record<string, string>) =>
	Object.entries(records)
		.map(([key, value]) => {
			const tail = ` ${key}=${value}\n`
			let length = tail.length + 1
			while (`${length}${tail}`.length !== length) length++
			return `${length}${tail}`
		})
		.join("")

const RELEASE = "@aztec-foundation/aztec-standards@6.2.0"
const MANIFEST = JSON.stringify({ name: "@aztec-foundation/aztec-standards", version: "6.2.0" })

/** A host tree with its README and the file `add-artifact` wrote, its row appended. */
function hostWith(name: string, tgz: Uint8Array) {
	const root = join(work, `${name}-host`)
	mkdirSync(root, { recursive: true })
	cpSync(join(HOST_ROOT, README), join(root, README))
	const added = addArtifact(tgz, PATH, CLASS_ID, "npm audit signatures; provenance", "2026-12-18", root)
	const readme = readFileSync(join(root, README), "utf8").replace(
		/(\n\|---\|---\|---\|---\|---\|---\|---\|---\|)\n/,
		`$1\n${added.row}\n`,
	)
	writeFileSync(join(root, README), readme)
	return {
		root,
		added,
		entry: { ...(added.entry as { classId: string; sha256: string; bytes: number; oracleMajor: number }), release: RELEASE },
	}
}

const served = (tgz: Uint8Array) => ({ fetch: (async () => new Response(Buffer.from(tgz))) as unknown as typeof fetch })

describe("tarballs", () => {
	const text = (bytes: Uint8Array | undefined) => (bytes ? new TextDecoder().decode(bytes) : undefined)

	test.each(["gnu", "posix"])("reads every file of a %s tarball, a long path included", (format) => {
		const deep = `${"d".repeat(90)}/${"e".repeat(90)}/f.json`
		const files = tarballFiles(
			tarball(`read-${format}`, { "package.json": MANIFEST, [PATH]: ARTIFACT, [deep]: "deep" }, [`--format=${format}`, "package"]),
		)
		expect(text(files.get(PATH))).toBe(ARTIFACT)
		expect(text(files.get(deep))).toBe("deep")
		expect(files.has("missing.json")).toBe(false)
	})

	test("refuses a tarball cut short and one that names a path twice", () => {
		const tar = gunzipSync(tarball("whole", { "package.json": MANIFEST, [PATH]: ARTIFACT }))
		expect(() => tarballFiles(gzipSync(tar.subarray(0, 1024)))).toThrow("truncated tarball")
		const linked = tarball("linked", { "package.json": MANIFEST }, ["package/package.json", "package/package.json"])
		expect(() => tarballFiles(linked)).toThrow("not a file or a folder")
		const out = join(work, "twice.tar")
		for (const mode of ["-cf", "-rf"]) spawnSync("tar", [mode, out, "-C", join(work, "linked"), "package/package.json"])
		expect(() => tarballFiles(gzipSync(readFileSync(out)))).toThrow("a path appears twice")
	})

	test("reads a hand-written tar, and refuses what another reader would read otherwise", () => {
		const file = { name: "package/a.json", type: "0", body: "a" }
		expect(text(tarballFiles(rawTar([file])).get("a.json"))).toBe("a")
		const corrupt = gunzipSync(rawTar([file]))
		corrupt[1] ^= 1
		expect(() => tarballFiles(gzipSync(corrupt))).toThrow("malformed tarball")
		const long = { name: "././@LongLink", type: "L", body: "package/long.json\0" }
		expect(() => tarballFiles(rawTar([long, { name: "", type: "x", body: pax({ mtime: "1" }) }, file]))).toThrow(
			"unsupported chain of extension headers",
		)
		expect(() => tarballFiles(rawTar([{ name: "", type: "x", body: pax({ "GNU.sparse.major": "1" }) }, file]))).toThrow(
			"unsupported pax header",
		)
		expect(() => tarballFiles(rawTar([{ ...file, name: "package/./a.json" }, file]))).toThrow("not in canonical form")
	})

	test("names a scoped and an unscoped release's tarball as the registry serves it", () => {
		expect(tarballUrl(RELEASE)).toBe("https://registry.npmjs.org/@aztec-foundation/aztec-standards/-/aztec-standards-6.2.0.tgz")
		expect(tarballUrl("left-pad@1.3.0")).toBe("https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz")
	})
})

describe("add-artifact", () => {
	test("copies the file byte for byte under its digest and prints a row the README reads and an entry strict mode keeps", () => {
		const tgz = tarball("add", { "package.json": MANIFEST, [PATH]: ARTIFACT })
		const { root, added } = hostWith("add", tgz)
		const sha256 = sha256Hex(new TextEncoder().encode(ARTIFACT))
		expect(readFileSync(join(root, ARTIFACTS_DIR, `${sha256}.json`), "utf8")).toBe(ARTIFACT)
		expect(added.entry).toEqual({
			classId: CLASS_ID,
			release: RELEASE,
			sha256,
			bytes: ARTIFACT.length,
			oracleMajor: 33,
			metadataSlots: { symbol: 3, decimals: 5 },
		})
		expect(artifactRows(readFileSync(join(root, README), "utf8"))).toEqual([
			{
				release: RELEASE,
				integrity: sha512Integrity(tgz),
				path: PATH,
				sha256,
				classId: CLASS_ID,
				oracleMajor: 33,
				date: "2026-12-18",
			},
		])
	})

	test("refuses a file with no oracle major or no metadata slots", () => {
		const bare = tarball("bare", { "package.json": MANIFEST, [PATH]: JSON.stringify({ name: "Token" }) })
		expect(() => addArtifact(bare, PATH, CLASS_ID, "checks", "2026-12-18", join(work, "bare-host"))).toThrow("oracle major")
		const slotless = JSON.stringify({ ...JSON.parse(ARTIFACT), outputs: { globals: {} } })
		const noSlots = tarball("noslots", { "package.json": MANIFEST, [PATH]: slotless })
		expect(() => addArtifact(noSlots, PATH, CLASS_ID, "checks", "2026-12-18", join(work, "noslots-host"))).toThrow(
			"no `symbol` and `decimals` slots",
		)
	})
})

describe("tarball check", () => {
	const tgz = tarball("check", { "package.json": MANIFEST, [PATH]: ARTIFACT })
	const { root, entry } = hostWith("check", tgz)

	test("passes a new class whose committed file is the release's, and checks nothing already served", async () => {
		expect((await tarballCheck(root, [entry], [], served(tgz))).ok).toBe(true)
		const none = await tarballCheck(root, [entry], [entry], { fetch: (async () => Response.error()) as unknown as typeof fetch })
		expect(none).toEqual({ ok: true, text: expect.stringContaining("No class is new") })
	})

	test.each([
		[
			"a tarball whose integrity differs from the row's",
			() => tarball("other", { "package.json": MANIFEST, [PATH]: ARTIFACT, "x.txt": "x" }),
			"integrity",
		],
		["a tarball the registry does not serve", () => new Response("", { status: 404 }), "HTTP 404"],
		["bytes no row names, before unpacking them", () => new Uint8Array([1, 2, 3]), "the tarball's integrity differs from the row's"],
	])("refuses %s", async (_, answer, problem) => {
		const io = {
			fetch: (async () => {
				const a = answer()
				return a instanceof Response ? a : new Response(Buffer.from(a))
			}) as unknown as typeof fetch,
		}
		const result = await tarballCheck(root, [entry], [], io)
		expect(result.ok).toBe(false)
		expect(result.text).toContain(problem)
	})

	test("refuses a class whose row is missing or names another release, and a tarball without the row's path or release", async () => {
		const problem = async (at: string, classes: (typeof entry)[], tgzOf = tgz) =>
			(await tarballCheck(at, classes, [], served(tgzOf))).text
		expect(await problem(root, [{ ...entry, release: "@aztec-foundation/aztec-standards@6.2.1" }])).toContain(
			"no § Artifacts row names",
		)
		expect(await problem(root, [{ ...entry, classId: `0x${"0".repeat(60)}9999` }])).toContain("no § Artifacts row names")
		const pathless = tarball("pathless", { "package.json": MANIFEST, "other.json": ARTIFACT })
		const other = tarball("other-release", { "package.json": MANIFEST.replace("6.2.0", "6.2.1"), [PATH]: ARTIFACT })
		for (const [name, tgzOf, line] of [
			["pathless", pathless, `the tarball has no package/${PATH}`],
			["other-release", other, "the tarball names another release"],
		] as const) {
			const host = join(work, `${name}-check-host`)
			cpSync(root, host, { recursive: true })
			const readme = readFileSync(join(host, README), "utf8").replace(sha512Integrity(tgz), sha512Integrity(tgzOf))
			writeFileSync(join(host, README), readme)
			expect(await problem(host, [entry], tgzOf)).toContain(line)
		}
	})

	test("refuses a committed file that differs from the tarball's, with the row's integrity intact", async () => {
		const edited = join(work, "edited-host")
		cpSync(root, edited, { recursive: true })
		writeFileSync(join(edited, ARTIFACTS_DIR, `${entry.sha256}.json`), `${ARTIFACT} `)
		const result = await tarballCheck(edited, [entry], [], served(tgz))
		expect(result).toEqual({ ok: false, text: expect.stringContaining("the committed file differs from the tarball's") })
	})
})
