<script setup lang="ts">
import { computed, useId } from "vue"
import Icon from "../core/Icon.vue"

/**
 * A labelled bar for how much of a limit is used, with a status word beside the label. The bar is
 * full, and red with a crossed square, once `value` reaches `max`; `blocked`, the part of the rest
 * that cannot be used, is hatched at the bar's end, and once nothing usable is left the status shows
 * a lock. Colour is never the only sign: the status word and its glyph say the same.
 */
const props = withDefaults(
	defineProps<{
		label: string
		value: number
		max: number
		/** The status word: what is left, or that none is. */
		status: string
		/** What a screen reader hears for the bar. */
		valueText: string
		blocked?: number
		/** `data-testid` of the row; the bar and the status take it with `-meter` and `-status`. */
		testid?: string
	}>(),
	{ blocked: 0, testid: undefined },
)

const labelId = useId()
const used = computed(() => Math.min(Math.max(props.value, 0), props.max))
const full = computed(() => used.value >= props.max)
const hatched = computed(() => Math.min(Math.max(props.blocked, 0), props.max - used.value))
const exhausted = computed(() => full.value || hatched.value >= props.max - used.value)
const width = (part: number) => `${props.max > 0 ? (part / props.max) * 100 : 0}%`
const part = (suffix: string) => (props.testid ? `${props.testid}-${suffix}` : undefined)
</script>

<template>
	<div :class="$style.row" :data-testid="testid">
		<div :class="$style.head">
			<span :id="labelId" :class="$style.label">{{ label }}</span>
			<span role="status" :class="[$style.status, exhausted && $style.danger]" :data-testid="part('status')">
				<Icon v-if="full" name="square-cross" size="12" color="red" aria-hidden="true" />
				<Icon v-else-if="exhausted" name="lock" size="12" color="red" aria-hidden="true" />
				{{ status }}
			</span>
		</div>
		<div
			role="meter"
			:aria-labelledby="labelId"
			aria-valuemin="0"
			:aria-valuemax="max"
			:aria-valuenow="used"
			:aria-valuetext="valueText"
			:class="$style.bar"
			:data-testid="part('meter')"
		>
			<span :class="[$style.fill, full && $style.fill_full]" :style="{ width: width(used) }" />
			<span v-if="hatched > 0" :class="$style.blocked" :style="{ width: width(hatched) }" />
		</div>
	</div>
</template>

<style module>
.row {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.head {
	display: flex;
	justify-content: space-between;
	align-items: center;
	gap: 8px;
}

.label {
	composes: type--label-section from global;
	color: var(--txt-secondary);
}

.status {
	composes: type--label-section from global;
	display: inline-flex;
	align-items: center;
	gap: 4px;
	color: var(--txt-secondary);
}

.danger {
	color: var(--txt-danger);
}

.bar {
	display: flex;
	height: 8px;
	border: 1px solid var(--nulo-track);
	background: var(--nulo-surface-low);
	box-sizing: border-box;
}

.fill {
	height: 100%;
	background: var(--txt-secondary);
}

.fill_full {
	background: var(--red);
}

/* Pinned to the bar's end, so the part that cannot be used reads as the end of the limit. */
.blocked {
	margin-inline-start: auto;
	height: 100%;
	background: repeating-linear-gradient(135deg, var(--red) 0 1px, transparent 1px 4px);
}
</style>
