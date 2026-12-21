// @vitest-environment node
// Node, not jsdom: bb.js poseidon2 throws std::bad_cast under jsdom.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { PRIVATE_FPC_FILES } from "@nulo/aztec-runtime/held-artifacts"
import { resolvePackageAsset } from "@nulo/resolve-asset"
import { describe, expect, test } from "vitest"
import { isPrivateFpc, PRIVATE_FPC_ADDRESS } from "./private-fpc-address"
import { isSponsoredFpc, SPONSORED_FPC_ADDRESS } from "./sponsored-fpc-address"
import { derivePrivateFpc, deriveSponsoredFpc } from "./protocol-fpcs"

/** The PrivateFPC's canonical address, the same on every network: the reviewed artifact under this
 *  salt and deployer. The contract is initializerless and private-only, so no deployment exists to
 *  check against, and unleashed's manifest names this address. A red run means the artifact, the
 *  salt or upstream's derivation moved: review the new artifact, never re-pin these literals alone. */
const CANONICAL_PRIVATE_FPC = {
	salt: "0x0000000000000000000000000000000000000000000000000000000000000001",
	deployer: "0x0000000000000000000000000000000000000000000000000000000000000000",
	address: "0x0516ebb4f9c7988eb3cf6dd9459a47556f7a92db06b17cfa47ffb37fd35c6915",
}

/** The SponsoredFPC deployed and funded on the testnet, the wallet's default fee sponsor, derived from
 *  the frozen 6.0.0 copy (`@nulo/aztec-runtime/frozen-samples`). A red run means the wallet would
 *  sponsor fees through a contract that does not exist there. */
const CANONICAL_SPONSORED_FPC = {
	salt: "0x0000000000000000000000000000000000000000000000000000000000000000",
	deployer: "0x0000000000000000000000000000000000000000000000000000000000000000",
	address: "0x2d8fff82a3b0c15d0a89169e7d8d043e079ab94d52031f1de1e4972ebad169d3",
}

/** sha256 of the key-sorted artifact without its debug file map, as reviewed for
 *  `@alejoamiras/private-fee-juice@6.0.0`. Every release of the package ships these bytes. */
const REVIEWED_PRIVATE_FPC_ARTIFACT = "e527c5dd4b59a4c62dfbba2bc4f6abf24380a83befa8ef38d6ae65909cfd0369"

function artifactWithoutDebugInfo(file: string): unknown {
	const path = resolvePackageAsset(PRIVATE_FPC_FILES.pkg, file, { from: import.meta.url })
	const { file_map: _debugInfo, ...artifact } = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>
	return artifact
}

function sortKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeys)
	if (value === null || typeof value !== "object") return value
	const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))
	return Object.fromEntries(entries.map(([key, inner]) => [key, sortKeys(inner)]))
}

describe("protocol FPC derivation", () => {
	test("the wallet derives the PrivateFPC's canonical deployment address", async () => {
		const { instance } = await derivePrivateFpc()
		expect({
			salt: instance.salt.toString(),
			deployer: instance.deployer.toString(),
			address: instance.address.toString(),
		}).toEqual(CANONICAL_PRIVATE_FPC)
	})

	// The window and the worker tell the PrivateFPC by this constant, without loading the artifact.
	test("the constant the wallet tells the PrivateFPC by is the derived address, in any case", () => {
		expect(PRIVATE_FPC_ADDRESS).toBe(CANONICAL_PRIVATE_FPC.address)
		expect(isPrivateFpc(CANONICAL_PRIVATE_FPC.address.toUpperCase().replace("0X", "0x"))).toBe(true)
		expect(isPrivateFpc(CANONICAL_SPONSORED_FPC.address)).toBe(false)
		expect(isPrivateFpc(undefined)).toBe(false)
	})

	// Every release of the package publishes this one address beside the same bytes; unleashed copies it too.
	test("the canonical PrivateFPC is the one the installed package publishes", () => {
		const path = resolvePackageAsset(PRIVATE_FPC_FILES.pkg, PRIVATE_FPC_FILES.deployment, { from: import.meta.url })
		const { salt, expectedAddress } = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>
		expect({ salt, address: expectedAddress }).toEqual({ salt: CANONICAL_PRIVATE_FPC.salt, address: CANONICAL_PRIVATE_FPC.address })
	})

	test("the wallet derives the deployed SponsoredFPC", async () => {
		const { instance } = await deriveSponsoredFpc()
		expect({
			salt: instance.salt.toString(),
			deployer: instance.deployer.toString(),
			address: instance.address.toString(),
		}).toEqual(CANONICAL_SPONSORED_FPC)
	})

	// The window tells Nulo's sponsor by this constant, without loading the artifact.
	test("the constant the window tells Nulo's sponsor by is the derived address, in any case", () => {
		expect(SPONSORED_FPC_ADDRESS).toBe(CANONICAL_SPONSORED_FPC.address)
		expect(isSponsoredFpc(CANONICAL_SPONSORED_FPC.address.toUpperCase().replace("0X", "0x"))).toBe(true)
		expect(isSponsoredFpc(CANONICAL_PRIVATE_FPC.address)).toBe(false)
		expect(isSponsoredFpc(undefined)).toBe(false)
	})

	// The class id leaves out function flags such as `isStatic`, which the wallet copies into the
	// calls it builds, so an artifact change can keep the address above and still alter them. Red
	// holds the package's release; a new artifact is the owner's decision, never a re-pin.
	test("the wallet's PrivateFPC artifact is the reviewed one", () => {
		const canonical = JSON.stringify(sortKeys(artifactWithoutDebugInfo(PRIVATE_FPC_FILES.artifact)))
		expect(createHash("sha256").update(canonical).digest("hex")).toBe(REVIEWED_PRIVATE_FPC_ARTIFACT)
	})

	// The copies may differ only in the debug file map, or the wallet and the package's own
	// `PrivateFPCContract` register different contracts.
	test("the package's runtime artifact is the one the wallet derives from", () => {
		expect(artifactWithoutDebugInfo(PRIVATE_FPC_FILES.runtimeArtifact)).toStrictEqual(
			artifactWithoutDebugInfo(PRIVATE_FPC_FILES.artifact),
		)
	})
})
