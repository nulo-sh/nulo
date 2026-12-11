import { expect, inject } from "vitest"
import { jsonStringify } from "@aztec-labs/foundation/json-rpc"
import { clickByTestId, test } from "../fixtures/extension"
import { type AztecTestConfig, mintPrivateTokensForAccount } from "../fixtures/aztec"
import {
	assertPgOk,
	callExpectingNoPopup,
	requestPgBundle,
	setPgInputs,
	setPgTextarea,
	snapshotResultSeq,
	waitForPgResult,
} from "../fixtures/playground"
import { approveCapabilities, waitForPopup } from "../fixtures/popups"
import { runApprovedPgCall } from "../fixtures/send"
import { shotSend } from "../fixtures/shots"

const aztecConfig = inject("aztecTestConfig") as AztecTestConfig | undefined
const hasConfig = aztecConfig !== undefined

const KEYED_LINE = "Can also use the funds of contracts this app registered with their own keys."
const LINE = '[data-testid="cap-item"][data-cap-row="transaction"]:not([data-cap-granted]) [data-testid="cap-row-sub"]'

/**
 * A dApp keeps tokens in an escrow it registered with the escrow's own secret key, and the
 * person's account withdraws them with the escrow in the send's `additionalScopes`. Only a real PXE
 * shows that the wallet hands it the escrow's keys for the estimate and the proof without stubbing
 * the escrow's code: the send lands, spending the escrow's notes.
 */
test.skipIf(!hasConfig)(
	"keyed-scope — a send naming a contract its app registered with its key is estimated, proven and lands",
	{ timeout: 420_000 },
	async ({ dappConnectedExtensionWithAccountsCap: ctx }) => {
		const config = aztecConfig as AztecTestConfig
		const page = ctx.playgroundPage

		const seq = await snapshotResultSeq(page)
		const capP = waitForPopup(ctx, "capabilities", { timeout: 60_000 })
		await requestPgBundle(page, "transaction-keyed")
		const cap = await capP
		await cap.waitForSelector(LINE, { timeout: 30_000 })
		expect(await cap.$eval(LINE, (el) => el.textContent?.trim())).toBe(KEYED_LINE)
		await shotSend(cap, "capabilities-keyed-scope", "cap-approve-btn")
		await approveCapabilities(cap)
		await assertPgOk(page, await waitForPgResult(page, "requestCapabilities", seq, 30_000), "keyed-scope:grant")

		// The escrow's withdraw calls the token, whose instance the wallet then needs.
		const { createAztecNodeClient } = await import("@aztec-labs/aztec.js/node")
		const { AztecAddress } = await import("@aztec-labs/aztec.js/addresses")
		const token = await createAztecNodeClient(config.nodeUrl).getContract(AztecAddress.fromStringUnsafe(config.tokenAddress))
		if (!token) throw new Error("the node holds no instance of the fixture token")
		await setPgTextarea(page, "contractInstance", jsonStringify(token))
		const tokenRegistered = await callExpectingNoPopup(ctx, page, "registerContract", () =>
			clickByTestId(page, "pg-btn-registerContract"),
		)
		await assertPgOk(page, tokenRegistered, "keyed-scope:token")

		const registered = await callExpectingNoPopup(ctx, page, "registerContract", () =>
			clickByTestId(page, "pg-btn-registerContract-escrow"),
		)
		await assertPgOk(page, registered, "keyed-scope:escrow")
		const escrow = (registered.resultJson as { address: string }).address
		await mintPrivateTokensForAccount(config, escrow, 10n)

		await setPgInputs(page, { tokenAddress: config.tokenAddress, escrowAddress: escrow, amount: "4" })
		const sent = await runApprovedPgCall(ctx, page, {
			button: "sendTx-escrowWithdraw",
			method: "sendTx",
			label: "keyed-scope:withdraw",
			contentTimeoutMs: 120_000,
		})
		expect((sent.resultJson as { receipt?: { executionResult?: string } }).receipt?.executionResult).toBe("success")
	},
)
