/**
 * The sponsor's Fee Juice, read from the node before a send proves. Nulo's own sponsor is the frozen
 * SponsoredFPC the setup funds at genesis. The unfunded one is a second instance (salt 1) that is never
 * deployed or funded, of the same frozen class, since the playground registers it with no artifact and
 * the wallet bundles that class alone. Settings adds it by hand, the kernel names it as the fee payer,
 * and the node would refuse its send for want of a balance. An app that pays through it is read from
 * the final simulation's kernel the same way: no unit layer runs that kernel. An app that asks for a
 * priority fee through Nulo's sponsor proves the node admits a send whose cap makes room for it: no
 * installed package holds the node's admission code. Its transaction page names the sponsor as the
 * app's choice, matched against the address the wallet derives for the deployed sponsor and the call
 * the build actually recorded.
 */
import { getContractInstanceFromInstantiationParams } from "@aztec-labs/aztec.js/contracts"
import { Fr } from "@aztec-labs/aztec.js/fields"
import { FrozenSponsoredFPCArtifact } from "@nulo/aztec-runtime/frozen-samples"
import type { Page } from "puppeteer"
import { expect, inject } from "vitest"
import { SPONSORED_FPC_ADDRESS } from "@/wallet/services/fpc/sponsored-fpc-address"
import type { AztecTestConfig } from "../fixtures/aztec"
import {
	clickByTestId,
	connectPlayground,
	type ExtensionContext,
	grantCapBundle,
	openPopup,
	replaceInputValue,
	test,
	waitForHash,
} from "../fixtures/extension"
import { pinnedFeeTexts, refusePrices, seedFeeJuiceQuote } from "../fixtures/fee-quote"
import { fillSendForm, navigateByHash, navigateToSettings, setActiveSendType } from "../fixtures/helpers"
import {
	assertPgOk,
	callExpectingNoPopup,
	clickPgButton,
	setPgInput,
	setPgTextarea,
	snapshotResultSeq,
	waitForPgResult,
} from "../fixtures/playground"
import { pollUntil } from "../fixtures/poll"
import { approveExecute, rejectExecute, waitForExecuteContent, waitForPopup } from "../fixtures/popups"
import { readSealedRows } from "../fixtures/sealed-rows"
import { serializeInstance } from "../fixtures/selfpay-phase"
import { chooseRecipient, closeSendFeeSheet, openSend, openSendFeeSheet, shotSend, waitForFee } from "../fixtures/send-page"

const aztecConfig = inject("aztecTestConfig") as AztecTestConfig | undefined
const hasConfig = aztecConfig !== undefined

const UNFUNDED_NAME = "Salt one"

async function waitForVerdict(page: Page, verdict: "funded" | "short", timeout = 90_000): Promise<void> {
	try {
		await page.waitForFunction(
			(want: string) => document.querySelector('[data-testid="fee-settings-card"]')?.getAttribute("data-sponsor-funding") === want,
			{ timeout, polling: 250 },
			verdict,
		)
	} catch (e) {
		const seen = await page.evaluate(
			() => document.querySelector('[data-testid="fee-settings-card"]')?.getAttribute("data-sponsor-funding") ?? null,
		)
		throw new Error(`the fee card never read the sponsor as ${verdict}: data-sponsor-funding is ${seen}`, { cause: e })
	}
}

/** From now on, records whether the short-sponsor notice is ever drawn, so "never" is not one late look. */
async function watchShortNotice(page: Page): Promise<() => Promise<boolean>> {
	await page.evaluate(() => {
		const w = window as unknown as { sawSponsorShort?: boolean }
		const look = () => {
			if (document.querySelector('[data-testid="fee-sponsor-short"]')) w.sawSponsorShort = true
		}
		w.sawSponsorShort = false
		new MutationObserver(look).observe(document.body, { childList: true, subtree: true })
		look()
	})
	return () => page.evaluate(() => (window as unknown as { sawSponsorShort?: boolean }).sawSponsorShort === true)
}

function readSentenceLayout(page: Page) {
	return page.$eval('[data-testid="execute-op-app-fee"]', (el) => {
		const style = getComputedStyle(el)
		const own = el.getBoundingClientRect()
		const block = (el.closest('[data-testid="execute-op-fee-set-badge"]') as HTMLElement).getBoundingClientRect()
		return {
			leading: Number.parseFloat(style.lineHeight) / Number.parseFloat(style.fontSize),
			lines: Math.round(own.height / Number.parseFloat(style.lineHeight)),
			inside: own.left >= block.left && own.right <= block.right + 0.5,
			overflow: el.scrollWidth - el.clientWidth,
		}
	})
}

/** The title of the payer the Fee sheet's radios hold chosen. */
const triggerText = (page: Page) =>
	page.evaluate(
		() =>
			document
				.querySelector('[data-testid="send-fee-payers"] input:checked')
				?.closest("label")
				?.querySelector("span span")
				?.textContent?.trim() ?? "",
	)

/** The playground, connected once per browser with a bundle that may register contracts and send:
 *  a second connect finds the origin approved and opens no discovery window. */
const playgrounds = new WeakMap<ExtensionContext, Promise<Page>>()
function playgroundFor(ctx: ExtensionContext): Promise<Page> {
	const known = playgrounds.get(ctx)
	if (known) return known
	const connected = (async () => {
		const pg = await connectPlayground(ctx)
		await grantCapBundle(ctx, pg, "transaction-contracts", async (ids) => [ids[0] as string])
		return pg
	})()
	playgrounds.set(ctx, connected)
	// A failed connect is not kept: a retry that fails before the origin was approved connects afresh.
	connected.catch(() => playgrounds.delete(ctx))
	return connected
}

/** Registers the salt-1 SponsoredFPC through the playground, then adds it in Settings. Returns its row id. */
async function addUnfundedSponsor(ctx: ExtensionContext, address: string, instanceJson: string): Promise<string> {
	const pg = await playgroundFor(ctx)
	await setPgTextarea(pg, "contractInstance", instanceJson)
	const registered = await callExpectingNoPopup(ctx, pg, "registerContract", () => clickByTestId(pg, "pg-btn-registerContract"))
	await assertPgOk(pg, registered, "fee-sponsor-funding:registerContract")

	const page = await openPopup(ctx)
	await waitForHash(page, "#/popup/general")
	await navigateToSettings(page, "fpcs")
	await clickByTestId(page, "fpc-new-btn")
	await page.waitForSelector('[data-testid="fpc-address-input"]', { visible: true, timeout: 10_000 })
	await replaceInputValue(page, '[data-testid="fpc-name-input"]', UNFUNDED_NAME)
	await replaceInputValue(page, '[data-testid="fpc-address-input"]', address)
	await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-testid="new-fpc-submit"]')?.disabled, {
		timeout: 10_000,
	})
	await clickByTestId(page, "new-fpc-submit")
	const fpcId = (await pollUntil(
		async () =>
			(
				await readSealedRows<{ id?: string; address?: string }>(page, "fpcs")
			).find(({ row }) => row.address?.toLowerCase() === address.toLowerCase())?.row.id,
		(id) => typeof id === "string",
		{ label: `the FPC row at ${address}`, timeoutMs: 60_000, intervalMs: 500 },
	)) as string
	await page.close()
	return fpcId
}

test.skipIf(!hasConfig)(
	"Nulo's funded sponsor: the fee card reads it as funded and never says it can't pay",
	{ timeout: 240_000 },
	async ({ tokenReadyExtension }) => {
		const page = await openPopup(tokenReadyExtension)
		await waitForHash(page, "#/popup/general")
		await openSend(page)
		await chooseRecipient(page, tokenReadyExtension.accountAddress)
		await setActiveSendType(page, "send-from-type", "public")
		await setActiveSendType(page, "send-to-type", "public")
		await waitForFee(page, "public", "sponsored")
		expect(await triggerText(page)).toContain("Sponsored")

		const sawShort = await watchShortNotice(page)
		await fillSendForm(page, { amount: "1", destination: tokenReadyExtension.accountAddress })
		await waitForFee(page, "public", "sponsored")
		await waitForVerdict(page, "funded")
		expect(await triggerText(page)).toContain("Sponsored")
		expect(await sawShort()).toBe(false)
		await page.close()
	},
)

test.skipIf(!hasConfig)(
	"an unfunded sponsor picked by hand: read as short, disabled, and Send falls back to Nulo's sponsor",
	{ timeout: 420_000 },
	async ({ tokenReadyExtension }) => {
		const instance = await getContractInstanceFromInstantiationParams(FrozenSponsoredFPCArtifact, { salt: new Fr(1) })
		const address = instance.address.toString()
		const fpcId = await addUnfundedSponsor(tokenReadyExtension, address, serializeInstance(instance))
		const row = `[data-testid="send-fee-payer-sponsored"][data-fpc-id="${fpcId}"]`

		const page = await openPopup(tokenReadyExtension)
		await waitForHash(page, "#/popup/general")
		await openSend(page)
		await chooseRecipient(page, tokenReadyExtension.accountAddress)
		await setActiveSendType(page, "send-from-type", "public")
		await setActiveSendType(page, "send-to-type", "public")
		await waitForFee(page, "public", "sponsored")
		const nuloTrigger = await triggerText(page)

		await openSendFeeSheet(page)
		await page.waitForFunction((s: string) => document.querySelector<HTMLInputElement>(s)?.disabled === false, { timeout: 10_000 }, row)
		await page.evaluate((s: string) => document.querySelector<HTMLElement>(s)?.click(), row)
		// The card took the pick: its payer in effect, not the browser's check, names the hand-added sponsor.
		await page.waitForFunction(
			() => document.querySelector('[data-testid="send-fee-line"]')?.getAttribute("data-payer") === "unvouched",
			{
				timeout: 10_000,
				polling: 100,
			},
		)
		await closeSendFeeSheet(page)

		await fillSendForm(page, { amount: "1", destination: tokenReadyExtension.accountAddress })
		await waitForFee(page, "public", "sponsored")
		await waitForVerdict(page, "short")

		// The walk goes on as when the sponsor is missing: Nulo's own sponsor, named by the notice.
		await page.waitForFunction(
			(s: string) => document.querySelector<HTMLInputElement>(s)?.checked === false,
			{ timeout: 30_000, polling: 250 },
			row,
		)
		expect(await triggerText(page)).toBe(nuloTrigger)
		const shortCopy = "The sponsor you chose can't cover this fee right now. The default sponsor pays it instead."
		const notice = await page.$eval('[data-testid="fee-sponsor-short"]', (el) => el.textContent?.trim())
		expect(notice).toBe(shortCopy)
		// The closed sheet's card is unshown: the form says it on the fee line, in the card's words.
		const noted = await page.$eval('[data-testid="send-fee-line-note"]', (el) => el.textContent ?? "")
		expect(noted).toContain(shortCopy)
		await shotSend(page, "fee-sponsor-short", "send-fee-line")
		const region = await page.$eval('[data-testid="fee-sponsor-short"]', (el) => el.parentElement?.getAttribute("data-testid"))
		expect(region).toBe("fee-sponsor-live")
		const view = await waitForFee(page, "public", "sponsored")
		expect(view).toMatchObject({ warning: false, you: "public" })
		await page.waitForFunction(
			() => {
				const submit = document.querySelector<HTMLButtonElement>('[data-testid="send-submit"]')
				return Boolean(submit) && !submit?.disabled
			},
			{ timeout: 120_000, polling: 1_000 },
		)
		await waitForVerdict(page, "short")

		await openSendFeeSheet(page)
		const short = await page.$eval(row, (el) => ({
			disabled: (el as HTMLInputElement).disabled,
			text: el.closest("label")?.textContent ?? "",
		}))
		expect(short.disabled).toBe(true)
		expect(short.text).toContain("can't pay now")
		await page.close()
	},
)

test.skipIf(!hasConfig)(
	"an app paying through its own unfunded sponsor: the app window says so and holds Confirm",
	{ timeout: 300_000 },
	async ({ tokenReadyExtension }) => {
		const config = aztecConfig as AztecTestConfig
		const pg = await playgroundFor(tokenReadyExtension)
		await setPgInput(pg, "tokenAddress", config.tokenAddress)
		await setPgInput(pg, "recipient", config.minterAddress)
		await setPgInput(pg, "amount", "1")
		await setPgInput(pg, "sponsorSalt", "1")

		const execute = waitForPopup(tokenReadyExtension, "execute", { timeout: 60_000 })
		await clickPgButton(pg, "sendTx-appSponsored")
		const popup = await execute
		await waitForExecuteContent(popup)
		await popup.waitForSelector('[data-testid="execute-op-app-payer-short"]', { visible: true, timeout: 120_000 })
		const notice = await popup.$eval('[data-testid="execute-op-app-payer-short"]', (el) => el.textContent?.trim())
		expect(notice).toBe("This app's fee contract may not cover this fee right now.")
		expect(await popup.$('[data-testid="execute-op-fee-seal"]'), "an app's own sponsor is no contract Nulo verifies").toBeNull()
		expect(await popup.$eval('[data-testid="execute-confirm-btn"]', (el) => (el as HTMLButtonElement).disabled)).toBe(true)
		await shotSend(popup, "execute-app-payer-short", "execute-op-app-payer-short")
		await rejectExecute(popup)
	},
)

test.skipIf(!hasConfig)(
	"an app asking for a priority fee through Nulo's sponsor: the row names it, and the node admits the send",
	{ timeout: 300_000 },
	async ({ tokenReadyExtension }) => {
		const config = aztecConfig as AztecTestConfig
		const prices = await refusePrices(tokenReadyExtension)
		const pg = await playgroundFor(tokenReadyExtension)
		try {
			await setPgInput(pg, "tokenAddress", config.tokenAddress)
			await setPgInput(pg, "recipient", config.minterAddress)
			await setPgInput(pg, "amount", "1")
			await setPgInput(pg, "feePayer", SPONSORED_FPC_ADDRESS)
			await setPgInput(pg, "maxPriorityFeesPerGas", "10000000000,10000000000")
			await seedFeeJuiceQuote(tokenReadyExtension, prices)
			const seq = await snapshotResultSeq(pg)
			const execute = waitForPopup(tokenReadyExtension, "execute", { timeout: 60_000 })
			await clickPgButton(pg, "sendTx-appSponsored")
			const popup = await execute
			await waitForExecuteContent(popup)
			await popup.waitForSelector('[data-testid="execute-op-app-fee"]', { visible: true, timeout: 120_000 })
			// `innerText`: the dotted term's definition sits in the line, hidden, for its `aria-describedby`.
			const read = (testid: string) =>
				popup.$eval(`[data-testid="${testid}"]`, (el) => (el as HTMLElement).innerText.replace(/\s+/g, " ").trim())
			expect(await popup.$('[data-testid="execute-op-app-legend"]'), "the sentence names the app; no legend over it").toBeNull()
			// The line renders when the estimate lands, and adds each figure's dollars once its quote answers.
			// Read as `read` does: the hidden definition's block box breaks the line's `innerText`.
			await popup
				.waitForFunction(
					() =>
						/\(.+\); payment method set by .+\. Includes a .+ \(.+\) priority/.test(
							((document.querySelector('[data-testid="execute-op-app-fee"]') as HTMLElement | null)?.innerText ?? "").replace(
								/\s+/g,
								" ",
							),
						),
					{ timeout: 15_000, polling: 100 },
				)
				.catch(() => undefined)
			const line = await read("execute-op-app-fee")
			const sentence =
				/^About ~([\d.]+) FJ \(.+\); payment method set by (\S.*)\. Includes a ~([\d.]+) FJ \(.+\) priority fee the app asked for\.$/.exec(
					line,
				)
			expect(sentence, `the fee line reads "${line}"`).not.toBeNull()
			const [figure, app, priority] = [sentence?.[1] ?? "", sentence?.[2] ?? "", sentence?.[3] ?? ""]
			expect(Number(priority)).toBeGreaterThan(0)
			expect(Number(priority)).toBeLessThan(Number(figure))
			const lines = [...pinnedFeeTexts(figure)].flatMap((f) =>
				[...pinnedFeeTexts(priority)].map(
					(p) => `About ${f}; payment method set by ${app}. Includes a ${p} priority fee the app asked for.`,
				),
			)
			expect(lines, "the line prints both figures at the pinned quote").toContain(line)
			// The app names the sponsor by address and registers nothing; the window seals it from its pin alone.
			expect(
				await popup.$eval('[data-testid="execute-op-fee-seal"]', (el) => el.getAttribute("aria-label")),
				"Nulo's sponsor leads the row with the seal",
			).toBe("Nulo verified")
			const layout = await readSentenceLayout(popup)
			console.log(`[fee-sponsor-funding] the sentence's layout ${JSON.stringify(layout)}`)
			expect(layout.leading).toBeCloseTo(1.5, 2)
			expect(layout.lines).toBeGreaterThan(1)
			expect({ inside: layout.inside, overflow: layout.overflow }).toEqual({ inside: true, overflow: 0 })
			expect(await prices.refused.failures(), "price interception failures").toEqual([])
			await shotSend(popup, "execute-app-fee-priority", "execute-op-fee-set-badge")
			// `safeWire` leaves a dApp's name at 64 characters and an ellipsis, none of them a break.
			await popup.$eval('[data-testid="execute-op-app-name"]', (el) => {
				el.textContent = `${"W".repeat(64)}…`
			})
			const unbroken = await readSentenceLayout(popup)
			console.log(`[fee-sponsor-funding] an unbroken capped name ${JSON.stringify(unbroken)}`)
			expect({ inside: unbroken.inside, overflow: unbroken.overflow }).toEqual({ inside: true, overflow: 0 })

			await approveExecute(popup)
			// `NO_WAIT` resolves with the hash only once the node has admitted the transaction.
			const result = await waitForPgResult(pg, "sendTx", seq, 240_000)
			await assertPgOk(pg, result, "fee-sponsor-funding:priority")
			const txHash = (result.resultJson as { txHash?: unknown }).txHash
			expect(typeof txHash).toBe("string")

			// The row names the app as the window's fee line does: both read the session's dApp name.
			const expected = { method: "Sponsored", setBy: `Set by ${app}` }
			const wallet = await openPopup(tokenReadyExtension)
			await waitForHash(wallet, "#/popup/general")
			await navigateByHash(wallet, `#/popup/tx/${txHash as string}`)
			const readRow = () =>
				wallet.evaluate(() => ({
					method: document.querySelector('[data-testid="tx-detail-fee-method"]')?.textContent?.trim() ?? null,
					setBy: document.querySelector('[data-testid="tx-detail-fee-setter"]')?.textContent?.trim() ?? null,
				}))
			await wallet
				.waitForFunction(
					(want: string) => document.querySelector('[data-testid="tx-detail-fee-setter"]')?.textContent?.trim() === want,
					{ timeout: 15_000, polling: 200 },
					expected.setBy,
				)
				.catch(() => undefined)
			expect(await readRow(), "the transaction page's Fee method row").toEqual(expected)
			await wallet.close()
		} finally {
			await prices.refused.stop()
			await setPgInput(pg, "maxPriorityFeesPerGas", "")
			await setPgInput(pg, "feePayer", "")
		}
	},
)
