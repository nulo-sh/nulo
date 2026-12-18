import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MAX_CLASS_BYTES, type PinnedKey, PLACEHOLDER_PUBLIC_KEY } from "@nulo/token-list"
import { iconBytes } from "@nulo/token-list/icon"
import { importSeed, publicKeyOf } from "@nulo/token-list/envelope"
import { main as signCli } from "@nulo/token-list/sign-cli"
import { afterAll, describe, expect, test } from "vitest"
import {
	artifactFindings,
	canonical,
	ENVELOPE,
	envelopeFindings,
	FORMAT,
	floorFindings,
	formatFindings,
	HOST_ROOT,
	keyFindings,
	pictureFindings,
	README,
	SOURCE,
	sha256Hex,
	treeFindings,
} from "../scripts/check"
import { FLOOR_PATH, floorText } from "../scripts/floor"

const work = mkdtempSync(join(tmpdir(), "token-list-host-"))
afterAll(() => rmSync(work, { recursive: true, force: true }))

async function throwawayKey(): Promise<{ seedHex: string; pinned: PinnedKey }> {
	const seedHex = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("")
	return { seedHex, pinned: { keyId: "nulo-ci-1", publicKey: await publicKeyOf(await importSeed(seedHex)) } }
}

function tableRow({ keyId, publicKey }: PinnedKey): string {
	return `| \`${keyId}\` | \`${publicKey}\` | signs |\n`
}

function keyTable(...rows: string[]): string {
	return `# Format\n\n### Public keys\n\n| keyId | key | Role |\n|---|---|---|\n${rows.join("")}\nProse.\n`
}

/** A copy of the host tree, the envelope signed by sign-cli itself under a throwaway pinned key. */
async function signedTree(name: string): Promise<{ root: string; pinned: PinnedKey }> {
	const root = join(work, name)
	mkdirSync(join(root, "public/v1"), { recursive: true })
	cpSync(join(HOST_ROOT, SOURCE), join(root, SOURCE))
	cpSync(join(HOST_ROOT, README), join(root, README))
	cpSync(join(HOST_ROOT, "public/_headers"), join(root, "public/_headers"))
	const { seedHex, pinned } = await throwawayKey()
	writeFileSync(join(root, FORMAT), keyTable(tableRow(pinned)))
	const write = process.stdout.write
	process.stdout.write = (() => true) as typeof process.stdout.write
	try {
		await signCli(["--source", join(root, SOURCE), "--out", join(root, ENVELOPE)], { TOKEN_LIST_SIGNING_KEY: seedHex }, [pinned])
	} finally {
		process.stdout.write = write
	}
	return { root, pinned }
}

describe("the host tree", () => {
	test("has no finding", async () => {
		expect(await treeFindings()).toEqual([])
	})

	test("accepts an envelope sign-cli wrote, and nothing else beside it", async () => {
		const { root, pinned } = await signedTree("signed")
		expect(await treeFindings(root, [pinned])).toEqual([])
		writeFileSync(join(root, "public/index.html"), "<p>hi</p>")
		expect(await treeFindings(root, [pinned])).toEqual([
			"public/index.html: the host serves _headers, v1/list.json and v1/artifacts/<sha256>.json only",
		])
		mkdirSync(join(root, "public/v1/artifacts"))
		writeFileSync(join(root, "public/v1/artifacts/token.json"), "{}")
		expect(await treeFindings(root, [pinned])).toContain(
			"public/v1/artifacts/token.json: the host serves _headers, v1/list.json and v1/artifacts/<sha256>.json only",
		)
	})

	test("refuses a tampered, re-indented or foreign-key envelope", async () => {
		const { root, pinned } = await signedTree("refused")
		const text = readFileSync(join(root, ENVELOPE), "utf8")
		const envelope = JSON.parse(text)
		const other = await throwawayKey()
		expect(await envelopeFindings(canonical({ ...envelope, payload: `A${envelope.payload.slice(1)}` }), [pinned])).toHaveLength(1)
		expect(await envelopeFindings(JSON.stringify(envelope), [pinned])).toEqual([`${ENVELOPE}: not in canonical form`])
		expect(await envelopeFindings(text, [other.pinned])).toEqual([`${ENVELOPE}: token list envelope refused: bad-signature`])
	})

	test("refuses an envelope in another key order or with an extra key", async () => {
		const { root, pinned } = await signedTree("order")
		const { format, keyId, payload, signature } = JSON.parse(readFileSync(join(root, ENVELOPE), "utf8"))
		const refused = [`${ENVELOPE}: not in canonical form`]
		expect(await envelopeFindings(canonical({ keyId, format, payload, signature }), [pinned])).toEqual(refused)
		expect(await envelopeFindings(canonical({ format, keyId, payload, signature, note: "x" }), [pinned])).toEqual(refused)
		expect(await envelopeFindings(canonical({ format, keyId, payload, signature }), [pinned])).toEqual([])
	})

	test("refuses a non-canonical source", async () => {
		const { root, pinned } = await signedTree("source")
		writeFileSync(join(root, SOURCE), JSON.stringify(JSON.parse(readFileSync(join(root, SOURCE), "utf8"))))
		expect(await treeFindings(root, [pinned])).toEqual([
			`${SOURCE}: not in canonical form (tab indent, payload key order, trailing newline)`,
		])
	})

	test("every entry carries a picture the README records, and the source refuses one that fails the format", async () => {
		const tokens = JSON.parse(readFileSync(join(HOST_ROOT, SOURCE), "utf8")).tokens
		const readme = readFileSync(join(HOST_ROOT, README), "utf8")
		expect(pictureFindings(tokens, readme)).toEqual([])
		const { icon: _, ...bare } = tokens[0]
		expect(pictureFindings([bare, tokens[1]], readme)).toEqual([`${SOURCE}: tokens[0] has no icon`])
		const unrecorded = { ...tokens[1], icon: `data:image/svg+xml;base64,${Buffer.from("<svg><g/></svg>").toString("base64")}` }
		expect(pictureFindings([tokens[0], unrecorded], readme)).toEqual([`${SOURCE}: tokens[1].icon has no row in ${README} § Pictures`])
		const digest = sha256Hex(iconBytes(tokens[0].icon) as Uint8Array)
		const row = readme.split("\n").find((line) => line.includes(digest)) as string
		const unrowed = [`${SOURCE}: tokens[0].icon has no row in ${README} § Pictures`]
		expect(pictureFindings([tokens[0]], readme.replace(row, `Retired: \`${digest}\`.`))).toEqual(unrowed)
		expect(pictureFindings([tokens[0]], readme.replace(row, row.replace(/^\| [^|]+ \|/, "|   |")))).toEqual(unrowed)
		const { root, pinned } = await signedTree("picture")
		const oversize = {
			...tokens[0],
			icon: `data:image/svg+xml;base64,${Buffer.from(`<svg><desc>${"a".repeat(3000)}</desc></svg>`).toString("base64")}`,
		}
		writeFileSync(join(root, SOURCE), canonical({ tokens: [oversize] }))
		expect(await treeFindings(root, [pinned])).toEqual([`${SOURCE}: token list payload refused at source.tokens[0].icon`])
	})

	test("a bridge picture needs its own row, and is checked under its own budget", () => {
		const tokens = JSON.parse(readFileSync(join(HOST_ROOT, SOURCE), "utf8")).tokens
		const readme = readFileSync(join(HOST_ROOT, README), "utf8")
		const svg = `<svg><desc>${"a".repeat(6000)}</desc></svg>`
		const bridgeIcon = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
		const badged = { ...tokens[0], bridgeIcon }
		expect(pictureFindings([badged], readme)).toEqual([`${SOURCE}: tokens[0].bridgeIcon has no row in ${README} § Pictures`])
		const row = `| Bridge mark | badge on ${tokens[0].symbol} | a bridge | a page | its terms | \`${sha256Hex(Buffer.from(svg))}\` |`
		const table = readme.split("\n").find((line) => line === "|---|---|---|---|---|---|") as string
		expect(pictureFindings([badged], readme.replace(table, `${table}\n${row}`))).toEqual([])
		const scripted = { ...tokens[0], bridgeIcon: `data:image/svg+xml;base64,${Buffer.from("<svg><script/></svg>").toString("base64")}` }
		expect(pictureFindings([scripted], readme)).toEqual([`${SOURCE}: tokens[0].bridgeIcon fails ${FORMAT} § Pictures`])
	})

	test("refuses a floor below 1, above the committed list, or not in canonical form", () => {
		expect(floorFindings(floorText(1792014908), 1792014908)).toEqual([])
		expect(floorFindings(floorText(1792014908), undefined)).toEqual([])
		expect(floorFindings(floorText(0), 1792014908)).toEqual([`${FLOOR_PATH}: sequence must be an integer from 1`])
		expect(floorFindings(floorText(1792014909), 1792014908)).toEqual([`${FLOOR_PATH}: above the committed list's sequence 1792014908`])
		expect(floorFindings('{"sequence":1792014908}\n', 1792014908)).toEqual([`${FLOOR_PATH}: not in canonical form`])
		expect(floorFindings('{\n\t"sequence": 1792014908,\n\t"note": 1\n}\n', 1792014908)).toEqual([
			`${FLOOR_PATH}: not in canonical form`,
		])
	})

	test("refuses a placeholder, malformed or repeated key", async () => {
		const { pinned } = await throwawayKey()
		expect(keyFindings([{ keyId: "nulo-ci-1", publicKey: PLACEHOLDER_PUBLIC_KEY }])).toEqual([
			"keys.ts: nulo-ci-1 is still the placeholder; run the key ceremony",
		])
		expect(keyFindings([{ keyId: "x", publicKey: "short" }])).toEqual(["keys.ts: x is not a 32-byte base64url key"])
		expect(keyFindings([pinned, { ...pinned, keyId: "nulo-recovery-1" }])).toEqual(["keys.ts: a public key is pinned twice"])
	})

	test("refuses a key table that differs from keys.ts in any row a reader sees", async () => {
		const [a, b] = [(await throwawayKey()).pinned, { ...(await throwawayKey()).pinned, keyId: "nulo-recovery-1" }]
		const refused = [`${FORMAT}: the key table does not match keys.ts`]
		expect(formatFindings(keyTable(tableRow(a), tableRow(b)), [b, a])).toEqual([])
		expect(formatFindings(keyTable(tableRow(a)), [a, b])).toEqual(refused)
		expect(formatFindings(keyTable(tableRow(a), tableRow(b)), [a])).toEqual(refused)
		expect(formatFindings(keyTable(tableRow(a), tableRow(a)), [a])).toEqual(refused)
		expect(formatFindings(keyTable(tableRow(a), `| ${b.keyId} | ${b.publicKey} | signs |\n`), [a])).toEqual(refused)
		expect(formatFindings(keyTable(tableRow(a), ` ${tableRow(b)}`), [a])).toEqual(refused)
		expect(formatFindings(keyTable(tableRow(a), tableRow(b).slice(2)), [a])).toEqual(refused)
		const fenced = `${keyTable(`| \`${a.keyId}\`  | \`${b.publicKey}\` | signs |\n`)}\n\`\`\`\n${tableRow(a)}\`\`\`\n`
		expect(formatFindings(fenced, [a])).toEqual(refused)
	})
})

describe("contract files", () => {
	const slot = (n: number) => ({ fields: [{ name: "slot", value: { kind: "integer", value: n.toString(16).padStart(64, "0") } }] })
	const FILE = JSON.stringify({
		name: "Token",
		file_map: { "1": { path: "/aztec/src/oracle/version.nr", source: "pub global ORACLE_VERSION_MAJOR: Field = 33;" } },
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
	const DIGEST = sha256Hex(new TextEncoder().encode(FILE))
	const CLASS_ID = `0x${"0".repeat(60)}1234`
	const RELEASE = "@aztec-foundation/aztec-standards@6.2.0"
	const row = (sha256 = DIGEST, classId = CLASS_ID) =>
		`| \`${RELEASE}\` | \`sha512-${"A".repeat(86)}==\` | \`artifacts/target/token_contract-Token.json\` | \`${sha256}\` | \`${classId}\` | 33 | 2026-12-18 | npm audit signatures |`
	const readme = (...rows: string[]) =>
		`# Host\n\n## Artifacts\n\n| Release | npm integrity | Path | SHA-256 | Class id | Oracle | Added | Checked |\n|---|---|---|---|---|---|---|---|\n${rows.join("\n")}\n\n## Keys\n`
	const entry = {
		classId: CLASS_ID,
		release: RELEASE,
		sha256: DIGEST,
		bytes: FILE.length,
		oracleMajor: 33,
		metadataSlots: { symbol: 3, decimals: 5 },
	}
	const host = (name: string, files: Record<string, string> = { [`${DIGEST}.json`]: FILE }) => {
		const root = join(work, name)
		mkdirSync(join(root, "public/v1/artifacts"), { recursive: true })
		for (const [file, text] of Object.entries(files)) writeFileSync(join(root, "public/v1/artifacts", file), text)
		return root
	}

	test("a file named by its digest, with its row and a source entry that agrees, has no finding", () => {
		expect(artifactFindings(host("agrees"), readme(row()), [entry], [entry])).toEqual([])
	})

	test("refuses a file with no row, a file not named by its digest, and a row whose file is gone", () => {
		expect(artifactFindings(host("unrowed"), readme(), [])).toEqual([
			`public/v1/artifacts/${DIGEST}.json: no row in README.md § Artifacts`,
		])
		const other = "f".repeat(64)
		expect(artifactFindings(host("misnamed", { [`${other}.json`]: FILE }), readme(row(other)), [])).toEqual([
			`public/v1/artifacts/${other}.json: its SHA-256 is not its name`,
		])
		expect(artifactFindings(host("removed", {}), readme(row()), [])).toEqual([
			`README.md § Artifacts: ${DIGEST} has no file; a served file is never removed`,
		])
		expect(artifactFindings(host("twice"), readme(row(), row(DIGEST, `0x${"0".repeat(60)}5678`)), [])).toEqual([
			"README.md § Artifacts: a file or a class has two rows",
		])
	})

	test("refuses a source entry that differs from its row or from what its file carries", () => {
		const root = host("differs")
		expect(artifactFindings(root, readme(row()), [{ ...entry, oracleMajor: 34 }])).toEqual([
			"list.source.json: classes[0] differs from its README.md § Artifacts row, or has none",
		])
		expect(artifactFindings(root, readme(row()), [{ ...entry, bytes: FILE.length + 1 }])).toEqual([
			"list.source.json: classes[0].bytes is not its file's size",
		])
		expect(artifactFindings(root, readme(row()), [{ ...entry, metadataSlots: { symbol: 3, decimals: 7 } }])).toEqual([
			"list.source.json: classes[0].metadataSlots are not its file's",
		])
		const both = readme(row().replace("| 33 |", "| 34 |"))
		expect(artifactFindings(root, both, [{ ...entry, oracleMajor: 34 }])).toEqual([
			`README.md § Artifacts: ${DIGEST}'s oracle major is not its file's`,
		])
	})

	test("refuses a file over the ceiling", () => {
		const big = Buffer.alloc(MAX_CLASS_BYTES + 1)
		const digest = sha256Hex(big)
		const root = host("oversize", {})
		writeFileSync(join(root, "public/v1/artifacts", `${digest}.json`), big)
		expect(artifactFindings(root, readme(), [])).toContain(`public/v1/artifacts/${digest}.json: over the ${MAX_CLASS_BYTES} B ceiling`)
	})

	test("a class the served list names keeps its file, row and fields whether the source lists it or not", () => {
		const lost = [`list.source.json: class ${CLASS_ID} loses or changes the file, row or release the served list names`]
		expect(artifactFindings(host("dropped"), readme(row()), [], [entry])).toEqual([])
		expect(artifactFindings(host("deleted", {}), readme(), [], [entry])).toEqual(lost)
		expect(artifactFindings(host("rereleased"), readme(row().replace(RELEASE, `${RELEASE}9`)), [], [entry])).toEqual(lost)
		const other = '{"name":"Other"}'
		const moved = { ...entry, sha256: sha256Hex(new TextEncoder().encode(other)), bytes: other.length }
		const root = host("moved", { [`${DIGEST}.json`]: FILE, [`${moved.sha256}.json`]: other })
		const rows = readme(row(), row(moved.sha256, `0x${"0".repeat(60)}5678`).replace("| 33 |", "| 0 |"))
		expect(artifactFindings(root, rows, [moved], [entry])).toContain(lost[0])
	})
})
