/**
 * The `prepare` job's blocking check of each class the source names that the served list does not:
 * the release's npm tarball, fetched again, must carry the integrity its `README.md` § Artifacts row
 * records, name that release in its own `package.json`, and hold at the row's path exactly the
 * committed file. A failure stops the run before `sign`. It binds an honest run to the file npm
 * serves; a run whose code is compromised can skip it, as it can skip any check.
 *
 *   bun infra/token-list/scripts/tarball-check.ts   (exits 0 only when every new class's file matches)
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { ListedClass } from "@nulo/token-list"
import { checkSource } from "@nulo/token-list/parse"
import { ARTIFACTS_DIR, artifactRows, sha512Integrity, tarballFiles, tarballRelease, tarballUrl } from "./artifacts"
import { ENVELOPE, HOST_ROOT, README, SOURCE } from "./check"
import { publishedList } from "./summary"

const REQUEST_MS = 120_000
/** The compressed archive's budget, set by no package rule: a release over it is refused. */
const MAX_TARBALL_BYTES = 256 * 1024 * 1024

export type TarballIO = { fetch: typeof fetch }

async function download(url: string, io: TarballIO): Promise<Uint8Array> {
	const res = await io.fetch(url, { signal: AbortSignal.timeout(REQUEST_MS) })
	if (!res.ok) throw new Error(`HTTP ${res.status}`)
	if (Number(res.headers.get("content-length")) > MAX_TARBALL_BYTES) throw new Error("tarball over its budget")
	const bytes = new Uint8Array(await res.arrayBuffer())
	if (bytes.length > MAX_TARBALL_BYTES) throw new Error("tarball over its budget")
	return bytes
}

async function checkClass(root: string, entry: ListedClass, readme: string, io: TarballIO): Promise<string | undefined> {
	const row = artifactRows(readme).find((r) => r.sha256 === entry.sha256)
	if (!row || row.classId !== entry.classId || row.release !== entry.release)
		return "no § Artifacts row names this class, file and release"
	let files: Map<string, Uint8Array>
	let release: string
	try {
		const tgz = await download(tarballUrl(row.release), io)
		// Bytes the row's digest does not name are never unpacked.
		if (sha512Integrity(tgz) !== row.integrity) return "the tarball's integrity differs from the row's"
		files = tarballFiles(tgz)
		release = tarballRelease(files)
	} catch (error) {
		return `tarball not read: ${error instanceof Error ? error.message : "failed"}`
	}
	if (release !== row.release) return "the tarball names another release"
	const upstream = files.get(row.path)
	if (!upstream) return `the tarball has no package/${row.path}`
	const committed = join(root, ARTIFACTS_DIR, `${entry.sha256}.json`)
	if (!existsSync(committed) || !Buffer.from(upstream).equals(readFileSync(committed)))
		return "the committed file differs from the tarball's"
	return undefined
}

/** One line per class the served list does not name with the same file and release. */
export async function tarballCheck(
	root: string,
	classes: readonly ListedClass[],
	served: readonly ListedClass[],
	io: TarballIO,
): Promise<{ text: string; ok: boolean }> {
	const isServed = (entry: ListedClass) =>
		served.some((was) => was.classId === entry.classId && was.sha256 === entry.sha256 && was.release === entry.release)
	const fresh = classes.filter((entry) => !isServed(entry))
	const readme = readFileSync(join(root, README), "utf8")
	const problems: (string | undefined)[] = []
	for (const entry of fresh) problems.push(await checkClass(root, entry, readme, io))
	const lines = fresh.map(
		(entry, i) => `- \`${entry.classId}\` (${entry.release}): ${problems[i] ?? "the committed file is the npm release's"}`,
	)
	const body = fresh.length === 0 ? ["No class is new against the served list."] : lines
	return { text: ["## Token list: class files against npm", "", ...body, ""].join("\n"), ok: problems.every((p) => p === undefined) }
}

if (import.meta.main) {
	const { classes = [] } = checkSource(JSON.parse(readFileSync(join(HOST_ROOT, SOURCE), "utf8")))
	const envelope = join(HOST_ROOT, ENVELOPE)
	const served = publishedList(existsSync(envelope) ? readFileSync(envelope, "utf8") : undefined).classes
	const { text, ok } = await tarballCheck(HOST_ROOT, classes, served, { fetch })
	process.stdout.write(text)
	if (!ok) console.error("::error::a class file differs from its npm release; nothing may be signed")
	process.exitCode = ok ? 0 : 1
}
