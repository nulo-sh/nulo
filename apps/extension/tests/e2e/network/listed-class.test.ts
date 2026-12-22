/**
 * A token whose contract only the signed list names, end to end in the real PXE: the list names the
 * class's file before the host can serve it, so the listed token shows from the list's words with its
 * failed download, and a person's add of another token of that class is kept as a pending row. Once the
 * file is served, the row's Retry downloads and verifies it in the host: the person's add finishes as
 * its token's row, the listed token is seeded with no click, both read their balances, and a send of
 * one confirms. Composition tests stop short of this: they cannot simulate or prove.
 */
import { createHash } from "node:crypto"
import { inject } from "vitest"
import { TOKEN_LIST_SOURCE_KEY } from "@/e2e/chrome-storage-token-list"
import { getAccountAddress } from "../fixtures/accounts"
import { type AztecTestConfig, randomAztecAddress } from "../fixtures/aztec"
import { openScratchPage } from "../fixtures/browser"
import { clickByTestId, openPopup, replaceInputValue, test, waitForHash } from "../fixtures/extension"
import { waitForToast } from "../fixtures/helpers"
import { LISTED_TOKEN, deployListedToken, listedClassEntry } from "../fixtures/listed-token"
import { clickNavTab, openHoldings } from "../fixtures/navigation"
import { switchToLocalNetwork } from "../fixtures/networks"
import { callService } from "../fixtures/session"
import { e2eSigner, requestListRefresh, serveTokenList, signTestList, waitForStoredList } from "../fixtures/token-list"
import { waitForTokenCardAmount } from "../fixtures/tokens"
import { sendTransfer, waitForTxConfirmation } from "../fixtures/transfers"

const aztecConfig = inject("aztecTestConfig") as AztecTestConfig | undefined
const ONE = 10n ** 18n

test.skipIf(aztecConfig === undefined)(
	"a listed class's file that fails keeps the listed token and a person's add waiting; its retry finishes both, and they send",
	{ timeout: 600_000, retry: 0 },
	async ({ registeredExtensionPerTest: ctx }) => {
		const page = await openPopup(ctx)
		await waitForHash(page, "#/popup/general")
		await switchToLocalNetwork(page)
		const account = await getAccountAddress(page)
		const network = await callService<{ chainId: number }>(page, "network", "getActiveNetwork")
		const token = await deployListedToken(aztecConfig!, account, 1000n * ONE)
		const pasted = await deployListedToken(aztecConfig!, account, 500n * ONE)
		const { symbol, name, decimals } = LISTED_TOKEN

		const host = await serveTokenList()
		try {
			const sha256 = createHash("sha256").update(token.file).digest("hex")
			const envelope = await signTestList({
				tokens: [{ chainId: network.chainId, address: token.address, classId: token.classId, symbol, name, decimals }],
				flagged: [],
				classes: [listedClassEntry(token, sha256)],
			})
			host.serve(envelope)
			const control = await openScratchPage(ctx.browser, ctx.extensionId)
			const { pinned } = await e2eSigner()
			await control.evaluate((key: string, source: unknown) => chrome.storage.session.set({ [key]: source }), TOKEN_LIST_SOURCE_KEY, {
				url: host.url,
				publicKey: pinned.publicKey,
			})
			await requestListRefresh(control)
			await waitForStoredList(control, (state) => state.envelope === envelope)
			await control.close()

			await page.waitForSelector(`[data-testid="token-seed-row"][data-symbol="${symbol}"][data-status="download-failed"]`, {
				visible: true,
				timeout: 120_000,
			})

			await openHoldings(page)
			await replaceInputValue(page, '[data-testid="holdings-search"]', pasted.address)
			await page.waitForSelector('[data-testid="holdings-add-token"]', { visible: true, timeout: 60_000 })
			await page.focus('[data-testid="holdings-add-token"]')
			await page.keyboard.press("Enter")
			await waitForToast(page, "Token added. Its contract is still downloading.", 60_000)
			await page.waitForSelector('[data-testid="parked-add-row"][data-state="failed"]', { visible: true, timeout: 120_000 })

			host.serveArtifact(token.file)
			await clickByTestId(page, "parked-add-retry")
			await waitForTokenCardAmount(page, "500", symbol, 180_000)

			await clickNavTab(page, "general")
			await waitForTokenCardAmount(page, "1,000", symbol, 180_000)
			await sendTransfer(page, { fromType: "public", toType: "public", amount: "10", destination: await randomAztecAddress() })
			await waitForTxConfirmation(page, { amount: "10", fromType: "public", toType: "public" })
		} finally {
			await host.stop()
		}
	},
)
