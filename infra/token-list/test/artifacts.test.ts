// @vitest-environment node
import { spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, describe, expect, test } from "vitest"
import { addArtifact } from "../scripts/add-artifact"
import { ARTIFACTS_DIR, artifactRows, sha512Integrity, tarballFile, tarballUrl } from "../scripts/artifacts"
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
function tarball(name: string, files: Record<string, string>): Uint8Array {
	const dir = join(work, name)
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, "package", path)), { recursive: true })
		writeFileSync(join(dir, "package", path), text)
	}
	const out = join(work, `${name}.tgz`)
	const run = spawnSync("tar", ["-czf", out, "-C", dir, "package"], { encoding: "utf8" })
	if (run.status !== 0) throw new Error(run.stderr)
	return readFileSync(out)
}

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
	test("reads a file out of a tarball, a long pax path included", () => {
		const deep = `${"d".repeat(90)}/${"e".repeat(90)}/f.json`
		const tgz = tarball("read", { "package.json": MANIFEST, [PATH]: ARTIFACT, [deep]: "deep" })
		expect(new TextDecoder().decode(tarballFile(tgz, PATH))).toBe(ARTIFACT)
		expect(new TextDecoder().decode(tarballFile(tgz, deep))).toBe("deep")
		expect(tarballFile(tgz, "missing.json")).toBeUndefined()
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

	test("refuses a committed file that differs from the tarball's, with the row's integrity intact", async () => {
		const edited = join(work, "edited-host")
		cpSync(root, edited, { recursive: true })
		writeFileSync(join(edited, ARTIFACTS_DIR, `${entry.sha256}.json`), `${ARTIFACT} `)
		const result = await tarballCheck(edited, [entry], [], served(tgz))
		expect(result).toEqual({ ok: false, text: expect.stringContaining("the committed file differs from the tarball's") })
	})
})
