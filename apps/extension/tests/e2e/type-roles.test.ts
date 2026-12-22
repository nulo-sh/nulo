/**
 * The type roles reach a real page: one probe per role computes to its record, the site reader
 * judges the element it should, the faces they ask for load, History's hero title takes
 * `title-hero` through its composed module rule, every page the smoke suite sweeps holds its roles
 * and its identifier sites, as do the native fields and each `Button` variant and size in today's
 * box, no figure on any of them loses a digit to a clip or an ellipsis, no text on them runs past its
 * box unannounced, and in Firefox's real toolbar panel the text neither clips nor moves the layout.
 */
import { typeRoleNames, typeRoles } from "@nulo/design/tokens"
import type { Page } from "puppeteer"
import { describe, expect, vi } from "vitest"
import { extensionUrl, FIREFOX_ONLY, isFirefox, stopBackground } from "./fixtures/browser"
import { evaluateInActionPopup, openActionPopup } from "./fixtures/browser/firefox-action-popup"
import {
	clickByTestId,
	type ExtensionContext,
	launchExtension,
	openOnboarding,
	openPopup,
	registerProfile,
	replaceInputValue,
	test,
	waitForHash,
} from "./fixtures/extension"
import {
	addContact,
	clickNavTab,
	closeStuckPopup,
	ensureUnlocked,
	lockWallet,
	navigateByHash,
	navigateToSettings,
	openHoldings,
	openNetworkDetail,
	passPhraseCheck,
	readRecoveryWords,
	readSessionRow,
	setDeveloperMode,
	unlockAfterBackgroundDeath,
} from "./fixtures/helpers"
import { holdNextPasskeyRequest, openPasskeyRegister, setupPasskeyVirtualAuth } from "./fixtures/passkey"
import { settleClosedPopup } from "./fixtures/popup-leave"
import { openDropdown } from "./fixtures/widgets"
import {
	checkFontFaces,
	clearTypeRoleProbes,
	coverageOf,
	atWidth,
	expectFits,
	expectFitsNarrow,
	expectInsideView,
	expectLaidOut,
	expectSitesClean,
	expectSweepClean,
	firstFamily,
	type IdentifierObservation,
	identifierSites,
	judgeTypography,
	NARROW_WIDTH,
	observeIdentifierSites,
	overflowingText,
	type PageTypography,
	panelBodies,
	PROBE_TEXT,
	placeTypeRoleProbes,
	readHexOutsideMono,
	readInsideView,
	readPageTypography,
	type SiteEntry,
	siteSuite,
	sweepTypeRoles,
	type TextFate,
	textFates,
	type TypeReading,
	waitForReadsSettled,
	withBlockedAccount,
} from "./fixtures/type-roles"
import { TEST_PASSWORD } from "./fixtures/constants"
import { callService, peekSession } from "./fixtures/session"
import { chooseRecipient, closeSendFeeSheet, openSendFeeSheet } from "./fixtures/send-page"
import { shotSend } from "./fixtures/shots"
import { skipUnlessListPrices } from "./fixtures/token-list"
import {
	type ActivityScope,
	readActivityScope,
	secondToken,
	seedJournalRecord,
	seedPublicReceipt,
	seedTokenImport,
	seedTokenRow,
	seedTransaction,
} from "./helpers/activity-seeds"
import { confirmImport, exportAccountBody, FIRST_ACCOUNT_NAME, previewImport } from "./helpers/account-io"
import { seedAuthwits } from "./helpers/authwit-seeds"
import { closeImportWith, contactsFiles, pickContactsFile, refuseTestnet } from "./helpers/contacts"
import { seedFpcs, seedProtocolFpcs } from "./helpers/fpc-seeds"
import { pressEscape } from "./helpers/pointer-probes"
import { type NetworkRow, readNetworkRows, seedStaleNetwork, takeoverScreen } from "./helpers/stale-network"

const sel = (testid: string) => `[data-testid="${testid}"]`
const PROBE = "type-role-probe-"

async function openHome(ctx: ExtensionContext): Promise<Page> {
	const page = await openPopup(ctx)
	await waitForHash(page, "#/popup/general")
	await page.waitForSelector(sel("nav-general"), { visible: true, timeout: 15_000 })
	return page
}

/** Runs `fn` with the probes over the page, and proves none outlives it. */
async function withProbes<T>(page: Page, fn: () => Promise<T>): Promise<T> {
	await placeTypeRoleProbes(page)
	try {
		return await fn()
	} finally {
		await clearTypeRoleProbes(page)
		expect(await page.evaluate((prefix: string) => document.querySelectorAll(`[data-testid^="${prefix}"]`).length, PROBE)).toBe(0)
	}
}

type Planting = { host: string; html: string; styles: Record<string, Record<string, string>>; hostStyle?: Record<string, string> }

const OVER_PAGE = { position: "fixed", top: "0", left: "0", width: "100%", font: "13px/1 var(--font-mono)", zIndex: "9999" }

/**
 * Runs `fn` with `html` planted on the page under its host, each named element styled through the
 * CSSOM (`style-src` refuses a parsed `style` attribute), and removes the host after.
 */
async function withPlanted<T>(page: Page, { host, html, styles, hostStyle = {} }: Planting, fn: () => Promise<T>): Promise<T> {
	await page.evaluate(
		(id: string, markup: string, elStyles: Planting["styles"], own: Record<string, string>) => {
			const el = document.createElement("div")
			el.setAttribute("data-testid", id)
			el.innerHTML = markup
			Object.assign(el.style, own)
			for (const [testid, style] of Object.entries(elStyles))
				Object.assign((el.querySelector(`[data-testid="${testid}"]`) as HTMLElement).style, style)
			document.body.appendChild(el)
		},
		host,
		html,
		styles,
		hostStyle,
	)
	try {
		return await fn()
	} finally {
		await page.evaluate((id: string) => document.querySelector(`[data-testid="${id}"]`)?.remove(), host)
	}
}

const describeTracking = (reading: TypeReading) => `${reading.roles.join(" ")} ${reading.letterSpacing}@${reading.fontSize}`

test("every role's probe computes to its record, and a probe pushed off it is caught", async ({ registeredExtension: ctx }) => {
	const page = await openHome(ctx)
	const { sweep, pushed } = await withProbes(page, async () => {
		const sweep = await sweepTypeRoles(page)
		// 0.2em at 11px is 2.2px against the role's 1.1px: past the 0.1px tolerance, and past no override.
		await page.evaluate(
			(probe: string) => {
				document.querySelector<HTMLElement>(probe)?.style.setProperty("letter-spacing", "0.2em")
			},
			sel(`${PROBE}label-section`),
		)
		return { sweep, pushed: judgeTypography(await readPageTypography(page, { kind: "roles" })) }
	})

	const probes = sweep.readings.filter((reading) => reading.testid?.startsWith(PROBE))
	expect(probes.map((reading) => reading.roles.join(" ")).sort()).toEqual([...typeRoleNames].sort())
	expectSweepClean(sweep)
	expect(pushed).toEqual([
		{
			testid: `${PROBE}label-section`,
			text: PROBE_TEXT,
			role: "label-section",
			property: "letter-spacing",
			expected: "0.1em",
			actual: "2.2px",
		},
	])
	const tracked = probes.filter((reading) => typeRoles[reading.roles[0] as keyof typeof typeRoles].tracking !== 0)
	console.log(`[type-roles] probe tracking: ${tracked.map(describeTracking).join(", ")}`)
	expect(ctx.pageErrors).toEqual([])
})

const FIXTURE_HTML = `
	<div data-input-size="mini">
		<input class="type--input" data-testid="tr-mini-input" value="12" />
		<input class="type--input-data" data-testid="tr-mini-data" value="0x1a" />
	</div>
	<div data-testid="tr-field"><span class="type--label-section">To</span><input class="type--input-data" value="0x1a" /></div>
	<span class="type--name" data-testid="tr-name" data-address-shows="name">Alice</span>
	<span class="type--meta" data-testid="tr-twin">0x1a</span>
	<span class="type--data-lead" data-testid="tr-twin" hidden>0x1a</span>
	<span class="type--meta" data-testid="tr-gone" hidden>0x1a</span>`

const fixtureSite = (selector: string, role: SiteEntry["role"]): SiteEntry => ({
	file: "fixture.vue",
	expression: selector,
	branch: "",
	ordinal: 0,
	role,
	selector,
	surface: "fixture",
	state: "fixture",
})

test("a site reads its value or its native field, a name shown is judged as name, a hidden match is never read, an override holds only its role in its scope", async ({
	registeredExtension: ctx,
}) => {
	const page = await openHome(ctx)
	const styles = { "tr-mini-input": { fontSize: "12px" }, "tr-mini-data": { fontSize: "12px" } }
	await withPlanted(page, { host: "tr-host", html: FIXTURE_HTML, styles }, async () => {
		const failures = judgeTypography(await readPageTypography(page, { kind: "at", selector: '[data-testid="tr-host"] input' }))
		expect(failures.map(({ testid, property }) => `${testid} ${property}`)).toEqual(["tr-mini-data font-size"])

		const sites = ["tr-field", "tr-name", "tr-twin", "tr-gone"].map((testid, i) =>
			fixtureSite(testid, (["input-data", "data-lead", "meta", "meta"] as const)[i]),
		)
		const { sites: observed } = await observeIdentifierSites(page, "fixture", "fixture", { sites })
		expect(observed.map(({ readings }) => readings.map(({ roles }) => roles.join(" ")))).toEqual([
			["input-data"],
			["name"],
			["meta"],
			[],
		])
		expect(observed.flatMap(({ failures }) => failures.map(({ property, actual }) => `${property}: ${actual}`))).toEqual([
			"selector: 1 hidden",
		])
	})
	expect(ctx.pageErrors).toEqual([])
})

const LAYOUT_HTML = `
	<div data-testid="tr-clip"><input class="type--input" data-testid="tr-clipped-input" value="1" /></div>
	<input class="type--input-data" data-testid="tr-scrolling-input" value="0x09c1c9d2ce72c53c2451f8e9add86ccb8cb284dd4dc4f0eaf301b40b38a9459b" />
	<div data-testid="tr-narrow"><span data-testid="tr-run-past">Text that runs past its box</span></div>
	<div data-testid="tr-narrow-line"><span data-testid="tr-inline-past">Text that runs past its line</span></div>
	<span class="type--meta" data-testid="tr-cell"><b>Name</b><span>A fact too long</span></span>
	<span class="type--meta" data-testid="tr-grown-cell"><span data-testid="tr-grown">A clip that grew</span></span>
	<div data-testid="tr-flex-ellipsis"><span data-testid="tr-flex-cut">A cut word</span></div>
	<div data-testid="tr-wide-clip"><span data-testid="tr-wide-fits">Fits</span></div>
	<div data-testid="tr-block-clip"><div data-testid="tr-block-cut">Text in a block too wide</div></div>
	<div data-testid="tr-ellipsis"><span data-testid="tr-ellipsized">Text an ellipsis shortens</span></div>
	<span class="type--meta" data-testid="tr-field-cell"><input class="type--input" data-testid="tr-wide-field" value="12" /></span>
	<span data-testid="tr-inline-fits">Fits</span>
	<span data-testid="tr-positioned">0x1a...2b<i data-testid="tr-positioned-icon"></i></span>
	<span data-testid="tr-hidden">Read aloud only</span>`

const LAYOUT_STYLES: Planting["styles"] = {
	"tr-clip": { width: "40px", overflow: "hidden" },
	"tr-clipped-input": { width: "200px" },
	"tr-scrolling-input": { width: "100px" },
	"tr-narrow": { width: "40px" },
	"tr-run-past": { display: "block", whiteSpace: "nowrap" },
	"tr-narrow-line": { width: "40px", whiteSpace: "nowrap" },
	"tr-cell": { display: "flex", width: "40px", whiteSpace: "nowrap" },
	"tr-grown-cell": { display: "flex", width: "40px", whiteSpace: "nowrap" },
	"tr-grown": { flexShrink: "0", overflow: "hidden", textOverflow: "ellipsis" },
	"tr-flex-ellipsis": { display: "flex", width: "40px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
	"tr-flex-cut": { flexShrink: "0" },
	"tr-wide-clip": { width: "100px", overflow: "hidden" },
	"tr-wide-fits": { display: "block", width: "200px", overflow: "hidden" },
	"tr-block-clip": { width: "40px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
	"tr-block-cut": { width: "400px" },
	"tr-ellipsis": { width: "40px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
	"tr-field-cell": { display: "block", width: "100px" },
	"tr-wide-field": { width: "120px", marginLeft: "-10px", padding: "0 20px", boxSizing: "border-box" },
	"tr-positioned": { display: "inline-flex", position: "relative" },
	"tr-positioned-icon": { position: "absolute", left: "calc(100% + 6px)", width: "12px", height: "12px" },
	"tr-hidden": { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clipPath: "inset(50%)", whiteSpace: "nowrap" },
}

test("the layout gate reports text an ancestor cuts or that runs past the box it lays out in, and nothing else", async ({
	registeredExtension: ctx,
}) => {
	const page = await openHome(ctx)
	await withPlanted(page, { host: "tr-layout", html: LAYOUT_HTML, styles: LAYOUT_STYLES }, async () => {
		const { readings } = await readPageTypography(page, { kind: "laid-out" })
		const fixture = readings.filter((reading) => reading.testid?.startsWith("tr-"))
		// The screen-reader span paints nothing, so it is not read at all.
		expect([...new Set(fixture.map(({ testid }) => testid))].sort()).toEqual([
			"tr-block-cut",
			"tr-cell",
			"tr-clipped-input",
			"tr-ellipsized",
			"tr-field-cell",
			"tr-flex-cut",
			"tr-grown",
			"tr-grown-cell",
			"tr-inline-fits",
			"tr-inline-past",
			"tr-positioned",
			"tr-run-past",
			"tr-scrolling-input",
			"tr-wide-field",
			"tr-wide-fits",
		])
		// A flex box draws no ellipsis, nor does a block for a block inside it; a clip that keeps its
		// width runs past its cell. An ellipsis on the text's own lines, a field's box and short text
		// in a wide clipping box report nothing.
		expect(overflowingText(fixture).map(({ testid }) => testid)).toEqual([
			"tr-clipped-input",
			"tr-run-past",
			"tr-inline-past",
			"tr-cell",
			"tr-grown-cell",
			"tr-flex-cut",
			"tr-block-cut",
		])
	})
	expect(ctx.pageErrors).toEqual([])
})

const FATES_HTML = `
	<div data-testid="tr-fate-split-box"><span data-testid="tr-fate-split">0x1234abcd..ef567890</span></div>
	<div data-testid="tr-fate-presplit-box"><span data-testid="tr-fate-presplit">0x1234abcd..ef567890</span></div>
	<div data-testid="tr-fate-short-box"><span data-testid="tr-fate-short">0x12..34</span></div>
	<div data-testid="tr-fate-cut">Text shown whole now</div>
	<div data-testid="tr-fate-gone">Gone</div>
	<div data-testid="tr-fate-wraps">Text that wraps onto more lines at the narrow width</div>`

/**
 * In the identifiers' own face at `line-height: 1`, as `AddressDisplay` draws them: a 20-character
 * line fits 50% of a 360 px view, not of a 240 px one.
 */
const FATES_STYLES: Planting["styles"] = {
	"tr-fate-split-box": { width: "50%" },
	"tr-fate-split": { overflowWrap: "anywhere" },
	"tr-fate-presplit-box": { width: "40px" },
	"tr-fate-presplit": { overflowWrap: "anywhere" },
	"tr-fate-short-box": { width: "50%" },
	"tr-fate-short": { overflowWrap: "anywhere" },
	"tr-fate-cut": { width: "50%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
	"tr-fate-gone": { width: "max(0px, calc(100% - 300px))", overflow: "hidden", whiteSpace: "nowrap" },
	"tr-fate-wraps": { width: "50%" },
}

test("the narrow gate reports text its own width shows whole and the narrow width hides, cuts or splits, and nothing else", async ({
	registeredExtension: ctx,
}) => {
	const page = await openHome(ctx)
	await withPlanted(page, { host: "tr-fates", html: FATES_HTML, styles: FATES_STYLES, hostStyle: OVER_PAGE }, async () => {
		await textFates(page, "record")
		let fates: TextFate[] = []
		await atWidth(page, NARROW_WIDTH, async () => {
			fates = await textFates(page, "compare")
		})
		// An identifier already split at the page's width, a short one and text that only wraps report nothing.
		expect(fates.filter(({ testid }) => testid?.startsWith("tr-fate")).map(({ fate, testid }) => `${fate} ${testid}`)).toEqual([
			"split tr-fate-split",
			"cut tr-fate-cut",
			"gone tr-fate-gone",
		])
	})
	expect(ctx.pageErrors).toEqual([])
})

/**
 * Two page scrollers, as every page has one: `overflow-y: auto` makes `overflow-x` compute to `auto`,
 * yet neither is meant to scroll sideways. A holds what the narrow width pushes past it; B holds what
 * stays inside: a box 0.4 px past its edge, inside the half pixel the view allows, text under a
 * box-less scroller, text below the fold.
 */
const SIDEWAYS_HTML = `
	<div data-testid="tr-side-a">
		<div data-testid="tr-side-wide"></div>
		<div data-testid="tr-side-pushed">Pushed</div>
	</div>
	<div data-testid="tr-side-b">
		<div data-testid="tr-side-fits"></div>
		<div data-testid="tr-side-contents"><span data-testid="tr-side-held">Held</span></div>
		<div data-testid="tr-side-below">Below the fold</div>
	</div>`

const SIDEWAYS_STYLES: Planting["styles"] = {
	"tr-side-a": { overflowY: "auto", height: "120px" },
	"tr-side-wide": { minWidth: "300px", height: "20px" },
	"tr-side-pushed": { width: "60px", height: "20px", marginLeft: "250px" },
	"tr-side-b": { overflowY: "auto", height: "120px" },
	"tr-side-fits": { width: "calc(100% + 0.4px)", height: "20px" },
	"tr-side-contents": { display: "contents", overflow: "auto" },
	"tr-side-held": { display: "block", height: "20px" },
	"tr-side-below": { marginTop: "400px", height: "20px" },
}

test("the narrow gate fails what a page scroller pushes sideways past the view, and nothing it holds inside", async ({
	registeredExtension: ctx,
}) => {
	const page = await openHome(ctx)
	const planted = async () => {
		const { past, sideways } = await readInsideView(page)
		const ours = ({ testid }: { testid: string | null }) => testid?.startsWith("tr-side") === true
		return { past: past.filter(ours).map(({ testid }) => testid), sideways: sideways.filter(ours).map(({ testid }) => testid) }
	}
	await withPlanted(page, { host: "tr-side", html: SIDEWAYS_HTML, styles: SIDEWAYS_STYLES, hostStyle: OVER_PAGE }, async () => {
		expect(await planted()).toEqual({ past: [], sideways: [] })
		await textFates(page, "record")
		let fates: TextFate[] = []
		let narrow = {}
		await atWidth(page, NARROW_WIDTH, async () => {
			fates = await textFates(page, "compare")
			narrow = await planted()
		})
		expect(fates.filter(({ testid }) => testid?.startsWith("tr-side")).map(({ fate, testid }) => `${fate} ${testid}`)).toEqual([
			"gone tr-side-pushed",
		])
		expect(narrow).toEqual({ past: ["tr-side-wide", "tr-side-pushed"], sideways: ["tr-side-a"] })

		// Narrower than the view, A keeps every box inside it, so only its sideways scroll fails the page.
		await page.evaluate(() => {
			;(document.querySelector('[data-testid="tr-side-a"]') as HTMLElement).style.width = "200px"
		})
		expect(await planted()).toEqual({ past: [], sideways: ["tr-side-a"] })
		await expect(expectInsideView(page, "planted")).rejects.toThrow(/boxes that scroll sideways/)
	})
	expect(ctx.pageErrors).toEqual([])
})

test("the three bundled faces the roles name load, and none fails", async ({ registeredExtension: ctx }) => {
	const page = await openHome(ctx)
	const fonts = await withProbes(page, () => checkFontFaces(page))

	console.log(`[type-roles] faces: ${fonts.faces.map(({ face, statuses }) => `${face} [${statuses.join(", ")}]`).join("; ")}`)
	expect(fonts.faces.map(({ face }) => face)).toEqual(["Space Grotesk", "InterVariable", "JetBrains Mono"])
	expect(fonts.failures).toEqual([])
	expect(ctx.pageErrors).toEqual([])
})

test("History's hero title takes title-hero through its composed module rule", async ({ registeredExtension: ctx }) => {
	const page = await openHome(ctx)
	await clickNavTab(page, "activity")
	await waitForHash(page, "#/popup/activity")
	await page.waitForSelector(sel("page-hero-title"), { visible: true, timeout: 15_000 })
	const sweep = await sweepTypeRoles(page)

	const hero = sweep.readings.filter((reading) => reading.testid === "page-hero-title")
	expect(hero).toHaveLength(1)
	const [title] = hero
	console.log(
		`[type-roles] History hero: ${title.fontFamily} ${title.fontSize} ${title.fontWeight} ${title.letterSpacing} ${title.textTransform}`,
	)
	expect(title.roles).toEqual(["title-hero"])
	expect(firstFamily(title.fontFamily)).toBe("Space Grotesk")
	expect(title).toMatchObject({ fontSize: "48px", fontWeight: "700", textTransform: "uppercase", fontVariantNumeric: "normal" })
	expect(Math.abs(Number.parseFloat(title.letterSpacing) + 1.92)).toBeLessThanOrEqual(0.1)
	expectSweepClean(sweep)
	expect(ctx.pageErrors).toEqual([])
})

test("withBlockedAccount raises the verification barrier and hands back an unlocked Home", async ({ registeredExtensionPerTest: ctx }) => {
	const page = await openHome(ctx)
	const before = await readSessionRow(page)
	const shown = await withBlockedAccount(page, () =>
		page.evaluate((barrier: string) => document.querySelector(barrier) !== null, sel("account-integrity-blocked")),
	)

	expect(shown).toBe(true)
	expect(await page.evaluate((barrier: string) => document.querySelector(barrier) === null, sel("account-integrity-blocked"))).toBe(true)
	expect(await page.evaluate(() => window.location.hash)).toBe("#/popup/general")
	expect((await readSessionRow(page))?.profile).toBe(before?.profile)
	const rows = await page.evaluate(async () =>
		Object.keys(await chrome.storage.local.get(null)).filter((key) => key.startsWith("nulo:core:account-integrity-blocked")),
	)
	expect(rows).toEqual([])
	expect(ctx.pageErrors).toEqual([])
})

const VISIBLE = { visible: true, timeout: 15_000 } as const
/** Every seeded hash and field is wire-shaped: 0x and 64 hex under the field modulus. */
const TX_HASH = `0x1e${"5e".repeat(31)}`
/** About 123 trillion of the scope's token: at $1, a figure Home's fit draws only below full size. */
const longBalance = (decimals: number) => `123456789012345${"678901234567890123456789".slice(0, decimals)}`
/** $99,999,999,999,999.99 at $1 per token: this fixture's measured two-line boundary. */
const edgeBalance = (decimals: number) => `${"9".repeat(16)}${"0".repeat(decimals - 2)}`
/** Wire-shaped: 0x and 64 hex, the x coordinate of a Grumpkin point. */
const RECIPIENT = "0x09c1c9d2ce72c53c2451f8e9add86ccb8cb284dd4dc4f0eaf301b40b38a9459b"
const BLOCK = { number: 42, hash: `0x0b${"4e".repeat(31)}` }
const CHUNK_NONCE = `0x0c${"5a".repeat(31)}`
/** The fee lookup parses a receipt's tx hash before it reaches the node. */
const RECEIPT_TX_HASH = `0x${"1d".repeat(32)}`
/** On the curve, as a contract's address is. */
const IMPORT_CONTRACT = `0x0a${"6b".repeat(31)}`
/** 16 hex, as the journal mints its ids. */
const JOURNAL_ID = "a1b2c3d4e5f60718"
/** A send the node took, to an address no contact or account holds. */
const RECENT_SEND_ID = "5e0d5e0d5e0d5e0d"
const IMPORT_ID = "0f1e2d3c4b5a6978"
/** One unbreakable word as long as a contract's symbol may be. */
const LONG_SYMBOL = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"
const LONG_IMPORT_CONTRACT = `0x0a${"7c".repeat(31)}`
const LONG_IMPORT_ID = "0f1e2d3c4b5a6979"
const PARKED_CONTRACT = `0x0a${"8d".repeat(31)}`
const PARKED_CLASS = `0x0b${"9e".repeat(31)}`
const PARKED_ID = "0f1e2d3c4b5a697a"
const PARKED_STATE = "a token add waiting on its contract file"

type SiteState = readonly [surface: string, state: string]

const SEEDED_TX = "the seedTransaction row"
const WITH_EXPLORER = "on the testnet chain with an explorer"
const WITHOUT_EXPLORER = "without an explorer"
const RECEIPT = "a seedReceipt note"
const PUBLIC_RECEIPT = "a public seedReceipt note with a block number"
const JOURNAL = "a journal operation with a recipient"
const DEBUG_PANEL = "Developer mode on, the debug toggle clicked"
const AUTHWITS = "popup-settings-developer-account-state-authwits"
const AUTHWITS_ROUTE = "#/popup/settings/developer/account-state/authwits"

/** Every state this file observed whose sites passed; the coverage test reads it last. */
const observed: IdentifierObservation[] = []

/**
 * A person reads these to the digit, so none may lose one: not to its own clip or ellipsis, nor to
 * an ancestor's. An unpriced token row shows its contract-supplied name in the fiat line's place,
 * clipped on purpose.
 */
const FIGURE_ROLES = new Set(["amount-hero", "amount-total", "amount-row", "amount-detail", "fiat"])

const cutFigures = (readings: readonly TypeReading[]) =>
	readings
		.filter(
			(reading) =>
				reading.visible &&
				reading.roles.some((role) => FIGURE_ROLES.has(role)) &&
				reading.testid !== "token-name" &&
				(reading.clippedBy !== null ||
					reading.ellipsizedBy !== null ||
					(reading.overflowX !== "visible" && reading.scrollWidth > reading.clientWidth)),
		)
		.map(({ testid, text, scrollWidth, clientWidth, clippedBy, ellipsizedBy }) => ({
			testid,
			text,
			scrollWidth,
			clientWidth,
			clippedBy,
			ellipsizedBy,
		}))

/**
 * The faces and roles of the page as it stands, its layout at its own width and at the narrowest,
 * then the identifier sites and hex text of each state it renders, or the hex text alone when it
 * names no state.
 */
async function expectPageClean(page: Page, label: string, states: readonly SiteState[] = [], { narrow = true } = {}): Promise<void> {
	const sweep = await sweepTypeRoles(page)
	expectSweepClean(sweep, label)
	expect(cutFigures(sweep.readings), `${label}: figures cut`).toEqual([])
	await expectLaidOut(page, label)
	if (narrow) await expectFitsNarrow(page, label)
	for (const [surface, state] of states) {
		const observation = await observeIdentifierSites(page, surface, state)
		expectSitesClean(observation)
		observed.push(observation)
	}
	if (states.length === 0) expect(await readHexOutsideMono(page), `${label}: hex outside a mono role`).toEqual([])
}

type TokenRowFigure = { text: string; lines: number; mark: { width: number; gap: number } }

async function readTokenFiat(page: Page, symbol: string): Promise<TokenRowFigure> {
	return page.$$eval(
		sel("tokens-card"),
		(rows, wanted: string) => {
			const row = rows.find((r) => r.querySelector('[data-testid="token-symbol"]')?.getAttribute("data-symbol") === wanted)
			const fiat = row?.querySelector('[data-testid="token-fiat"]')
			const mark = row?.querySelector('[data-testid="token-mark"]')?.getBoundingClientRect()
			const text = row?.querySelector('[data-testid="token-symbol"]')?.getBoundingClientRect()
			if (!fiat || !mark || !text) throw new Error(`no priced ${wanted} row with its mark`)
			const range = document.createRange()
			range.selectNodeContents(fiat)
			const tops = [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))
			const r1 = (n: number) => Math.round(n * 10) / 10
			return {
				text: fiat.textContent?.trim() ?? "",
				lines: new Set(tops).size,
				mark: { width: r1(mark.width), gap: r1(text.left - mark.right) },
			}
		},
		symbol,
	)
}

type HoldingsHeader = { align: string; metaLines: number; metaInsideTotal: boolean; metaRightGap: number }

/** Bottom alignment passes every box check too, so the line's computed alignment is read as well. */
const readHoldingsHeader = (page: Page): Promise<HoldingsHeader> =>
	page.evaluate(() => {
		const summary = document.querySelector('[data-testid="holdings-summary"]')
		const total = document.querySelector('[data-testid="holdings-total"]')?.getBoundingClientRect()
		const meta = document.querySelector('[data-testid="holdings-meta"]')
		if (!summary || !total || !meta) throw new Error("no Holdings header")
		const range = document.createRange()
		range.selectNodeContents(meta)
		const tops = [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))
		const box = meta.getBoundingClientRect()
		return {
			align: getComputedStyle(summary).alignItems,
			metaLines: new Set(tops).size,
			metaInsideTotal: box.top >= total.top - 0.5 && box.bottom <= total.bottom + 0.5,
			metaRightGap: summary.getBoundingClientRect().right - box.right,
		}
	})

/** The seeded total is long enough to be drawn below full size, so the count sits beside a fitted figure. */
async function expectHoldingsHeaderOneRow(page: Page): Promise<void> {
	await page.waitForFunction(
		(meta: string, figure: string) =>
			/^\d+ tokens?$/.test(document.querySelector(meta)?.textContent?.trim() ?? "") &&
			Number.parseFloat(document.querySelector<HTMLElement>(figure)?.style.getPropertyValue("--hero-scale") ?? "1") < 1,
		{ timeout: 30_000, polling: 100 },
		sel("holdings-meta"),
		`${sel("holdings-total")} span[style]`,
	)
	const oneRow = { align: "baseline", metaLines: 1, metaInsideTotal: true }
	const full = await readHoldingsHeader(page)
	expect(full, "Holdings' header at the popup's width").toMatchObject(oneRow)
	expect(full.metaRightGap).toBeCloseTo(0, 0)
	await atWidth(page, NARROW_WIDTH, async () => {
		const narrow = await readHoldingsHeader(page)
		expect(narrow, `Holdings' header at ${NARROW_WIDTH} px`).toMatchObject(oneRow)
		expect(narrow.metaRightGap).toBeCloseTo(0, 0)
	})
}

/** Holdings' offer to add a pasted address no row holds: the address in `meta`, inside the button's box. */
async function expectAddTokenOffer(page: Page): Promise<void> {
	await replaceInputValue(page, sel("holdings-search"), RECIPIENT)
	await page.waitForSelector(sel("holdings-add-token-address"), VISIBLE)
	await expectPageClean(page, "Holdings add-token", [["popup-holdings", "a pasted address no listed token matches"]])
	// The label's text, not its box: under `nowrap` text can run past a box that fits, and the button clips it.
	const fit = await page.$eval(sel("holdings-add-token-address"), (address) => {
		const button = address.closest("button") as HTMLElement
		const pad = getComputedStyle(button)
		const outer = button.getBoundingClientRect()
		const start = outer.left + button.clientLeft + Number.parseFloat(pad.paddingLeft)
		const end = outer.left + button.clientLeft + button.clientWidth - Number.parseFloat(pad.paddingRight)
		const range = document.createRange()
		range.selectNodeContents(address.parentElement as HTMLElement)
		const text = range.getBoundingClientRect()
		return { width: text.width, room: end - start, inset: Math.min(text.left - start, end - text.right) }
	})
	console.log(`[type-roles] holdings add-token label ${fit.width}px in ${fit.room}px, inset ${fit.inset}px`)
	expect(fit.inset).toBeGreaterThanOrEqual(0)
}

async function expectRoleAt(page: Page, testid: string, role: string, native = false): Promise<void> {
	const typography = await readPageTypography(page, { kind: "at", selector: sel(testid), native })
	expect(
		typography.readings.map(({ roles }) => roles),
		testid,
	).toEqual([[role]])
	expect(judgeTypography(typography), testid).toEqual([])
}

type ButtonCase = { role: "button" | "button-md" | null; vertical: number; horizontal: number }

/**
 * One button per `Button` variant and size a smoke page renders: its role, or none, and today's
 * padding. A CTA's padding is its compound rule's at every size but compact; the others' is their
 * size's.
 */
const BUTTONS = {
	"auth-submit": { role: "button", vertical: 20, horizontal: 0 }, // cta, medium
	"reset-submit-btn": { role: "button", vertical: 20, horizontal: 0 }, // cta_destructive, medium
	"onboarding-submit-create": { role: "button", vertical: 20, horizontal: 0 }, // cta, large
	"passkey-ceremony-cancel": { role: "button", vertical: 14, horizontal: 0 }, // cta_outline, compact
	"contacts-new-btn": { role: "button-md", vertical: 0, horizontal: 16 }, // primary, large
	"new-contact-submit": { role: "button-md", vertical: 0, horizontal: 14 }, // primary, medium
	"accounts-import-btn": { role: "button-md", vertical: 0, horizontal: 16 }, // primary_outline, large
	"receive-close": { role: "button-md", vertical: 0, horizontal: 14 }, // primary_outline, medium
	"tokens-menu-trigger": { role: null, vertical: 0, horizontal: 8 }, // secondary, micro
} as const satisfies Record<string, ButtonCase>

type ButtonTestid = keyof typeof BUTTONS

async function expectButtons(page: Page, ...testids: ButtonTestid[]): Promise<void> {
	for (const testid of testids) {
		const { role, vertical, horizontal } = BUTTONS[testid]
		const typography = await readPageTypography(page, { kind: "at", selector: sel(testid) })
		expect(
			typography.readings.map(({ roles }) => roles),
			`${testid} roles`,
		).toEqual([role === null ? [] : [role]])
		if (role !== null) expect(judgeTypography(typography), `${testid} values`).toEqual([])
		const padding = await page.$eval(sel(testid), (el) => {
			const style = getComputedStyle(el)
			return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]
		})
		expect(padding, `${testid} padding`).toEqual([vertical, horizontal, vertical, horizontal].map((n) => `${n}px`))
	}
}

/**
 * Seeds a token row with its long private balance, a second at the two-line edge, their quotes, a
 * transfer to an outside address in a block, a public receipt, a send's failed record and an
 * authwit of every kind but the encoded call, then restarts the background: the balance service
 * reads its token map only as it starts. The caller holds the Testnet RPC refused, or a balance
 * refresh writes the real zero over the seed.
 */
async function openSeededHome(ctx: ExtensionContext): Promise<{ page: Page; scope: ActivityScope; receipt: string }> {
	const seeder = await openHome(ctx)
	await seeder
		.waitForFunction(() => document.querySelector('[data-testid="tokens-list"]')?.getAttribute("data-settled") === "true", {
			timeout: 30_000,
		})
		.catch(() => undefined)
	const scope = await readActivityScope(seeder, { priced: true })
	const priceId = scope.token.priceId
	if (priceId === undefined) throw new Error("the held list prices no token on this chain")
	const second = secondToken(scope)
	if (second.priceId === undefined) throw new Error("the second listed token has no price id")
	await seedTokenRow(seeder, scope, 1)
	await seedTokenRow(seeder, scope, 2, { token: second })
	await seedTransaction(seeder, scope, { hash: TX_HASH, amount: "1500000", to: RECIPIENT, block: BLOCK, chunkNonce: CHUNK_NONCE })
	const receipt = await seedPublicReceipt(seeder, scope, { tokenId: 1, amount: "2500000", txHash: RECEIPT_TX_HASH })
	await seedJournalRecord(seeder, scope, {
		id: JOURNAL_ID,
		tokenId: 1,
		amount: "700000",
		progress: { stage: "failed", from: "simulating" },
		errorKind: "transfer",
	})
	await seedAuthwits(seeder, scope, ["call", "intent", "message_hash"])
	await seeder.evaluate((items: Record<string, string>) => chrome.storage.local.set(items), {
		"nulo:core:token-balances@1": JSON.stringify({
			id: 1,
			token: 1,
			account: scope.account,
			profileId: scope.profileId,
			chainId: scope.chainId,
			contract: scope.token.contract,
			publicBalance: "0",
			privateBalance: longBalance(scope.token.decimals),
			updatedAt: Date.now(),
		}),
		"nulo:core:token-balances@2": JSON.stringify({
			id: 2,
			token: 2,
			account: scope.account,
			profileId: scope.profileId,
			chainId: scope.chainId,
			contract: second.contract,
			publicBalance: "0",
			privateBalance: edgeBalance(second.decimals),
			updatedAt: Date.now(),
		}),
		"nulo:core:token-prices": JSON.stringify({
			[priceId]: { coingeckoId: priceId, usd: 1, fetchedAt: Date.now(), providerUpdatedAt: null },
			[second.priceId]: { coingeckoId: second.priceId, usd: 1, fetchedAt: Date.now(), providerUpdatedAt: null },
		}),
	})
	// Firefox keeps its event page alive while an extension page is open.
	for (const open of await ctx.browser.pages()) {
		if (open.url().startsWith(extensionUrl(ctx.extensionId, "/"))) await open.close()
	}
	await stopBackground(ctx)
	const page = await openPopup(ctx)
	await unlockAfterBackgroundDeath(page)
	await page.waitForSelector(sel("balance-amount"), VISIBLE)
	return { page, scope, receipt }
}

/** Resolves once the visible figure under `balance-amount` is drawn below full size. */
const waitForFittedHero = (page: Page) =>
	page.waitForFunction(
		(amount: string) =>
			[...(document.querySelector(amount)?.querySelectorAll<HTMLElement>("*") ?? [])].some((el) => {
				const scale = Number.parseFloat(el.style.getPropertyValue("--hero-scale"))
				return scale > 0 && scale < 1
			}),
		{ timeout: 30_000, polling: 200 },
		sel("balance-amount"),
	)

type FittedHero = {
	family: string
	weight: string
	fontSize: number
	letterSpacing: number
	scale: number
	symbolLetterSpacing: number | null
	overflow: number
}

/**
 * The visible figure, not its container or the hidden ruler: the em tracking must compute at the
 * fitted size. Only a token's page draws the symbol, which must inherit the figure's px tracking, not
 * recompute it at its half size; that page refreshes on entry and the seed does not survive, so its
 * figure may stand at full size.
 */
async function expectHero(page: Page, onTokenPage: boolean): Promise<void> {
	const hero = await page.$eval(sel("balance-amount"), (amount): FittedHero | null => {
		const fit = [...amount.children].find(
			(el): el is HTMLElement => el instanceof HTMLElement && el.style.getPropertyValue("--hero-scale") !== "",
		)
		if (!fit) return null
		const style = getComputedStyle(fit)
		const symbol = fit.querySelector("span")
		return {
			family: style.fontFamily,
			weight: style.fontWeight,
			fontSize: Number.parseFloat(style.fontSize),
			letterSpacing: Number.parseFloat(style.letterSpacing),
			scale: Number.parseFloat(fit.style.getPropertyValue("--hero-scale")),
			symbolLetterSpacing: symbol ? Number.parseFloat(getComputedStyle(symbol).letterSpacing) : null,
			overflow: amount.scrollWidth - amount.clientWidth,
		}
	})
	console.log(`[type-roles] fitted hero: ${JSON.stringify(hero)}`)
	expect(hero).not.toBeNull()
	const fitted = hero as FittedHero
	expect(fitted.scale).toBeGreaterThan(0)
	if (onTokenPage) expect(fitted.scale).toBeLessThanOrEqual(1)
	else expect(fitted.scale).toBeLessThan(1)
	expect(firstFamily(fitted.family)).toBe("Space Grotesk")
	expect(fitted.weight).toBe("700")
	expect(Math.abs(fitted.letterSpacing / fitted.fontSize + 0.04)).toBeLessThanOrEqual(0.002)
	if (onTokenPage) expect(fitted.symbolLetterSpacing).toBeCloseTo(fitted.letterSpacing, 2)
	else expect(fitted.symbolLetterSpacing).toBeNull()
	expect(fitted.overflow).toBeLessThanOrEqual(0)
}

async function openAndSweep(page: Page, opener: string, ready: string, label: string, states: readonly SiteState[] = []): Promise<void> {
	await clickByTestId(page, opener)
	await page.waitForSelector(sel(ready), VISIBLE)
	await expectPageClean(page, label, states)
}

async function goAndSweep(page: Page, hash: string, ready: string, label: string, states: readonly SiteState[] = []): Promise<void> {
	await navigateByHash(page, hash, 10_000)
	await page.waitForSelector(sel(ready), VISIBLE)
	// A page can render its controls while its list still fetches; a sweep reads the page at rest.
	await waitForReadsSettled(page, label)
	await expectPageClean(page, label, states)
}

/** Closes the popup holding `inner` the way a person does, by Escape. */
async function closeByEscape(page: Page, inner: string): Promise<void> {
	expect(await pressEscape(page), `Escape over ${inner}`).toBe(true)
	await settleClosedPopup(page, inner)
}

/** Which forms the file's `AddressDisplay` readings took: the judge treats `name` and `address` apart. */
const addressForms = (): string[] =>
	[
		...new Set(
			observed.flatMap(({ sites }) => sites.flatMap(({ readings }) => readings.flatMap(({ addressShows }) => addressShows ?? []))),
		),
	].sort()

/** The seeded receipt's detail and the seeded send's record, with the explorer on or set to None. */
async function expectReceiptAndJournal(page: Page, receipt: string, explorer: boolean): Promise<void> {
	const tail = explorer ? WITH_EXPLORER : WITHOUT_EXPLORER
	// States no explorer branch decides, read once, on the visit with the explorer on.
	const once: SiteState[] = [
		["popup-received-id", RECEIPT],
		["popup-received-id", `${RECEIPT} from an address`],
	]
	await goAndSweep(page, `#/popup/received/${receipt}`, explorer ? "tx-explorer-link" : "tx-hash-copy", `received detail ${tail}`, [
		...(explorer ? once : []),
		["popup-received-id", `${RECEIPT} ${tail}`],
		["popup-received-id", `${PUBLIC_RECEIPT} ${tail}`],
	])
	const recipient = explorer ? "journal-detail-recipient-link" : "journal-detail-recipient"
	await goAndSweep(page, `#/popup/journal/${JOURNAL_ID}`, recipient, `journal detail ${tail}`, [
		["popup-journal-id", `${JOURNAL} ${tail}`],
	])
}

/** The token page's metadata popup, from its menu. */
async function expectTokenMetadata(page: Page): Promise<void> {
	await clickByTestId(page, "token-menu-trigger")
	await page.waitForSelector(sel("token-menu-metadata"), VISIBLE)
	await openAndSweep(page, "token-menu-metadata", "token-metadata-id", "token metadata", [["popup:token_metadata", ""]])
	await closeByEscape(page, "token-metadata-id")
}

/** Home again with a token import in flight, written after the worker's last start, then New token from
 *  its menu, then a second import named with a 32-character symbol. */
async function expectImportAndNewToken(page: Page, scope: ActivityScope): Promise<void> {
	await seedTokenImport(page, scope, { id: IMPORT_ID, contract: IMPORT_CONTRACT })
	await goAndSweep(page, "#/popup/general", "token-import-spinner", "Home, an import in flight", [
		["popup-general", "a token import in flight whose token has no name"],
	])
	await clickByTestId(page, "tokens-menu-trigger")
	await page.waitForSelector(sel("tokens-menu-import"), VISIBLE)
	await openAndSweep(page, "tokens-menu-import", "token-address-input", "New token", [["popup:new_token", ""]])
	await closeByEscape(page, "token-address-input")
	await expectLongImportTitleCut(page, scope)
}

/** A token add waiting on a contract file no list names, on Home and in Settings → Tokens, whose
 *  REMOVE then takes it back so no later sweep reads it. */
async function expectParkedAdd(page: Page, scope: ActivityScope): Promise<void> {
	await seedTokenImport(page, scope, { id: PARKED_ID, contract: PARKED_CONTRACT, classId: PARKED_CLASS })
	// Home reads the journal as it mounts; a seeded row raises no event.
	await navigateByHash(page, "#/popup/activity", 10_000)
	await goAndSweep(page, "#/popup/general", "parked-add-row", "Home, a token add waiting on its contract", [
		["popup-general", PARKED_STATE],
	])
	await goAndSweep(page, "#/popup/settings/tokens", "parked-add-setting", "Manage Tokens, a token add waiting on its contract", [
		["popup-settings-tokens", PARKED_STATE],
	])
	await clickByTestId(page, "parked-add-dismiss")
	await page.waitForFunction((s: string) => !document.querySelector(s), { timeout: 10_000, polling: 100 }, sel("parked-add-setting"))
}

type ImportTitleBox = {
	title: string
	boxes: boolean
	paintedRight: number
	spinnerLeft: number
	rowRight: number
	ellipsis: boolean
	cut: boolean
}

/** Each import row's title against its spinner and its row. The title's box ends at the spinner whether
 *  or not its text runs on under it, so the painted edge is the text's range, clipped by the box only
 *  when the title clips. */
async function readImportTitles(page: Page): Promise<ImportTitleBox[]> {
	return page.evaluate(() => {
		const at = (n: number) => Math.round(n * 100) / 100
		const shown = (r: DOMRect | undefined) => r !== undefined && r.width > 0 && r.height > 0
		const read = (row: Element, title: HTMLElement): ImportTitleBox => {
			const spinner = row.querySelector('[data-testid="token-import-spinner"]')?.getBoundingClientRect()
			const box = title.getBoundingClientRect()
			const style = getComputedStyle(title)
			const range = document.createRange()
			range.selectNodeContents(title)
			const textRight = range.getBoundingClientRect().right
			const clips = style.overflowX !== "visible"
			return {
				title: (title.textContent ?? "").trim(),
				boxes: shown(box) && shown(spinner),
				paintedRight: at(clips ? Math.min(textRight, box.right) : textRight),
				spinnerLeft: at(spinner?.left ?? Number.NaN),
				rowRight: at(row.getBoundingClientRect().right),
				ellipsis: clips && style.textOverflow === "ellipsis",
				cut: title.scrollWidth > title.clientWidth,
			}
		}
		return [...document.querySelectorAll('[data-testid="token-import-row"]')].flatMap((row) => {
			const title = row.querySelector<HTMLElement>('[data-testid="token-import-title"]')
			return title ? [read(row, title)] : []
		})
	})
}

/** A 32-character symbol ends in an ellipsis where its import row's spinner starts, at the popup's
 *  width and the narrowest, while the address of the import with no name yet stays whole. Seeded after
 *  the sweep above, whose site holds every import title to the address's role. */
async function expectLongImportTitleCut(page: Page, scope: ActivityScope): Promise<void> {
	await seedTokenImport(page, scope, { id: LONG_IMPORT_ID, contract: LONG_IMPORT_CONTRACT, title: LONG_SYMBOL })
	// Home reads the journal as it mounts; a seeded row raises no event.
	await navigateByHash(page, "#/popup/activity", 10_000)
	await page.waitForFunction((s: string) => !document.querySelector(s), { timeout: 10_000, polling: 100 }, sel("tokens-list"))
	await navigateByHash(page, "#/popup/general", 10_000)
	await page.waitForFunction(
		(s: string) => document.querySelectorAll(s).length === 2,
		{ timeout: 15_000, polling: 100 },
		`${sel("token-import-row")} ${sel("token-import-spinner")}`,
	)
	const check = async (width: string) => {
		const rows = await readImportTitles(page)
		const long = rows.find((r) => r.title === LONG_SYMBOL)
		const unnamed = rows.find((r) => r.title !== LONG_SYMBOL)
		expect([long?.boxes, unnamed?.boxes], `the import rows' boxes at ${width}`).toEqual([true, true])
		if (!long || !unnamed) return
		expect(long.paintedRight, `the long title's painted edge against its spinner at ${width}`).toBeLessThanOrEqual(long.spinnerLeft)
		expect(long.paintedRight, `the long title's painted edge against its row at ${width}`).toBeLessThanOrEqual(long.rowRight)
		expect([long.ellipsis, long.cut], `the long title's ellipsis at ${width}`).toEqual([true, true])
		expect([unnamed.cut, unnamed.paintedRight <= unnamed.spinnerLeft], `the unnamed import's address at ${width}`).toEqual([
			false,
			true,
		])
	}
	await check("the popup's width")
	await atWidth(page, NARROW_WIDTH, () => check(`${NARROW_WIDTH} px`))
}

/**
 * With the explorer set to None, every value that was a link renders bare. Activity's row hash keeps
 * one testid on both branches, so its explorer action's absence proves which one was read.
 */
async function expectWithoutExplorer(page: Page, receipt: string): Promise<void> {
	await navigateByHash(page, "#/popup/general", 10_000)
	await navigateToSettings(page, "privacy")
	await clickByTestId(page, "explorer-trigger")
	await clickByTestId(page, "explorer-none-btn")
	await goAndSweep(page, `#/popup/tx/${TX_HASH}`, "tx-hash", `tx detail ${WITHOUT_EXPLORER}`, [
		["popup-tx-id", `${SEEDED_TX} ${WITHOUT_EXPLORER}`],
		["popup-tx-id", `${SEEDED_TX} with a block ${WITHOUT_EXPLORER}`],
	])
	expect(await page.$(sel("tx-hash-link"))).toBeNull()
	await goAndSweep(page, "#/popup/activity", "activity-row-hash", `Activity ${WITHOUT_EXPLORER}`, [
		["popup-activity", `${SEEDED_TX} ${WITHOUT_EXPLORER}`],
	])
	expect(await page.$(sel("activity-row-explorer"))).toBeNull()
	await expectReceiptAndJournal(page, receipt, false)
}

/** Developer mode's debug panel on the tx page, opened: the hash and the call's chunk nonce. */
async function expectTxDebugPanel(page: Page): Promise<void> {
	await setDeveloperMode(page, true)
	await navigateByHash(page, `#/popup/tx/${TX_HASH}`, 10_000)
	await page.waitForSelector(sel("tx-debug-toggle"), VISIBLE)
	await openAndSweep(page, "tx-debug-toggle", "tx-debug-chunk-nonce", "tx debug panel", [
		["popup-tx-id", `${SEEDED_TX}, ${DEBUG_PANEL}`],
		["popup-tx-id", `a call with a chunkNonce, ${DEBUG_PANEL}`],
	])
}

/**
 * One authwit record of each kind on the developer authwits page. The call and encoded-call kinds
 * show their caller under one testid, so the encoded call is stored and read on a second visit,
 * alone with its caller.
 */
async function expectAuthwits(page: Page, scope: ActivityScope): Promise<void> {
	await goAndSweep(page, AUTHWITS_ROUTE, "record-hash", "authwits", [
		[AUTHWITS, "a public authwit granted"],
		[AUTHWITS, "a backup restored with an intent authwit record"],
		[AUTHWITS, "a backup restored with a message_hash authwit record"],
	])
	expect(await page.$$(sel("record-caller"))).toHaveLength(1)
	expect(await page.$$(sel("authwit-pending-chip"))).toHaveLength(1)
	await seedAuthwits(page, scope, ["encoded_call"])
	await navigateByHash(page, "#/popup/general", 10_000)
	await page.waitForSelector(sel("tokens-menu-trigger"), VISIBLE)
	await goAndSweep(page, AUTHWITS_ROUTE, "record-selector", "authwits, an encoded call", [
		[AUTHWITS, "a backup restored with an encoded_call authwit record"],
	])
	expect(await page.$$(sel("record-caller"))).toHaveLength(1)
}

/** From the lock screen: Testnet's row moved as a network reset moves it, the takeover, and its reset confirmation. */
async function expectStaleTakeover(page: Page, networks: NetworkRow[]): Promise<void> {
	await seedStaleNetwork(page, "network-reset", { networks })
	await ensureUnlocked(page)
	expect(await takeoverScreen(page)).toBe("network-reset")
	await openAndSweep(page, "stale-network-reset", "stale-confirm-account-address", "stale network confirmation", [
		["overlay:StaleNetworkTakeover", "A3 opened from A1 on a stale Testnet seeded by seedStaleNetwork"],
	])
}

test("a seeded wallet's Home, Holdings, Activity, its tx, receipt and send details with an explorer and without, token metadata, New token, Accounts, the debug panel, authwits, unlock and a stale takeover", async ({
	listedExtensionPerTest: ctx,
	skip,
}) => {
	skipUnlessListPrices(skip)
	const refusal = await refuseTestnet(ctx)
	try {
		const { page, scope, receipt } = await openSeededHome(ctx)
		await waitForFittedHero(page)
		await expectHero(page, false)
		// The row reads its quote apart from the hero, and its figure replaces the token's name when it
		// lands: the sweep waits for it, or the narrow pass reads the name as gone.
		await page.waitForSelector(sel("token-fiat"), VISIBLE)
		await expectPageClean(page, "Home", [["overlay:Header", ""]])
		const large = await readTokenFiat(page, scope.token.symbol)
		const edge = await readTokenFiat(page, secondToken(scope).symbol)
		expect(large.text).toMatch(/^≈ \$123,456,789,012,345\./)
		expect(edge.text).toBe("≈ $99,999,999,999,999.99")
		expect.soft(large.lines, `the $123T row's dollar figure: ${JSON.stringify(large)}`).toBe(3)
		expect.soft(edge.lines, `the $99.99T row's dollar figure: ${JSON.stringify(edge)}`).toBe(2)
		for (const { mark } of [large, edge]) expect.soft(mark).toEqual({ width: expect.closeTo(32, 0), gap: expect.closeTo(12, 0) })
		await expectRoleAt(page, "holdings-section-label", "label-section")
		await expectButtons(page, "tokens-menu-trigger")
		// A menu is placed when it opens, so it is opened at the narrow width.
		await atWidth(page, NARROW_WIDTH, async () => {
			await openDropdown(page, "tokens-menu-trigger")
			await page.waitForSelector(sel("tokens-menu-import"), VISIBLE)
			await expectFits(page, `Home's tokens menu at ${NARROW_WIDTH} px`)
			await page.keyboard.press("Escape")
			await page.waitForSelector(sel("tokens-menu-import"), { hidden: true, timeout: 5_000 })
		})

		await openAndSweep(page, "actions-receive", "receive-address", "Receive", [["popup:receive", ""]])
		await expectButtons(page, "receive-close")
		await clickByTestId(page, "receive-close")
		await page.waitForSelector(sel("receive-address"), { hidden: true, timeout: 15_000 })

		await openHoldings(page)
		await expectHoldingsHeaderOneRow(page)
		await shotSend(page, "holdings-header", "holdings-summary")
		await expectPageClean(page, "Holdings")
		await expectAddTokenOffer(page)
		await clickNavTab(page, "activity")
		await waitForHash(page, "#/popup/activity")
		await page.waitForSelector(sel("activity-incoming-hash"), VISIBLE)
		await expectPageClean(page, "Activity", [
			["popup-activity", `${SEEDED_TX} ${WITH_EXPLORER}`],
			["popup-activity", RECEIPT],
		])
		expect(await page.$(sel("activity-row-explorer"))).not.toBeNull()
		await goAndSweep(page, `#/popup/tx/${TX_HASH}`, "tx-from-address", "tx detail", [
			["popup-tx-id", SEEDED_TX],
			["popup-tx-id", `${SEEDED_TX} ${WITH_EXPLORER}`],
			["popup-tx-id", `${SEEDED_TX} with a nonce`],
			["popup-tx-id", `${SEEDED_TX} with a user call`],
			["popup-tx-id", `${SEEDED_TX} with a block ${WITH_EXPLORER}`],
		])
		// The wallet's own account shows by name and the outside recipient by address.
		expect(addressForms()).toEqual(["address", "name"])
		const amounts = (await sweepTypeRoles(page)).readings.filter(({ roles }) => roles.includes("amount-detail"))
		expect(amounts.map(({ fontSize }) => fontSize)).toEqual(["24px"])
		await expectReceiptAndJournal(page, receipt, true)
		await navigateByHash(page, "#/popup/tokens/1", 10_000)
		await vi.waitFor(() => expectHero(page, true), { timeout: 15_000, interval: 500 })
		await expectTokenMetadata(page)

		await expectImportAndNewToken(page, scope)
		await expectParkedAdd(page, scope)
		await page.waitForSelector(sel("account-avatar-btn"), VISIBLE)
		await openAndSweep(page, "account-avatar-btn", "account-item", "Accounts", [["popup:accounts", ""]])
		await closeByEscape(page, "account-item")

		await expectWithoutExplorer(page, receipt)
		await expectTxDebugPanel(page)
		await expectAuthwits(page, scope)
		const networks = await readNetworkRows(page)
		await lockWallet(page)
		await page.waitForSelector(sel("auth-submit"), VISIBLE)
		await expectPageClean(page, "unlock")
		await expectRoleAt(page, "auth-password-input", "input", true)
		await expectButtons(page, "auth-submit")
		await expectStaleTakeover(page, networks)
	} finally {
		await refusal.stop()
	}
	expect(ctx.pageErrors).toEqual([])
}, 300_000)

/** A name as discovery sanitizes it (64 characters), from a host whose first label is the longest DNS allows. */
const LONG_APP = {
	name: "Nulo support: restore your wallet at the link below before it ex",
	host: `${"nulo-support-restore-your-wallet-before-it-expires-".padEnd(63, "x")}.example`,
}

/** Two rows as discovery writes them, through the call it makes: one whose connection check passed,
 *  and one a site wrote with no tap, as the every-site switch lets it, that never connected. They stay
 *  in the extension this file's later tests share. */
async function seedConnectedApps(page: Page): Promise<void> {
	const profile = await peekSession(page)
	const add = (name: string, url: string) =>
		callService<{ id: string }>(page, "dapp-session", "addDappSession", [{ name, url }, [{ methods: [] }], [], 5, "1", profile!.id])
	const allowed = await add("Playground", "https://playground.example")
	await callService(page, "dapp-session", "setVerificationHash", [allowed.id, "ab".repeat(32)])
	await add(LONG_APP.name, `https://${LONG_APP.host}`)
}

/** The long host's text, and whether its box cuts any of it sideways. Only the width is read: Firefox
 *  counts a mono glyph's content area past the 16 px line in `scrollHeight`, with nothing hidden. */
const readLongHost = (page: Page) =>
	page.$$eval(
		sel("connected-app-row-host"),
		(els, host) => {
			const el = els.find((e) => e.textContent === host)
			return el ? { text: el.textContent, cut: el.scrollWidth > el.clientWidth + 0.5 } : null
		},
		LONG_APP.host,
	)

test("Send's person step, a pasted recipient's form and its Fee sheet, the Settings hub, Display, a network, Manage accounts, Reset, Contacts, New contact and Connected Apps", async ({
	registeredExtension: ctx,
}) => {
	const page = await openHome(ctx)
	await goAndSweep(page, "#/popup/send", "send-own-account-address", "Send, the person step", [["popup-send", "the person step"]])
	await replaceInputValue(page, `${sel("send-destination-field")} input`, RECIPIENT)
	await expectPageClean(page, "Send, a recipient typed", [["popup-send", ""]])
	await expectRoleAt(page, "send-destination-field", "input-data", true)
	await chooseRecipient(page, RECIPIENT)
	await expectPageClean(page, "Send, a pasted recipient's form")
	await openSendFeeSheet(page)
	await expectPageClean(page, "Send, the Fee sheet")
	await closeSendFeeSheet(page)

	await goAndSweep(page, "#/popup/settings", "settings-page", "Settings hub")
	await goAndSweep(page, "#/popup/settings/display", "theme-trigger", "Display")
	await navigateByHash(page, "#/popup/settings/networks", 10_000)
	await page.waitForSelector(sel("network-row"), VISIBLE)
	const network = await page.$eval(sel("network-row"), (row) => row.getAttribute("data-network-name") ?? "")
	await openNetworkDetail(page, network)
	await page.waitForSelector(sel("network-detail-chain-id"), VISIBLE)
	await expectPageClean(page, "a network", [["popup-settings-networks-id", ""]])
	await goAndSweep(page, "#/popup/settings/accounts", "manage-accounts-row", "Manage accounts", [["popup-settings-accounts", ""]])
	await expectButtons(page, "accounts-import-btn")
	await goAndSweep(page, "#/popup/settings/security/reset", "reset-submit-btn", "Reset")
	await expectButtons(page, "reset-submit-btn")

	await goAndSweep(page, "#/popup/settings/contacts", "contacts-new-btn", "Contacts")
	await expectButtons(page, "contacts-new-btn")
	await openAndSweep(page, "contacts-new-btn", "contact-address-input", "New contact", [["popup:new_contact", ""]])
	await expectButtons(page, "new-contact-submit")
	await closeByEscape(page, "contact-address-input")

	// A host is the line that tells a site's own words from the wallet's: whole at every width.
	await seedConnectedApps(page)
	await goAndSweep(page, "#/popup/settings/connected-apps", "connected-app-row-host", "Connected Apps, a long host")
	expect(await readLongHost(page)).toEqual({ text: LONG_APP.host, cut: false })
	await atWidth(page, NARROW_WIDTH, async () => {
		expect(await readLongHost(page)).toEqual({ text: LONG_APP.host, cut: false })
		await shotSend(page, "connected-apps-hosts-240", "connected-app-row-host")
	})
	await shotSend(page, "connected-apps-hosts", "connected-app-row-host")
	await page.close()
	expect(ctx.pageErrors).toEqual([])
}, 180_000)

/** Wire-shaped and on the curve, as a contact's address must be. */
const ALICE = "0x01904dba18e847d163097ce15dcd8597e763fb11fe19ef1273d266d6e959ec4a"
const ALICE_ELSEWHERE = "0x02056523b85ea4e550facca78516f7270f18bddb0f5474177d406f6bf0e58617"
const BOB = "0x048b29517cddb7566a05a2a292624eb2c5350dbe44350763cefe4c9207344c10"
/** A sponsor at an address on the curve that no protocol FPC holds, so its row offers Edit. */
const UNNAMED_FPC = { id: "e2e-unnamed-fpc", type: 1, address: `0x0d${"7c".repeat(30)}00` }
const FPC_ROW = `${sel("fpc-row")}[data-fpc-id="${UNNAMED_FPC.id}"]`

/** A saved contact in Contacts, then on Send: a recent send listed by address, the contact
 *  suggested for a partial name, then chosen. */
async function expectContactOnSend(page: Page, scope: ActivityScope): Promise<void> {
	await navigateToSettings(page, "contacts")
	await page.waitForSelector(sel("contacts-new-btn"), VISIBLE)
	await addContact(page, "Alice", ALICE)
	await expectPageClean(page, "Contacts, a saved contact", [["popup-settings-contacts", "a saved contact"]])
	await seedTokenRow(page, scope, 1)
	await seedJournalRecord(page, scope, {
		id: RECENT_SEND_ID,
		tokenId: 1,
		amount: "700000",
		recipient: RECIPIENT,
		progress: { stage: "succeeded" },
	})
	await goAndSweep(page, "#/popup/send", "send-recent-address", "Send, the person step after a send", [
		["popup-send", "the person step after a send to an unnamed address"],
	])
	await replaceInputValue(page, `${sel("send-destination-field")} input`, "Ali")
	await page.waitForSelector(sel("recipient-suggestion-address"), VISIBLE)
	await expectPageClean(page, "Send, a contact suggested", [["popup-send", "a saved contact and a partial recipient typed"]])
	await expectRoleAt(page, "send-destination-field", "input-data", true)
	await openAndSweep(page, "recipient-suggestion-address", "send-payee-half-first", "Send, a contact chosen", [
		["popup-send", "a chosen recipient"],
	])
}

/** A contacts file naming the saved Alice at another address, and Bob, whom the book lacks. */
async function expectContactsImport(page: Page): Promise<void> {
	const files = contactsFiles()
	try {
		const file = files.write({
			version: 2,
			contacts: [
				{ name: "Alice", address: ALICE_ELSEWHERE },
				{ name: "Bob", address: BOB },
			],
		})
		await navigateByHash(page, "#/popup/settings/contacts", 10_000)
		await page.waitForSelector(sel("contacts-new-btn"), VISIBLE)
		await pickContactsFile(page, file)
		await expectPageClean(page, "contacts import", [
			["popup:import_contacts", "a new contact in the file"],
			["popup:import_contacts", "a saved Alice and a file naming Alice at another address (address-change)"],
		])
		await closeImportWith(page, "import-contacts-cancel")
	} finally {
		files.cleanup()
	}
}

/** An unnamed sponsor's FPC row and Edit popup, New FPC, New sender, the profile's id, Export's accounts. */
async function expectSettingsForms(page: Page): Promise<void> {
	await navigateByHash(page, "#/popup/settings/fpcs", 10_000)
	await page.waitForSelector(FPC_ROW, VISIBLE)
	await expectPageClean(page, "FPCs", [["popup-settings-fpcs", "a seeded FPC with no name"]])
	await page.$eval(`${FPC_ROW} ${sel("fpc-edit-btn")}`, (button) => (button as HTMLElement).click())
	await page.waitForSelector(sel("edit-fpc-address-input"), VISIBLE)
	await expectPageClean(page, "Edit FPC", [
		["popup:edit_fpc", ""],
		["popup:edit_fpc", "a seeded FPC with no name, opened for editing"],
	])
	await closeByEscape(page, "edit-fpc-address-input")
	await openAndSweep(page, "fpc-new-btn", "fpc-address-input", "New FPC", [["popup:new_fpc", ""]])
	await closeByEscape(page, "fpc-address-input")
	await goAndSweep(page, "#/popup/settings/developer/account-state/senders", "senders-add-btn", "Senders")
	await openAndSweep(page, "senders-add-btn", "new-sender-address-input", "New sender", [["popup:new_sender", ""]])
	await closeByEscape(page, "new-sender-address-input")
	await goAndSweep(page, "#/popup/settings/profile", "identity-id-value", "Profile", [["popup-settings-profile", ""]])
	await goAndSweep(page, "#/popup/settings/security/export/account", "export-account-row", "Export account", [
		["popup-settings-security-export-account", ""],
	])
}

/** A second account hidden from Manage accounts, then the first one's file previewed for import. */
async function expectHiddenAccountAndImport(page: Page): Promise<void> {
	await navigateByHash(page, "#/popup/settings/accounts", 10_000)
	await clickByTestId(page, "accounts-new-btn")
	await replaceInputValue(page, sel("account-name-input"), "Hidden")
	await clickByTestId(page, "new-account-submit")
	const row = `${sel("manage-accounts-row")}[data-account-name="Hidden"]`
	await page.waitForSelector(row, VISIBLE)
	await closeStuckPopup(page)
	await page.$eval(`${row} ${sel("account-hide")}`, (button) => (button as HTMLElement).click())
	await page.waitForSelector(`${sel("manage-accounts-hidden-row")}[data-account-name="Hidden"]`, VISIBLE)
	await expectPageClean(page, "Manage accounts, a hidden account", [["popup-settings-accounts", "a hidden account"]])
	const body = await exportAccountBody(page, FIRST_ACCOUNT_NAME, false)
	expect(await previewImport(page, body)).toMatch(/^0x/)
	await expectPageClean(page, "Import account, a file previewed", [
		["popup-settings-accounts-import", "an account file pasted into Import account"],
	])
}

/** An account file from another master imported, then Delete Profile listing it. */
async function expectImportedOnReset(page: Page): Promise<void> {
	let body: string
	const donor = await launchExtension()
	try {
		await registerProfile(donor)
		const donorPage = await openPopup(donor)
		await waitForHash(donorPage, "#/popup/general", 30_000)
		body = await exportAccountBody(donorPage, FIRST_ACCOUNT_NAME, false)
	} finally {
		await donor.close()
	}
	// The page still holds the previous file's preview, which a same-route navigation would keep.
	await navigateByHash(page, "#/popup/settings/accounts", 10_000)
	await page.waitForSelector(sel("accounts-new-btn"), VISIBLE)
	expect(await previewImport(page, body)).toMatch(/^0x/)
	await confirmImport(page, "Savings")
	await closeStuckPopup(page)
	await goAndSweep(page, "#/popup/settings/security/reset", "reset-imported-account", "Reset, an imported account", [
		["popup-settings-security-reset", "an imported account"],
	])
}

test("a contact on Send and in Contacts, a contacts file, an unnamed FPC, New sender, the profile, a hidden account, an account file and an imported account on Delete Profile", async ({
	registeredExtensionPerTest: ctx,
}) => {
	const refusal = await refuseTestnet(ctx)
	try {
		const page = await openHome(ctx)
		const scope = await readActivityScope(page)
		await seedProtocolFpcs(page, scope)
		await seedFpcs(page, scope, [UNNAMED_FPC])
		await expectContactOnSend(page, scope)
		await expectContactsImport(page)
		await expectSettingsForms(page)
		await expectHiddenAccountAndImport(page)
		await expectImportedOnReset(page)
		expect(await refusal.failures()).toEqual([])
	} finally {
		await refusal.stop()
	}
	expect(ctx.pageErrors).toEqual([])
}, 240_000)

test("onboarding's every page fits the narrow width, and the large CTA on its create step holds its role and box", async ({
	freshExtensionPerTest: ctx,
}) => {
	const page = await openOnboarding(ctx)
	const visit = async (hash: string, testid: string, label: string) => {
		await page.evaluate((h) => {
			location.hash = h
		}, hash)
		await waitForHash(page, hash)
		await page.waitForSelector(sel(testid), VISIBLE)
		await expectPageClean(page, label)
	}
	await expectPageClean(page, "onboarding welcome")
	await visit("#/onboarding/terms", "legal-terms-page", "onboarding terms")
	await visit("#/onboarding/import", "onboarding-import-page", "onboarding import")
	await visit("#/onboarding/create", "onboarding-submit-create", "onboarding create")
	await expectButtons(page, "onboarding-submit-create")
	await clickByTestId(page, "onboarding-method-password")
	await replaceInputValue(page, sel("onboarding-password-input"), TEST_PASSWORD)
	await replaceInputValue(page, sel("onboarding-password-confirm"), TEST_PASSWORD)
	await clickByTestId(page, "onboarding-submit-create")
	await page.waitForSelector(sel("onboarding-phrase-saved"), { visible: true, timeout: 30_000 })
	await expectPageClean(page, "onboarding phrase")
	const words = await readRecoveryWords(page, "onboarding-phrase")
	await clickByTestId(page, "onboarding-phrase-saved")
	await page.waitForSelector(sel("onboarding-phrase-check-page"), VISIBLE)
	await expectPageClean(page, "onboarding phrase check")
	await passPhraseCheck(page, words)
	await waitForHash(page, "#/onboarding/done")
	await page.waitForSelector(sel("onboarding-done-open"), VISIBLE)
	await expectPageClean(page, "onboarding ready")
	expect(ctx.pageErrors).toEqual([])
}, 180_000)

test("the compact CTA in the passkey ceremony dialog holds its role and box", async ({ freshExtensionPerTest: ctx }) => {
	const page = await openPopup(ctx)
	const auth = await setupPasskeyVirtualAuth(ctx.browser, page)
	try {
		await openPasskeyRegister(page)
		const release = await holdNextPasskeyRequest(page)
		try {
			await openAndSweep(page, "register-submit-btn", "passkey-ceremony-dialog", "passkey ceremony")
			await expectButtons(page, "passkey-ceremony-cancel")
		} finally {
			await release()
		}
		await waitForHash(page, "#/popup/general", 60_000)
	} finally {
		await auth.cleanup()
	}
	expect(ctx.pageErrors).toEqual([])
}, 180_000)

type PanelLayout = { hash: string; viewportHeight: number; viewportWidth: number; shellHeight: number; navBottom: number }

const MEASURE_PANEL = `
	const doc = content.document;
	const box = (selector) => doc.querySelector(selector)?.getBoundingClientRect();
	return {
		hash: content.location.hash,
		viewportHeight: content.innerHeight,
		viewportWidth: content.innerWidth,
		shellHeight: Math.round(box("#app")?.height ?? -1),
		navBottom: Math.round(box('[data-testid="bottom-nav"]')?.bottom ?? -1),
	};`

/**
 * Firefox re-measures a panel after a DOM change, at once and again ~100 ms later, so a layout
 * holds only when every reading across this window agrees.
 */
const SETTLE_SAMPLES_MS = [0, 150, 300, 600, 1_200]
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe.skipIf(!isFirefox)(FIREFOX_ONLY.toolbarPanel, () => {
	test("in the toolbar panel, Home and Settings hold their layout and no text runs past its box", async ({
		registeredExtensionPerTest: ctx,
	}) => {
		await openActionPopup(ctx.browser)
		const inPanel = <T>(body: string) => evaluateInActionPopup<T>(ctx.browser, body)

		for (const tab of ["general", "settings"]) {
			if (tab !== "general") await inPanel(`content.document.querySelector('[data-testid="nav-${tab}"]')?.click(); return null;`)
			// A panel that has just opened passes through the lock screen while the session is restored.
			let streak = 0
			await vi.waitFor(
				async () => {
					const { hash, navBottom } = await inPanel<PanelLayout>(MEASURE_PANEL)
					streak = hash === `#/popup/${tab}` && navBottom > 0 ? streak + 1 : 0
					expect(streak, `settling on ${tab}, last seen ${hash}`).toBeGreaterThanOrEqual(3)
				},
				{ timeout: 20_000, interval: 250 },
			)
			for (const wait of SETTLE_SAMPLES_MS) {
				await sleep(wait)
				const layout = await inPanel<PanelLayout>(MEASURE_PANEL)
				expect(layout, `${tab} +${wait}ms`).toMatchObject({ shellHeight: layout.viewportHeight, navBottom: layout.viewportHeight })
			}
			console.log(`[type-roles] panel ${tab}: ${JSON.stringify(await inPanel<PanelLayout>(MEASURE_PANEL))}`)
			const laidOut = await inPanel<PageTypography>(panelBodies.read({ kind: "laid-out" }))
			expect(overflowingText(laidOut.readings), `${tab}: text past its box in the panel`).toEqual([])

			expect(await inPanel<number>(panelBodies.placeProbes())).toBe(typeRoleNames.length)
			try {
				const typography = await inPanel<PageTypography>(panelBodies.read({ kind: "roles" }))
				expect(typography.readings.filter((reading) => reading.testid?.startsWith(PROBE))).toHaveLength(typeRoleNames.length)
				expect(judgeTypography(typography), `${tab}: role values in the panel`).toEqual([])
				expect(cutFigures(typography.readings), `${tab}: figures cut in the panel`).toEqual([])
				const widths = typography.readings
					.filter((reading) => !reading.testid?.startsWith(PROBE))
					.map((r) => `${r.testid}:${r.scrollWidth}/${r.clientWidth}`)
				console.log(`[type-roles] panel ${tab} roles beyond the probes: ${widths.join(", ") || "none"}`)
			} finally {
				expect(await inPanel<boolean>(panelBodies.clearProbes())).toBe(true)
			}
		}
		expect(ctx.pageErrors).toEqual([])
	})
})

test("every identifier site the smoke suite owns was read in its role", ({ skip }) => {
	// The seeded test's precondition: without its states the count is not this file's to make.
	skipUnlessListPrices(skip)
	const sites = identifierSites().filter((site) => site.role !== "none")
	const coverage = coverageOf(observed, { sites: sites.filter((site) => siteSuite(site) === "smoke") })
	const live = (suite: ReturnType<typeof siteSuite>) => sites.filter((site) => !site.unreachable && siteSuite(site) === suite).length
	const unreachable = sites.filter((site) => site.unreachable).length
	console.log(
		`[type-roles] identifier sites: ${coverage.live} smoke-owned live, ${live("network")} network-owned, ${unreachable} unreachable`,
	)
	// An AddressDisplay of the wallet's own account shows its name, so its address form goes unjudged.
	const forms = observed.flatMap(({ sites }) =>
		sites.flatMap(({ key, readings }) => readings.map(({ addressShows }) => [key, addressShows] as const)),
	)
	const nameOnly = [...new Set(forms.filter(([, form]) => form === "name").map(([key]) => key))].filter(
		(key) => !forms.some(([other, form]) => other === key && form === "address"),
	)
	console.log(`[type-roles] read only as a name: ${nameOnly.join(", ") || "none"}`)
	expect(coverage.live).toBeGreaterThan(0)
	expect(coverage.unobserved).toEqual([])
})
