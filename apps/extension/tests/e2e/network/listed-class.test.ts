/**
 * A token whose contract only the signed list names, end to end in the real PXE: the host downloads
 * the class file and verifies it, the wallet seeds the token and reads its balance with no click, and
 * a send of it confirms. Composition tests stop short of this: they cannot simulate or prove.
 */
import { inject } from "vitest"
import { TOKEN_LIST_SOURCE_KEY } from "@/e2e/chrome-storage-token-list"
import { getAccountAddress } from "../fixtures/accounts"
import { type AztecTestConfig, randomAztecAddress } from "../fixtures/aztec"
import { openScratchPage } from "../fixtures/browser"
import { openPopup, test, waitForHash } from "../fixtures/extension"
import { LISTED_TOKEN, deployListedToken, listedClassEntry } from "../fixtures/listed-token"
import { switchToLocalNetwork } from "../fixtures/networks"
import { callService } from "../fixtures/session"
import { e2eSigner, requestListRefresh, serveTokenList, signTestList, waitForStoredList } from "../fixtures/token-list"
import { waitForTokenCardAmount } from "../fixtures/tokens"
import { sendTransfer, waitForTxConfirmation } from "../fixtures/transfers"

const aztecConfig = inject("aztecTestConfig") as AztecTestConfig | undefined

test.skipIf(aztecConfig === undefined)(
	"a token of a class only the list names is seeded and shows its balance with no click, and sends",
	{ timeout: 600_000, retry: 0 },
	async ({ registeredExtensionPerTest: ctx }) => {
		const page = await openPopup(ctx)
		await waitForHash(page, "#/popup/general")
		await switchToLocalNetwork(page)
		const account = await getAccountAddress(page)
		const network = await callService<{ chainId: number }>(page, "network", "getActiveNetwork")
		const token = await deployListedToken(aztecConfig!, account, 1000n * 10n ** 18n)

		const host = await serveTokenList()
		try {
			const sha256 = host.serveArtifact(token.file)
			const { symbol, name, decimals } = LISTED_TOKEN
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

			await waitForTokenCardAmount(page, "1,000", symbol, 180_000)
			await sendTransfer(page, { fromType: "public", toType: "public", amount: "10", destination: await randomAztecAddress() })
			await waitForTxConfirmation(page, { amount: "10", fromType: "public", toType: "public" })
		} finally {
			await host.stop()
		}
	},
)
