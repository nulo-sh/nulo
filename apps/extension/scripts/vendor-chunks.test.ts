import { describe, expect, test } from "vitest"
import { artifactChunkName, packageChunkName } from "./vendor-chunks"

const ISOLATED = "/repo/node_modules/.bun/@aztec-labs+stdlib@6.0.0+c1edb6f0/node_modules/@aztec-labs/stdlib/dest/abi/abi.js"

describe("packageChunkName", () => {
	// The isolated linker nests the package under a `.bun/<pkg>@<ver>` directory of another name.
	test("names a heavy package by its last node_modules segment", () => {
		expect(packageChunkName(ISOLATED)).toBe("aztec-labs-stdlib")
		expect(packageChunkName("/repo/node_modules/@noir-lang/acvm_js/web/acvm_js.js?v=1")).toBe("noir-lang-acvm-js")
	})

	test("leaves app code and every other package to the bundler", () => {
		expect(packageChunkName("/repo/apps/extension/src/popup/main.ts")).toBeNull()
		expect(packageChunkName("/repo/node_modules/vue/dist/vue.runtime.esm-bundler.js")).toBeNull()
	})

	// The content script reaches it, and a grouped copy would break the script's single file.
	test("never regroups @aztec-labs/wallet-sdk", () => {
		const sdk = "/repo/node_modules/.bun/@aztec-labs+wallet-sdk@6.0.0/node_modules/@aztec-labs/wallet-sdk/dest/crypto.js"
		expect(packageChunkName(sdk)).toBeNull()
		expect(artifactChunkName(sdk.replace("crypto.js", "schema.json"))).toBeNull()
	})
})

describe("artifactChunkName", () => {
	const token = "/repo/node_modules/@aztec-labs/noir-contracts.js/artifacts/token_contract-Token.json"

	test("gives each json module of a heavy package a chunk of its own", () => {
		expect(artifactChunkName(token)).toBe("aztec-labs-noir-contracts-js-artifacts-token-contract-Token")
		expect(artifactChunkName(token.replace("token_contract-Token", "nft_contract-NFT"))).not.toBe(artifactChunkName(token))
	})

	// Sharing a name would put both in one chunk, and two artifacts are what breaks the limit.
	test("keeps two artifacts with one base name in different directories apart", () => {
		expect(artifactChunkName(token.replace("artifacts/", "target/"))).not.toBe(artifactChunkName(token))
	})

	// A workspace file never matches the node_modules rule, and a 1 MB artifact must not ride
	// along in whichever chunk imports it first.
	test("gives a frozen artifact copy a chunk named by version and file, on either path", () => {
		const frozen = "/repo/packages/aztec-runtime/src/pxe/frozen-samples/6.0.0/sponsored_fpc_contract-SponsoredFPC.json"
		expect(artifactChunkName(frozen)).toBe("frozen-samples-6-0-0-sponsored-fpc-contract-SponsoredFPC")
		expect(artifactChunkName(frozen.replace("/repo/packages/", "/repo/node_modules/@nulo/"))).toBe(artifactChunkName(frozen))
		expect(artifactChunkName(frozen.replace("6.0.0", "6.2.0"))).not.toBe(artifactChunkName(frozen))
		expect(artifactChunkName(frozen.replace(".json", ".ts"))).toBeNull()
		expect(packageChunkName(frozen)).toBeNull()
	})

	test("splits a package's modules between the two groups without overlap", () => {
		expect(packageChunkName(token)).toBeNull()
		expect(artifactChunkName(ISOLATED)).toBeNull()
	})
})
