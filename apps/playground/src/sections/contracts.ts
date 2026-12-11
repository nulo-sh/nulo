/**
 * Contract registration + metadata. Canonical wallet-sdk methods + the
 * Nulo-custom `registerToken` (re-introduced via the runtime schema patch in
 * `@nulo/wallet-sdk-schema-patch`).
 *
 * registerContract needs a real ContractInstance which the test driver passes
 * via the `pg-input-contractInstance` textarea (JSON-stringified instance).
 */
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { AztecAddress } from "@aztec-labs/aztec.js/addresses"
import { getContractInstanceFromInstantiationParams } from "@aztec-labs/aztec.js/contracts"
import { deriveKeys } from "@aztec-labs/aztec.js/keys"
import type { Wallet } from "@aztec-labs/aztec.js/wallet"
import { getWallet } from "../lib/wallet"
import { guarded } from "../lib/log"
import { getInput, getState } from "../state"

/** Typed augmentation for the Nulo-custom method. The runtime patch in
 *  `@nulo/wallet-sdk-schema-patch` makes this true at runtime; the cast aligns TS. */
type WalletWithRegisterToken = Wallet & {
	registerToken(account: AztecAddress, token: AztecAddress): Promise<void>
}

export function renderContracts(): string {
	const s = getState()
	const dis = s.status === "connected" ? "" : "disabled"
	return `
		<fieldset class="pg-section">
			<legend>Contracts</legend>
			<div class="pg-row">
				<label>Token addr: <input data-testid="pg-input-tokenAddress" name="tokenAddress" type="text" placeholder="0x..." /></label>
				<label>Class id: <input data-testid="pg-input-classId" name="classId" type="text" placeholder="0x..." /></label>
				<label>Sender addr: <input data-testid="pg-input-senderAddress" name="senderAddress" type="text" placeholder="0x..." /></label>
				<label>Account addr: <input data-testid="pg-input-accountAddress" name="accountAddress" type="text" placeholder="0x..." /></label>
				<label>Escrow secret: <input data-testid="pg-input-escrowSecret" name="escrowSecret" type="text" placeholder="0x... (random)" /></label>
			</div>
			<div class="pg-row">
				<label>Contract instance JSON:
					<textarea data-testid="pg-input-contractInstance" name="contractInstance" rows="3" cols="40" placeholder='{"address":"0x...","contractClassId":"0x...","initializationHash":"0x...","publicKeys":...,"salt":"0x...","deployer":"0x...","version":1}'></textarea>
				</label>
			</div>
			<div class="pg-row">
				<button data-testid="pg-btn-registerContract" type="button" ${dis}>registerContract</button>
				<button data-testid="pg-btn-registerContract-escrow" type="button" ${dis}>registerContract escrow (keyed)</button>
				<button data-testid="pg-btn-registerSender" type="button" ${dis}>registerSender</button>
				<button data-testid="pg-btn-registerToken" type="button" ${dis}>registerToken</button>
				<button data-testid="pg-btn-getContractMetadata" type="button" ${dis}>getContractMetadata</button>
				<button data-testid="pg-btn-getContractClassMetadata" type="button" ${dis}>getContractClassMetadata</button>
			</div>
		</fieldset>
	`
}

/** An aztec-standards Escrow whose salt is the acting account, so only that account may withdraw,
 *  with keys of its own from `pg-input-escrowSecret` (random when empty), registered with its secret
 *  key so the wallet can read and spend its notes. Not deployed: it has no initializer. */
async function registerEscrow(): Promise<{ address: string }> {
	const wallet = getWallet()!
	const owner = getInput("simFrom") || getState().selectedAccount
	if (!owner) throw new Error("no account: set pg-input-from or select an account")
	const { EscrowContract } = await import("@aztec-foundation/aztec-standards/artifacts/src/artifacts/Escrow.js")
	const secret = getInput("escrowSecret") ? Fr.fromString(getInput("escrowSecret")) : Fr.random()
	const { publicKeys } = await deriveKeys(secret)
	const salt = AztecAddress.fromStringUnsafe(owner).toField()
	const instance = await getContractInstanceFromInstantiationParams(EscrowContract.artifact, { salt, publicKeys })
	await wallet.registerContract(instance, EscrowContract.artifact, secret)
	return { address: instance.address.toString() }
}

export function bindContracts(root: HTMLElement): void {
	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-registerContract-escrow"]')?.addEventListener(
		"click",
		guarded("registerContract", registerEscrow),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-getContractMetadata"]')?.addEventListener(
		"click",
		guarded("getContractMetadata", async () => {
			const wallet = getWallet()!
			const addr = AztecAddress.fromStringUnsafe(getInput("tokenAddress"))
			return wallet.getContractMetadata(addr)
		}),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-getContractClassMetadata"]')?.addEventListener(
		"click",
		guarded("getContractClassMetadata", async () => {
			const wallet = getWallet()!
			const id = Fr.fromString(getInput("classId") || getInput("tokenAddress"))
			return wallet.getContractClassMetadata(id)
		}),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-registerSender"]')?.addEventListener(
		"click",
		guarded("registerSender", async () => {
			const wallet = getWallet()!
			const addr = AztecAddress.fromStringUnsafe(getInput("senderAddress") || getInput("tokenAddress"))
			return wallet.registerSender(addr, "test-sender")
		}),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-registerContract"]')?.addEventListener(
		"click",
		guarded("registerContract", async () => {
			const wallet = getWallet()!
			const raw = getInput("contractInstance")
			if (!raw) throw new Error("Empty contractInstance — set the input first")
			// biome-ignore lint/suspicious/noExplicitAny: instance shape varies by aztec.js version
			const instance = JSON.parse(raw) as any
			return wallet.registerContract(instance)
		}),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-registerToken"]')?.addEventListener(
		"click",
		guarded("registerToken", async () => {
			const wallet = getWallet()! as WalletWithRegisterToken
			const accountInput = getInput("accountAddress") || getInput("senderAddress")
			if (!accountInput) throw new Error("Empty accountAddress — set the input first")
			const tokenInput = getInput("tokenAddress")
			if (!tokenInput) throw new Error("Empty tokenAddress — set the input first")
			const account = AztecAddress.fromStringUnsafe(accountInput)
			const token = AztecAddress.fromStringUnsafe(tokenInput)
			return wallet.registerToken(account, token)
		}),
	)
}
