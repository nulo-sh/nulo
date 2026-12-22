/**
 * A token whose class only the signed list names: the aztec-standards 6.0.0 Token's file with one
 * extra `outputs.globals` tag. Upstream's artifact metadata hash covers `outputs`, so it is the same
 * code in a class no build compiles in, which the PXE host must download and verify before it runs.
 * A renamed file would not do: the loader finds each public function's ABI and the storage layout
 * by the contract's name, so the getters would lose their return types.
 */
import { readFileSync } from "node:fs"
import { AztecAddress } from "@aztec-labs/aztec.js/addresses"
import { Contract } from "@aztec-labs/aztec.js/contracts"
import { loadContractArtifact } from "@aztec-labs/stdlib/abi"
import type { NoirCompiledContract } from "@aztec-labs/stdlib/noir"
import { STANDARDS_TOKEN_FILES } from "@nulo/aztec-runtime/held-artifacts"
import { resolvePackageAsset } from "@nulo/resolve-asset"
import type { ListedClass } from "@nulo/token-list"
import { artifactOracleMajor } from "@nulo/token-list/artifact-facts"
import { type AztecTestConfig, E2E_FEE_GAS, createSponsoredFeeOptions, createTestWallet, getContractClassId } from "./aztec"

export const LISTED_TOKEN = { symbol: "LST", name: "Listed Token", decimals: 18 } as const

export type ListedToken = { address: string; classId: string; file: Uint8Array; oracleMajor: number }

function listedTokenFile(): { file: Uint8Array; json: NoirCompiledContract } {
	const path = resolvePackageAsset(STANDARDS_TOKEN_FILES.pkg, STANDARDS_TOKEN_FILES.artifact, { from: import.meta.url })
	const bundled = JSON.parse(readFileSync(path, "utf8")) as NoirCompiledContract
	const globals = { ...bundled.outputs.globals, nulo_e2e: [{ name: "listed", value: { kind: "string", value: "listed" } }] }
	const json = { ...bundled, outputs: { ...bundled.outputs, globals } } as NoirCompiledContract
	return { file: new TextEncoder().encode(JSON.stringify(json)), json }
}

/** Deploys the listed class with the sandbox minter and mints `amount` publicly to `account`. */
export async function deployListedToken(config: AztecTestConfig, account: string, amount: bigint): Promise<ListedToken> {
	const { file, json } = listedTokenFile()
	const artifact = loadContractArtifact(json)
	const { wallet, node, cleanup } = await createTestWallet(config.nodeUrl)
	try {
		const fee = { ...(await createSponsoredFeeOptions(wallet)), gasSettings: E2E_FEE_GAS }
		const minter = AztecAddress.fromStringUnsafe(config.minterAddress)
		const { symbol, name, decimals } = LISTED_TOKEN
		const { contract } = await Contract.deploy(
			wallet,
			artifact,
			[name, symbol, decimals, minter, AztecAddress.ZERO],
			"constructor_with_minter",
		).send({ fee, from: minter })
		await contract.methods
			.mint_to_public(AztecAddress.fromStringUnsafe(account), amount)
			.send({ fee, from: minter, wait: { timeout: 120 } })
		const address = contract.address.toString()
		const oracleMajor = artifactOracleMajor(json)
		if (oracleMajor === undefined) throw new Error("the Token file names no oracle major")
		return { address, classId: await getContractClassId(node, address), file, oracleMajor }
	} finally {
		await cleanup()
	}
}

/** The class entry a list names `token` with, its file served under `sha256`. */
export function listedClassEntry(token: ListedToken, sha256: string): ListedClass {
	return {
		classId: token.classId,
		release: "@aztec-foundation/aztec-standards@6.0.0",
		sha256,
		bytes: token.file.length,
		oracleMajor: token.oracleMajor,
		metadataSlots: { symbol: 3, decimals: 5 },
	}
}
