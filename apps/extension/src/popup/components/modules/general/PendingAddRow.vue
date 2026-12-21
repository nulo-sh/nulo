<script setup>
/**
 * The person's own add while its token's contract file is not verified on this device. It shows the
 * address the person entered, never a name: nothing of the contract runs before its file is verified.
 * Inert like a default's seed row: there is no token id to open.
 */

/** Components */
import { Skeleton } from "@nulo/design"
import TokenMark from "@/components/composite/general/TokenMark.vue"

/** Utils */
import { LISTED_COPY, parkedRowReason } from "@/utils/listed-class-copy"
import { trimAddress } from "@/utils/string"

const props = defineProps({
	address: { type: String, required: true },
	/** `waiting`, `failed` (the download), `newer` (a file this version cannot run) or `unsupported`. */
	state: { type: String, required: true },
})
const emit = defineEmits(["retry", "remove"])

const waiting = computed(() => props.state === "waiting")
const reason = computed(() => parkedRowReason(props.state))
const reasonId = useId()
</script>

<template>
	<div data-testid="parked-add-row" :data-state="state" :aria-busy="waiting || undefined" :class="$style.wrap">
		<div :class="$style.row">
			<Flex align="center" gap="12" :class="$style.lead">
				<TokenMark symbol="" :size="32" :badge="false" :class="!waiting && $style.dimmed" />
				<Flex direction="column" gap="2" :class="$style.lead">
					<span :class="[$style.address, !waiting && $style.dimmed]" data-testid="parked-add-address">{{ trimAddress(address, 6, 4, "…") }}</span>
					<span v-if="waiting" role="status" :class="$style.sub">{{ LISTED_COPY.downloadingRow }}</span>
				</Flex>
			</Flex>

			<Flex v-if="waiting" direction="column" align="end" justify="center" gap="2" :class="$style.loading_block">
				<Skeleton :width="64" :height="13" />
				<Skeleton :width="92" :height="11" />
			</Flex>
			<Flex v-else-if="state === 'failed'" align="center" gap="8" :class="$style.controls">
				<button type="button" :aria-describedby="reasonId" :class="$style.retry" data-testid="parked-add-retry" @click="emit('retry')">
					RETRY
				</button>
				<RowAction label="Remove token" data-testid="parked-add-remove" @click="emit('remove')">
					<Icon name="close" size="14" color="tertiary" />
				</RowAction>
			</Flex>
			<button
				v-else
				type="button"
				:aria-describedby="reasonId"
				:class="[$style.retry, $style.controls]"
				data-testid="parked-add-dismiss"
				@click="emit('remove')"
			>
				REMOVE
			</button>
		</div>
		<span v-if="reason" :id="reasonId" role="alert" :class="$style.reason" data-testid="parked-add-reason">{{ reason }}</span>
	</div>
</template>

<style module>
.wrap {
	display: flex;
	flex-direction: column;
	padding: 8px 0;
}

/* Wraps only where the address and the row's controls cannot share a line, so neither is cut. */
.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 8px 12px;
}

.controls {
	margin-left: auto;
}

/* A shortened address is read whole or not at all. */
.address {
	composes: type--meta from global;
	white-space: nowrap;
	color: var(--txt-primary);
}

.sub {
	composes: type--caption from global;
	color: var(--nulo-secondary);
}

.dimmed {
	opacity: 0.55;
}

/* Under the address, so a sentence never squeezes the row's controls. */
.reason {
	composes: type--caption from global;
	margin: 4px 0 0 44px;
	color: var(--txt-danger);
}

.lead {
	composes: lead from "./token-row.module.css";
}

/* Takes the room the address leaves and clips its bars there, so it never wraps under the address. */
.loading_block {
	composes: loading_block from "./token-row.module.css";
	flex: 1 1 0;
	min-width: 0;
	overflow: hidden;
}

.retry {
	composes: retry from "./token-row.module.css";
}
</style>
