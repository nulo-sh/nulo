<!-- Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0. -->
<script setup>
/** Components */
import FeeMethodRow from "./FeeMethodRow.vue"
import FeeCostReadout from "./FeeCostReadout.vue"
import FeeAmount from "@/components/composite/FeeAmount.vue"
import mark from "@/components/composite/send/publish-mark.module.css"
import FeePriorityRow from "./FeePriorityRow.vue"
import FeeMethodSelector from "./FeeMethodSelector.vue"
import FeeMethodRadios from "./FeeMethodRadios.vue"

/** Vendor */
import { getRandomHex } from "@/wallet/utils"
import { sameFieldAddress } from "@nulo/wallet-bridge"

/** Utils */
import { managers } from "@/utils/core"
import { offersSponsoredFpc } from "@/wallet/services/fpc/sponsored-fpc-chains"

/** Services */
import { FpcServiceClient } from "@/wallet/services/fpc/client"
import { PriceServiceClient } from "@/wallet/services/price/client"

/** Helpers */
import {
	buildFeeMethods,
	feeJuiceBridgeUrl,
	feePayerOf,
	feeQuestionKey,
	formatGasBalance,
	liveFeeScope,
	settingsForMethod,
	shortfallFigures,
} from "@/utils/fee/fee-helpers"
import { feeDisplay, feeText } from "@/utils/fee-estimation"
import { feeWarningShort, payerKindOf, publishFacts } from "@/utils/fee/publish-facts"
import { applyFpcEdits } from "@/utils/fee/fee-privacy"
import { usePrices } from "@/composables/usePrices"
import { useSponsorVerdicts, watchSponsorVerdicts } from "@/composables/useSponsorVerdicts"
import { useFeeSnapshot, watchFeeSnapshot } from "@/composables/useFeeSnapshot"
import { useAppFeeSelection, useSendFeeSelection } from "@/composables/useFeeSelection"

/** Composables */
import { useToast } from "@/composables/toast"
const { openToast } = useToast()

/** Stores */
import { useBalancesStore } from "@/stores/balances.store"
const balancesStore = useBalancesStore()

const props = defineProps({
	profile: { type: Object },
	network: { type: Object },
	account: { type: Object },
	feeEstimate: { type: Object, default: null },
	isEstimating: { type: Boolean, default: false },
	isQueued: { type: Boolean, default: false },
	/** Passed to the cost row: whether a queued send can still go out from this surface. */
	offersQueue: { type: Boolean, default: true },
	/** When mounted inside another bordered container (e.g. execute window's
	 *  operation card), the outer wrapper's own border + overflow:hidden
	 *  clash with the parent's border. Passing embedded=true strips the root
	 *  border so the parent can own the single border. */
	embedded: { type: Boolean, default: false },
	/** A method the dApp asked for by naming the account itself as payer ("fj" is the one shape):
	 *  the card shows it, its balance and its cost, and offers no other — the user's saved choice
	 *  and the network's default never replace it. */
	lockedMethod: { type: String, default: null },
	/** "private" | "public" — the side the transfer spends from. Non-null only on the Send page, where
	 *  the fee source follows it and the payers show as radios; null keeps the dApp windows'
	 *  one-pick-per-account behaviour and their menu. */
	originPrivacy: { type: String, default: null },
	/** The transaction the fee is for, less its fee settings; a change is a new transaction. */
	txShape: { type: String, default: "" },
	/** Send's privacy warning while the payer in effect names the account. */
	warning: { type: String, default: null },
	/** Outside Send: a short sponsor's selection falls to the next payer of Send's public-side walk
	 *  instead of to nothing. For a transaction whose calls are public, where paying from the
	 *  account's own Fee Juice publishes nothing new. */
	fallsBack: { type: Boolean, default: false },
	/** `{ basis, cap }` in base units while the page offers to queue the send against a cap. */
	queuedCap: { type: Object, default: null },
	/** Send's amount field holds an amount; read only while the card reads what can pay. */
	amountTyped: { type: Boolean, default: false },
	/** Send only: what the person must enter before an estimate is asked (the cost row's `waitsFor`). */
	waitsFor: { type: String, default: null },
	/** The current input's estimate failed: the cost row offers `retryEstimate`. */
	estimateFailed: { type: Boolean, default: false },
	/** The running estimate has run long: the cost row offers `retryEstimate` beside its bar's place. */
	estimateSlow: { type: Boolean, default: false },
})

/** `reread`: the settings this card publishes next re-ask after an answer, so their estimate waits the pause. */
const emit = defineEmits(["retryEstimate", "reread"])

const settings = defineModel()

/** One-way child→parent flag: the selected fee-juice method has zero balance,
 *  so the account must bridge before it can pay. Drives the Send page's
 *  "get fee juice" CTA takeover. */
const needsFeeJuiceOut = defineModel("needsFeeJuice", { type: Boolean, default: false })

/** One-way child→parent: the method that pays, as `{ type, fpcId, isProtocol }`, or null while none
 *  does (pending, held, none). The parent reads the payer off the submitted settings; this only says
 *  whether the contract those settings name is one the wallet vouches for. */
const payerOut = defineModel("payer", { default: null })

/** One-way child→parent: the fee as "You pay" shows it. The review sheet repeats this value rather
 *  than pricing it again, since the page's own price client can hold a different quote. */
const feeDisplayOut = defineModel("feeDisplay", { default: null })

/** The queued cap's two figures as the card prices them, so a line elsewhere quotes the same dollars. */
const queuedCapFiguresOut = defineModel("queuedCapFigures", { default: null })

/** One-way child→parent: the fee read refused the account because its imported key does not open. */
const accountUnusableOut = defineModel("accountUnusable", { type: Boolean, default: false })

/** One-way child→parent: the notices this card shows, in its order, for a page that shows the card
 *  closed. Each is `FeeWords`, so the fee one names is drawn whole there too. */
const noticesOut = defineModel("notices", { type: Array, default: () => [] })

/** One-way child→parent, Send only: `"private_fpc"` while the account's private Fee Juice can take
 *  over a private send's fee that names the account, else null. `applyRemedy` picks it. */
const remedyOut = defineModel("remedy", { type: String, default: null })

const methodId = getRandomHex(6)

const snapshot = useFeeSnapshot(props, { store: balancesStore, selection: () => rules, accountUnusable: accountUnusableOut })
const { isInitComplete, gasBalances, registeredFpcs, snapshotCommitted, snapshotPending, isLoading, failure } = snapshot

const verdicts = useSponsorVerdicts({ isEstimating: () => props.isEstimating })
const { shortSponsorIds, setAsideSponsorIds, lastVerdict, verifyingSponsorId } = verdicts

/** This card's own FPC events, by id (`null` = deleted), applied over every store snapshot. The
 *  store's FPC list never hears those events and is re-copied on each commit, so a patch to
 *  `registeredFpcs` would not survive. Kept for the life of the card: an account switched away from
 *  and back to is served the store's retained list, and an id only ever names its own row. */
const fpcEdits = reactive(new Map())
const knownFpcs = computed(() => applyFpcEdits(registeredFpcs.value, fpcEdits))
const methodSelector = ref(null)
const lockedRow = ref(null)

/** The FPC list the store has read for the live identity. That read is never forced, so it usually
 *  lands well before the forced balance read lets the snapshot commit: the sponsor rows answer early. */
const earlyFpcs = computed(() => {
	const fpc = balancesStore.entry(liveFeeScope(props))?.fpc
	return fpc?.status === "ready" && fpc.data ? applyFpcEdits(fpc.data, fpcEdits) : null
})

/**
 * `methods` is what selections are resolved against. We pass `gasBalances`
 * only after init completes, so the loading-state items don't briefly flash
 * "no balance" before the first fetch returns.
 */
const methods = computed(() =>
	buildFeeMethods(knownFpcs.value, isInitComplete.value ? gasBalances.value : undefined, {
		shortSponsorIds,
		setAsideSponsorIds,
		verifyingSponsorId: verifyingSponsorId.value,
	}),
)

/** The rows on offer: `methods` once the live identity's snapshot is in. Before that, rows come
 *  from that identity's early FPC list alone, never another identity's, and load wherever no read
 *  has answered them. Display only: no selection is ever resolved against them. */
const menuMethods = computed(() => {
	if (snapshotCommitted.value) return methods.value
	const early = earlyFpcs.value
	return buildFeeMethods(early ?? [], undefined, {
		shortSponsorIds,
		setAsideSponsorIds,
		balancesPending: snapshotPending.value,
		fpcsPending: snapshotPending.value && !early,
		offersSponsor: props.network?.chainId !== undefined && offersSponsoredFpc(props.network.chainId),
	})
})

const selectedPriority = ref("normal")
const isMethodsDropdownOpen = ref(false)

const selectionInput = {
	props,
	snapshot,
	verdicts,
	knownFpcs,
	readFpcs: earlyFpcs,
	methods,
	getFeePicks: (profileId) => managers.uiPreference.getFeePicks(profileId),
	saveFeePick: (profileId, update) => managers.uiPreference.saveFeePick(profileId, update),
}
/** Chosen once: Send always passes an origin, the app windows never do. */
const onSend = props.originPrivacy !== null
const rules = onSend
	? useSendFeeSelection({ ...selectionInput, origin: () => props.originPrivacy })
	: useAppFeeSelection({ ...selectionInput, lockedMethod: () => props.lockedMethod, fallsBack: () => props.fallsBack })
const { effectiveMethod, previewMethod, held, sponsorShort, feeJuiceMissing } = rules

const feeJuiceBalanceFormatted = computed(() =>
	gasBalances.value && gasBalances.value.publicFeeJuice !== null ? formatGasBalance(gasBalances.value.publicFeeJuice) : null,
)
const privateFeeJuiceFormatted = computed(() =>
	gasBalances.value && gasBalances.value.privateFeeJuice !== null ? formatGasBalance(gasBalances.value.privateFeeJuice) : null,
)

/** Fee USD is derived LIVE from the estimate's raw FJ amount × the current
 *  usable AZTEC quote — an estimate-time snapshot would keep displaying a
 *  stale figure after the 3-min refresh moved the rate (or after the quote
 *  expired entirely, where the figure must disappear). */
const priceService = new PriceServiceClient()
const prices = usePrices(priceService)
const estimatedFeeDisplay = computed(() =>
	props.feeEstimate ? feeDisplay(props.feeEstimate.maxFee, prices.feeJuiceQuote.value?.usd) : null,
)
const queuedCapDisplay = computed(() => {
	if (!props.queuedCap) return null
	const usd = prices.feeJuiceQuote.value?.usd
	return { about: feeDisplay(props.queuedCap.basis, usd), cap: feeDisplay(props.queuedCap.cap, usd) }
})

const nudgeCopy = computed(() =>
	props.originPrivacy === "private"
		? {
				title: "You have no private Fee Juice yet",
				body: "A private send pays its fee from private Fee Juice, which keeps your address hidden. Bridge some to cover this send.",
				link: "Get private Fee Juice",
			}
		: { title: "You have no Fee Juice yet", body: "Bridge some to cover the network fee.", link: "Get Fee Juice" },
)
const feeJuiceUrl = computed(() => feeJuiceBridgeUrl(props.network?.chainId))

/** The paying method, or the saved pick's row while loading. */
const displayMethod = computed(() => effectiveMethod.value ?? previewMethod.value)

/** Send's read for the live identity is in flight; the app windows keep their own loading look.
 *  Priority needs no balance, so it answers before the read lands. */
const readPending = computed(() => onSend && snapshotPending.value)
const showsCostRows = computed(() => readPending.value || (Boolean(effectiveMethod.value) && !feeJuiceMissing.value))

/** Who pays the estimate the readout shows; an estimate shows only while a method is chosen. */
const feePayer = computed(() => {
	const m = effectiveMethod.value
	return feePayerOf(m && { type: m.type, isProtocol: m.fpc?.isProtocol }) ?? "self"
})

const SPONSOR_SHORT = "The sponsor you chose can't cover this fee right now."
/** The payer that takes over, named by kind: a sponsor's row title can be the short one's too. */
const takeoverName = (m) => {
	if (m?.type === "fj") return "Public Fee Juice"
	if (m?.type === "private_fpc") return "Private Fee Juice"
	return m?.type === "fpc" && m.fpc?.isProtocol === true ? "The default sponsor" : null
}
const sponsorShortText = computed(() => {
	const name = takeoverName(effectiveMethod.value)
	return name ? `${SPONSOR_SHORT} ${name} pays it instead.` : SPONSOR_SHORT
})

/** The account's own Fee Juice, read short of this estimate's fee while it pays. `lastRead` is the
 *  wallet's other read when the two still disagreed after a recheck: then the row warns, never refuses. */
const shortfall = computed(() => {
	const short = props.feeEstimate?.feeJuiceShortfall
	if (!short || effectiveMethod.value?.type !== "fj") return null
	return {
		...shortfallFigures(short, prices.feeJuiceQuote.value?.usd),
		lastRead: short.lastRead ? formatGasBalance(short.lastRead) : null,
	}
})
const unconfirmedText = (s) =>
	`Your balance couldn't be confirmed: one check found ${s.lastRead} FJ and a fresh one found ${s.balance} FJ. If the network refuses this send, nothing is charged.`

/** A confirmed shortfall against a figure that covered the fee: the worker's recheck has just read the
 *  balance afresh into its reader's cache, so an unforced read takes exactly that figure, once per
 *  estimate, and the two rows agree. Forcing would read the network a third time, maybe elsewhere. */
const rereadFor = new WeakSet()
watch(
	() => props.feeEstimate,
	(estimate) => {
		const short = estimate?.feeJuiceShortfall
		const cached = gasBalances.value?.publicFeeJuice
		if (!short || short.lastRead || cached == null || BigInt(cached) < BigInt(short.maxFee) || rereadFor.has(estimate)) return
		rereadFor.add(estimate)
		balancesStore
			.ensure(liveFeeScope(props), { legs: ["gas"] })
			.then(() => {
				emit("reread")
				snapshot.refreshGas()
			})
			.catch((error) => console.debug("Fee Juice re-read failed", { error }))
	},
)

/** `short` while the notice shows, `funded` while the sponsor a funded verdict named pays. */
const sponsorFunding = computed(() => {
	if (sponsorShort.value) return "short"
	const verdict = lastVerdict.value
	return verdict?.funded && effectiveMethod.value?.fpc?.id === verdict.fpcId ? "funded" : undefined
})

/** `undefined` until init commits a whole snapshot, so the parent never estimates against a partial one.
 *  The same object while the estimate it asks stays the same: each page asks again on a new one. */
const feeQuestion = computed((previous) => {
	if (!isInitComplete.value) return undefined
	const m = effectiveMethod.value
	const settings = m && settingsForMethod(m, selectedPriority.value, gasBalances.value)
	if (!settings) return undefined
	const key = feeQuestionKey(m, settings, gasBalances.value)
	return previous?.key === key ? previous : { settings, key }
})
const derivedSettings = computed(() => feeQuestion.value?.settings)

/** An app window cannot tell whether the app's calls are public, so it gives Send's warning for a
 *  private send, read off the same settings it submits: never absent while they pay from public Fee
 *  Juice. */
const appWarning = computed(() =>
	onSend ? null : feeWarningShort(publishFacts("private", "private", payerKindOf(derivedSettings.value, null))),
)

watch(
	feeJuiceMissing,
	(v) => {
		needsFeeJuiceOut.value = v
	},
	{ immediate: true },
)

// Sync the computed to v-model. No `immediate: true` — we don't want to
// clobber the parent's initial value on mount; only push when derivation
// produces a new result.
watch(derivedSettings, (val) => {
	settings.value = val
})
watch(
	effectiveMethod,
	(m) => {
		payerOut.value = m ? { type: m.type, fpcId: m.fpc?.id, isProtocol: m.fpc?.isProtocol === true, name: m.title } : null
	},
	{ immediate: true },
)
watch(
	queuedCapDisplay,
	(d) => {
		queuedCapFiguresOut.value = d
	},
	{ immediate: true },
)
watch(
	estimatedFeeDisplay,
	(d) => {
		feeDisplayOut.value = d
	},
	{ immediate: true },
)

/** The retry's button leaves with the failure, so a keyboard press keeps its place on the payer
 *  choice above, or on the locked method's row, which has none. */
const onRetryEstimate = (event) => {
	emit("retryEstimate")
	if (!event.currentTarget.matches(":focus-visible")) return
	if (methodSelector.value) methodSelector.value.focus()
	else lockedRow.value?.$el.focus()
}

const handleMethodPicked = (m) => {
	// A loading row is inert in the menu; this keeps it so for any other path a pick arrives on.
	if (m.checking) return
	verdicts.picked(m)
	rules.pick(m)
}

/** The private balance holds the fee estimated for the payer in use, or nothing has priced it yet.
 *  An approximation: the PrivateFPC's own estimate differs in gas and in its cap's multiplier. A zero
 *  balance is ruled out by the row's own `disabled`. */
const privateCoversFee = computed(() => {
	const balance = gasBalances.value?.privateFeeJuice
	const fee = props.feeEstimate?.maxFee
	return typeof balance === "string" && (!fee || BigInt(balance) >= BigInt(fee))
})

/** Only the PrivateFPC the wallet derives. Never a sponsor: Nulo's exists on some networks only, and
 *  a hand-added one may publish anything. Read from the rows at the press too, so a row that changed
 *  since is never picked. */
const privateTakeover = computed(() => {
	if (effectiveMethod.value?.type !== "fj" || !privateCoversFee.value) return null
	return methods.value.find((m) => m.type === "private_fpc" && m.fpc?.isProtocol === true && !m.disabled && !m.checking) ?? null
})
const remedyMethod = computed(() => (props.originPrivacy === "private" || (!onSend && !props.lockedMethod) ? privateTakeover.value : null))
watch(
	remedyMethod,
	(m) => {
		remedyOut.value = m ? "private_fpc" : null
	},
	{ immediate: true },
)
function applyRemedy() {
	const m = remedyMethod.value
	if (m) handleMethodPicked(m)
}
defineExpose({ applyRemedy, payerFocusTarget: () => methodSelector.value?.target?.() })

/** The pressed fix leaves with the warning, so the keyboard goes to the payer control. */
async function onWarningFix() {
	applyRemedy()
	await nextTick()
	methodSelector.value?.focus()
}

const onFpcUpdated = (fpc) => {
	const before = knownFpcs.value.find((f) => f.id === fpc.id)?.address ?? ""
	fpcEdits.set(fpc.id, fpc)
	// An address edit keeps the id, and the verdict was on the old contract.
	if (!sameFieldAddress(before, fpc.address ?? "")) verdicts.addressEdited(fpc.id)
	rules.fpcUpdated(fpc)
}
const onFpcDeleted = (fpc) => {
	const wasSelected = effectiveMethod.value?.fpc?.id === fpc.id
	// The store's FPC list never hears of a deletion, and the menu offers what that list holds.
	fpcEdits.set(fpc.id, null)
	if (!wasSelected) return
	rules.fpcDeleted()
	openToast({ kind: "success", label: "Selected FPC was deleted" })
}

const fpcService = new FpcServiceClient()
fpcService.onFpcDeleted.add(onFpcDeleted)
fpcService.onFpcUpdated.add(onFpcUpdated)

// Silent degraded notice: the store owns the capped-backoff retry loop (it
// runs while this card's retry-capable subscription holds the key), so the
// card's job is only to SHOW the degraded state and re-commit on recovery.
// Deliberately no user-facing retry affordance — nothing the user can do
// fixes a failed balance read, and the degraded state keeps the card
// operable meanwhile (sponsored methods stay usable; self-paid methods stay
// fail-closed until a read succeeds — see settingsForMethod).
const FEE_DATA_UNAVAILABLE = "Couldn't load fee data. Retrying in the background."
/** A thrown init never committed, so no store retry can reach it: nothing runs it again on its own. */
const FEE_INIT_FAILED = "Couldn't load fee data. Close and reopen to try again."
const PRIVATE_GAS_UNCHECKED = "Couldn't check your private Fee Juice. Pick a fee source to continue."

/** The info row's text. A hold with a healthy store is a read that came back without a balance —
 *  nothing is retrying, so the row never promises a retry: a private origin says what to do, and a
 *  public origin leaves the trigger's own "select a method" prompt to speak. The sponsor's notice
 *  speaks for a hold it caused. On Send, a failure's line waits out any read the bars stand for,
 *  and returns if that read fails. */
const statusNotice = computed(() => {
	if (failure.value && !readPending.value) return failure.value === "init" ? FEE_INIT_FAILED : FEE_DATA_UNAVAILABLE
	if (sponsorShort.value) return ""
	return held.value && props.originPrivacy === "private" ? PRIVATE_GAS_UNCHECKED : ""
})

const notices = computed(() => {
	const shown = []
	const plain = (text) => ({ text, figure: null })
	if (statusNotice.value) shown.push(plain(statusNotice.value))
	if (sponsorShort.value) shown.push(plain(sponsorShortText.value))
	if (shortfall.value?.lastRead) shown.push(plain(unconfirmedText(shortfall.value)))
	else if (shortfall.value) {
		const figure = feeText(shortfall.value.cost)
		shown.push({ text: `This send can cost up to ${figure}. You have ${shortfall.value.balance} FJ.`, figure })
	}
	if (feeJuiceMissing.value) shown.push(plain(nudgeCopy.value.title))
	return shown
})
const said = (shown) => shown.map((notice) => notice.text).join("\n")
watch(
	notices,
	(shown) => {
		if (said(shown) !== said(noticesOut.value)) noticesOut.value = shown
	},
	{ immediate: true },
)

// Keep this order: watchers one dependency triggers run in creation order.
watchFeeSnapshot(snapshot)
/** The degraded line promises a retry, and the settings a recovered read publishes can be the same
 *  object: an estimate that failed meanwhile is asked again. After the render, so `estimateFailed` is
 *  the page's answer to whatever the recovery changed. */
watch(
	failure,
	(now, before) => {
		if (before === "degraded" && now === null && props.estimateFailed) emit("retryEstimate")
	},
	{ flush: "post" },
)
watchSponsorVerdicts(verdicts, {
	verdict: () => props.feeEstimate?.sponsorFunding,
	txShape: () => props.txShape,
	priority: selectedPriority,
	isEstimating: () => props.isEstimating,
	rows: methods,
	payer: effectiveMethod,
	onShort: rules.onShort,
})
watch(
	() => [props.profile, props.network, props.account],
	async () => {
		// Close the gate NOW on a real identity change: if a same-identity
		// refresh is in flight, its commit is drift-guarded away — the old
		// identity's snapshot must not keep serving settings for the new one
		// in the meantime. (Fresh identity → fresh backoff is the store's
		// 0→1 retry-capable transition inside subscribeTo's resubscribe.)
		if (snapshot.invalidate()) verdicts.forget()
		await snapshot.run()
	},
)
onBeforeMount(async () => {
	console.debug(`[fee:${methodId}] mounting`)
	fpcService.connect()
	await snapshot.run()
})
onBeforeUnmount(() => {
	console.debug(`[fee:${methodId}] unmounting`)
	// Release before tearing down the clients: the store's retry loop for
	// this key must die with the card's subscription.
	snapshot.dispose()
	fpcService.disconnect()
	prices.dispose()
	priceService.disconnect()
})
</script>

<template>
	<Flex
		direction="column"
		:class="[$style.wrapper, embedded && $style.embedded]"
		data-testid="fee-settings-card"
		:data-origin="originPrivacy"
		:data-sponsor-funding="sponsorFunding"
		:data-read-pending="readPending || undefined"
	>
		<!-- A method the dApp asked for: shown, never a choice. -->
		<Flex v-if="lockedMethod" ref="lockedRow" tabindex="-1" align="center" justify="between" :class="[$style.card, $style.locked]" data-testid="send-fee-locked">
			<Text variant="label-section" color="primary">Fee</Text>
			<Text variant="name" color="primary" :class="$style.method_size">Public Fee Juice · set by the app</Text>
		</Flex>
		<template v-else-if="onSend">
			<FeeMethodRadios ref="methodSelector" :usd="prices.feeJuiceQuote.value?.usd" :modelValue="displayMethod" :methods="menuMethods" :pending="readPending" @update:modelValue="handleMethodPicked" />
			<!-- Mounted with the card for the page's life: a warning raised while the sheet is open is announced there. -->
			<div role="status" aria-live="polite" aria-atomic="true" :class="$style.warning_live" data-testid="send-fee-sheet-warning-live">
				<div v-if="warning" :class="mark.warning_box" data-testid="send-fee-sheet-warning">
					<Icon name="warning" size="14" aria-hidden="true" :class="mark.warning_mark" />
					<span :class="mark.warning_body">
						<span>{{ warning }}</span>
						<button v-if="remedyMethod" type="button" :class="mark.warning_fix" data-testid="send-fee-sheet-warning-fix" @click="onWarningFix">Pay it from private Fee Juice</button>
						<a v-else :href="feeJuiceUrl" target="_blank" rel="noopener noreferrer" :class="mark.warning_fix" data-testid="send-fee-sheet-warning-bridge">Get private Fee Juice</a>
					</span>
				</div>
			</div>
			<FeePriorityRow v-if="showsCostRows" v-model="selectedPriority" />
		</template>
		<FeeMethodSelector
			ref="methodSelector"
			v-else
			:modelValue="displayMethod"
			@update:modelValue="handleMethodPicked"
			:methods="menuMethods"
			:pending="readPending"
			@open="isMethodsDropdownOpen = true"
			@close="isMethodsDropdownOpen = false"
		/>
		<!-- Mounted with the card: a warning raised by a later pick is announced. -->
		<div v-if="!onSend" role="status" aria-live="polite" aria-atomic="true" :class="$style.app_warning_live" data-testid="app-fee-warning-live">
			<div v-if="appWarning" :class="mark.warning_box" data-testid="app-fee-warning">
				<Icon name="warning" size="14" aria-hidden="true" :class="mark.warning_mark" />
				<span :class="mark.warning_body">
					<span>{{ appWarning }}</span>
					<button v-if="remedyMethod" type="button" :class="mark.warning_fix" data-testid="app-fee-warning-fix" @click="onWarningFix">Pay it from private Fee Juice</button>
					<a v-else-if="!privateTakeover" :href="feeJuiceUrl" target="_blank" rel="noopener noreferrer" :class="mark.warning_fix" data-testid="app-fee-warning-bridge">Get private Fee Juice</a>
				</span>
			</div>
		</div>

		<!-- Mounted empty with the card, so a notice that lands in it is announced. -->
		<div role="status" aria-live="polite" aria-atomic="true" data-testid="fee-init-degraded-live">
			<Flex
				v-if="statusNotice"
				align="start"
				gap="6"
				wide
				:class="$style.detail_row"
				data-testid="fee-init-degraded"
			>
				<Icon name="info" size="14" color="primary" aria-hidden="true" />
				<Text variant="body" color="secondary" :style="{ paddingTop: '1px' }">
					{{ statusNotice }}
				</Text>
			</Flex>
		</div>

		<FeeMethodRow
			v-if="!onSend && !statusNotice"
			:method="effectiveMethod"
			:isLoading="isLoading"
			:feeJuiceBalanceFormatted="feeJuiceBalanceFormatted"
			:privateFeeJuiceFormatted="privateFeeJuiceFormatted"
		/>

		<!-- Mounted with the card in every state: a region created with its text in place may go unannounced. -->
		<div role="status" aria-live="polite" aria-atomic="true" data-testid="fee-sponsor-live">
			<Flex
				v-if="sponsorShort"
				align="start"
				gap="6"
				wide
				:class="$style.detail_row"
				data-testid="fee-sponsor-short"
			>
				<Icon name="info" size="14" color="primary" aria-hidden="true" />
				<Text variant="body" color="secondary" :style="{ paddingTop: '1px' }">
					{{ sponsorShortText }}
				</Text>
			</Flex>
			<Flex
				v-if="shortfall?.lastRead"
				align="start"
				gap="6"
				wide
				:class="$style.detail_row"
				data-testid="fee-juice-unconfirmed"
			>
				<Icon name="warning" size="14" color="secondary" aria-hidden="true" :class="$style.line_mark" />
				<Text variant="body" color="secondary" :style="{ paddingTop: '1px' }">{{ unconfirmedText(shortfall) }}</Text>
			</Flex>
			<Flex
				v-else-if="shortfall"
				align="start"
				gap="6"
				wide
				:class="$style.detail_row"
				data-testid="fee-juice-shortfall"
			>
				<Icon name="warning" size="14" color="secondary" aria-hidden="true" :class="$style.line_mark" />
				<Text variant="body" color="secondary" :style="{ paddingTop: '1px' }">
					This send can cost up to <FeeAmount :display="shortfall.cost" :class="[$style.fee_figure, $style.whole]" />. You have {{ shortfall.balance }} FJ.
				</Text>
			</Flex>
		</div>

		<Flex v-if="feeJuiceMissing" align="center" gap="8" :class="$style.detail_row" data-testid="send-fee-nudge">
			<Icon name="warning" size="14" color="secondary" :class="$style.nudge_mark" />
			<Flex direction="column" gap="2" :style="{ flex: 1, minWidth: 0 }">
				<Text variant="value" color="primary">{{ nudgeCopy.title }}</Text>
				<Text variant="caption" color="tertiary">{{ nudgeCopy.body }}</Text>
			</Flex>
			<a
				:href="feeJuiceUrl"
				target="_blank"
				rel="noopener noreferrer"
				:class="$style.get_fee_juice"
				data-testid="send-fee-get-juice"
			>{{ nudgeCopy.link }}</a>
		</Flex>

		<FeeCostReadout
			v-if="showsCostRows"
			:pending="readPending"
			:amountTyped="amountTyped"
			:waitsFor="waitsFor"
			:estimate="estimatedFeeDisplay"
			:isEstimating="isEstimating"
			:isQueued="isQueued"
			:offersQueue="offersQueue"
			:payer="feePayer"
			:queuedCap="queuedCapDisplay"
			:failed="estimateFailed"
			:slow="estimateSlow"
			@retry="onRetryEstimate"
		/>

		<FeePriorityRow v-if="!onSend && showsCostRows" v-model="selectedPriority" />
	</Flex>
</template>

<style module>
.wrapper {
	border: 1px solid var(--nulo-outline);
	overflow: hidden;
}

.embedded {
	border: none;
}

.card {
	padding: 12px;
}

/* Inset: the card's `overflow: hidden` would clip a ring drawn outside the row. */
.locked:focus-visible {
	outline: 2px solid var(--nulo-accent);
	outline-offset: -2px;
}

.method_size {
	font-size: 13px;
}

.detail_row {
	composes: detail_row from "./fee-shared.module.css";
}

.fee_figure {
	composes: fee_figure from "./fee-shared.module.css";
}

.whole {
	composes: whole from "./fee-shared.module.css";
}

/* The glyph's apex on the cap top of a 12 px line set 1 px down its row. */
.line_mark {
	flex: none;
	margin-top: 1.5px;
}

/* Beside the title's first line, its apex on that line's cap top, not centred on title and caption. */
.nudge_mark {
	flex: none;
	align-self: flex-start;
	margin-top: 0.5px;
}

/* Under the whole payer group, set off from its last row by the group's own space, so it reads as the
   pick's note and not that row's. Empty, it takes no space yet stays in the accessibility tree: a
   live region a screen reader never saw empty may not announce what lands in it. */
.warning_live:not(:empty) {
	padding-bottom: 12px;
}

/* Inside the card's 12 px gutter, under the payer control's own padding. */
.app_warning_live:not(:empty) {
	padding: 0 12px 12px;
}

.get_fee_juice {
	composes: type--label-section from global;
	color: var(--nulo-accent);
	white-space: nowrap;
	cursor: pointer;

	&:hover {
		text-decoration: underline;
	}
}
</style>
