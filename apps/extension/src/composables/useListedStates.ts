import type { ListedClassState } from "@nulo/aztec-runtime/listed-artifacts"
import type { EventHandler } from "@nulo/wallet-core/utils"
import { type Ref, ref, watch } from "vue"
import { createRunFence } from "@/composables/runFence"
import { MAX_LISTED_STATE_READS } from "@/wallet/services/token/spec"

type Subscribable<T> = Pick<EventHandler<T>, "add" | "remove">

export interface UseListedStatesDeps {
	/** The parent's token client; the parent owns its disconnect. */
	client: {
		getListedClassStates(classIds: string[]): Promise<Record<string, ListedClassState>>
		onListedStatesChanged: Subscribable<number>
		onConnected: Subscribable<void>
	}
	/** The classes the view shows; read again whenever it changes. */
	classIds: () => readonly string[]
}

export interface UseListedStates {
	/** A class not answered yet is absent: its row reads as waiting. */
	states: Ref<Record<string, ListedClassState>>
	refresh: () => Promise<void>
	dispose: () => void
}

const idsOf = (deps: UseListedStatesDeps) => [...new Set(deps.classIds())].sort().slice(0, MAX_LISTED_STATE_READS)

/**
 * Where each shown class's listed file stands on this device, read again on every change the host
 * announces and on every reconnect, since an announcement sent while the port was down is lost. A
 * refused read keeps what was shown.
 */
export function useListedStates(deps: UseListedStatesDeps): UseListedStates {
	const states = ref<Record<string, ListedClassState>>({})
	const fence = createRunFence()
	let disposed = false

	const refresh = async () => {
		if (disposed) return
		const isCurrent = fence.begin()
		const ids = idsOf(deps)
		if (ids.length === 0) {
			states.value = {}
			return
		}
		const next = await deps.client.getListedClassStates(ids).catch(() => undefined)
		if (disposed || !isCurrent() || !next) return
		states.value = next
	}

	const onChanged = () => void refresh()
	deps.client.onListedStatesChanged.add(onChanged)
	deps.client.onConnected.add(onChanged)
	const stop = watch(() => idsOf(deps).join(","), onChanged, { immediate: true })

	const dispose = () => {
		disposed = true
		fence.invalidate()
		stop()
		deps.client.onListedStatesChanged.remove(onChanged)
		deps.client.onConnected.remove(onChanged)
	}

	return { states, refresh, dispose }
}
