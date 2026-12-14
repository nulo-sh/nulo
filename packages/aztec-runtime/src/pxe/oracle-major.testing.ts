import { readFileSync } from "node:fs"
import { resolvePackageAsset } from "@nulo/resolve-asset"

/**
 * The oracle major a raw artifact was compiled for, read from the aztec-nr source in its `file_map`.
 * The PXE refuses a contract compiled for another major on its first private execution, which no
 * digest, class-id or address pin sees.
 */
export function artifactOracleMajor(rawJson: string): string {
	const { file_map } = JSON.parse(rawJson) as { file_map: Record<string, { path: string; source: string }> }
	const versionFiles = Object.values(file_map).filter((file) => file.path.endsWith("/aztec/src/oracle/version.nr"))
	if (versionFiles.length !== 1) throw new Error(`expected one aztec oracle version.nr, found ${versionFiles.length}`)
	const major = versionFiles[0]?.source.match(/\bORACLE_VERSION_MAJOR: Field = (\d+);/)?.[1]
	if (!major) throw new Error("no ORACLE_VERSION_MAJOR in the artifact's version.nr")
	return major
}

/** The oracle major the installed `@aztec-labs/pxe` runs. */
export function installedPxeOracleMajor(): string {
	const source = readFileSync(resolvePackageAsset("@aztec-labs/pxe", "dest/oracle_version.js", { from: import.meta.url }), "utf8")
	const major = source.match(/\bexport const ORACLE_VERSION_MAJOR = (\d+);/)?.[1]
	if (!major) throw new Error("no ORACLE_VERSION_MAJOR in @aztec-labs/pxe dest/oracle_version.js")
	return major
}
