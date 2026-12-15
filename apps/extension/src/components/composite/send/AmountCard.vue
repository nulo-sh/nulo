<!-- Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0. -->
<script setup>
/** Composables */
import { isRepeatOrComposing, refuseRepeatEnter } from "@/composables/usePopupEntity"

/** Utils */
import { clampDecimals, formatBaseUnits, parseAmountToBaseUnits, readAmountText } from "@/utils/amount"
import { pluralize } from "@/utils/plural"
import { sideBalanceText } from "./send-sides"
import { fitHero } from "@/utils/hero-fit"
import { heroRoom, inputRoom, rulerWidth } from "@/utils/hero-ruler"
import { isBlank } from "@/utils/string"
import { isValidDecimals } from "@/utils/token-amount"
import { usdToTokenAmount, tokenAmountToUsdMicro, formatUsdMicro, usdMicroToPlainString } from "@/wallet/services/price/convert"
import { caretAfter, nextAmountText, restingAmount } from "./amount-field"

const props = defineProps({
	token: {
		type: Object,
		required: false,
	},
	tokenBalanceByType: Number,
	/** The selected side's balance in base units, as a digit string; null until it loads. Every
	 *  balance digit Max fills or names comes from it: `tokenBalanceByType` is a float. */
	balanceRawByType: { type: String, required: false, default: null },
	/** Only a `read` balance, a zero included, is named by Max; `loading` and `unavailable` are not.
	 *  Unread by default, so a parent that passes nothing never names a zero it did not read. */
	balanceState: { type: String, default: "loading" },
	/** Live usable quote for the selected token ({ usd, fetchedAt }) or null.
	 *  Null hides all fiat UI (and the fiat-input toggle). */
	liveQuote: { type: Object, required: false, default: null },
	/** Proxy ticker for honest labeling (e.g. "USDC" → `≈ $12.34 via USDC`). */
	proxyTicker: { type: String, required: false, default: null },
	/** The page's amount gate found the amount above a balance it read; the card only draws it. */
	exceedsBalance: { type: Boolean, default: false },
	/** The side the amount is spent from, as Max names it. */
	side: { type: String, default: "private" },
})

/** `edit`: the person's own change to the amount: a key or a paste in either field, or Max. A write
 *  from the page, and the card's own rest, re-clamp or clear, never emit it.
 *  `typed`: the card wrote typing into the model in this task (a keystroke, its rest on blur or Enter, or
 *  a typed USD figure's conversion), so a fee estimate it causes waits for more.
 *  `picked`: Max, the USD Max or the unit switch, which may leave the amount as it was.
 *  `done`: the person left a field or pressed Enter in it, after its rest or conversion is written, so
 *  the estimate their typing asked waits no longer. A window losing focus is not leaving. */
const emit = defineEmits(["edit", "typed", "picked", "done"])

/** Token amount string — ALWAYS the value that validates + sends, in both
 *  modes. In fiat mode it is derived (round-DOWN, bigint) at the FROZEN
 *  session quote and shown on the secondary line: what you see is what sends. */
const model = defineModel()
/** Fiat-input mode flag (parent reads it for submit gating). */
const fiatMode = defineModel("fiatMode", { default: false })
/**
 * The quote-consistency guard, owned here, ENFORCED by the parent's submit
 * gate: null outside fiat mode; { frozenUsd, frozenAt, converting } inside.
 * `converting` is true while the debounced fiat→token derivation is pending —
 * submit must stay disabled until it lands.
 */
const fiatGuard = defineModel("fiatGuard", { default: null })
/**
 * `rested` is text the card itself wrote at rest (the blur, Max, a re-clamp): only it reads its
 * commas as the wallet's grouping. Every other write and every edit clears it, an edit only after
 * reading the prior text with it, so it never matches later text. The comma point marks the text's
 * one "." as one a typed comma wrote, and lasts while that point does.
 */
const rested = defineModel("rested", { default: null })
/** One-way out: the amount in dollars as this card reads it ("≈ $43.20"), for the review; null with no
 *  price or no amount. USD mode prices it at the quote it froze, the one its token amount came from. */
const usdFigure = defineModel("usdFigure", { default: null })
let commaPoint = false
/** The text the card last wrote or the page last set: the prior text of the next edit. */
let lastText = String(model.value ?? "")

const refusalId = useId()
const labelId = useId()
const inputEl = useTemplateRef("inputEl")
const fieldRuler = useTemplateRef("fieldRuler")
const amountRow = useTemplateRef("amountRow")
const conversionEl = useTemplateRef("conversionEl")
const derivedRuler = useTemplateRef("derivedRuler")

/** Undefined while the token loads, and for decimals the wallet cannot use: no amount is then derived. */
const tokenDecimals = computed(() => (isValidDecimals(props.token?.decimals) ? props.token.decimals : undefined))
const symbolBlank = computed(() => isBlank(props.token?.symbol))

/** True when the user typed more decimal places than the token supports
 *  and the input was clamped on the most recent keystroke. Drives the
 *  "Token supports N decimals" inline hint. Cleared when the user
 *  brings the input back within range or clears the field. */
const wasClamped = ref(false)
/** The read hint ("unreadable" or "ambiguous"): at once for a refused key, or a paste that
 *  reads as no one amount, and after a keystroke once the field is left. It goes at the next edit
 *  whose text reads, when the text empties, and when the field is left with text that reads. */
const readHint = ref(null)

/** The one refusal the line under the field shows in place of its figure, the first that holds. */
const refusal = computed(() => {
	if (props.token && tokenDecimals.value === undefined) return { testid: "send-amount-unsendable", text: "Nulo can't send this token." }
	if (props.exceedsBalance) return { testid: "send-amount-over-balance", text: "More than your balance" }
	if (readHint.value === "unreadable") return { testid: "send-amount-unreadable-hint", text: "Not an amount. Type it like 1234.56" }
	if (readHint.value === "ambiguous") return { testid: "send-amount-ambiguous-hint", text: "Type it without the comma." }
	if (!wasClamped.value || tokenDecimals.value === undefined) return null
	const name = symbolBlank.value ? "Token" : props.token.symbol
	return {
		testid: "send-amount-clamp-hint",
		text: `${name} supports ${tokenDecimals.value} ${pluralize(tokenDecimals.value, "decimal", "decimals")}`,
	}
})

onMounted(() => {
	if (props.tokenBalanceByType) inputEl.value.focus()
	fitLines()
	document.fonts?.addEventListener("loadingdone", fitLines)
})

/** Every write of the token amount goes through here, so the next edit starts from it. */
function writeAmount(text, { atRest = false, point = false } = {}) {
	lastText = text
	commaPoint = point
	rested.value = atRest ? text : null
	model.value = text
}

/** Shows `text` in the input with the caret before the digits that followed it, where a browser
 *  would put it at the end. */
function showText(input, text) {
	if (input.value === text) return
	const caret = caretAfter(input.value, input.selectionEnd ?? input.value.length, text)
	input.value = text
	input.setSelectionRange(caret, caret)
}

// The field's only input listener, bound one way: a browser flushes microtasks between two listeners
// of one keystroke, so a v-model write of the raw text would reach the page, and come back through
// the model watcher below, before this read its prior text.
const handleAmountInput = (e) => {
	const next = nextAmountText({
		prior: lastText,
		value: e.target.value,
		inputType: e.inputType,
		data: e.data,
		decimals: tokenDecimals.value,
		rested: rested.value,
		commaPoint,
		hint: readHint.value,
	})
	wasClamped.value = next.hint === "clamp"
	readHint.value = next.hint === "clamp" ? null : next.hint
	writeAmount(next.text, { point: next.commaPoint })
	emit("edit")
	emit("typed")
	// When the text equals what the parent already holds, no re-render comes to correct the field.
	showText(e.target, next.text)
}

// A write from the page (a token pick clears the amount) ends the card's own state.
watch(model, (value) => {
	const text = String(value ?? "")
	if (text === lastText) return
	lastText = text
	commaPoint = false
	rested.value = null
	readHint.value = null
})

/** When the active token changes, re-clamp an amount that reads, so a token swap (e.g. 18-dec →
 *  6-dec) doesn't leave a value the new token can't accept; held text stays as it is. */
watch(
	() => tokenDecimals.value,
	(newDecimals) => {
		if (newDecimals === undefined || !model.value) return
		const read = readAmountText(String(model.value), { rested: rested.value })
		if (!read.ok) return
		const clamped = clampDecimals(read.plain, newDecimals)
		if (clamped === read.plain) return
		writeAmount(restingAmount(clamped, newDecimals), { atRest: true })
		wasClamped.value = true
	},
)

const isFocused = ref(false)
const handleAmountFocus = () => {
	if (props.tokenBalanceByType) isFocused.value = true
	fieldScale.value = 1
}
/** A window losing focus blurs the field but leaves it the document's active element: the person may
 *  come back to type. */
const leftField = (e) => document.activeElement !== e.target

const handleAmountBlur = (e) => {
	isFocused.value = false
	restAmount()
	if (leftField(e)) emit("done")
}

function restAmount() {
	if (!model.value) readHint.value = null
	if (!model.value || tokenDecimals.value === undefined) return
	const read = readAmountText(String(model.value), { rested: rested.value })
	if (!read.ok) {
		readHint.value = read.reason
		return
	}
	readHint.value = null
	writeRest(restingAmount(read.plain, tokenDecimals.value))
}

function writeRest(rest) {
	writeAmount(rest, { atRest: true, point: commaPoint && rest.includes(".") })
	emit("typed")
}

/** The rest leaving would write in place of the text, or null when it would write none: no text, a
 *  text that does not read, or one already at rest. Reads `lastText`, which the card's own write sets
 *  at once, where the model reads it a render late. */
function restRewrite() {
	if (!lastText || tokenDecimals.value === undefined) return null
	const read = readAmountText(lastText, { rested: rested.value })
	if (!read.ok) return null
	const rest = restingAmount(read.plain, tokenDecimals.value)
	return rest === lastText ? null : rest
}

// Enter writes the rest leaving would, then starts the estimate waiting for it, so a later leave finds
// nothing to rewrite or ask again; a rest leaves the amount's base units as they were, so it never asks
// again for an estimate that started or landed. The page's re-render writes the rest into the focused
// field, which puts the caret at its end. Enter leaves the read hint to leaving.
const handleAmountEnter = (e) => {
	if (isRepeatOrComposing(e)) return
	const rest = restRewrite()
	if (rest !== null) writeRest(rest)
	emit("done")
}

const handleFiatBlur = (e) => {
	isFocused.value = false
	if (!fiatTerm.value || readAmountText(fiatTerm.value, { currency: "$" }).ok) readHint.value = null
	if (leftField(e)) finishFiat()
}

const handleFiatEnter = (e) => {
	if (!isRepeatOrComposing(e)) finishFiat()
}

/** The figure typed last reaches the amount before the estimate starts, not the one before it. */
function finishFiat() {
	landConversion()
	emit("done")
}

/** The amount field's type, token or USD, as a fraction of its 40 px: full with focus, and at rest
 *  the largest that shows the whole amount, however small. */
const fieldScale = ref(1)
function fitField() {
	const input = inputEl.value
	const form = fieldRuler.value
	if (!input || !form) return
	// Both: `isFocused` can outlive a field the unit switch or a lost quote swapped out, and a window
	// losing focus blurs the field while leaving it the document's active element.
	const typing = isFocused.value && document.activeElement === input
	fieldScale.value = typing ? 1 : fitHero(1, (_, scale) => rulerWidth(form, scale), inputRoom(input)).scale
}

/** `.derived_type`'s full size, its meta line's. */
const DERIVED_PX = 13
const DERIVED_MIN_PX = 8

/** The derived token line's type as a fraction of its 13 px: the largest that keeps it on one line
 *  in the line under the field or, where that is under 8 px, in its own row under the amount. */
const derivedScale = ref(1)
const derivedOwnRow = ref(false)
/** Neither room depends on where the line is drawn, so a move never feeds back into the decision. */
function fitDerived() {
	const form = derivedRuler.value
	const beside = conversionEl.value
	const row = amountRow.value?.wrapper
	if (!form || !beside || !row) return
	const full = heroRoom(row)
	if (!(full > 0)) return
	const widthAt = (_, scale) => rulerWidth(form, scale)
	const room = heroRoom(beside)
	const besideScale = room > 0 ? fitHero(1, widthAt, room).scale : 0
	derivedOwnRow.value = besideScale * DERIVED_PX < DERIVED_MIN_PX
	derivedScale.value = derivedOwnRow.value ? fitHero(1, widthAt, full).scale : besideScale
}

function fitLines() {
	fitField()
	fitDerived()
}

// ── Fiat-denominated input ──────────────────────────────────────────

const CONVERT_DEBOUNCE_MS = 250

const fiatTerm = ref("")
let convertTimer = null

const canUseFiatInput = computed(() => props.liveQuote != null && tokenDecimals.value !== undefined)

/** Token base units currently expressed by `model` (both modes), for display. */
const modelRaw = computed(() => {
	if (tokenDecimals.value === undefined) return null
	const read = readAmountText(String(model.value ?? ""), { rested: rested.value })
	if (!read.ok) return null
	// A token with no decimals clamps ".5" to "", which the parser refuses and the field reads as 0.
	return parseAmountToBaseUnits(clampDecimals(read.plain, tokenDecimals.value) || "0", tokenDecimals.value)
})

/** Token-mode conversion line — LIVE quote (display-only; freezing applies to
 *  the fiat-INPUT session, where the quote derives the send amount). Empty
 *  input shows the UNIT RATE, not a warning — "Price unavailable" is reserved
 *  for genuinely unpriced tokens (the pre-input warning was a bug). */
const unitRateLabel = computed(() => {
	if (!props.liveQuote || tokenDecimals.value === undefined) return null
	const unitMicro = tokenAmountToUsdMicro(10n ** BigInt(tokenDecimals.value), tokenDecimals.value, props.liveQuote.usd)
	return `1 ${symbolBlank.value ? "token" : props.token.symbol} ≈ ${formatUsdMicro(unitMicro)}`
})

const amountUsd = computed(() => {
	const usd = fiatMode.value ? fiatGuard.value?.frozenUsd : props.liveQuote?.usd
	if (typeof usd !== "number" || !modelRaw.value) return null
	return `≈ ${formatUsdMicro(tokenAmountToUsdMicro(modelRaw.value, tokenDecimals.value, usd))}`
})

const tokenModeFiatLabel = computed(() => {
	if (!props.liveQuote) return null
	if (modelRaw.value === null || modelRaw.value === 0n) return unitRateLabel.value
	return amountUsd.value
})

const conversionTitle = computed(() => (props.proxyTicker ? `Priced via ${props.proxyTicker}, at today's rate` : "At today's rate"))

/** What Max fills, as its spoken name says it; the side's own balance is printed by the From choice. */
const maxLabel = computed(() => {
	const balance =
		props.balanceState === "read" && props.token
			? sideBalanceText(props.balanceRawByType, tokenDecimals.value, props.token.symbol)
			: null
	return balance ? `Max: all of your ${props.side} ${balance}` : undefined
})

/** Fiat-mode secondary line: the DERIVED token amount that will send;
 *  the unit rate while the field is still empty. */
const derivedTokenLabel = computed(() => {
	if (modelRaw.value === null || (modelRaw.value === 0n && !fiatTerm.value)) return unitRateLabel.value
	return `≈ ${formatBaseUnits(modelRaw.value, tokenDecimals.value, { thousandsSep: ",", decimalSep: "." })} ${props.token?.symbol ?? ""}`
})

const plainAmount = (raw) => formatBaseUnits(raw, tokenDecimals.value, { thousandsSep: "", decimalSep: "." })

const writeModelFromRaw = (raw) => {
	writeAmount(plainAmount(raw))
}

let fiatLastText = ""
let fiatCommaPoint = false
/** Every write of the USD text goes through here, so its next edit starts from it. */
function writeFiat(text, point = false) {
	fiatLastText = text
	fiatCommaPoint = point
	fiatTerm.value = text
}

/** A USD reading takes a "0" before a bare point (`parseUsdToMicro` refuses ".5") and is cut to
 *  micro precision, rounding down; a text that needs neither stays as written. */
function usdText(text) {
	const read = readAmountText(text, { currency: "$" })
	if (!read.ok) return text
	const fixed = clampDecimals(read.plain.startsWith(".") ? `0${read.plain}` : read.plain, 6)
	return fixed === read.plain ? text : fixed
}

/** `typed`: a keystroke started the conversion, not Refresh quote. */
const scheduleConvert = ({ base = fiatGuard.value, typed = false } = {}) => {
	if (!base) return
	fiatGuard.value = { ...base, converting: true }
	clearTimeout(convertTimer)
	convertTimer = setTimeout(() => convert(typed), CONVERT_DEBOUNCE_MS)
}

function convert(typed) {
	const guard = fiatGuard.value
	if (!guard) return
	const read = readAmountText(fiatTerm.value, { currency: "$" })
	const raw = read.ok ? usdToTokenAmount(read.plain, tokenDecimals.value, guard.frozenUsd) : null
	if (raw !== null) {
		writeModelFromRaw(raw)
	} else {
		writeAmount("")
	}
	if (typed) emit("typed")
	fiatGuard.value = { ...guard, converting: false }
}

/** Lands a pending conversion now, as no keystroke. */
function landConversion() {
	if (!fiatGuard.value?.converting) return
	clearTimeout(convertTimer)
	convert(false)
}

const handleFiatInput = (e) => {
	const next = nextAmountText({
		prior: fiatLastText,
		value: e.target.value,
		inputType: e.inputType,
		data: e.data,
		commaPoint: fiatCommaPoint,
		hint: readHint.value,
		currency: "$",
	})
	readHint.value = next.hint
	const text = usdText(next.text)
	// Before the write, so v-model's re-render finds the text in place and leaves the caret.
	showText(e.target, text)
	writeFiat(text, next.commaPoint && text.includes("."))
	scheduleConvert({ typed: true })
	emit("edit")
}

/** Entering fiat mode FREEZES the session quote: background refreshes never
 *  re-derive the send amount mid-edit. Leaving clears the guard. */
const toggleFiatMode = () => {
	if (!fiatMode.value) {
		if (!canUseFiatInput.value) return
		fiatMode.value = true
		fiatGuard.value = { frozenUsd: props.liveQuote.usd, frozenAt: Date.now(), converting: false }
		// Seed the fiat field from the current token amount at the frozen rate.
		writeFiat(
			modelRaw.value !== null && modelRaw.value > 0n
				? usdMicroToPlainString(tokenAmountToUsdMicro(modelRaw.value, tokenDecimals.value, props.liveQuote.usd))
				: "",
		)
	} else {
		fiatMode.value = false
		fiatGuard.value = null
		clearTimeout(convertTimer)
	}
	readHint.value = null
	// The note names what was typed in the other unit; kept, it would hold the figure's slot all session.
	wasClamped.value = false
	emit("picked")
}

/** A token swap mid-fiat-session would silently keep the OLD token's frozen
 *  quote (and could leave fiat mode active with the toggle hidden for an
 *  unpriced successor) — exit fiat mode whenever the token identity changes.
 *  Identity is chainId + contract: the same address on another chain is a
 *  DIFFERENT token (and a different price-map entry). */
watch(
	() => (props.token ? `${props.token.chainId}:${props.token.contract}` : null),
	(next, prev) => {
		if (next === prev || !fiatMode.value) return
		exitFiatMode({ clearAmount: true })
	},
)
/** Quote lost mid-session: the toggle hides and requote is a no-op without a
 *  live quote — fiat mode would be stuck. Exit instead. */
watch(
	amountUsd,
	(figure) => {
		usdFigure.value = figure
	},
	{ immediate: true },
)
watch(canUseFiatInput, (can) => {
	if (!can && fiatMode.value) exitFiatMode({ clearAmount: true })
})
// After the render, so each ruler holds what its line shows; the unit switch takes the field's width.
watch(
	[
		model,
		fiatTerm,
		isFocused,
		fiatMode,
		canUseFiatInput,
		derivedTokenLabel,
		() => fiatGuard.value?.converting,
		() => refusal.value?.testid,
	],
	fitLines,
	{ flush: "post" },
)
/**
 * Watch-driven exits are FAIL-CLOSED: they also clear the amount. Leaving the
 * fiat-derived token amount sendable after the session's basis vanished (quote
 * lost/expired, token swapped) would silently convert a blocked fiat submit
 * into an allowed token-mode submit of a possibly-stale derivation. The
 * user-driven toggle exit keeps the amount.
 */
function exitFiatMode({ clearAmount = false } = {}) {
	fiatMode.value = false
	fiatGuard.value = null
	readHint.value = null
	clearTimeout(convertTimer)
	if (clearAmount) {
		writeAmount("")
		writeFiat("")
	}
}

/** Parent-driven re-freeze after a stale/moved-quote block: re-derives the
 *  send amount at the CURRENT quote — the user sees the new derived token
 *  amount before confirming. */
const refreezeQuote = () => {
	if (!fiatMode.value || !props.liveQuote) return
	// Handed over, not written first: `fiatGuard.value` reads the page's old quote until it re-renders.
	scheduleConvert({ base: { frozenUsd: props.liveQuote.usd, frozenAt: Date.now(), converting: false } })
}
defineExpose({
	refreezeQuote,
	focusAmount: () => handleFocus(),
	/** Ends a USD session keeping the token amount it settled on, so a write from the page outlives
	 *  it; one still converting keeps none, since its amount is not the figure typed last. */
	exitFiat: () => {
		if (fiatMode.value) exitFiatMode({ clearAmount: Boolean(fiatGuard.value?.converting) })
	},
	/** Lands a pending conversion now, as no keystroke: an estimate that starts at once must read the
	 *  amount of the figure typed last, not the one before it. */
	convertNow: landConversion,
})

onBeforeUnmount(() => {
	clearTimeout(convertTimer)
	document.fonts?.removeEventListener("loadingdone", fitLines)
})

const handleFocus = () => {
	if (props.tokenBalanceByType) inputEl.value.focus()
}

const handleMax = () => {
	if (!props.tokenBalanceByType) return
	if (fiatMode.value) {
		handleFiatBalanceAction(1n)
		return
	}
	if (props.balanceRawByType == null || tokenDecimals.value === undefined) return
	// Max's click stops short of the card's focus, so no blur rests the amount: it is written at rest,
	// in one write, as `model.value` reads the page's old value until the page re-renders.
	writeAmount(restingAmount(plainAmount(BigInt(props.balanceRawByType)), tokenDecimals.value), { atRest: true })
	readHint.value = null
	emit("edit")
	emit("picked")
}

/** Fiat-mode Max/Half: bigint-exact from the RAW balance — the sent amount is
 *  balance-derived (÷ divisor, round-down); the fiat figure is display-only. */
const handleFiatBalanceAction = (divisor) => {
	const guard = fiatGuard.value
	if (!guard || props.balanceRawByType == null) return
	const raw = BigInt(props.balanceRawByType) / divisor
	writeModelFromRaw(raw)
	writeFiat(usdMicroToPlainString(tokenAmountToUsdMicro(raw, tokenDecimals.value, guard.frozenUsd)))
	readHint.value = null
	fiatGuard.value = { ...guard, converting: false }
	clearTimeout(convertTimer)
	emit("edit")
	emit("picked")
}
</script>

<template>
	<Flex @click="handleFocus" gap="8" direction="column" :class="$style.wrapper">
		<!-- Max sits over the unit switch, before the field in reading and Tab order. -->
		<Flex align="center" justify="between" gap="8">
			<span :id="labelId" :class="$style.label">Amount</span>
			<button
				type="button"
				:disabled="!tokenBalanceByType"
				:aria-label="maxLabel"
				@click.stop="handleMax"
				data-testid="send-amount-max"
				:class="$style.action_link"
			>
				Max
			</button>
		</Flex>
		<Flex direction="column" gap="4">
			<Flex ref="amountRow" gap="8" justify="between" data-testid="send-amount-row">
				<div :class="$style.field_line">
					<input
						v-if="fiatMode"
						ref="inputEl"
						v-model="fiatTerm"
						@input="handleFiatInput"
						@keydown.enter="handleFiatEnter"
						@focus="handleAmountFocus"
						@blur="handleFiatBlur"
						:disabled="!tokenBalanceByType"
						placeholder="0.00"
						:aria-labelledby="labelId"
						:aria-invalid="exceedsBalance"
						:aria-describedby="refusal ? refusalId : undefined"
						data-testid="send-amount-fiat-input"
						:class="[$style.input_field, $style.field_type]"
						:style="{ '--hero-scale': fieldScale }"
					/>
					<input
						v-else
						ref="inputEl"
						:value="model"
						@input="handleAmountInput"
						@keydown.enter="handleAmountEnter"
						@focus="handleAmountFocus"
						@blur="handleAmountBlur"
						:disabled="!tokenBalanceByType"
						placeholder="0.00"
						:aria-labelledby="labelId"
						:aria-invalid="exceedsBalance"
						:aria-describedby="refusal ? refusalId : undefined"
						data-testid="send-amount-input"
						:class="[$style.input_field, $style.field_type]"
						:style="{ '--hero-scale': fieldScale }"
					/>
					<!-- The fit's ruler: it shares the field's `field_type` class, or the two widths part. -->
					<span aria-hidden="true" :class="$style.ruler"><span ref="fieldRuler" :class="$style.field_type">{{ fiatMode ? fiatTerm : model }}</span></span>
				</div>
				<button
					v-if="canUseFiatInput"
					type="button"
					@click.stop="toggleFiatMode"
					@keydown.enter="refuseRepeatEnter"
					data-testid="send-amount-fiat-toggle"
					:title="fiatMode ? `Type in ${symbolBlank ? 'token' : token.symbol}` : 'Type in USD'"
					:class="$style.unit_pair"
				>
					<span :class="!fiatMode && $style.unit_on">{{ symbolBlank ? "Token" : token.symbol }}</span>
					<span :class="$style.unit_sep">/</span>
					<span :class="fiatMode && $style.unit_on">USD</span>
				</button>
			</Flex>

			<span v-if="fiatMode && derivedOwnRow && !refusal" :class="$style.conversion">
				<Skeleton v-if="fiatGuard?.converting" :width="72" :height="10" data-testid="send-amount-converting" />
				<span v-else-if="derivedTokenLabel" :title="conversionTitle" data-testid="send-amount-derived" :class="$style.derived_type" :style="{ '--hero-scale': derivedScale }">{{
					derivedTokenLabel
				}}</span>
			</span>

			<!-- The line under the field: its figure, or a refusal in its place. -->
			<span ref="conversionEl" :class="[$style.conversion, (fiatMode || refusal) && $style.conversion_fit]" data-testid="send-amount-meta">
				<Text v-if="refusal" :id="refusalId" variant="body" color="txt-danger" role="alert" :data-testid="refusal.testid">{{ refusal.text }}</Text>
				<template v-else-if="fiatMode">
					<template v-if="!derivedOwnRow">
						<Skeleton v-if="fiatGuard?.converting" :width="72" :height="10" data-testid="send-amount-converting" />
						<span v-else-if="derivedTokenLabel" :title="conversionTitle" data-testid="send-amount-derived" :class="$style.derived_type" :style="{ '--hero-scale': derivedScale }">{{
							derivedTokenLabel
						}}</span>
					</template>
				</template>
				<template v-else>
					<span v-if="tokenModeFiatLabel" :title="conversionTitle" data-testid="send-amount-fiat-label" :class="$style.fiat_label">{{
						tokenModeFiatLabel
					}}</span>
				</template>
				<!-- Here wherever the line is drawn, in the meta line's own mono 13 px, so a shortened line is fitted again. -->
				<span v-if="fiatMode && derivedTokenLabel" aria-hidden="true" :class="$style.ruler"><span ref="derivedRuler" :class="$style.derived_type">{{ derivedTokenLabel }}</span></span>
			</span>
		</Flex>
	</Flex>
</template>

<style module>
.wrapper {
	width: 100%;

	cursor: text;
	padding: 8px 0;
}

/* The line keeps the full size's height and baseline while the amount's type shrinks, so nothing
 * below it moves. */
.field_line {
	composes: type--amount-hero from global;
	position: relative;
	flex: 1;
	min-width: 0;

	white-space: nowrap;
}

/* A zero-width strut at the full size, with the input's vertical padding. The unit toggle holds
 * one too, so its label sits on the amount's baseline and its box, the press target, still fills
 * the row. Face and weight come from the two hosts' roles. */
.field_line::after,
.unit_pair::before {
	content: "\200b";
	display: inline-block;
	width: 0;
	padding-block: 1px;

	font-size: 40px;
}

.input_field {
	width: 100%;
	/* The browsers' own, stated because the strut copies it. */
	padding-block: 1px;

	color: var(--txt-primary);

	&::placeholder {
		color: var(--txt-tertiary);
	}
}

.field_type {
	composes: type--amount-hero from global;
	font-size: calc(40px * var(--hero-scale, 1));
}

.ruler {
	position: absolute;
	width: 0;
	height: 0;
	overflow: hidden;
	visibility: hidden;
	pointer-events: none;
}

.ruler > span {
	position: absolute;
}

.unit_pair {
	composes: type--label-section from global;
	flex: none;
	line-height: inherit;
	background: none;
	color: var(--txt-tertiary);
	cursor: pointer;
	user-select: none;
}

.unit_on {
	color: var(--nulo-accent);
	text-decoration: underline;
	text-underline-offset: 3px;
}

.unit_sep {
	margin: 0 2px;
}

.label {
	composes: type--label-section from global;
	color: var(--nulo-secondary);
}

.conversion {
	composes: type--meta from global;
	color: var(--nulo-secondary);
}

/* "≈" stays with its figure. */
.fiat_label {
	white-space: nowrap;
}

/* The derived line's room is the line under the field, drawn there or not. */
.conversion_fit {
	flex: 1;
	min-width: 0;
}

.derived_type {
	font-size: calc(13px * var(--hero-scale, 1));
	white-space: nowrap;
}

.action_link {
	composes: type--label-section from global;
	line-height: inherit;
	background: none;
	color: var(--nulo-accent);
	cursor: pointer;

	transition: opacity 0.2s var(--bezier);

	&:hover {
		text-decoration: underline;
	}
}

.unit_pair:focus-visible,
.action_link:focus-visible {
	outline: 2px solid var(--nulo-accent);
	outline-offset: 2px;
}

</style>
