<!-- Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0. -->
<script setup>
/** Components */
import { SectionLabel, Skeleton } from "@nulo/design"
import { Dropdown } from "@/components/ui/Dropdown"
import TokenCard from "./TokenCard.vue"
import TokenImportRow from "./TokenImportRow.vue"
import TokenSeedRow from "./TokenSeedRow.vue"
import PendingAddRow from "./PendingAddRow.vue"

/** Services */
import { TaskServiceClient } from "@/wallet/services/task/client"
import { TokenBalanceServiceClient } from "@/wallet/services/token-balance/client"
import { OperationJournalServiceClient } from "@/wallet/services/operation-journal/client"
import { PriceServiceClient } from "@/wallet/services/price/client"
import { TokenServiceClient } from "@/wallet/services/token/client"
import { parkedRefusalOf } from "@/wallet/services/token/spec"

/** Utils */
import { managers } from "@/utils/core"
import { journalRecordInScope } from "@/utils/activity-rows"
import { stringCompare } from "@/utils/string"
import { orderTokenRows } from "@/utils/token-order"
import { capHomeSlots, defaultKey, homeSlots, isDefaultPending, supersededImports } from "./home-slots"
import { retryTokenImport } from "./token-import-retry"

/** Composables */
import { useBalanceTasks } from "@/composables/useBalanceTasks"
import { usePinnedTokens, pinScopeOf } from "@/composables/usePinnedTokens"
import { usePrices } from "@/composables/usePrices"
import { useJournalMirror } from "@/composables/useJournalMirror"
import { useParkedAdds } from "@/composables/useParkedAdds"
import { useTokenBalanceSnapshot } from "@/composables/useTokenBalanceSnapshot"

/** Store */
import { useAppStore } from "@/stores/app.store"
import { usePopupStore } from "@/stores/popup.store"
const appStore = useAppStore()
const popupStore = usePopupStore()

/** The page owns the seed-status client; a mount without one has no defaults to wait for. */
const props = defineProps({
	seedEntries: {
		type: Array,
		default: () => [],
	},
	seedReady: {
		type: Boolean,
		default: true,
	},
})
const emit = defineEmits(["retry-seed"])

const router = useRouter()

/** In-flight + recently-failed token-import journal records, rendered as TokenImportRow: above the
 *  TokenCard list, or in its default's slot (`home-slots.ts`). Succeeded records are filtered out —
 *  the new TokenCard, with its initial-sync skeleton, takes over once the watchlist entry lands. */
const FAILED_RETENTION_MS = 30_000
/** The one journal kind this view scopes to: the filters and the query must not drift apart. */
const TOKENS_VIEW_KIND = "token_import"
const journalService = new OperationJournalServiceClient()
const {
	rows: tokenImports,
	resnapshot: resnapshotImports,
	dispose: disposeImports,
	...importEvents
} = useJournalMirror({
	read: () => journalService.getOperations({ kind: TOKENS_VIEW_KIND }),
	accept: (op) => op.kind === TOKENS_VIEW_KIND,
	place: "back",
})
// 5s tick is a generous fraction of the 30s retention window — the failed
// row visibly disappears even if no new journal event fires.
const tickNow = useTicker(5_000)
/** A pressed Retry by its failed record's id: "running", "done", or the time it was refused. */
const importRetries = ref(new Map())
const visibleTokenImports = computed(() => {
	const scope = { accountAddress: appStore.account?.address, profileId: appStore.profile?.id, networkId: appStore.network?.id }
	const now = tickNow.value ?? Date.now()
	const scoped = tokenImports.value.filter((op) => op.kind === TOKENS_VIEW_KIND && journalRecordInScope(op, scope))
	const superseded = supersededImports(scoped)
	return scoped.filter((op) => {
		// In-flight
		if (op.terminalAt === null) return true
		if (op.progress?.stage !== "failed") return false
		const retry = importRetries.value.get(op.id)
		// A retried record gives way to its retry's own record, and goes once the retry has added the token.
		if (retry === "done" || (retry !== undefined && superseded.has(op.id))) return false
		if (retry === "running") return true
		// Recently-failed retention window so the user sees the reason: a refused retry restarts it.
		return now - (retry ?? op.terminalAt) < FAILED_RETENTION_MS
	})
})

const tokenBalances = ref([])
/** `loading` and `unavailable` both mean "not known yet": only `loaded` may say the list is empty. */
const balancesState = ref("loading")
/** Any row's balance projection in flight → the section-header activity dot. */
const anyRefreshing = computed(() => tokenBalances.value.some((tb) => tb.isUpdating))

/** Prices order the rows; the client is disconnected AFTER the composable is disposed (cleanup order). */
const priceService = new PriceServiceClient()
const prices = usePrices(priceService)
const fiatOf = prices.fiatOfRow
/** A record with no network stamp shows on every network, so only one stamped with the active network
 *  takes its chain for the list's pictures. */
const importAt = (op) =>
	op.networkId !== undefined && op.networkId === appStore.network?.id
		? { chainId: appStore.network.chainId, contract: op.contractAddress }
		: undefined

const pins = usePinnedTokens({
	preferences: managers.uiPreference,
	getScope: () => pinScopeOf(appStore.profile?.id, appStore.network?.chainId),
	knownContracts: () => new Set(tokenBalances.value.map((tb) => tb.token.contract)),
})
void pins.refresh()

/** A default still on its way holds the slot its token row will take, so the cap counts it too. */
const homeLayout = computed(() =>
	homeSlots({
		rows: tokenBalances.value,
		// A parked add has no default's slot: its row stands above the list until it finishes.
		imports: visibleTokenImports.value.filter((op) => op.progress?.stage !== "awaiting_contract" && !parkedRefusalOf(op)),
		seeds: props.seedEntries,
		chainId: appStore.network?.chainId,
	}),
)
const retriedDefaults = ref(new Set())
const homeRows = computed(() =>
	capHomeSlots(orderTokenRows(homeLayout.value.slots, { pinnedContracts: pins.pinnedContracts.value, fiatOf }), retriedDefaults.value),
)
const shownSlots = computed(() => homeRows.value.shown)
const overflowCount = computed(() => homeRows.value.overflow)
const userImports = computed(() => homeLayout.value.userImports)
const hasAnyRow = computed(() => homeLayout.value.slots.length > 0 || userImports.value.length > 0 || parked.rows.value.length > 0)
/** Waits on every default still on its way, shown or not, since one past the cap shows if it stops.
 *  Each is a slot, so this never changes the empty state or the anonymous rows. */
const isSettled = computed(() => balancesState.value === "loaded" && props.seedReady && !homeLayout.value.slots.some(isDefaultPending))

/** Anonymous rows cover a wait with nothing to name yet — but only a wait long enough to notice:
 *  a warm service worker answers first, and a flash of skeletons reads as a glitch. */
const GHOST_ROWS = 2
const GHOST_DELAY_MS = 300
const ghostDelayElapsed = ref(false)
let ghostTimer
const isWaitingBlank = computed(() => !isSettled.value && !hasAnyRow.value)
const showGhostRows = computed(() => isWaitingBlank.value && ghostDelayElapsed.value)

const taskService = new TaskServiceClient()
taskService.onTaskCreated.add(onTaskCreated)
taskService.onTaskUpdated.add(onTaskUpdated)
taskService.onTaskDeleted.add(onTaskDeleted)
// `fetchTokenBalances` derives each row's `isUpdating` from this snapshot on every scope change, so it
// must be read first and kept current, or the section dot strands on or goes missing.
const balanceTasks = useBalanceTasks({
	client: taskService,
	account: () => appStore.account?.address,
	scopeFence: () => {
		const atStart = scopeGen
		return () => scopeGen === atStart
	},
})
/** A row is updating while any of its refreshes is unfinished, whichever task the event names. */
const syncRowUpdating = (tbId) => {
	const row = tokenBalances.value.find((tb) => tb.id === tbId)
	if (row) row.isUpdating = balanceTasks.isUpdating(tbId)
}
function onTaskCreated(task) {
	if (balanceTasks.onTaskCreated(task)) syncRowUpdating(task.content.tbId)
}
function onTaskUpdated(task) {
	if (balanceTasks.onTaskUpdated(task)) syncRowUpdating(task.content.tbId)
}
function onTaskDeleted(task) {
	if (balanceTasks.onTaskDeleted(task)) syncRowUpdating(task.content.tbId)
}

// `scopeGen` identifies the current (account, network) scope. The watcher bumps it SYNCHRONOUSLY (before
// any await) on every scope change; every snapshot captures it at request and drops if it changed by the
// time it resolves. This closes the A→B→A cycle where an old scope's in-flight snapshot would otherwise
// pass a bare equality check after the user switched back.
let scopeGen = 0
const withTaskFlags = (tb) => ({ ...tb, isUpdating: balanceTasks.isUpdating(tb.id) })

const tokenBalanceService = new TokenBalanceServiceClient()
const {
	fetchTokenBalances,
	onBalanceAdded,
	onBalanceUpdated,
	onBalanceDeleted,
	dispose: disposeBalances,
} = useTokenBalanceSnapshot({
	client: tokenBalanceService,
	live: appStore,
	rows: tokenBalances,
	state: balancesState,
	scopeFence: () => {
		const atStart = scopeGen
		return () => scopeGen === atStart
	},
	mapRow: withTaskFlags,
})
tokenBalanceService.onTokenBalanceAdded.add(onBalanceAdded)
tokenBalanceService.onTokenBalanceUpdated.add(onBalanceUpdated)
tokenBalanceService.onTokenBalanceDeleted.add(onBalanceDeleted)

journalService.onOperationAdded.add(importEvents.onOperationAdded)
journalService.onOperationUpdated.add(importEvents.onOperationUpdated)
journalService.onOperationDeleted.add(importEvents.onOperationDeleted)
journalService.onConnected.add(fetchTokenImports)
// SW restarts / port reconnects can leave the list stale (an event fired
// while we were disconnected is dropped). Resnapshot the kind-scoped slice
// every time the port reconnects — same pattern as RecentActivityView.
async function fetchTokenImports() {
	try {
		await resnapshotImports()
	} catch {
		// The mirror reads again on this run.
	}
}

let isUnmounted = false

const tokenService = new TokenServiceClient()
/** The person's adds waiting on their contract's file: above every other row, outside the count. */
const parked = useParkedAdds({
	client: tokenService,
	// Its own scope, past the failed rows' retention: a refused add stays until the person removes it.
	records: () => tokenImports.value,
	scope: () => ({ accountAddress: appStore.account?.address, profileId: appStore.profile?.id, networkId: appStore.network?.id }),
})
async function retryImport(op) {
	if (importRetries.value.get(op.id) === "running") return
	importRetries.value.set(op.id, "running")
	try {
		await retryTokenImport(tokenService, op, () => !isUnmounted)
		importRetries.value.set(op.id, "done")
	} catch (error) {
		console.debug("[tokens] import retry refused", { error })
		importRetries.value.set(op.id, Date.now())
	}
}

function refreshBalances() {
	for (const tb of tokenBalances.value) tokenBalanceService.refreshTokenBalance(tb.id)
}

function retryDefault(entry) {
	retriedDefaults.value.add(defaultKey(entry))
	emit("retry-seed", entry)
}

// A reconnect (SW restart) may have dropped terminal task events: resnapshot AND reapply the per-row
// flags, so a completion missed offline cannot leave a row, or the section dot, stuck.
taskService.onConnected.add(onTaskReconnected)
async function onTaskReconnected() {
	const scopeAtStart = scopeGen
	// A read refused by the page leaving or the worker dropping again leaves the flags to the next connect.
	const read = await balanceTasks.snapshot().then(
		() => true,
		() => false,
	)
	if (!read || scopeGen !== scopeAtStart) return
	for (const tb of tokenBalances.value) tb.isUpdating = balanceTasks.isUpdating(tb.id)
}

watch(
	isWaitingBlank,
	(waiting) => {
		clearTimeout(ghostTimer)
		ghostDelayElapsed.value = false
		if (!waiting) return
		ghostTimer = setTimeout(() => {
			ghostDelayElapsed.value = true
		}, GHOST_DELAY_MS)
	},
	{ immediate: true },
)

// Profile, account AND network id: a network switch changes the token list, and one phrase imported
// twice gives two profiles the same address. `scopeGen` is bumped SYNCHRONOUSLY (before any await)
// so every in-flight snapshot from the prior scope is invalidated.
watch(
	() => [appStore.profile?.id, appStore.account?.address, appStore.network?.id],
	async () => {
		scopeGen++
		// The previous scope's rows go now, before any await, so they are never ordered under the
		// new scope's pins; pins refresh on their own, not behind the task snapshot.
		tokenBalances.value = []
		balancesState.value = "loading"
		// A retry's key names no profile, so it must not outlive the scope it was made in.
		retriedDefaults.value.clear()
		void pins.refresh()
		// The worker reads one profile's journal: another profile's imports need a read of their own.
		void fetchTokenImports()
		const gen = scopeGen
		// Tasks first: fetchTokenBalances derives isUpdating from the snapshot.
		await balanceTasks.snapshot().catch(() => undefined)
		// A newer scope, or the unmount (which bumps the generation), owns the balances now.
		if (scopeGen !== gen) return
		await fetchTokenBalances()
	},
)
onMounted(async () => {
	const gen = scopeGen
	// A rejected task snapshot only costs the refresh dot; it must not strand the balances behind it.
	await balanceTasks.snapshot().catch(() => undefined)
	// An unmount during an await leaves disconnected clients: a request here would reconnect one
	// (and a rejected balance fetch would leave a retry timer behind).
	if (isUnmounted) return
	// Seed in-flight + recently-terminal token-import journal records so
	// the row is visible even if the user opened the popup after submission.
	await fetchTokenImports()
	// A scope change meanwhile fetches the balances itself.
	if (scopeGen !== gen) return
	await fetchTokenBalances()
})
onBeforeUnmount(() => {
	isUnmounted = true
	scopeGen++
	clearTimeout(ghostTimer)
	balanceTasks.dispose()
	taskService.disconnect()
	disposeBalances()
	tokenBalanceService.disconnect()
	disposeImports()
	journalService.disconnect()
	parked.dispose()
	tokenService.disconnect()
	prices.dispose()
	priceService.disconnect()
	pins.dispose()
})
</script>

<template>
	<Flex direction="column" gap="12" :class="$style.wrapper">
		<Flex align="end" justify="between" :class="$style.section_header">
			<Flex align="center" gap="8">
				<SectionLabel label="Holdings" :count="homeLayout.slots.length || null" countTestid="tokens-count" data-testid="holdings-section-label" />
				<!-- The ONE refresh-activity signal for the whole list (per-row indication is deliberately
				     silent — batch refreshes would animate every row). Same vocabulary as the gas card's
				     activity dot: grey pulse = a shown value being re-verified. -->
				<span v-if="anyRefreshing" :class="$style.refreshing_dot" data-testid="tokens-refreshing" aria-hidden="true" />
			</Flex>

			<Flex align="center" gap="10">
				<RouterLink v-if="overflowCount > 0" to="/popup/holdings" data-testid="tokens-view-all" :class="$style.view_all">View all</RouterLink>
				<Dropdown>
					<Button variant="secondary" size="micro" data-testid="tokens-menu-trigger">
						<Icon name="more" size="12" color="secondary" />
					</Button>

					<template #popup>
						<DropdownItem @click="popupStore.open('new_token')" data-testid="tokens-menu-import">
							<Flex align="center" gap="8">
								<Icon name="add" size="14" color="primary" />
								Import token
							</Flex>
						</DropdownItem>
						<DropdownItem @click="router.push('/popup/settings/tokens')" data-testid="tokens-menu-manage">
							<Flex align="center" gap="8">
								<Icon name="settings" size="14" color="primary" />
								Manage tokens
							</Flex>
						</DropdownItem>
						<DropdownItem
							@click="router.push('/popup/settings/contacts')"
							data-testid="tokens-menu-contacts"
						>
							<Flex align="center" gap="8">
								<Icon name="user" size="14" color="primary" />
								Manage contacts
							</Flex>
						</DropdownItem>
						<DropdownDivider />
						<DropdownItem @click="refreshBalances" data-testid="tokens-menu-refresh">
							<Flex align="center" gap="8">
								<Icon name="refresh" size="14" color="primary" />
								Refresh balances
							</Flex>
						</DropdownItem>
					</template>
				</Dropdown>
			</Flex>
		</Flex>

		<Flex direction="column" :class="$style.token_list" data-testid="tokens-list" :data-settled="isSettled">
			<PendingAddRow
				v-for="row in parked.rows.value"
				:key="row.op.id"
				:address="row.op.contractAddress ?? ''"
				:state="row.state"
				@retry="parked.retry(row)"
				@remove="parked.remove(row)"
			/>
			<TokenImportRow
				v-for="op in userImports"
				:key="op.id"
				:op="op"
				:icon="prices.iconFor(importAt(op))"
				:bridgeIcon="prices.bridgeIconFor(importAt(op))"
				:retrying="importRetries.get(op.id) === 'running'"
				@retry="retryImport(op)"
			/>
			<template v-for="row in shownSlots" :key="row.key">
				<TokenCard v-if="row.kind === 'token'" :tokenBalance="row.tb" />
				<TokenImportRow
					v-else-if="row.kind === 'import'"
					:op="row.op"
					:icon="prices.iconFor(importAt(row.op))"
					:bridgeIcon="prices.bridgeIconFor(importAt(row.op))"
					:retrying="importRetries.get(row.op.id) === 'running'"
					@retry="retryImport(row.op)"
				/>
				<TokenSeedRow
					v-else
					:entry="row.entry"
					:icon="prices.iconFor(row.entry)"
					:bridgeIcon="prices.bridgeIconFor(row.entry)"
					@retry="retryDefault(row.entry)"
				/>
			</template>
			<template v-if="showGhostRows">
				<div v-for="n in GHOST_ROWS" :key="n" data-testid="tokens-skeleton-row" aria-hidden="true" :class="$style.ghost_row">
					<Flex align="center" gap="12">
						<Skeleton :width="32" :height="32" :class="$style.mark_skeleton" />
						<Flex direction="column" gap="2">
							<Skeleton :width="52" :height="14" />
							<Skeleton :width="84" :height="11" />
						</Flex>
					</Flex>
					<Flex direction="column" align="end" justify="center" gap="2" :class="$style.loading_block">
						<Skeleton :width="64" :height="13" />
						<Skeleton :width="92" :height="11" />
					</Flex>
				</div>
			</template>
			<template v-if="isSettled && !hasAnyRow">
				<div :class="$style.empty_state">
					<span :class="$style.empty_headline">NOTHING HERE YET</span>
					<span :class="$style.empty_sub">
						<button
							type="button"
							@click="popupStore.open('new_token')"
							data-testid="tokens-empty-import-link"
							:class="$style.empty_link"
						>Tap</button>
						to import your first token.
					</span>
				</div>
			</template>
		</Flex>
	</Flex>
</template>

<style module>
.wrapper {
	/* no extra styling needed */
}

.section_header {
	padding-bottom: 0;
}

.refreshing_dot {
	composes: dot from "@/components/refreshing-dot.module.css";
}

.view_all {
	composes: section_link from "./section-link.module.css";
}

.token_list {
	gap: 1px;
}

/* A TokenCard's box with nothing in it to name yet. */
.ghost_row {
	display: flex;
	align-items: center;
	justify-content: space-between;

	min-height: 32px;
	padding: 8px 0;
}

.mark_skeleton {
	border-radius: 50%;
}

.loading_block {
	composes: loading_block from "./token-row.module.css";
}

.empty_state {
	composes: empty_state from "../../../../components/composite/list-empty.module.css";
}

.empty_headline {
	composes: empty_headline from "../../../../components/composite/list-empty.module.css";
}

.empty_sub {
	composes: empty_sub from "../../../../components/composite/list-empty.module.css";
}

.empty_link {
	/* Real <button> styled inline as a link so it carries native a11y
	   (focusable, Enter/Space activatable) instead of <a href="#"> + preventDefault.
	   Inherits font + spacing from the surrounding .empty_sub. */
	display: inline;
	padding: 0;
	margin: 0;
	border: 0;
	background: transparent;

	font: inherit;
	color: var(--txt-secondary);
	text-decoration: underline;
	text-underline-offset: 2px;
	cursor: pointer;

	transition: color 0.2s var(--bezier);

	&:hover {
		color: var(--nulo-accent);
	}

	&:focus-visible {
		outline: 2px solid var(--nulo-accent);
		outline-offset: 2px;
	}
}
</style>
