/**
 * `sendTx` variants: default (its transfer function picked by `pg-select-transferFn`), wait (the
 * same, awaiting its receipt), on behalf (another session account's witness and scope), escrow
 * withdraw (a contract the app registered with its key, in the send's scopes), `NoFrom`
 * (a public call, which the wallet refuses), `NoFrom` sponsored, `feePayer`, app-sponsored,
 * multicall, chunked, delegated.
 *
 * Each variant constructs an `ExecutionPayload` and calls
 * `wallet.sendTx()` with the app's own fee settings when `pg-input-maxFeesPerGas` or
 * `pg-input-maxPriorityFeesPerGas` is set. `sendTx` ALWAYS opens `/windows/execute`
 * (`Transactions=5 >= confirmationLevel=5`); tests drive the popup via
 * `approveExecute()` / `rejectExecute()`.
 */
import { AztecAddress } from "@aztec-labs/aztec.js/addresses"
import { getContractInstanceFromInstantiationParams } from "@aztec-labs/aztec.js/contracts"
import { SponsoredFeePaymentMethod } from "@aztec-labs/aztec.js/fee"
import { Fr } from "@aztec-labs/aztec.js/fields"
import { mergeExecutionPayloads } from "@aztec-labs/aztec.js/tx"
import { GasFees } from "@aztec-labs/stdlib/gas"
import { getWallet } from "../lib/wallet"
import { guarded } from "../lib/log"
import { getInput, getState } from "../state"

const TRANSFER_FNS = [
	"transfer_public_to_public",
	"transfer_private_to_private",
	"transfer_private_to_public",
	"transfer_public_to_private",
	// The reference Token's private transfer, which spends from the calling account and names no `from`.
	"transfer",
] as const
type TransferFn = (typeof TRANSFER_FNS)[number]

function selectedTransferFn(): TransferFn {
	const value = getInput("transferFn")
	if (value === "") return TRANSFER_FNS[0]
	const fn = TRANSFER_FNS.find((f) => f === value)
	if (!fn) throw new Error(`transferFn must be one of ${TRANSFER_FNS.join(", ")}`)
	return fn
}

export function renderTransactions(): string {
	const s = getState()
	const dis = s.status === "connected" ? "" : "disabled"
	return `
		<fieldset class="pg-section">
			<legend>Transactions</legend>
			<div class="pg-row">
				<label>Recipient: <input data-testid="pg-input-recipient" name="recipient" type="text" placeholder="0x..." /></label>
				<label>Amount: <input data-testid="pg-input-amount" name="amount" type="number" placeholder="100" /></label>
				<label>FeePayer (FPC addr): <input data-testid="pg-input-feePayer" name="feePayer" type="text" placeholder="0x... (defaults to recipient)" /></label>
				<label>App sponsor salt: <input data-testid="pg-input-sponsorSalt" name="sponsorSalt" type="number" placeholder="0" /></label>
				<label>App max fees per gas: <input data-testid="pg-input-maxFeesPerGas" name="maxFeesPerGas" type="text" placeholder="da,l2" /></label>
				<label>App priority fees per gas: <input data-testid="pg-input-maxPriorityFeesPerGas" name="maxPriorityFeesPerGas" type="text" placeholder="da,l2" /></label>
				<label>Escrow addr: <input data-testid="pg-input-escrowAddress" name="escrowAddress" type="text" placeholder="0x..." /></label>
				<label>Default transfer: <select data-testid="pg-select-transferFn" name="transferFn">
					${TRANSFER_FNS.map((fn) => `<option value="${fn}">${fn}</option>`).join("")}
				</select></label>
			</div>
			<div class="pg-row">
				<button data-testid="pg-btn-sendTx-default" type="button" ${dis}>sendTx default</button>
				<button data-testid="pg-btn-sendTx-wait" type="button" ${dis}>sendTx default (wait for receipt)</button>
				<button data-testid="pg-btn-sendTx-onBehalf" type="button" ${dis}>sendTx on behalf of authwit owner</button>
				<button data-testid="pg-btn-sendTx-onBehalf-unattached" type="button" ${dis}>sendTx on behalf of authwit owner (no witness)</button>
				<button data-testid="pg-btn-sendTx-escrowWithdraw" type="button" ${dis}>sendTx escrow withdraw (wait for receipt)</button>
				<button data-testid="pg-btn-sendTx-noFrom" type="button" ${dis}>sendTx NoFrom</button>
				<button data-testid="pg-btn-sendTx-noFrom-sponsored" type="button" ${dis}>sendTx NoFrom (sponsored)</button>
				<button data-testid="pg-btn-sendTx-feePayer" type="button" ${dis}>sendTx feePayer</button>
				<button data-testid="pg-btn-sendTx-appSponsored" type="button" ${dis}>sendTx app-sponsored</button>
				<button data-testid="pg-btn-sendTx-multicall" type="button" ${dis}>sendTx multicall</button>
				<button data-testid="pg-btn-sendTx-multicall-chunked" type="button" ${dis}>sendTx multicall &gt;5</button>
			</div>
			<div class="pg-row">
				<label>Consumer (pull contract): <input data-testid="pg-input-consumerAddress" name="consumerAddress" type="text" placeholder="0x... (Crowdfunding)" /></label>
				<label>Pull-token instance JSON: <textarea data-testid="pg-input-delegatedTokenInstance" name="delegatedTokenInstance" placeholder="{...}"></textarea></label>
				<label>Consumer instance JSON: <textarea data-testid="pg-input-delegatedConsumerInstance" name="delegatedConsumerInstance" placeholder="{...}"></textarea></label>
				<button data-testid="pg-btn-sendTx-delegated" type="button" ${dis}>sendTx delegated (donate)</button>
			</div>
		</fieldset>
	`
}

/** A "da,l2" fee input in base units, as `GasFees`; absent when the input is empty. */
function gasFeesInput(name: "maxFeesPerGas" | "maxPriorityFeesPerGas"): GasFees | undefined {
	const value = getInput(name).trim()
	if (value === "") return undefined
	const parts = value.split(",").map((part) => part.trim())
	if (parts.length !== 2 || parts.some((part) => !/^\d+$/.test(part))) throw new Error(`${name} must be "da,l2" in base units`)
	return new GasFees(BigInt(parts[0]), BigInt(parts[1]))
}

/** The options every `sendTx` button passes: the app's own fee settings only when one is set. */
function sendOpts<F>(from: F, { awaitReceipt = false } = {}) {
	const maxFeesPerGas = gasFeesInput("maxFeesPerGas")
	const maxPriorityFeesPerGas = gasFeesInput("maxPriorityFeesPerGas")
	const gasSettings = { ...(maxFeesPerGas && { maxFeesPerGas }), ...(maxPriorityFeesPerGas && { maxPriorityFeesPerGas }) }
	return {
		from,
		...(!awaitReceipt && { wait: "NO_WAIT" as const }),
		...(Object.keys(gasSettings).length > 0 && { fee: { gasSettings } }),
	}
}

async function buildTransferExec(callCount = 1, fn: TransferFn = "transfer_public_to_public") {
	const tokenAddress = getInput("tokenAddress")
	const recipient = getInput("recipient")
	const amount = getInput("amount") || "1"
	if (!tokenAddress || !recipient) throw new Error("tokenAddress + recipient inputs required")

	const { TokenContract } =
		fn === "transfer"
			? await import("@aztec-labs/noir-contracts.js/Token")
			: await import("@aztec-foundation/aztec-standards/artifacts/src/artifacts/Token.js")
	const wallet = getWallet()!
	// biome-ignore lint/suspicious/noExplicitAny: structural typing across SDK boundary
	const token: any = await TokenContract.at(AztecAddress.fromStringUnsafe(tokenAddress), wallet as any)
	// `simFrom` (the Simulation section's override) names the acting account for sends too, so
	// a multi-account test can send from the second granted account.
	const s = getState()
	const from = getInput("simFrom") || s.selectedAccount || recipient
	const fromAddr = AztecAddress.fromStringUnsafe(from)
	const toAddr = AztecAddress.fromStringUnsafe(recipient)

	// Build N transfer calls. For the chunked variant (callCount > 5) we issue
	// N independent BatchCall.request() requests and concat their calls arrays.
	// Nonce 0 on every four-argument call: `from` is the sending account, and the Token refuses any
	// other nonce then.
	const calls: unknown[] = []
	for (let i = 0; i < callCount; i++) {
		const method =
			fn === "transfer" ? token.methods.transfer(toAddr, BigInt(amount)) : token.methods[fn](fromAddr, toAddr, BigInt(amount), 0n)
		const exec = await method.request()
		calls.push(...(exec.calls ?? []))
	}
	return { exec: { calls, authWitnesses: [], capsules: [], extraHashedArgs: [] }, fromAddr }
}

/** Registers the app's own SponsoredFPC (salt `sponsorSalt`) and returns its address. */
async function registerOwnSponsor(): Promise<AztecAddress> {
	const { SponsoredFPCContract } = await import("@aztec-labs/noir-contracts.js/SponsoredFPC")
	const salt = new Fr(BigInt(getInput("sponsorSalt") || "0"))
	const instance = await getContractInstanceFromInstantiationParams(SponsoredFPCContract.artifact, { salt })
	await getWallet()!.registerContract(instance, SponsoredFPCContract.artifact)
	return instance.address
}

/** The app pays through a sponsor, the way aztec.js sends with `SponsoredFeePaymentMethod`: the
 *  payment's call goes first and names the payer. The sponsor is the one at `feePayer`, which the
 *  wallet must already hold, or the app's own when that input is empty. */
async function sendAppSponsored() {
	const wallet = getWallet()!
	const { exec, fromAddr } = await buildTransferExec(1)
	const held = getInput("feePayer")
	const sponsor = held ? AztecAddress.fromStringUnsafe(held) : await registerOwnSponsor()
	const fee = await new SponsoredFeePaymentMethod(sponsor).getExecutionPayload()
	// biome-ignore lint/suspicious/noExplicitAny: the transfer payload is built structurally
	const payload = mergeExecutionPayloads([fee, exec as any])
	// biome-ignore lint/suspicious/noExplicitAny: SendOptions structural cast
	return wallet.sendTx(payload, sendOpts(fromAddr) as any)
}

/** The authwit owner's tokens moved by the sender, with the owner in the send's scopes;
 *  `withWitness: false` leaves out the owner's authorization the transfer consumes. */
async function sendOnBehalfOf(withWitness: boolean) {
	const wallet = getWallet()!
	const tokenAddress = getInput("tokenAddress")
	const owner = getInput("authwitOwner")
	const recipient = getInput("recipient")
	if (!tokenAddress || !owner || !recipient) throw new Error("tokenAddress + authwitOwner + recipient inputs required")
	const sender = getInput("simFrom") || getState().selectedAccount
	if (!sender) throw new Error("no sender: set pg-input-from or select an account")
	const ownerAddr = AztecAddress.fromStringUnsafe(owner)
	const senderAddr = AztecAddress.fromStringUnsafe(sender)
	const { TokenContract } = await import("@aztec-foundation/aztec-standards/artifacts/src/artifacts/Token.js")
	// biome-ignore lint/suspicious/noExplicitAny: structural typing across SDK boundary
	const token: any = await TokenContract.at(AztecAddress.fromStringUnsafe(tokenAddress), wallet as any)
	const amount = BigInt(getInput("amount") || "1")
	const nonce = BigInt(getInput("authwitNonce") || "1")
	const exec = await token.methods
		.transfer_private_to_private(ownerAddr, AztecAddress.fromStringUnsafe(recipient), amount, nonce)
		.request()
	const authWitnesses = withWitness ? [await wallet.createAuthWit(ownerAddr, { caller: senderAddr, call: exec.calls[0] })] : []
	const payload = { calls: exec.calls, authWitnesses, capsules: [], extraHashedArgs: [] }
	// biome-ignore lint/suspicious/noExplicitAny: ExecutionPayload + SendOptions structural cast
	return wallet.sendTx(payload as any, { ...sendOpts(senderAddr), additionalScopes: [ownerAddr] } as any)
}

/** The acting account, the escrow's salt, withdraws `amount` of the token from it to itself. The
 *  escrow is in the send's scopes, so the wallet reads and nullifies its notes with its keys. */
async function sendEscrowWithdraw() {
	const wallet = getWallet()!
	const tokenAddress = getInput("tokenAddress")
	const escrow = getInput("escrowAddress")
	if (!tokenAddress || !escrow) throw new Error("tokenAddress + escrowAddress inputs required")
	const from = getInput("simFrom") || getState().selectedAccount
	if (!from) throw new Error("no sender: set pg-input-from or select an account")
	const fromAddr = AztecAddress.fromStringUnsafe(from)
	const escrowAddr = AztecAddress.fromStringUnsafe(escrow)
	const { EscrowContract } = await import("@aztec-foundation/aztec-standards/artifacts/src/artifacts/Escrow.js")
	// biome-ignore lint/suspicious/noExplicitAny: structural typing across SDK boundary
	const contract: any = await EscrowContract.at(escrowAddr, wallet as any)
	const amount = BigInt(getInput("amount") || "1")
	const exec = await contract.methods.withdraw(AztecAddress.fromStringUnsafe(tokenAddress), amount, fromAddr).request()
	// biome-ignore lint/suspicious/noExplicitAny: ExecutionPayload + SendOptions structural cast
	return wallet.sendTx(exec as any, { ...sendOpts(fromAddr, { awaitReceipt: true }), additionalScopes: [escrowAddr] } as any)
}

async function sendAwaitingReceipt() {
	const wallet = getWallet()!
	const { exec, fromAddr } = await buildTransferExec(1, selectedTransferFn())
	// biome-ignore lint/suspicious/noExplicitAny: ExecutionPayload + SendOptions structural cast
	return wallet.sendTx(exec as any, sendOpts(fromAddr, { awaitReceipt: true }) as any)
}

const NAMED_SENDS: ReadonlyArray<readonly [testId: string, send: () => Promise<unknown>]> = [
	["pg-btn-sendTx-wait", sendAwaitingReceipt],
	["pg-btn-sendTx-onBehalf", () => sendOnBehalfOf(true)],
	["pg-btn-sendTx-onBehalf-unattached", () => sendOnBehalfOf(false)],
	["pg-btn-sendTx-escrowWithdraw", sendEscrowWithdraw],
	["pg-btn-sendTx-appSponsored", sendAppSponsored],
]

export function bindTransactions(root: HTMLElement): void {
	// Every button but `pg-btn-sendTx-wait` passes `wait: "NO_WAIT"`, so the dApp's promise settles
	// once the wallet submits: these are popup-shape tests, and a send's mining is not what they prove.
	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-sendTx-default"]')?.addEventListener(
		"click",
		guarded("sendTx", async () => {
			const wallet = getWallet()!
			const { exec, fromAddr } = await buildTransferExec(1, selectedTransferFn())
			// biome-ignore lint/suspicious/noExplicitAny: ExecutionPayload + SendOptions structural cast
			return wallet.sendTx(exec as any, sendOpts(fromAddr) as any)
		}),
	)

	for (const [testId, send] of NAMED_SENDS) {
		root.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)?.addEventListener("click", guarded("sendTx", send))
	}

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-sendTx-noFrom"]')?.addEventListener(
		"click",
		guarded("sendTx", async () => {
			const wallet = getWallet()!
			const { exec } = await buildTransferExec(1)
			// The wallet sends `from: "NO_FROM"` through the default entrypoint, not the account contract.
			// biome-ignore lint/suspicious/noExplicitAny: NO_FROM is a sentinel string the SDK doesn't type
			return wallet.sendTx(exec as any, sendOpts("NO_FROM") as any)
		}),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-sendTx-noFrom-sponsored"]')?.addEventListener(
		"click",
		guarded("sendTx", async () => {
			// The default entrypoint runs one private call with no caller, which must pay its own fee:
			// the canonical sponsor's `sponsor_unconditionally` reads no sender and makes itself the payer.
			const wallet = getWallet()!
			const { SponsoredFPCContract } = await import("@aztec-labs/noir-contracts.js/SponsoredFPC")
			const instance = await getContractInstanceFromInstantiationParams(SponsoredFPCContract.artifact, { salt: new Fr(0n) })
			await wallet.registerContract(instance, SponsoredFPCContract.artifact)
			const sponsor = SponsoredFPCContract.at(instance.address, wallet)
			const exec = await sponsor.methods.sponsor_unconditionally().request()
			return wallet.sendTx(exec, sendOpts("NO_FROM"))
		}),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-sendTx-feePayer"]')?.addEventListener(
		"click",
		guarded("sendTx", async () => {
			const wallet = getWallet()!
			const { exec, fromAddr } = await buildTransferExec(1)
			// dispatcher.ts:368-369 + execute/index.vue:202: when exec.feePayer is set,
			// the wallet auto-uses embedded paymentMethod and skips the fee picker.
			// Test mode passes a real FPC address via pg-input-feePayer; fallback to
			// recipient for ad-hoc playground usage (will fail at submit but exercises
			// the popup path).
			const feePayerInput = getInput("feePayer")
			const feePayer = AztecAddress.fromStringUnsafe(feePayerInput || getInput("recipient"))
			// biome-ignore lint/suspicious/noExplicitAny: ExecutionPayload doesn't include feePayer in this version's types
			const execWithFeePayer: any = { ...exec, feePayer }
			// biome-ignore lint/suspicious/noExplicitAny: SendOptions structural cast
			return wallet.sendTx(execWithFeePayer, sendOpts(fromAddr) as any)
		}),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-sendTx-multicall"]')?.addEventListener(
		"click",
		guarded("sendTx", async () => {
			const wallet = getWallet()!
			const { exec, fromAddr } = await buildTransferExec(3)
			// biome-ignore lint/suspicious/noExplicitAny: structural cast
			return wallet.sendTx(exec as any, sendOpts(fromAddr) as any)
		}),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-sendTx-delegated"]')?.addEventListener(
		"click",
		guarded("sendTx", async () => {
			// Delegated pull: the consumer contract (Crowdfunding) pulls the
			// caller's tokens via `transfer_in_private` — msg.sender ≠ from, so
			// the token asserts a call authwit against the CALLER's account. The
			// dApp supplies NO witness: the wallet's estimate-time discovery must
			// find the need and sign it, or the flow cannot complete.
			const wallet = getWallet()!
			const consumer = getInput("consumerAddress")
			const amount = getInput("amount") || "100"
			if (!consumer) throw new Error("consumerAddress input required")
			const { CrowdfundingContract } = await import("@aztec-labs/noir-contracts.js/Crowdfunding")
			const { TokenContract: PullTokenContract } = await import("@aztec-labs/noir-contracts.js/Token")
			const s = getState()
			if (!s.selectedAccount) throw new Error("no selected account")
			const fromAddr = AztecAddress.fromStringUnsafe(s.selectedAccount)
			// A real dApp introduces its own contracts: register instance+artifact
			// with the wallet before calling (the test driver injects the deployed
			// instances; artifacts ship in this bundle).
			const tokenInstanceRaw = getInput("delegatedTokenInstance")
			const consumerInstanceRaw = getInput("delegatedConsumerInstance")
			if (tokenInstanceRaw) {
				// biome-ignore lint/suspicious/noExplicitAny: instance wire shape
				await wallet.registerContract(JSON.parse(tokenInstanceRaw) as any, PullTokenContract.artifact as any)
			}
			if (consumerInstanceRaw) {
				// biome-ignore lint/suspicious/noExplicitAny: instance wire shape
				await wallet.registerContract(JSON.parse(consumerInstanceRaw) as any, CrowdfundingContract.artifact as any)
			}
			// biome-ignore lint/suspicious/noExplicitAny: structural typing across SDK boundary
			const crowdfunding: any = await CrowdfundingContract.at(AztecAddress.fromStringUnsafe(consumer), wallet as any)
			const exec = await crowdfunding.methods.donate(BigInt(amount)).request()
			// biome-ignore lint/suspicious/noExplicitAny: ExecutionPayload + SendOptions structural cast
			return wallet.sendTx(exec as any, sendOpts(fromAddr) as any)
		}),
	)

	root.querySelector<HTMLButtonElement>('[data-testid="pg-btn-sendTx-multicall-chunked"]')?.addEventListener(
		"click",
		guarded("sendTx", async () => {
			const wallet = getWallet()!
			// >5 calls triggers nulo-account.ts recursive chunking (CLAUDE.md mentions this).
			const { exec, fromAddr } = await buildTransferExec(7)
			// biome-ignore lint/suspicious/noExplicitAny: structural cast
			return wallet.sendTx(exec as any, sendOpts(fromAddr) as any)
		}),
	)
}
