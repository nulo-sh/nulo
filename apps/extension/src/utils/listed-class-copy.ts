/**
 * What a token shows while its listed contract file is not verified on this device, and after: one
 * set of words for every surface, so the wait and its failure read as one story.
 */
import type { ListedClassState } from "@nulo/aztec-runtime/listed-artifacts"

export const LISTED_COPY = {
	downloadingRow: "Downloading its contract…",
	failed: "Couldn't download this token's contract. Check your connection and try again.",
	newer: "This token needs a newer version of Nulo.",
	unsupported: "Nulo doesn't support this token's contract version yet.",
	parkedToast: "Token added. Its contract is still downloading.",
} as const

/** `waiting` until the host answers otherwise; a verified file leaves the row waiting for its add to finish. */
export type ParkedRowState = "waiting" | "failed" | "newer" | "unsupported"

export function parkedRowState(state: ListedClassState | undefined): ParkedRowState {
	if (state === "failed") return "failed"
	if (state === "unrunnable") return "newer"
	if (state === "unlisted") return "unsupported"
	return "waiting"
}

/** The words under a parked row; a waiting one has none. */
export function parkedRowReason(state: ParkedRowState): string | undefined {
	if (state === "failed") return LISTED_COPY.failed
	if (state === "newer") return LISTED_COPY.newer
	if (state === "unsupported") return LISTED_COPY.unsupported
	return undefined
}
