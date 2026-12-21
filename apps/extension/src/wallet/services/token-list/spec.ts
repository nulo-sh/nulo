import type { ListedClassSet, VerifiedListedClass } from "@nulo/aztec-runtime/listed-artifacts"
import type { ListedClass, PinnedKey, PriceFeeds, TokenListEntry, TokenListPair, VerifiedTokenList } from "@nulo/token-list"

export const TOKEN_LIST_SERVICE_NAME = "token-list"

/** ValueStorage key of the fetcher's state: the last verified envelope and its schedule. */
export const TOKEN_LIST_STORAGE_KEY = "nulo:core:token-list"

export const TOKEN_LIST_REFRESH_ALARM_NAME = "nulo:token-list:refresh"

export const TOKEN_LIST_URL = "https://tokens.nulo.sh/v1/list.json"

const HOUR_MS = 3_600_000
/** The wait after the Nth consecutive failure, of the list and of a contract file it names; the last
 *  step repeats. */
export const FAILURE_BACKOFF_MS: readonly number[] = [5 * 60_000, 30 * 60_000, 2 * HOUR_MS, 6 * HOUR_MS, 24 * HOUR_MS]

/** The verified list the wallet acts on: the entries of the bundled classes and of the listed classes
 *  verified on this device, at most 16 per chain, every flagged pair, which is never an entry, and the
 *  feed of each price id an entry keeps. */
export type TokenListSnapshot = {
	sequence: number
	keyId: string
	entries: readonly TokenListEntry[]
	flagged: readonly TokenListPair[]
	priceFeeds: PriceFeeds
}

/** A verified list, what the wallet acts on from it, and the listed classes the device's record admits. */
export type HeldTokenList = { list: VerifiedTokenList; snapshot: TokenListSnapshot; classes: readonly ListedClass[] }

export type TokenListSource = { url: string; keys: readonly PinnedKey[] }

/** What a refresh did; the only detail that reaches a log line. */
export type RefreshOutcome =
	| "accepted"
	| "unchanged"
	| "older-sequence"
	| "refused"
	| "verify-unsupported"
	| "oversize"
	| "http-status"
	| "network"

/** What one refresh did: its request's outcome, why it made none, or `"error"` when it threw. */
export type RefreshResult = RefreshOutcome | "terms-not-current" | "off" | "error"

export type Methods = {
	refresh(): RefreshResult
	/** The admitted classes and where their files are served, for the PXE host as it starts. */
	getListedClasses(): ListedClassSet | null
	/** A file the PXE host verified; recorded only when the current list names it. */
	reportListedClass(verified: VerifiedListedClass): boolean
	/** A class's download ended, or a retry began, on the PXE host: an invalidation carrying nothing,
	 *  so the service worker reads every state it shows again from the host. */
	listedStatesChanged(): void
}

export type Events = Record<never, never>
