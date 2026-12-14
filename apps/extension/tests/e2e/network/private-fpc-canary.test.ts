/**
 * PrivateFPC execution canary — the per-Aztec-bump gate for the held PrivateFPC artifact.
 *
 * The wallet pays fees through a PrivateFPC whose address commits to the 6.0.0 bytecode, and every
 * release of `@alejoamiras/private-fee-juice` ships those bytes (`held-artifacts.test.ts` pins them).
 * The pins cannot see whether that bytecode still simulates and proves on a later PXE and bb, so this
 * file sends one transfer whose fee `PrivateFPC.pay_fee` pays from the account's Private Fee Juice,
 * with a real proof the node accepts, and reads the prover the proof ran on.
 *
 * Run it prover-ON per bump, on Chrome and on Firefox: `bun run e2e:agent
 * tests/e2e/network/private-fpc-canary.test.ts` (the aztec-update skill; a red canary on either
 * browser holds the bump).
 */
import { expect, inject } from "vitest"
import type { AztecTestConfig } from "../fixtures/aztec"
import { openPopup, test, waitForHash } from "../fixtures/extension"
import { fillSendForm, setActiveSendType, waitForToast, waitForTxConfirmation } from "../fixtures/helpers"
import { provingBackendsForThisRun, waitForAwaitingCardBackend } from "../fixtures/journal"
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

		// The fixture funded the account's Private Fee Juice through the canonical PrivateFPC, refusing
		// any other address, so the fee below is paid by the contract every wallet discovers.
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
		await page.close()
	},
)
