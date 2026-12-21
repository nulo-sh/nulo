// @vitest-environment node
// Node, not jsdom: bb.js poseidon2 throws std::bad_cast under jsdom.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { getContractClassFromArtifact } from "@aztec-labs/stdlib/contract"
import { describe, expect, test } from "vitest"
import { FrozenSponsoredFPCArtifact } from "./frozen-samples"
import { artifactOracleMajor, installedPxeOracleMajor } from "./oracle-major.testing"

const SPONSORED_FPC_PATH = fileURLToPath(new URL("./frozen-samples/6.0.0/sponsored_fpc_contract-SponsoredFPC.json", import.meta.url))

/**
 * A red digest or class id means the bytes behind the Testnet sponsor's address moved, and the
 * wallet would derive a sponsor with no instance deployed. Never re-pin to make it green.
 */
describe("frozen SponsoredFPC", () => {
	test("the copy's bytes are the reviewed 6.0.0 bytes", () => {
		const digest = createHash("sha256").update(readFileSync(SPONSORED_FPC_PATH)).digest("hex")
		expect(digest).toBe("a7b23361aab52628615efdf519ddf9a38a8090aac274a05738e0dbaa83bf5536")
	})

	test("the loaded artifact's class id is the deployed instance's", async () => {
		const { id } = await getContractClassFromArtifact(FrozenSponsoredFPCArtifact)
		expect(id.toString()).toBe("0x233391319da4f9877f724afd66d93a2d0dbb4a288f41e99093dbb30f41ee3335")
	})

	// The PXE refuses a contract compiled for another oracle major on its first private execution,
	// which no digest or class-id pin sees. A tripwire only: a prover-ON sponsored send proves the rest.
	test("the copy's oracle major is the installed PXE's", () => {
		expect(artifactOracleMajor(readFileSync(SPONSORED_FPC_PATH, "utf8"))).toBe(installedPxeOracleMajor())
	})
})
