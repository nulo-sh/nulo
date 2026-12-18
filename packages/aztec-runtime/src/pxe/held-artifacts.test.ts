// @vitest-environment node
// Node, not jsdom: bb.js poseidon2 throws std::bad_cast under jsdom.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { loadContractArtifact } from "@aztec-labs/stdlib/abi"
import { getContractClassFromArtifact } from "@aztec-labs/stdlib/contract"
import type { NoirCompiledContract } from "@aztec-labs/stdlib/noir"
import { resolvePackageAsset } from "@nulo/resolve-asset"
import { describe, expect, test } from "vitest"
import { PRIVATE_FPC_FILES, STANDARDS_TOKEN_FILES } from "./held-artifacts"
import { PXE_ORACLE_MAJOR } from "./oracle-major"
import { artifactOracleMajor, installedPxeOracleMajor } from "./oracle-major.testing"

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url))

/** The workspace whose artifact aliases the extension build reads. */
const BUILD_WORKSPACE = "apps/extension"

/**
 * Held bytes the wallet compiles in: an address or a deployed instance commits to
 * their code, and the wallet builds its calls from their metadata, which the class id leaves out.
 * Independent literals: a red run holds the package's release, never re-pins.
 */
const HELD = [
	{
		name: "PrivateFPC",
		files: PRIVATE_FPC_FILES,
		rawSha256: "bc1e27b0cfb48c8c1483071453288a27e302283c5da5fa40869a179a41079bde",
		classId: "0x2288f65803e51d4b0be2242b33fd2ce79a73560128a2902b0a3be25f6d380c90",
	},
	{
		name: "aztec-standards Token",
		files: STANDARDS_TOKEN_FILES,
		rawSha256: "f18cccf8dd26bd50417d09ec2dbd94f69e536ddf99bdec231d8ef10815f343e0",
		classId: "0x2ff0939914ff64bd3f7979926dbe8cf3332bc2fee55928bf3cc9ca802568ea9f",
	},
]

type Manifest = Partial<Record<"dependencies" | "devDependencies" | "optionalDependencies" | "peerDependencies", Record<string, string>>>

/** Every workspace that declares `pkg` in any dependency map, read from the lockfile, so a new
 *  consumer is covered unasked; the root is `.`. */
function declaringWorkspaces(pkg: string): string[] {
	const lockText = readFileSync(join(ROOT, "bun.lock"), "utf8").replace(/,(\s*[}\]])/g, "$1")
	const { workspaces } = JSON.parse(lockText) as { workspaces: Record<string, Manifest> }
	return Object.entries(workspaces)
		.filter(([, meta]) =>
			[meta.dependencies, meta.devDependencies, meta.optionalDependencies, meta.peerDependencies].some((map) => map && pkg in map),
		)
		.map(([ws]) => ws || ".")
		.sort()
}

function readFrom(workspace: string, pkg: string, file: string): Buffer {
	return readFileSync(resolvePackageAsset(pkg, file, { from: join(ROOT, workspace, "package.json") }))
}

describe.each(HELD)("held $name artifact pins", ({ files, rawSha256, classId }) => {
	const consumers = declaringWorkspaces(files.pkg)

	test("the consumers include the workspace the build reads the artifact from", () => {
		expect(consumers).toContain(BUILD_WORKSPACE)
	})

	// Each workspace may bind its own copy of the package, so each copy is read, not one for all.
	test.each(consumers)("%s resolves the pinned bytes", (workspace) => {
		const raw = readFrom(workspace, files.pkg, files.artifact)
		expect(createHash("sha256").update(raw).digest("hex")).toBe(rawSha256)
	})

	test("the pinned bytes load to the pinned class id", async () => {
		const raw = readFrom(BUILD_WORKSPACE, files.pkg, files.artifact)
		const artifact = loadContractArtifact(JSON.parse(raw.toString("utf8")) as NoirCompiledContract)
		expect((await getContractClassFromArtifact(artifact)).id.toString()).toBe(classId)
	})

	test("the pinned bytes target the installed PXE's oracle major", () => {
		const raw = readFrom(BUILD_WORKSPACE, files.pkg, files.artifact)
		expect(artifactOracleMajor(raw.toString("utf8"))).toBe(installedPxeOracleMajor())
	})
})

test("the compiled-in PXE oracle major is the installed PXE's", () => {
	expect(String(PXE_ORACLE_MAJOR)).toBe(installedPxeOracleMajor())
})
