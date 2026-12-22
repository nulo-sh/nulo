<!-- Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0. -->
<route lang="json">
{
	"meta": {
		"isAuthRequired": true
	}
}
</route>

<script setup>
/** Components */

/** Services */
import { TokenServiceClient } from "@/wallet/services/token/client"
import { TokenListServiceClient } from "@/wallet/services/token-list/client"
import { OperationJournalServiceClient } from "@/wallet/services/operation-journal/client"

/** Utils */
import { dashIfBlank, stringCompare, trimAddress } from "@/utils/string"
import { LISTED_COPY, parkedRowReason } from "@/utils/listed-class-copy"
import { LIST_REFRESH_COPY, LIST_REFRESH_DANGER, LIST_REFRESH_STATE } from "./list-refresh"

/** Composables */
import { useToast } from "@/composables/toast"
import { useConfirm } from "@/composables/useConfirm"
import { useEntityCrud } from "@/composables/useEntityCrud"
import { useJournalMirror } from "@/composables/useJournalMirror"
import { useParkedAdds } from "@/composables/useParkedAdds"
const { openToast } = useToast()
const { requestConfirm } = useConfirm()

/** Store */
import { useAppStore } from "@/stores/app.store"
import { usePopupStore } from "@/stores/popup.store"
const appStore = useAppStore()
const popupStore = usePopupStore()

const listRefresh = ref("idle")

const tokenService = new TokenServiceClient()
const tokenListService = new TokenListServiceClient()
const { entities: tokens, refresh: refreshTokens } = useEntityCrud({
	fetch: () => tokenService.getTokens(appStore.profile.id, appStore.network.chainId),
	added: tokenService.onTokenAdded,
	updated: tokenService.onTokenUpdated,
	deleted: tokenService.onTokenDeleted,
	// Resync re-reads through the scoped fetch, which is always correct.
	mode: "resync",
})

// A profile/network switch emits no token events and this route is not
// remounted — refetch under the new scope explicitly; the composable's fetch
// sequence makes any in-flight stale fetch stand down instead of installing.
watch(
	() => [appStore.profile?.id, appStore.network?.chainId],
	() => void refreshTokens({ clear: true }),
)

const handleDelete = (target) => {
	requestConfirm({
		confirm_color: "red",
		confirm_text: "Yes, delete token",
		title: "Remove this token?",
		description: "Removing a token only affects the display in the interface and it does not affect the token balance",
		callback: async () => {
			await tokenService.deleteToken(target.id)
			openToast({ kind: "success", label: "Token successfully deleted" })
		},
	})
}

const handleListRefresh = async () => {
	if (listRefresh.value === "running") return
	listRefresh.value = "running"
	try {
		listRefresh.value = LIST_REFRESH_STATE[await tokenListService.refresh()]
	} catch {
		listRefresh.value = "failed"
	}
}

watch(
	() => tokens.value.length,
	() => {
		tokens.value = [...tokens.value].sort((a, b) => stringCompare(a.name, b.name))
	},
)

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
// The worker reads one profile's journal: another profile's parked adds need a read of their own.
watch(() => appStore.profile?.id, readImports)
const parked = useParkedAdds({
	client: tokenService,
	records: () => imports.rows.value,
	scope: () => ({ accountAddress: appStore.account?.address, profileId: appStore.profile?.id, networkId: appStore.network?.id }),
})

onBeforeUnmount(() => {
	imports.dispose()
	journalService.disconnect()
	parked.dispose()
	tokenService.disconnect()
	tokenListService.disconnect()
})
</script>

<template>
	<SettingsPageShell title="Manage Tokens" :backTo="'/popup/settings'" gap="16">
		<SectionLabel label="Tokens" :count="tokens.length + parked.rows.value.length" />

		<ItemsContainer v-if="tokens.length || parked.rows.value.length">
			<SettingItem
				v-for="row in parked.rows.value"
				:key="row.op.id"
				:title="trimAddress(row.op.contractAddress ?? '', 6, 4, '…')"
				titleVariant="meta"
				:description="row.state === 'waiting' ? LISTED_COPY.downloadingRow : undefined"
				raw
				wrapDescription
				:aria-busy="row.state === 'waiting' || undefined"
				:data-state="row.state"
				data-testid="parked-add-setting"
			>
				<template v-if="row.state !== 'waiting'" #description>
					<span :id="`parked-reason-${row.op.id}`" role="alert" class="color--txt-danger" data-testid="parked-add-reason">{{ parkedRowReason(row.state) }}</span>
				</template>
				<template #right>
					<Flex align="center" gap="8">
						<Spinner v-if="row.state === 'waiting'" size="12" color="--txt-tertiary" />
						<button
							v-if="row.state === 'failed'"
							type="button"
							:aria-describedby="`parked-reason-${row.op.id}`"
							:class="$style.action"
							data-testid="parked-add-retry"
							@click="parked.retry(row)"
						>
							RETRY
						</button>
						<button
							v-if="row.state === 'newer' || row.state === 'unsupported'"
							type="button"
							:aria-describedby="`parked-reason-${row.op.id}`"
							:class="$style.action"
							data-testid="parked-add-dismiss"
							@click="parked.remove(row)"
						>
							REMOVE
						</button>
						<RowAction v-else label="Remove token" data-testid="parked-add-remove" @click="parked.remove(row)">
							<Icon name="close" size="14" color="tertiary" />
						</RowAction>
					</Flex>
				</template>
			</SettingItem>
			<SettingItem
				v-for="token in tokens"
				:title="dashIfBlank(token.symbol)"
				:description="dashIfBlank(token.name)"
				raw
				data-testid="token-row"
			>
				<template #right>
					<Flex align="center" gap="8">
						<Tooltip v-if="appStore.networks.length > 1" position="end" delay="350">
							<RowAction label="Delete token" data-testid="token-delete" @click="handleDelete(token)">
								<Icon name="close" size="14" color="tertiary" />
							</RowAction>

							<template #content> Delete token </template>
						</Tooltip>
					</Flex>
				</template>
			</SettingItem>
		</ItemsContainer>

		<ListStatusMessage v-else headline="NO TOKENS YET" sub="Import tokens to track balances and send or receive." />

		<ItemsContainer>
			<SettingItem
				size="small"
				icon="refresh"
				:loading="listRefresh === 'running'"
				title="Refresh token list"
				wrapDescription
				data-testid="token-list-refresh"
				@click="handleListRefresh"
			>
				<!-- Mounted from the first render: a live region announces only text that changes inside it. -->
				<template #description>
					<span
						role="status"
						aria-live="polite"
						aria-atomic="true"
						data-testid="token-list-refresh-result"
						:data-state="listRefresh"
						:class="{ 'color--txt-danger': LIST_REFRESH_DANGER.has(listRefresh) }"
						>{{ LIST_REFRESH_COPY[listRefresh] }}</span
					>
				</template>
			</SettingItem>
		</ItemsContainer>

		<Button @click="popupStore.open('new_token')" wide variant="primary" size="large" data-testid="token-import-btn">
			Import token
		</Button>
	</SettingsPageShell>
</template>

<style module>
.action {
	composes: outlined from "@/components/text-action.module.css";
}
</style>
