import { type ComputedRef, computed } from "vue"
import { type UseListedStatesDeps, useListedStates } from "@/composables/useListedStates"
import { journalRecordInScope } from "@/utils/activity-rows"
import { type ParkedRowState, parkedRowState } from "@/utils/listed-class-copy"
import type { OperationRecord } from "@/wallet/services/operation-journal/spec"
import { PARKED_REFUSAL, parkedRefusalOf } from "@/wallet/services/token/spec"

export type ParkedAdd = { op: OperationRecord; classId: string; state: ParkedRowState }

type Scope = { profileId?: string; networkId?: string; accountAddress?: string }

export interface UseParkedAddsDeps {
	/** The parent's token client; the parent owns its disconnect. */
	client: UseListedStatesDeps["client"] & {
		removeParkedAdd(opId: string): Promise<boolean>
		retryListedDownload(classId: string): Promise<boolean>
	}
	/** The parent's mirror of the journal's token imports. */
	records: () => readonly OperationRecord[]
	scope: () => Scope
}

export interface UseParkedAdds {
	rows: ComputedRef<ParkedAdd[]>
	remove: (row: ParkedAdd) => Promise<void>
	retry: (row: ParkedAdd) => Promise<void>
	dispose: () => void
}

const parkedClass = (op: OperationRecord) => (op.progress?.stage === "awaiting_contract" ? op.progress.classId : undefined)
const REFUSED_STATE = { [PARKED_REFUSAL.unsupported]: "unsupported", [PARKED_REFUSAL.unrunnable]: "newer" } as const
const refusedState = (op: OperationRecord) => {
	const refusal = parkedRefusalOf(op)
	return refusal && REFUSED_STATE[refusal]
}

/**
 * The person's adds in this scope that wait on their contract's file, newest first, each with what its
 * file's state lets the row offer. The rows come and go with the journal: a finished or removed add
 * leaves it, so nothing here hides a row by itself.
 */
export function useParkedAdds(deps: UseParkedAddsDeps): UseParkedAdds {
	const parked = computed(() =>
		deps
			.records()
			.filter(
				(op) =>
					op.kind === "token_import" &&
					(parkedClass(op) !== undefined || refusedState(op) !== undefined) &&
					journalRecordInScope(op, deps.scope()),
			)
			.sort((a, b) => b.createdAt - a.createdAt),
	)
	const listed = useListedStates({
		client: deps.client,
		classIds: () => parked.value.flatMap((op) => parkedClass(op) ?? []),
	})
	const rows = computed(() =>
		parked.value.map((op) => {
			const classId = parkedClass(op) ?? ""
			return { op, classId, state: refusedState(op) ?? parkedRowState(listed.states.value[classId]) }
		}),
	)

	const remove = async (row: ParkedAdd) => {
		// Refused once the add began to finish: its own row takes over.
		await deps.client.removeParkedAdd(row.op.id).catch(() => false)
	}

	const retry = async (row: ParkedAdd) => {
		await deps.client.retryListedDownload(row.classId).catch(() => false)
		await listed.refresh()
	}

	return { rows, remove, retry, dispose: listed.dispose }
}
