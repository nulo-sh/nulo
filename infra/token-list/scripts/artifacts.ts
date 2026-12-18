/**
 * The contract files the host serves beside the list (`public/v1/artifacts/<sha256>.json`) and their
 * provenance rows in `README.md` § Artifacts: each file is an npm release's artifact byte for byte, so
 * anyone can check it with `npm pack`, and each row records where it came from.
 */
import { createHash } from "node:crypto"
import { gunzipSync } from "node:zlib"

export const ARTIFACTS_DIR = "public/v1/artifacts"
export const ARTIFACT_FILE = /^v1\/artifacts\/([0-9a-f]{64})\.json$/

export type ArtifactRow = {
	release: string
	/** The npm tarball's `dist.integrity`, `sha512-` and standard base64. */
	integrity: string
	/** The file's path inside the tarball's `package/`. */
	path: string
	sha256: string
	classId: string
	oracleMajor: number
	date: string
}

/** Eight cells: release, integrity, path, digest, class id, oracle major, date, and the checks the operator ran before packing. */
const ROW =
	/^\| `([^`|]+@[^`|]+)` \| `(sha512-[A-Za-z0-9+/]{86}==)` \| `([^`|]+)` \| `([0-9a-f]{64})` \| `(0x[0-9a-f]{64})` \| (\d{1,5}) \| (\d{4}-\d{2}-\d{2}) \| [^\s|][^|\n]* \|$/gm

/** In table order. */
export function artifactRows(readme: string): ArtifactRow[] {
	const start = readme.indexOf("\n## Artifacts\n")
	if (start === -1) return []
	const end = readme.indexOf("\n## ", start + 1)
	const table = readme.slice(start, end === -1 ? undefined : end)
	return Array.from(table.matchAll(ROW), ([, release, integrity, path, sha256, classId, oracleMajor, date]) => ({
		release,
		integrity,
		path,
		sha256,
		classId,
		oracleMajor: Number(oracleMajor),
		date,
	}))
}

export const sha512Integrity = (bytes: Uint8Array): string => `sha512-${createHash("sha512").update(bytes).digest("base64")}`

/** `name@version` → the registry's tarball URL, as `npm pack` fetches it. */
export function tarballUrl(release: string): string {
	const at = release.lastIndexOf("@")
	const [name, version] = [release.slice(0, at), release.slice(at + 1)]
	const base = name.startsWith("@") ? name.slice(name.indexOf("/") + 1) : name
	return `https://registry.npmjs.org/${name}/-/${base}-${version}.tgz`
}

const BLOCK = 512
/** The unpacked archive's budget, set by no package rule: a release over it is refused. */
const MAX_TAR_BYTES = 512 * 1024 * 1024

function cstring(bytes: Uint8Array): string {
	const end = bytes.indexOf(0)
	return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end))
}

function octal(bytes: Uint8Array): number {
	const text = cstring(bytes).trim()
	if (!/^[0-7]{0,11}$/.test(text)) throw new Error("malformed tarball")
	return text === "" ? 0 : Number.parseInt(text, 8)
}

/** A pax header's records, walked by their lengths: a value may hold any byte, a newline included. */
function paxRecords(body: Uint8Array): Map<string, string> {
	const records = new Map<string, string>()
	const decoder = new TextDecoder("utf-8", { fatal: true })
	for (let at = 0; at < body.length; ) {
		const space = body.indexOf(0x20, at)
		const length = space === -1 ? "" : decoder.decode(body.subarray(at, space))
		const end = at + Number(length)
		if (!/^[1-9]\d{0,8}$/.test(length) || end > body.length || body[end - 1] !== 0x0a) throw new Error("malformed pax header")
		const record = decoder.decode(body.subarray(space + 1, end - 1))
		const equals = record.indexOf("=")
		if (equals < 1) throw new Error("malformed pax header")
		records.set(record.slice(0, equals), record.slice(equals + 1))
		at = end
	}
	return records
}

/** The next entry's name from a pax or GNU long-name entry. A record that would move or rebuild an
 *  entry's bytes away from where its ustar size puts them, or name every later entry, is refused:
 *  another reader could then see other files than this one does. */
function longName(type: string, body: Uint8Array): string | undefined {
	if (type === "L") return cstring(body)
	const records = paxRecords(body)
	const moves = records.has("size") || [...records.keys()].some((key) => key.startsWith("GNU.sparse."))
	if (moves || (type === "g" && records.has("path"))) throw new Error("unsupported pax header")
	return type === "x" ? records.get("path") : undefined
}

function ustarName(header: Uint8Array): string {
	const [prefix, name] = [cstring(header.subarray(345, 500)), cstring(header.subarray(0, 100))]
	return prefix ? `${prefix}/${name}` : name
}

const ENTRY_TYPES = ["0", "5", "x", "g", "L"]
type Entry = { type: string; header: Uint8Array; body: Uint8Array; next: number }

/** The header's checksum: its bytes summed, the checksum field read as spaces. */
function checksum(header: Uint8Array): number {
	let sum = 0
	for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i]
	return sum
}

/** The entry at `at`, or none at the all-zero end block. */
function entryAt(tar: Uint8Array, at: number): Entry | undefined {
	if (at + BLOCK > tar.length) throw new Error("truncated tarball")
	const header = tar.subarray(at, at + BLOCK)
	if (header.every((byte) => byte === 0)) return undefined
	if (octal(header.subarray(148, 156)) !== checksum(header)) throw new Error("malformed tarball")
	const size = octal(header.subarray(124, 136))
	const next = at + BLOCK + Math.ceil(size / BLOCK) * BLOCK
	if (next > tar.length) throw new Error("truncated tarball")
	const type = String.fromCharCode(header[156] || 0x30)
	if (!ENTRY_TYPES.includes(type)) throw new Error("the tarball holds an entry that is not a file or a folder")
	return { type, header, body: tar.subarray(at + BLOCK, at + BLOCK + size), next }
}

function addFile(files: Map<string, Uint8Array>, name: string, body: Uint8Array): void {
	if (name.split("/").some((part) => part === "" || part === "." || part === "..") || name.includes("\\"))
		throw new Error("a path in the tarball is not in canonical form")
	if (files.has(name)) throw new Error("a path appears twice in the tarball")
	files.set(name, body)
}

/**
 * The regular files of a gzipped tar, by path. Reads the ustar name and prefix, a pax `path` and a GNU
 * long name; refuses a malformed or truncated archive, a link, a chain of extension headers, and a
 * path that is not canonical or appears twice, rather than return files another reader would not.
 */
export function untarGz(tgz: Uint8Array): Map<string, Uint8Array> {
	const tar = gunzipSync(tgz, { maxOutputLength: MAX_TAR_BYTES })
	const files = new Map<string, Uint8Array>()
	// Set by a pax or GNU long-name entry until the entry it describes; readers disagree on chains.
	let pending: { name?: string } | undefined
	for (let entry = entryAt(tar, 0); entry; entry = entryAt(tar, entry.next)) {
		if (entry.type === "x" || entry.type === "g" || entry.type === "L") {
			if (pending) throw new Error("unsupported chain of extension headers")
			const name = longName(entry.type, entry.body)
			if (entry.type !== "g") pending = { name }
			continue
		}
		const name = pending?.name ?? ustarName(entry.header)
		pending = undefined
		if (entry.type === "0") addFile(files, name, entry.body)
	}
	if (pending !== undefined) throw new Error("truncated tarball")
	return files
}

/** An npm tarball's files, whose entries all sit under `package/`, keyed by their path below it. */
export function tarballFiles(tgz: Uint8Array): Map<string, Uint8Array> {
	const files = new Map<string, Uint8Array>()
	for (const [name, body] of untarGz(tgz)) if (name.startsWith("package/")) files.set(name.slice("package/".length), body)
	return files
}

/** `name@version` from the tarball's own `package.json`. */
export function tarballRelease(files: ReadonlyMap<string, Uint8Array>): string {
	const manifest = files.get("package.json")
	if (!manifest) throw new Error("the tarball has no package/package.json")
	const { name, version } = JSON.parse(new TextDecoder().decode(manifest)) as { name?: unknown; version?: unknown }
	if (typeof name !== "string" || typeof version !== "string") throw new Error("the tarball's package.json names no release")
	return `${name}@${version}`
}
