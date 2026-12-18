/**
 * Adds a contract file to the host, byte for byte as an npm release ships it, and prints the
 * `README.md` § Artifacts row and the `list.source.json` class entry to commit with it. Pack the
 * tarball yourself after `npm audit signatures` and the release's provenance check, and say so in
 * `--checked`; the class id is the one the listed tokens' instances present on chain, which the
 * extension's repository test recomputes from the file.
 *
 *   bun infra/token-list/scripts/add-artifact.ts <tarball.tgz> <path-in-package> --class-id <0x…> --checked "<checks>"
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isFieldHex, MAX_CLASS_BYTES } from "@nulo/token-list"
import { artifactOracleMajor, artifactStorageSlots } from "@nulo/token-list/artifact-facts"
import { ARTIFACTS_DIR, sha512Integrity, tarballFiles, tarballRelease } from "./artifacts"
import { HOST_ROOT, sha256Hex } from "./check"

export type AddedArtifact = { file: string; row: string; entry: Record<string, unknown> }

export function addArtifact(
	tgz: Uint8Array,
	path: string,
	classId: string,
	checked: string,
	today: string,
	root = HOST_ROOT,
): AddedArtifact {
	if (!isFieldHex(classId)) throw new Error("--class-id must be 0x and 64 lower-case hex digits")
	if (checked.trim() === "" || /[|\n]/.test(checked)) throw new Error("--checked must name the checks, on one line, without `|`")
	const files = tarballFiles(tgz)
	const bytes = files.get(path)
	if (!bytes) throw new Error(`the tarball has no package/${path}`)
	if (bytes.length > MAX_CLASS_BYTES) throw new Error(`the file is ${bytes.length} B, over the ${MAX_CLASS_BYTES} B ceiling`)
	const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
	const oracleMajor = artifactOracleMajor(raw)
	const slots = artifactStorageSlots(raw)
	const [symbol, decimals] = [slots?.get("symbol"), slots?.get("decimals")]
	if (oracleMajor === undefined) throw new Error("the file carries no readable oracle major")
	if (symbol === undefined || decimals === undefined) throw new Error("the file's storage layout has no `symbol` and `decimals` slots")
	const release = tarballRelease(files)
	const sha256 = sha256Hex(bytes)
	const file = join(root, ARTIFACTS_DIR, `${sha256}.json`)
	mkdirSync(join(root, ARTIFACTS_DIR), { recursive: true })
	if (!existsSync(file)) writeFileSync(file, bytes)
	else if (sha256Hex(readFileSync(file)) !== sha256) throw new Error(`${file} exists with other bytes; never replace a served file`)
	const row = `| \`${release}\` | \`${sha512Integrity(tgz)}\` | \`${path}\` | \`${sha256}\` | \`${classId}\` | ${oracleMajor} | ${today} | ${checked.trim()} |`
	const entry = { classId, release, sha256, bytes: bytes.length, oracleMajor, metadataSlots: { symbol, decimals } }
	return { file, row, entry }
}

if (import.meta.main) {
	const [tarball, path, ...rest] = process.argv.slice(2)
	const flag = (name: string) => rest[rest.indexOf(name) + 1]
	if (!tarball || !path || !rest.includes("--class-id") || !rest.includes("--checked")) {
		console.error(
			'usage: bun infra/token-list/scripts/add-artifact.ts <tarball.tgz> <path-in-package> --class-id <0x…> --checked "<checks>"',
		)
		process.exit(1)
	}
	const today = new Date().toISOString().slice(0, 10)
	const added = addArtifact(readFileSync(tarball), path, flag("--class-id"), flag("--checked"), today)
	process.stdout.write(
		[
			`Wrote ${added.file}.`,
			"",
			"README.md § Artifacts, append:",
			added.row,
			"",
			"list.source.json `classes`, add:",
			JSON.stringify(added.entry, null, "\t"),
			"",
		].join("\n"),
	)
}
