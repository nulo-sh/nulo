<route lang="json">
{
	"meta": {
		"isAuthRequired": true,
		"showBottomNav": true
	}
}
</route>

<script setup lang="ts">
/** Vendor */
import type { ComponentPublicInstance } from "vue"

/** Components */
import TokenList from "../components/modules/holdings/TokenList.vue"

/** Services */
import { ConfigServiceClient } from "@/wallet/services/config/client"
import { PriceServiceClient } from "@/wallet/services/price/client"
import { TaskServiceClient } from "@/wallet/services/task/client"
import { TokenBalanceServiceClient } from "@/wallet/services/token-balance/client"
import type { TokenBalanceInfo } from "@/wallet/services/token-balance/spec"
import { TokenServiceClient } from "@/wallet/services/token/client"
import { OperationJournalServiceClient } from "@/wallet/services/operation-journal/client"

/** Utils */
import { managers } from "@/utils/core"
import { pluralize } from "@/utils/plural"
import { aggregateFiat, awaitingFirstPriceAnswer, pricesUnavailable } from "@/utils/token-aggregate"
import { fitHero } from "@/utils/hero-fit"
import { heroRoom, rulerWidth } from "@/utils/hero-ruler"

/** Composables */
import { useBalanceTasks } from "@/composables/useBalanceTasks"
import { useConfigRead } from "@/composables/useConfigRead"
import { pinScopeOf, usePinnedTokens } from "@/composables/usePinnedTokens"
import { usePrices } from "@/composables/usePrices"
import { type TokenBalanceSnapshotState, useTokenBalanceSnapshot } from "@/composables/useTokenBalanceSnapshot"
import { useTokenImport } from "@/composables/useTokenImport"
import { useJournalMirror } from "@/composables/useJournalMirror"
import { useParkedAdds } from "@/composables/useParkedAdds"
import { useSeedStatus } from "@/composables/useSeedStatus"

/** Store */
import { useAppStore } from "@/stores/app.store"
import { usePopupStore } from "@/stores/popup.store"
const appStore = useAppStore()
const popupStore = usePopupStore()

const activeChainId = () => appStore.network?.chainId

const rows = ref<TokenBalanceInfo[]>([])
const balancesState = ref<TokenBalanceSnapshotState>("loading")
const isLoading = computed(() => balancesState.value === "loading")
const error = computed(() => balancesState.value === "unavailable")
const tokenBalanceService = new TokenBalanceServiceClient()
const balances = useTokenBalanceSnapshot({
	client: tokenBalanceService,
	live: appStore,
	rows,
	state: balancesState,
	added: "replace",
})
tokenBalanceService.onTokenBalanceAdded.add(balances.onBalanceAdded)
tokenBalanceService.onTokenBalanceUpdated.add((tb) => balances.inActiveScope(tb) && balances.onBalanceUpdated(tb))
tokenBalanceService.onTokenBalanceDeleted.add(balances.onBalanceDeleted)
void balances.fetchTokenBalances()

const taskService = new TaskServiceClient()
const balanceTasks = useBalanceTasks({ client: taskService, account: () => appStore.account?.address })
taskService.onTaskCreated.add(balanceTasks.onTaskCreated)
taskService.onTaskUpdated.add(balanceTasks.onTaskUpdated)
taskService.onTaskDeleted.add(balanceTasks.onTaskDeleted)
/** A refused read costs only the refresh dot; a reconnect or a scope change reads again. */
const readTasks = () => void balanceTasks.snapshot().catch(() => undefined)
taskService.onConnected.add(readTasks)
readTasks()
const refreshing = computed(() => rows.value.some((tb) => balanceTasks.isUpdating(tb.id)))

const priceService = new PriceServiceClient()
const prices = usePrices(priceService)
const fiatOf = prices.fiatOfRow
const usdRateOf = (tb: TokenBalanceInfo) => prices.quoteFor(tb.token.chainId, tb.token.contract)?.usd
const isFlaggedAddress = (address: string) => prices.isFlagged({ chainId: activeChainId(), contract: address })

const showFiatValues = ref(true)
const dustThresholdUsd = ref(0)
const configService = new ConfigServiceClient()
configService.onUpdate.add(onConfigUpdate)
function onConfigUpdate(prop: { key: string; value: unknown }) {
	if (prop.key === "showFiatValues") showFiatValues.value = prop.value !== false
	if (prop.key === "incomingDustUsdThreshold") dustThresholdUsd.value = Number(prop.value) || 0
}
// One reader per key, so a dust read that hangs or fails never holds the fiat switch back.
const fiatRead = useConfigRead(
	configService,
	() => configService.getValue("showFiatValues"),
	(v, updatedSince) => {
		if (!updatedSince("showFiatValues")) showFiatValues.value = v !== false
	},
)
const dustRead = useConfigRead(
	configService,
	() => configService.getValue("incomingDustUsdThreshold"),
	(v, updatedSince) => {
		if (!updatedSince("incomingDustUsdThreshold")) dustThresholdUsd.value = Number(v) || 0
	},
)
void fiatRead.read()
void dustRead.read()

const pins = usePinnedTokens({
	preferences: managers.uiPreference,
	getScope: () => pinScopeOf(appStore.profile?.id, activeChainId()),
	knownContracts: () => new Set(rows.value.map((tb) => tb.token.contract)),
})
void pins.refresh()

const aggregateMicro = computed(() => aggregateFiat(rows.value, fiatOf))
/** Home's unavailable state, from the first price answer on: before it no quote has had a chance. */
const unavailable = computed(() => showFiatValues.value && prices.settled.value && pricesUnavailable(rows.value, fiatOf, prices))
/** A list that failed to read has no total, whatever rows live events stored since. */
const totalUnknown = computed(() => error.value || unavailable.value)
const totalDisplay = computed(() => (totalUnknown.value ? "—" : prices.formatUsdMicro(aggregateMicro.value)))
/** An unread list has no total yet, so the skeleton stands from the start, not from the first rows. */
const awaitingPrices = computed(
	() => showFiatValues.value && !error.value && (isLoading.value || awaitingFirstPriceAnswer(rows.value, prices)),
)

const tokenService = new TokenServiceClient()
const importer = useTokenImport({ tokenService, tokenBalanceService, taskService })

const journalService = new OperationJournalServiceClient()
const imports = useJournalMirror({
	read: () => journalService.getOperations({ kind: "token_import" }),
	accept: (op) => op.kind === "token_import",
	place: "back",
})
journalService.onOperationAdded.add(imports.onOperationAdded)
journalService.onOperationUpdated.add(imports.onOperationUpdated)
journalService.onOperationDeleted.add(imports.onOperationDeleted)
const readImports = () => void imports.resnapshot().catch(() => undefined)
journalService.onConnected.add(readImports)
readImports()
const parked = useParkedAdds({
	client: tokenService,
	records: () => imports.rows.value,
	scope: () => ({ accountAddress: appStore.account?.address, profileId: appStore.profile?.id, networkId: appStore.network?.id }),
})
/** The list's tokens of a contract version this device has not verified yet. */
const seed = useSeedStatus({
	client: tokenService,
	getScope: () => {
		const profileId = appStore.profile?.id
		const chainId = activeChainId()
		return profileId === undefined || chainId === undefined ? undefined : { profileId, chainId }
	},
})
const listed = computed(() => seed.entries.value.filter((entry) => entry.status === "downloading" || entry.status === "download-failed"))
void seed.refresh()
const adding = ref("")
const addRefusal = ref<{ address: string; message: string }>()
/** Bumped by each add and each scope change: an add whose screen is gone touches nothing. */
let addRun = 0
const tokenList = useTemplateRef<{ focusToken: (tokenId: number) => void }>("tokenList")

/** A flagged address keeps the popup, and so does an unread signed list: it cannot show an address
 *  is unflagged. */
async function addPasted(address: string) {
	if (adding.value) return
	if (!prices.mapped.value || isFlaggedAddress(address)) return popupStore.open("new_token", { address })
	const mine = ++addRun
	addRefusal.value = undefined
	adding.value = address
	const outcome = await importer.importPasted(address)
	if (mine !== addRun) return
	adding.value = ""
	if (outcome.kind === "refused" && outcome.inScope) addRefusal.value = { address, message: outcome.message }
	if (outcome.kind !== "added" || !outcome.inScope) return
	await nextTick()
	if (mine === addRun) tokenList.value?.focusToken(outcome.token.id)
}

const summary = useTemplateRef<ComponentPublicInstance>("summary")
const totalRuler = useTemplateRef<HTMLElement>("totalRuler")
const metaLine = useTemplateRef<HTMLElement>("metaLine")
/** No count until the list answers: an unread list is not an empty one. */
const summaryMeta = computed(() => {
	if (isLoading.value || error.value) return ""
	if (unavailable.value) return "Prices unavailable"
	return `${rows.value.length} ${pluralize(rows.value.length, "token", "tokens")}`
})
/** The total's type as a fraction of its 26 px: full size while it fits beside the meta line,
 *  then the largest that does, with no floor, so no digit is ever hidden. */
const totalScale = ref(1)
/** The space, in px, a shrunk total keeps before the meta line: `.summary_amount_shrunk`'s margin.
 *  A total that fits at full size has none. */
const TOTAL_GAP = 8
/** Measured widths are rounded to layout units (1/60 px in Firefox), so a total the line lays out
 *  exactly beside the meta can measure a hair over the room the two leave it. */
const LAYOUT_ROUNDING = 0.05
// jsdom has no ResizeObserver; there the fit still runs on each render.
const summaryResizes = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(fitTotal)
const summaryLine = () => summary.value?.$el as HTMLElement | undefined
function fitTotal() {
	const line = summaryLine()
	const form = totalRuler.value
	const meta = metaLine.value
	if (!line || !form || !meta) return
	// The meta line never wraps or shrinks, so its own box is the width it keeps.
	const room = heroRoom(line) - meta.getBoundingClientRect().width
	if (rulerWidth(form, 1) <= room + LAYOUT_ROUNDING) {
		totalScale.value = 1
		return
	}
	totalScale.value = fitHero(1, (_, scale) => rulerWidth(form, scale), Math.max(room - TOTAL_GAP, 1)).scale
}

// The summary renders only while logged in, which may begin after the page mounts.
watch(
	summaryLine,
	(line, previous) => {
		if (previous) summaryResizes?.unobserve(previous)
		if (line) summaryResizes?.observe(line)
	},
	{ flush: "post", immediate: true },
)
// After the render, so the ruler holds the figure the line shows.
watch([summary, totalDisplay, summaryMeta], fitTotal, { flush: "post" })

watch(
	() => [appStore.profile?.id, appStore.account?.address, appStore.network?.chainId],
	() => {
		rows.value = []
		balancesState.value = "loading"
		// The add's wait ends with its screen; a profile switch would otherwise never send its row.
		addRun++
		importer.abort()
		adding.value = ""
		addRefusal.value = undefined
		void balances.fetchTokenBalances()
		readTasks()
		// The worker reads one profile's journal: another profile's parked adds need a read of their own.
		readImports()
		void pins.refresh()
		void seed.refresh()
	},
)

onMounted(() => {
	fitTotal()
	document.fonts?.addEventListener("loadingdone", fitTotal)
})

onBeforeUnmount(() => {
	summaryResizes?.disconnect()
	document.fonts?.removeEventListener("loadingdone", fitTotal)
	balances.dispose()
	tokenBalanceService.disconnect()
	balanceTasks.dispose()
	taskService.disconnect()
	prices.dispose()
	priceService.disconnect()
	configService.disconnect()
	fiatRead.dispose()
	dustRead.dispose()
	pins.dispose()
	importer.dispose()
	imports.dispose()
	journalService.disconnect()
	parked.dispose()
	seed.dispose()
	tokenService.disconnect()
})
</script>

<template>
	<Flex v-if="appStore.isLogined" direction="column" :class="$style.wrapper" data-testid="holdings-page">
		<Flex direction="column" gap="16" :class="$style.content">
			<Flex ref="summary" justify="between" :class="$style.summary" data-testid="holdings-summary">
				<span
					v-if="showFiatValues"
					data-testid="holdings-total"
					:aria-busy="awaitingPrices || undefined"
					:class="[$style.summary_amount, { [$style.summary_amount_shrunk]: totalScale < 1 }]"
				>
					<Skeleton v-if="awaitingPrices" :width="96" :height="26" data-testid="holdings-total-loading" :class="$style.total_skeleton" />
					<span v-else :class="$style.summary_fit" :style="{ '--hero-scale': totalScale }" :aria-hidden="totalUnknown || undefined">{{ totalDisplay }}</span>
				</span>
				<span ref="metaLine" data-testid="holdings-meta" :class="$style.summary_meta">{{ summaryMeta }}</span>
				<!-- The fit's ruler: the total in the line's classes at full size, clipped to nothing, never drawn. -->
				<span v-if="showFiatValues" aria-hidden="true" :class="$style.summary_ruler">
					<span :class="[$style.summary_amount, $style.summary_ruler_total]">
						<span ref="totalRuler" :class="$style.summary_fit">{{ totalDisplay }}</span>
					</span>
				</span>
			</Flex>

			<LoadingState v-if="isLoading" label="LOADING HOLDINGS" />
			<span v-else-if="error" :class="$style.error" data-testid="holdings-error">Couldn't load holdings</span>
			<TokenList
				v-else
				ref="tokenList"
				:rows="rows"
				:pinnedContracts="pins.pinnedContracts.value"
				:fiatOf="fiatOf"
				:usdRateOf="usdRateOf"
				:dustThresholdUsd="dustThresholdUsd"
				:isFlagged="isFlaggedAddress"
				:refreshing="refreshing"
				:adding="adding"
				:addRefusal="addRefusal"
				keepSearchedRow
				:parked="parked.rows.value"
				:listed="listed"
				@addToken="addPasted"
				@retryParked="parked.retry"
				@removeParked="parked.remove"
				@retryListed="seed.retry"
			/>
		</Flex>
	</Flex>
</template>

<style module>
.wrapper {
	flex: 1;
	overflow: auto;
	background: var(--app-bg);
	scrollbar-gutter: stable;
}

.content {
	--page-gutter: 24px;
	padding: 16px var(--page-gutter) var(--nav-clearance);
}

.summary {
	align-items: baseline;
	padding-bottom: 4px;
}

.summary_amount {
	composes: type--amount-total from global;
	font-size: 26px;
	color: var(--txt-primary);
}

.summary_amount_shrunk {
	margin-right: 8px;
}

/* Centred on the figure's line box, so the summary keeps its height when the figure lands. */
.total_skeleton {
	vertical-align: middle;
}

/* The figure scales down from the total's size, while its line keeps the full size's height; the
   role composes here too, so its em tracking computes at the fitted size. */
.summary_fit {
	composes: type--amount-total from global;
	font-size: calc(1em * var(--hero-scale, 1));
}

.summary_ruler {
	position: absolute;
	width: 0;
	height: 0;
	overflow: hidden;
	visibility: hidden;
	pointer-events: none;
}

.summary_ruler_total {
	position: absolute;
	white-space: nowrap;
}

.summary_meta {
	composes: type--meta from global;
	/* Empty while the list loads, and the list below must not move when the count arrives. */
	min-height: 1lh;
	/* One row: a long total shrinks to leave the count whole. */
	flex-shrink: 0;
	white-space: nowrap;
	color: var(--nulo-secondary);
}

.error {
	composes: type--body from global;
	color: var(--txt-danger);
}
</style>
