// @vitest-environment node
// Node, not jsdom: bb.js poseidon2 throws std::bad_cast under jsdom.
/**
 * Every contract file the token-list host serves (`infra/token-list/public/v1/artifacts/`) is one this
 * wallet can run as a token: the class id it computes is the one its § Artifacts row and any class
 * entry name, it targets the bundled PXE's oracle major, the token descriptors resolve all nine
 * functions in it, it declares the bundled Token's `Transfer` event, and its source emits the bundled
 * Token's private-address sentinel, which the public-transfer scan decodes.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { type ContractArtifact, loadContractArtifact, type StructType } from "@aztec-labs/stdlib/abi"
import { getContractClassFromArtifact } from "@aztec-labs/stdlib/contract"
import type { NoirCompiledContract } from "@aztec-labs/stdlib/noir"
import { STANDARDS_TOKEN_FILES } from "@nulo/aztec-runtime/held-artifacts"
import { PXE_ORACLE_MAJOR } from "@nulo/aztec-runtime/oracle-major"
import { resolvePackageAsset } from "@nulo/resolve-asset"
import { artifactOracleMajor } from "@nulo/token-list/artifact-facts"
import { checkSource } from "@nulo/token-list/parse"
import { describe, expect, test } from "vitest"
import { TOKEN_FN_DESCRIPTORS } from "@/wallet/services/token/functions/descriptors"
import { getDefaultTokenFn, getTokenFnCandidates } from "@/wallet/services/token/functions/runtime"

const HOST = fileURLToPath(new URL("../../../../../../infra/token-list/", import.meta.url))
const ARTIFACTS = join(HOST, "public/v1/artifacts")
/** `PRIVATE_ADDRESS_MAGIC_VALUE` in `public-events.ts`, as the token source writes it. */
const SENTINEL = "0x1ea7e01501975545617c2e694d931cb576b691a4a867fed81ebd3264"

const rawOf = (bytes: Buffer) =>
	JSON.parse(bytes.toString("utf8")) as NoirCompiledContract & { file_map: Record<string, { source: string }> }
const transferOf = (artifact: ContractArtifact): StructType[] =>
	(artifact.outputs.structs.events ?? []).filter((t): t is StructType => t.kind === "struct" && t.path === `${artifact.name}::Transfer`)

const bundled = loadContractArtifact(
	rawOf(readFileSync(resolvePackageAsset(STANDARDS_TOKEN_FILES.pkg, STANDARDS_TOKEN_FILES.artifact, { from: import.meta.url }))),
)

/** What would stop the wallet from running `bytes` as token class `classId`; empty when nothing would. */
async function findings(bytes: Buffer, classId: string): Promise<string[]> {
	const raw = rawOf(bytes)
	const artifact = loadContractArtifact(raw)
	const unresolved = Object.entries(TOKEN_FN_DESCRIPTORS).filter(([, d]) => !getDefaultTokenFn(d, getTokenFnCandidates(d, artifact)))
	const transfer = transferOf(artifact)
	return [
		...((await getContractClassFromArtifact(artifact)).id.toString() === classId ? [] : ["class id"]),
		...(artifactOracleMajor(raw) === PXE_ORACLE_MAJOR ? [] : ["oracle major"]),
		...unresolved.map(([kind]) => `descriptor ${kind}`),
		...(transfer.length === 1 && JSON.stringify(transfer[0].fields) === JSON.stringify(transferOf(bundled)[0].fields)
			? []
			: ["Transfer event"]),
		...(Object.values(raw.file_map).some((file) => file.source.includes(SENTINEL)) ? [] : ["sentinel"]),
	]
}

const served = existsSync(ARTIFACTS) ? readdirSync(ARTIFACTS).filter((name) => name.endsWith(".json")) : []
const readme = readFileSync(join(HOST, "README.md"), "utf8")
const artifactsSection = readme.slice(readme.indexOf("\n## Artifacts\n")).split(/\n## (?!Artifacts\n)/)[0]
const { classes = [] } = checkSource(JSON.parse(readFileSync(join(HOST, "list.source.json"), "utf8")))

describe("contract files the token-list host serves", () => {
	test.each(served)("%s runs as a token in this wallet, as the class its row names", async (name) => {
		const sha256 = name.slice(0, -".json".length)
		const classId = artifactsSection.match(new RegExp(`\\| \`${sha256}\` \\| \`(0x[0-9a-f]{64})\` \\|`))?.[1]
		expect(classId, "no § Artifacts row").toBeDefined()
		for (const entry of classes.filter((c) => c.sha256 === sha256)) expect(entry.classId).toBe(classId)
		expect(await findings(readFileSync(join(ARTIFACTS, name)), classId as string)).toEqual([])
	})

	test("the checks pass the bundled Token, as its own class", async () => {
		const bytes = readFileSync(
			resolvePackageAsset(STANDARDS_TOKEN_FILES.pkg, STANDARDS_TOKEN_FILES.artifact, { from: import.meta.url }),
		)
		const classId = (await getContractClassFromArtifact(bundled)).id.toString()
		expect(await findings(bytes, classId)).toEqual([])
		expect(await findings(bytes, `0x${"0".repeat(63)}1`)).toEqual(["class id"])
		const later = bytes.toString("utf8").replace(/(ORACLE_VERSION_MAJOR: Field = )(\d+)/, (_, head, n) => `${head}${Number(n) + 1}`)
		expect(later).not.toBe(bytes.toString("utf8"))
		expect(await findings(Buffer.from(later), classId)).toEqual(["oracle major"])
	})

	test("the checks refuse a real contract that is no token", async () => {
		const bytes = readFileSync(
			resolvePackageAsset(STANDARDS_TOKEN_FILES.pkg, "artifacts/target/dripper-Dripper.json", { from: import.meta.url }),
		)
		const classId = (await getContractClassFromArtifact(loadContractArtifact(rawOf(bytes)))).id.toString()
		const refused = await findings(bytes, classId)
		expect(refused).toEqual(expect.arrayContaining(["descriptor transferPrivate", "Transfer event", "sentinel"]))
		expect(refused).not.toContain("class id")
	})
})
