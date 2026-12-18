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

/** The rows of `README.md` § Artifacts, in table order. */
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

function cstring(bytes: Uint8Array): string {
	const end = bytes.indexOf(0)
	return new TextDecoder().decode(end === -1 ? bytes : bytes.subarray(0, end))
}

const octal = (bytes: Uint8Array) => Number.parseInt(cstring(bytes).trim() || "0", 8)

/** A pax extended header's `path` record, which overrides the next entry's ustar name; GNU tar's
 *  `L` entry carries the next entry's whole name instead. */
function paxPath(body: Uint8Array): string | undefined {
	return /(?:^|\n)\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(body))?.[1]
}

function ustarName(header: Uint8Array): string {
	const [prefix, name] = [cstring(header.subarray(345, 500)), cstring(header.subarray(0, 100))]
	return prefix ? `${prefix}/${name}` : name
}

/**
 * The regular files of a gzipped tar, by path. Reads the ustar name and prefix, a pax `path` record
 * and a GNU long name; refuses a truncated archive rather than return part of it.
 */
export function untarGz(tgz: Uint8Array): Map<string, Uint8Array> {
	const tar = gunzipSync(tgz)
	const files = new Map<string, Uint8Array>()
	let pending: string | undefined
	for (let at = 0; at + BLOCK <= tar.length; ) {
		const header = tar.subarray(at, at + BLOCK)
		if (header.every((byte) => byte === 0)) break
		const size = octal(header.subarray(124, 136))
		const type = String.fromCharCode(header[156] || 0x30)
		const body = tar.subarray(at + BLOCK, at + BLOCK + size)
		if (!Number.isSafeInteger(size) || body.length !== size) throw new Error("truncated tarball")
		const name = pending ?? ustarName(header)
		pending = undefined
		if (type === "x") pending = paxPath(body)
		else if (type === "L") pending = cstring(body)
		else if (type === "0") files.set(name, body)
		at += BLOCK + Math.ceil(size / BLOCK) * BLOCK
	}
	return files
}

/** The file at `path` in an npm tarball, whose entries all sit under `package/`. */
export function tarballFile(tgz: Uint8Array, path: string): Uint8Array | undefined {
	return untarGz(tgz).get(`package/${path}`)
}

/** `name@version` from the tarball's own `package.json`. */
export function tarballRelease(tgz: Uint8Array): string {
	const manifest = untarGz(tgz).get("package/package.json")
	if (!manifest) throw new Error("the tarball has no package/package.json")
	const { name, version } = JSON.parse(new TextDecoder().decode(manifest)) as { name?: unknown; version?: unknown }
	if (typeof name !== "string" || typeof version !== "string") throw new Error("the tarball's package.json names no release")
	return `${name}@${version}`
}
