/**
 * PrivateFPC execution canary. The PrivateFPC's bytes stay frozen across Aztec lines
 * (`held-artifacts.test.ts`), and no pin sees whether a later PXE and bb still simulate and prove
 * them: a transfer whose fee `PrivateFPC.pay_fee` pays, proved for real, must land. A bump gate on
 * both browsers (the aztec-update skill).
 */
import { expect, inject } from "vitest"
import { PRIVATE_FPC_ADDRESS } from "@/wallet/services/fpc/private-fpc-address"
import type { AztecTestConfig } from "../fixtures/aztec"
import { openPopup, test, waitForHash } from "../fixtures/extension"
import { fillSendForm, setActiveSendType, waitForToast, waitForTxConfirmation } from "../fixtures/helpers"
import { provingBackendsForThisRun, waitForAwaitingCardBackend } from "../fixtures/journal"
import { readSealedRows } from "../fixtures/sealed-rows"
import { chooseRecipient, openSend, selectSendFeeMethod, submitSend, waitForFee, waitForSendGone } from "../fixtures/send-page"

const aztecConfig = inject("aztecTestConfig") as AztecTestConfig | undefined
const hasConfig = aztecConfig !== undefined

test("agent-runner contract: a live sandbox must be configured (no false skip)", () => {
	if (process.env.E2E_REQUIRE_SETUP === "1") {
		expect(hasConfig).toBe(true)
	}
})

test.skipIf(!hasConfig)(
	"private-fpc canary — a transfer whose fee PrivateFPC.pay_fee pays, with a real proof the node accepts",
	// retry: 0 — this is a bump gate; a retry-masked single-shot failure would defeat its purpose.
	{ timeout: 900_000, retry: 0 },
	async ({ feeJuiceImportedExtension }) => {
		// Under the proverless build nothing proves, so a green run would say nothing about the bytecode.
		expect(process.env.NULO_E2E_PROVERLESS, "the canary runs prover-ON").not.toBe("1")
		const self = feeJuiceImportedExtension.accountAddress
		const page = await openPopup(feeJuiceImportedExtension)
		await waitForHash(page, "#/popup/general")

		await openSend(page)
		await chooseRecipient(page, self)
		await setActiveSendType(page, "send-from-type", "public")
		await setActiveSendType(page, "send-to-type", "public")
		await fillSendForm(page, { amount: "1", destination: self })
		await selectSendFeeMethod(page, "private")
		await waitForFee(page, "public", "private")
		// The private payer's re-estimate does more PXE work than the form's first one.
		await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-testid="send-submit"]')?.disabled === false, {
			timeout: 180_000,
			polling: 1_000,
		})

		const view = await submitSend(page)
		expect(view.payer, "the PrivateFPC is the payer in effect").toBe("private_fpc")
		await waitForAwaitingCardBackend(page, provingBackendsForThisRun(), { timeout: 300_000 })
		await waitForToast(page, "Transaction submitted", 300_000)
		await waitForSendGone(page)
		await waitForTxConfirmation(page, { amount: "1", fromType: "public", toType: "public", timeout: 300_000 })
		// The row records the FPC the build paid through, not what the form showed.
		const sends = await readSealedRows<{ feeSpender?: string }>(page, "txs")
		expect(sends.map(({ row }) => row.feeSpender?.toLowerCase())).toEqual([PRIVATE_FPC_ADDRESS])
		await page.close()
	},
)
