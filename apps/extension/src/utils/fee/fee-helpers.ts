import { FpcType } from "@/wallet/services/fpc/spec"
import { FEE_DECIMALS, FEE_JUICE_DECIMALS, FEE_READOUT_UNIT, type FeeDisplay, feeDisplay, formatGasBalance } from "@/utils/fee-estimation"
import { formatBaseUnits } from "@/utils/amount"
import type { AppPick } from "@/utils/fee-picks"
import { CHAIN_IDS } from "@/utils/chain-ids"

export { formatGasBalance }

export type FeePayer = "self" | "sponsor" | "unvouched"

/** Who pays the chosen method's fee; none until one is chosen. Only Nulo's own sponsor is promised
 *  "Nothing": a sponsor added by hand can charge the account through an authorization it granted
 *  earlier. Fee Juice, public or private, is the person's own. */
export function feePayerOf(method: { type: FeeMethodOption["type"]; isProtocol?: boolean } | null | undefined): FeePayer | null {
	if (!method) return null
	if (method.type !== "fpc") return "self"
	return method.isProtocol === true ? "sponsor" : "unvouched"
}

export interface FeeMethodOption {
	type: "fj" | "private_fpc" | "fpc"
	title: string
	subtitle: string
	disabled?: boolean
	/** When `disabled`, optional short copy rendered in the dropdown row
	 *  in place of `spend` (e.g. "no balance"). The testid is still derived
	 *  from `subtitle`, so this is display-only. */
	disabledReason?: string
	/** A sponsor a short verdict set aside on this card: selected only when the person picks it. */
	setAside?: boolean
	/** What the method can spend, for the menu's right column: a balance, "— FJ" while
	 *  balances are unknown, "free" for Nulo's own sponsor, "—" for one added by hand. */
	spend?: string
	/** The Fee Juice row's balance in base units, as read; absent while unread or on a failed read. */
	balance?: string
	/** The read that answers this row has not landed: it is drawn loading and is never picked. */
	checking?: boolean
	/** A sponsor whose funding read for the current transaction is in flight: drawn loading, and it
	 *  can still be picked. */
	verifying?: boolean
	fpc?: { id: string; type: FpcType; name?: string; isProtocol?: boolean; address?: string } | null
}

/** Fee Juice balances surfaced from `executionService.getGasBalances` —
 *  the CANONICAL wire type (a hand-written copy lived here before and
 *  drifted only by luck). `null` on either leg = UNKNOWN (read failed):
 *  fail closed for gating, render as an em dash for display. */
export type { GasBalances } from "@/wallet/services/execution/models"
import type { FeeJuiceShortfall, GasBalances } from "@/wallet/services/execution/models"

/** The refusal's two figures for a balance short of the fee. The cost rounds up and the balance down,
 *  both at the fee's precision, so the two never read equal. */
export function shortfallFigures(
	{ maxFee, balance }: FeeJuiceShortfall,
	usdPerFeeJuice: number | undefined,
): { cost: FeeDisplay; balance: string } {
	const cost = ((BigInt(maxFee) + FEE_READOUT_UNIT - 1n) / FEE_READOUT_UNIT) * FEE_READOUT_UNIT
	return {
		cost: feeDisplay(cost, usdPerFeeJuice),
		balance: formatBaseUnits(BigInt(balance), FEE_JUICE_DECIMALS, { maxDecimals: FEE_DECIMALS }),
	}
}

export interface BuildSettingsInput {
	paymentMethod: { kind: string; fpcId?: string } | undefined
	priority?: string
}

export function buildSettings(
	paymentMethod: BuildSettingsInput["paymentMethod"],
	priority?: string,
): { paymentMethod: NonNullable<BuildSettingsInput["paymentMethod"]>; priorityLevel?: string } | undefined {
	if (!paymentMethod) return undefined
	const result: { paymentMethod: NonNullable<BuildSettingsInput["paymentMethod"]>; priorityLevel?: string } = {
		paymentMethod,
	}
	if (priority && priority !== "normal") {
		result.priorityLevel = priority
	}
	return result
}

export interface RegisteredFpc {
	id: string
	type: FpcType
	name?: string
	isProtocol?: boolean
	address?: string
}

/**
 * Build the dropdown's method list from the registered FPCs. The order
 * is: native Fee Juice → PrivateFPC slot (always present even when no
 * PrivateFPC is registered, as a placeholder) → registered Sponsored
 * FPCs in their stored order.
 */
export interface FeeSettings {
	paymentMethod: { kind: string; fpcId?: string }
	priorityLevel?: string
}

/**
 * Compute the wallet's fee settings from the user's UI selection. Returns
 * `undefined` when the selection cannot produce a usable settings object
 * (e.g. zero Fee Juice balance, no PrivateFPC registered, zero private
 * Fee Juice balance). The SFC clears `settings` in those cases so
 * downstream simulators don't fire against a known-broken setup.
 *
 * `balances === undefined` means the balance read failed or timed out (a
 * silent retry is pending). Self-paid methods (fj / private_fpc) fail CLOSED
 * on unknown: fee estimation simulates with `skipFeeEnforcement`, so it
 * would NOT catch an actually-zero balance — deriving settings from a
 * balance we never saw could walk the user into proving a transaction the
 * sequencer must drop. Sponsored FPCs need no user balance and stay usable,
 * which is what keeps the card operable while balances are unavailable.
 * Unknown is still NOT a confirmed zero for messaging: the bridge nudge
 * keys off a known "0" only (see the SFC's `feeJuiceMissing`).
 */
export function settingsForMethod(
	method: FeeMethodOption | undefined,
	priority: string,
	balances: GasBalances | undefined,
): FeeSettings | undefined {
	switch (method?.type) {
		case "fj":
			// null (unknown, per-leg) fails closed exactly like the whole-object
			// unknown: pre-wire-fix this held only because failures fabricated
			// "0" — the explicit null guard is what keeps it true now.
			if (!balances || balances.publicFeeJuice === null || balances.publicFeeJuice === "0") return undefined
			return buildSettings({ kind: "fj" }, priority) as FeeSettings
		case "private_fpc":
			if (!method.fpc) return undefined
			if (!balances || !balances.privateFeeJuice || balances.privateFeeJuice === "0") return undefined
			return buildSettings({ kind: "fpc", fpcId: method.fpc.id }, priority) as FeeSettings
		case "fpc": {
			if (!method.fpc) return undefined
			return buildSettings({ kind: "fpc", fpcId: method.fpc.id }, priority) as FeeSettings
		}
		default:
			return undefined
	}
}

/**
 * What one estimate asks with `settings`: the settings whole, the contract of the row their `fpcId`
 * names (an edit keeps the id), and the balance the account pays from. Equal keys ask the same
 * estimate; a row's name is no part of it.
 */
export function feeQuestionKey(method: FeeMethodOption, settings: FeeSettings, balances: GasBalances | undefined): string {
	const { fpc } = method
	const balance = method.type === "fj" ? balances?.publicFeeJuice : method.type === "private_fpc" ? balances?.privateFeeJuice : undefined
	return JSON.stringify([settings, fpc?.type, fpc?.address, fpc?.isProtocol, balance])
}

/**
 * Resolve a previously persisted selection against the freshly-built
 * `methods` list. Never trust the stored snapshot for `fpc.name` — that
 * can drift between save and reopen. Returns `undefined` when the saved
 * record can't be resolved (e.g. an FPC that has been deleted, or a
 * `private_fpc` save when no PrivateFpc is now registered), letting the
 * caller fall through to its auto-select path.
 *
 * Defensive against legacy storage shapes — the saved record may carry
 * fields from the pre-FPC-cleanup era (`balance`, `inPublic`, `asset`);
 * we only read `type` / `fpc.id` from it.
 */
export function resolveSavedSelection(
	saved: { type?: string; fpc?: { id?: string } | null } | undefined,
	freshMethods: FeeMethodOption[],
): FeeMethodOption | undefined {
	if (!saved?.type) return undefined
	switch (saved.type) {
		case "fj": {
			const m = freshMethods.find((x) => x.type === "fj")
			return m && !m.disabled ? m : undefined
		}
		case "private_fpc": {
			const m = freshMethods.find((x) => x.type === "private_fpc")
			return m && !m.disabled ? m : undefined
		}
		case "fpc": {
			const fpcId = saved.fpc?.id
			if (!fpcId) return undefined
			const match = freshMethods.find((m) => m.type === "fpc" && m.fpc?.id === fpcId)
			return match && !match.disabled && !match.setAside ? match : undefined
		}
		default:
			return undefined
	}
}

/** A picked row as plain values, without the row's `fpc` itself: that is the card's reactive state,
 *  and it carries fields no reader of the record uses. */
export function savedSelectionOf({ type, title, subtitle, fpc }: FeeMethodOption): AppPick {
	return fpc ? { type, title, subtitle, fpc: { id: fpc.id, isProtocol: fpc.isProtocol } } : { type, title, subtitle }
}

export interface FeeMethodsOptions {
	/** Sponsors a verdict found short on the current transaction: their rows are disabled. */
	shortSponsorIds?: ReadonlySet<string>
	/** Sponsors a verdict found short on this card: their rows are set aside. */
	setAsideSponsorIds?: ReadonlySet<string>
	/** The live identity's balances are unread: the Fee Juice rows are `checking`. */
	balancesPending?: boolean
	/** Its FPC list is unread too: every row is `checking`. */
	fpcsPending?: boolean
	/** The live chain offers Nulo's sponsor, so a loading menu holds its place. */
	offersSponsor?: boolean
	/** The sponsor whose funding read is in flight: its row is `verifying`. */
	verifyingSponsorId?: string | null
}

/**
 * Build the dropdown's method list. When `gasBalances` is provided,
 * `fj` and `private_fpc` get marked `disabled` with a "no balance" /
 * "couldn't check balance" / "not available" hint so the user can't
 * select a method whose simulation would fail. Without balances the Fee Juice rows carry no
 * verdict: `balancesPending` draws them loading, and outside a pending read they read "— FJ".
 */
export function buildFeeMethods(
	registeredFpcs: RegisteredFpc[],
	gasBalances?: GasBalances,
	options?: FeeMethodsOptions,
): FeeMethodOption[] {
	// Only the protocol-derived PrivateFPC may pay privately; a same-typed row at any other
	// address (a restored or hand-added one) is never offered, even when it sorts first.
	const privateFpc = registeredFpcs.find((f) => f.type === FpcType.PrivateFpc && f.isProtocol === true)
	const base: FeeMethodOption[] = [feeJuiceOption(gasBalances), privateFeeJuiceOption(privateFpc, gasBalances)]

	for (const fpc of registeredFpcs) {
		if (fpc.type === FpcType.PrivateFpc) {
			// already handled above
			continue
		}
		if (fpc.type === FpcType.DefaultSponsoredFpc) {
			base.push(sponsorOption(fpc, options))
		}
	}

	return options?.balancesPending || options?.fpcsPending ? withLoadingRows(base, options) : base
}

const SPONSOR_TITLE = "Sponsored"

/** A loading row keeps its title and gives no answer: no spend, no reason, no verdict. */
const loadingRow = ({ type, title, subtitle, fpc }: FeeMethodOption): FeeMethodOption => ({ type, title, subtitle, fpc, checking: true })

/** A Fee Juice row waits on its balance; a list without the PrivateFPC has already answered its row. */
const waitsOnBalance = (m: FeeMethodOption) => m.type === "fj" || (m.type === "private_fpc" && Boolean(m.fpc))

/** With the FPC list unread every row loads, and on a chain that offers it Nulo's sponsor holds its
 *  place until the list names it. With only balances unread, sponsors are answered. */
function withLoadingRows(
	methods: FeeMethodOption[],
	{ balancesPending, fpcsPending, offersSponsor }: FeeMethodsOptions,
): FeeMethodOption[] {
	if (!fpcsPending) return methods.map((m) => (balancesPending && waitsOnBalance(m) ? loadingRow(m) : m))
	const rows = methods.map(loadingRow)
	if (offersSponsor && !rows.some((m) => m.type === "fpc" && m.fpc?.isProtocol === true)) {
		rows.push({ type: "fpc", title: SPONSOR_TITLE, subtitle: "sponsored", fpc: null, checking: true })
	}
	return rows
}

function sponsorOption(fpc: RegisteredFpc, options: FeeMethodsOptions | undefined): FeeMethodOption {
	// Only the sponsor Nulo ships is promised free: a contract added by hand can make its
	// sponsorship conditional on a call from the account and then spend a token
	// authorization the account granted it earlier.
	const spend = fpc.isProtocol === true ? "free" : "—"
	const option: FeeMethodOption = { type: "fpc", title: fpc.name || SPONSOR_TITLE, subtitle: "sponsored", spend, fpc }
	if (options?.shortSponsorIds?.has(fpc.id)) {
		option.disabled = true
		option.disabledReason = "can't pay now"
	}
	if (options?.setAsideSponsorIds?.has(fpc.id)) option.setAside = true
	if (!option.disabled && !option.setAside && options?.verifyingSponsorId === fpc.id) option.verifying = true
	return option
}

/** The fee menu's rows: Nulo's sponsor before hand-added ones, which keep their order. Only the menu
 *  is reordered; the default sponsor is `defaultSponsor`'s, whatever a row's position. */
export function menuOrder(methods: FeeMethodOption[]): FeeMethodOption[] {
	const sponsors = methods.filter((m) => m.type === "fpc")
	const nulo = sponsors.filter((m) => m.fpc?.isProtocol === true)
	const handAdded = sponsors.filter((m) => m.fpc?.isProtocol !== true)
	return [...methods.filter((m) => m.type !== "fpc"), ...nulo, ...handAdded]
}

/** The only sponsor a card picks unasked: Nulo's own, by its derived identity. One a verdict set
 *  aside, or one still loading, reads as missing. */
export function defaultSponsor(methods: FeeMethodOption[]): FeeMethodOption | undefined {
	return methods.find((m) => m.type === "fpc" && m.fpc?.isProtocol === true && !m.disabled && !m.setAside && !m.checking)
}

/** `undefined` (balances not known yet) and `null` (the leg's read failed) are never printed as a
 *  zero, which is what `formatGasBalance` makes of them. */
function spendOf(balance: string | null | undefined): string {
	return typeof balance === "string" ? `${formatGasBalance(balance)} FJ` : "— FJ"
}

function feeJuiceOption(gasBalances?: GasBalances): FeeMethodOption {
	const publicFeeJuiceZero = gasBalances?.publicFeeJuice === "0"
	// Unknown (null) disables too — but with an honest reason, never "no balance".
	const publicFeeJuiceUnknown = gasBalances !== undefined && gasBalances.publicFeeJuice === null

	const fj: FeeMethodOption = {
		type: "fj",
		title: "Public Fee Juice",
		subtitle: "public",
		spend: spendOf(gasBalances?.publicFeeJuice),
	}
	if (typeof gasBalances?.publicFeeJuice === "string") fj.balance = gasBalances.publicFeeJuice
	if (publicFeeJuiceZero) {
		fj.disabled = true
		fj.disabledReason = "no balance"
	} else if (publicFeeJuiceUnknown) {
		fj.disabled = true
		fj.disabledReason = "couldn't check balance"
	}
	return fj
}

function privateFeeJuiceOption(privateFpc: RegisteredFpc | undefined, gasBalances?: GasBalances): FeeMethodOption {
	const privateFeeJuiceZero = gasBalances?.privateFeeJuice === "0"
	// Unknown (null) disables too — but with an honest reason, never "no balance".
	const privateFeeJuiceUnknown = gasBalances !== undefined && gasBalances.privateFeeJuice === null

	const privateFj: FeeMethodOption = {
		type: "private_fpc",
		title: privateFpc?.name || "Private Fee Juice",
		subtitle: "private",
		spend: spendOf(gasBalances?.privateFeeJuice),
		fpc: privateFpc ?? null,
	}
	if (typeof gasBalances?.privateFeeJuice === "string") privateFj.balance = gasBalances.privateFeeJuice
	if (!privateFpc) {
		privateFj.disabled = true
		privateFj.disabledReason = "not available"
	} else if (privateFeeJuiceZero) {
		privateFj.disabled = true
		privateFj.disabledReason = "no balance"
	} else if (privateFeeJuiceUnknown) {
		privateFj.disabled = true
		privateFj.disabledReason = "couldn't check balance"
	}
	return privateFj
}

const SHIELD_FEE_JUICE_URL = "https://shield.human.tech/fee-juice"
const UNLEASHED_TESTNET_URL = "https://testnet.app.unleashed.systems"

/** Mainnet's fee juice links open human.tech's Shield until Unleashed is deployed on Alpha (the
 *  owner's decision of 2026-11-18); every other chain opens Unleashed's testnet app. A build's
 *  `VITE_FEE_JUICE_BRIDGE_URL` replaces both. */
export function feeJuiceBridgeUrl(chainId: number | undefined): string {
	const override = import.meta.env.VITE_FEE_JUICE_BRIDGE_URL as string | undefined
	if (override !== undefined) return override
	return chainId === CHAIN_IDS.MAINNET ? SHIELD_FEE_JUICE_URL : UNLEASHED_TESTNET_URL
}

/** The identity a fee card's balance snapshot belongs to. Fields stay in this order everywhere. */
export interface FeeScope {
	profileId: string | undefined
	networkId: string | undefined
	chainId: number | undefined
	accountAddress: string | undefined
}

/** The card's identity props, any of which may be absent. */
export interface LiveFeeIdentity {
	profile?: { id: string } | null
	network?: { id: string; chainId: number } | null
	account?: { address: string } | null
}

export function liveFeeScope(live: LiveFeeIdentity): FeeScope {
	return {
		profileId: live.profile?.id,
		networkId: live.network?.id,
		chainId: live.network?.chainId,
		accountAddress: live.account?.address,
	}
}

/** A missing field renders as `undefined`, so an absent identity has a key of its own. */
export function feeScopeKey(scope: FeeScope): string {
	return `${scope.profileId}|${scope.networkId}|${scope.chainId}|${scope.accountAddress}`
}

/** Whether `scope` is still the live identity. Reads `live` lazily, stopping at the first
 *  mismatch, so a computed calling it tracks only the props it actually read. */
export function isLiveFeeScope(live: LiveFeeIdentity, scope: FeeScope): boolean {
	return (
		live.profile?.id === scope.profileId &&
		live.network?.id === scope.networkId &&
		live.network?.chainId === scope.chainId &&
		live.account?.address === scope.accountAddress
	)
}
