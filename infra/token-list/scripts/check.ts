/** The host's tree invariants, as findings: `test/tree.test.ts` asserts none, and `prepare` runs this file. */
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import {
	type ListedClass,
	MAX_CLASS_BYTES,
	PINNED_KEYS,
	PLACEHOLDER_PUBLIC_KEY,
	type PinnedKey,
	type TokenListEntry,
} from "@nulo/token-list"
import { decodeBase64Url, verifyEnvelope } from "@nulo/token-list/envelope"
import { bridgeIconBytes, iconBytes } from "@nulo/token-list/icon"
import { checkSource, parsePayload } from "@nulo/token-list/parse"
import { publishedSequence } from "@nulo/token-list/sign"
import { artifactOracleMajor, artifactStorageSlots } from "@nulo/token-list/artifact-facts"
import { ARTIFACT_FILE, ARTIFACTS_DIR, type ArtifactRow, artifactRows } from "./artifacts"
import { FLOOR_PATH, floorText } from "./floor"

export const HOST_ROOT = fileURLToPath(new URL("..", import.meta.url))
export const SOURCE = "list.source.json"
export const ENVELOPE = "public/v1/list.json"
export const FORMAT = "FORMAT.md"
export const README = "README.md"
const SERVED = ["_headers", "v1/list.json"]

export function canonical(value: unknown): string {
	return `${JSON.stringify(value, null, "\t")}\n`
}

export const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex")

/** Six non-empty cells, the digest last: a digest in prose records no author, source or terms. */
const PICTURE_ROW = /^\|(?: [^\s|][^|\n]* \|){5} `([0-9a-f]{64})` \|$/gm

/**
 * Publishing requires every entry to carry a picture, and every picture or bridge picture it carries
 * to have its digest in a row of the README's provenance table, so swapping one changes a reviewed line.
 */
export function pictureFindings(tokens: readonly TokenListEntry[], readme: string): string[] {
	const start = readme.indexOf("\n## Pictures\n")
	const end = start === -1 ? -1 : readme.indexOf("\n## ", start + 1)
	const table = start === -1 ? "" : readme.slice(start, end === -1 ? undefined : end)
	const recorded = new Set(Array.from(table.matchAll(PICTURE_ROW), (match) => match[1]))
	const unrecorded = (bytes: Uint8Array, field: string) =>
		recorded.has(sha256Hex(bytes)) ? [] : [`${SOURCE}: ${field} has no row in ${README} § Pictures`]
	return tokens.flatMap((token, i) => {
		const bytes = iconBytes(token.icon)
		if (!bytes) return [`${SOURCE}: tokens[${i}] has no icon`]
		const findings = unrecorded(bytes, `tokens[${i}].icon`)
		if (token.bridgeIcon === undefined) return findings
		const bridge = bridgeIconBytes(token.bridgeIcon)
		if (!bridge) return [...findings, `${SOURCE}: tokens[${i}].bridgeIcon fails ${FORMAT} § Pictures`]
		return [...findings, ...unrecorded(bridge, `tokens[${i}].bridgeIcon`)]
	})
}

/** Canonical form makes a diff of the source a diff of the tokens. */
function sourceFindings(root: string): string[] {
	const text = readFileSync(join(root, SOURCE), "utf8")
	try {
		const source = checkSource(JSON.parse(text))
		const form =
			canonical(source) === text ? [] : [`${SOURCE}: not in canonical form (tab indent, payload key order, trailing newline)`]
		return [...form, ...pictureFindings(source.tokens, readFileSync(join(root, README), "utf8"))]
	} catch (error) {
		return [`${SOURCE}: ${error instanceof Error ? error.message : "unreadable"}`]
	}
}

/** A placeholder is a finding, so CI stays red until the key ceremony has run. */
export function keyFindings(keys: readonly PinnedKey[]): string[] {
	const findings: string[] = []
	if (keys.length === 0) findings.push("keys.ts: no pinned key")
	for (const { keyId, publicKey } of keys) {
		if (publicKey === PLACEHOLDER_PUBLIC_KEY) findings.push(`keys.ts: ${keyId} is still the placeholder; run the key ceremony`)
		else if (decodeBase64Url(publicKey)?.length !== 32) findings.push(`keys.ts: ${keyId} is not a 32-byte base64url key`)
	}
	if (new Set(keys.map((k) => k.keyId)).size !== keys.length) findings.push("keys.ts: a keyId is pinned twice")
	if (new Set(keys.map((k) => k.publicKey)).size !== keys.length) findings.push("keys.ts: a public key is pinned twice")
	return findings
}

const KEY_TABLE = /\n### Public keys\n\n((?:.+\n)+)/g
const KEY_ROW = /^\| `([a-z0-9][a-z0-9-]{0,31})` \| `([A-Za-z0-9_-]{43})` \| [^|]+ \|$/

/**
 * Third parties verify against the published table, so it must name exactly the pinned keys.
 * Every line up to the blank one must parse as a row: Markdown renders any it skipped inside the table.
 */
export function formatFindings(text: string, keys: readonly PinnedKey[]): string[] {
	const tables = [...text.matchAll(KEY_TABLE)]
	const rows = tables.length === 1 ? tables[0][1].trimEnd().split("\n").slice(2) : []
	const pairs = rows.map((row) => KEY_ROW.exec(row)?.slice(1, 3).join(" "))
	const pinned = keys.map(({ keyId, publicKey }) => `${keyId} ${publicKey}`)
	const exact = pairs.length === pinned.length && new Set(pairs).size === pairs.length && pinned.every((p) => pairs.includes(p))
	return exact ? [] : [`${FORMAT}: the key table does not match keys.ts`]
}

function servedFiles(dir: string, root = dir): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name)
		return statSync(path).isDirectory() ? servedFiles(path, root) : [relative(root, path)]
	})
}

function publicFindings(root: string): string[] {
	return servedFiles(join(root, "public"))
		.filter((file) => !SERVED.includes(file) && !ARTIFACT_FILE.test(file))
		.map((file) => `public/${file}: the host serves _headers, v1/list.json and v1/artifacts/<sha256>.json only`)
}

/** What a served file says of itself: its size, and the oracle major and slots its own bytes carry. */
type ServedFile = { bytes: number; oracleMajor?: number; slots?: Map<string, number> }

function readFacts(bytes: Buffer): Omit<ServedFile, "bytes"> {
	try {
		const raw: unknown = JSON.parse(bytes.toString("utf8"))
		return { oracleMajor: artifactOracleMajor(raw), slots: artifactStorageSlots(raw) }
	} catch {
		return {}
	}
}

/** Each served file by digest; a file not named by its own digest or over the ceiling is a finding. */
function servedArtifacts(root: string): { files: Map<string, ServedFile>; findings: string[] } {
	const dir = join(root, ARTIFACTS_DIR)
	const files = new Map<string, ServedFile>()
	const findings: string[] = []
	for (const name of existsSync(dir) ? readdirSync(dir) : []) {
		const digest = ARTIFACT_FILE.exec(`v1/artifacts/${name}`)?.[1]
		if (digest === undefined) continue
		const bytes = readFileSync(join(dir, name))
		if (sha256Hex(bytes) !== digest) findings.push(`${ARTIFACTS_DIR}/${name}: its SHA-256 is not its name`)
		if (bytes.length > MAX_CLASS_BYTES) findings.push(`${ARTIFACTS_DIR}/${name}: over the ${MAX_CLASS_BYTES} B ceiling`)
		files.set(digest, { bytes: bytes.length, ...readFacts(bytes) })
	}
	return { files, findings }
}

/** One row per file and per class, and a file for every row: a wallet may have recorded any file ever
 *  served. A row's oracle major is the one its file carries. */
function rowFindings(rows: readonly ArtifactRow[], files: ReadonlyMap<string, ServedFile>): string[] {
	const findings: string[] = []
	if (new Set(rows.map((row) => row.sha256)).size !== rows.length || new Set(rows.map((row) => row.classId)).size !== rows.length)
		findings.push(`${README} § Artifacts: a file or a class has two rows`)
	for (const digest of files.keys())
		if (!rows.some((row) => row.sha256 === digest)) findings.push(`${ARTIFACTS_DIR}/${digest}.json: no row in ${README} § Artifacts`)
	for (const row of rows) {
		const file = files.get(row.sha256)
		if (!file) findings.push(`${README} § Artifacts: ${row.sha256} has no file; a served file is never removed`)
		else if (file.oracleMajor !== row.oracleMajor)
			findings.push(`${README} § Artifacts: ${row.sha256}'s oracle major is not its file's`)
	}
	return findings
}

const sameClass = (a: ListedClass, b: ListedClass) =>
	a.sha256 === b.sha256 && a.bytes === b.bytes && a.release === b.release && a.oracleMajor === b.oracleMajor

/**
 * Each source class entry agrees with its row and with what its file carries; a class the served list
 * names keeps, whether still listed or not, its row and its file, which a wallet may have recorded.
 * Once the served list no longer names a delisted class, its row and file stand on review alone.
 */
function classFindings(
	classes: readonly ListedClass[],
	served: readonly ListedClass[],
	rows: readonly ArtifactRow[],
	files: ReadonlyMap<string, ServedFile>,
): string[] {
	const findings: string[] = []
	classes.forEach((entry, i) => {
		const row = rows.find((r) => r.sha256 === entry.sha256)
		const file = files.get(entry.sha256)
		const same = row?.classId === entry.classId && row.release === entry.release && row.oracleMajor === entry.oracleMajor
		if (!same) findings.push(`${SOURCE}: classes[${i}] differs from its ${README} § Artifacts row, or has none`)
		if (file?.bytes !== entry.bytes) findings.push(`${SOURCE}: classes[${i}].bytes is not its file's size`)
		const slots = entry.metadataSlots
		if (slots?.symbol !== file?.slots?.get("symbol") || slots?.decimals !== file?.slots?.get("decimals"))
			findings.push(`${SOURCE}: classes[${i}].metadataSlots are not its file's`)
	})
	for (const was of served) {
		const now = classes.find((entry) => entry.classId === was.classId)
		const row = rows.find((r) => r.sha256 === was.sha256)
		const kept =
			(now === undefined || sameClass(now, was)) &&
			row?.classId === was.classId &&
			row.release === was.release &&
			files.has(was.sha256)
		if (!kept) findings.push(`${SOURCE}: class ${was.classId} loses or changes the file, row or release the served list names`)
	}
	return findings
}

/** The served contract files against their § Artifacts rows, the source's class entries and the served list's. */
export function artifactFindings(
	root: string,
	readme: string,
	classes: readonly ListedClass[],
	served: readonly ListedClass[] = [],
): string[] {
	const { files, findings } = servedArtifacts(root)
	const rows = artifactRows(readme)
	return [...findings, ...rowFindings(rows, files), ...classFindings(classes, served, rows, files)]
}

export async function envelopeFindings(text: string, keys: readonly PinnedKey[]): Promise<string[]> {
	try {
		// The signer's key order and no other key: the committed bytes are exactly what it wrote.
		const { format, keyId, payload, signature } = JSON.parse(text) as Record<string, unknown>
		if (canonical({ format, keyId, payload, signature }) !== text) return [`${ENVELOPE}: not in canonical form`]
		parsePayload((await verifyEnvelope(text, keys)).payload, "strict")
		return []
	} catch (error) {
		return [`${ENVELOPE}: ${error instanceof Error ? error.message : "refused"}`]
	}
}

/** The class entries of the source and of the committed envelope, read strictly; an unreadable one
 *  reads as none, since its own finding already reports it. */
function classesOf(root: string, envelopeText: string | undefined): { source: ListedClass[]; served: ListedClass[] } {
	const read = (parse: () => ListedClass[] | undefined) => {
		try {
			return parse() ?? []
		} catch {
			return []
		}
	}
	return {
		source: read(() => checkSource(JSON.parse(readFileSync(join(root, SOURCE), "utf8"))).classes),
		served: read(() => {
			if (envelopeText === undefined) return undefined
			const payload = decodeBase64Url((JSON.parse(envelopeText) as { payload: string }).payload)
			return payload ? parsePayload(payload, "strict").classes : undefined
		}),
	}
}

/**
 * The compiled floor: canonical, at least 1, and at most the committed list's sequence, since every
 * build refuses a list below it. Lowering it is a reviewed source change, like an edit to `keys.ts`.
 */
export function floorFindings(text: string, served: number | undefined): string[] {
	let sequence: unknown
	try {
		sequence = (JSON.parse(text) as { sequence?: unknown }).sequence
	} catch {
		return [`${FLOOR_PATH}: not JSON`]
	}
	if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 1)
		return [`${FLOOR_PATH}: sequence must be an integer from 1`]
	if (floorText(sequence) !== text) return [`${FLOOR_PATH}: not in canonical form`]
	return served !== undefined && sequence > served ? [`${FLOOR_PATH}: above the committed list's sequence ${served}`] : []
}

export async function treeFindings(root = HOST_ROOT, keys: readonly PinnedKey[] = PINNED_KEYS): Promise<string[]> {
	const envelope = join(root, ENVELOPE)
	const envelopeText = existsSync(envelope) ? readFileSync(envelope, "utf8") : undefined
	const classes = classesOf(root, envelopeText)
	return [
		...sourceFindings(root),
		...keyFindings(keys),
		...formatFindings(readFileSync(join(root, FORMAT), "utf8"), keys),
		...publicFindings(root),
		...artifactFindings(root, readFileSync(join(root, README), "utf8"), classes.source, classes.served),
		...(envelopeText === undefined ? [] : await envelopeFindings(envelopeText, keys)),
		...floorFindings(readFileSync(join(HOST_ROOT, "..", "..", FLOOR_PATH), "utf8"), servedSequence(envelopeText)),
	]
}

function servedSequence(envelopeText: string | undefined): number | undefined {
	if (envelopeText === undefined) return undefined
	try {
		return publishedSequence(envelopeText)
	} catch {
		return undefined
	}
}

if (import.meta.main) {
	const findings = await treeFindings()
	for (const finding of findings) console.error(`::error::${finding}`)
	process.exit(findings.length === 0 ? 0 : 1)
}
