import { type PinnedKey, verifyEnvelope } from "./envelope"
import floor from "./floor.json"
import { PINNED_KEYS } from "./keys"
import { BUNDLED_TOKEN_CLASS_IDS } from "./class-ids"
import { type ListedClass, PayloadError, parsePayload, selectEntries, type TokenListEntry, type TokenListPair } from "./parse"
import type { PriceFeeds } from "./price-feeds"

export { BUNDLED_TOKEN_CLASS_IDS, TOKEN_METADATA_SLOTS, type TokenMetadataSlots } from "./class-ids"
export {
	ENVELOPE_FORMAT,
	EnvelopeError,
	type EnvelopeRefusal,
	MAX_ENVELOPE_BYTES,
	PAYLOAD_FORMAT,
	type PinnedKey,
	verifyEnvelope,
} from "./envelope"
export { PINNED_KEYS, PLACEHOLDER_PUBLIC_KEY } from "./keys"
export {
	BN254_FR_MODULUS,
	checkPriceFeeds,
	isFieldHex,
	type ListedClass,
	MAX_CLASS_BYTES,
	MAX_ENTRIES_PER_CHAIN,
	MAX_LISTED_CLASSES,
	PayloadError,
	parsePayload,
	selectEntries,
	tokenKey,
	type TokenListEntry,
	type TokenListPair,
	type TokenListPayload,
} from "./parse"
export {
	FEE_JUICE_PRICE_FEED,
	FEE_JUICE_PRICE_ID,
	isFeedId,
	MAX_BAND_RATIO,
	MAX_FEED_USD,
	MAX_PRICE_FEEDS,
	MIN_FEED_USD,
	type PriceFeed,
	type PriceFeeds,
} from "./price-feeds"

/**
 * The sequence of the last list that delisted or flagged a token, as of this build: a list below it
 * could restore what that one removed. The publish PR of such a list raises it.
 */
export const SEQUENCE_FLOOR: number = floor.sequence

export type VerifiedTokenList = {
	keyId: string
	sequence: number
	issuedAt: string
	entries: TokenListEntry[]
	/** Every flagged pair, of any class: a flag warns about a token whoever added it. */
	flagged: TokenListPair[]
	/** The accepted feed of each price id an entry keeps, and no other. */
	priceFeeds: PriceFeeds
	/** The class entries whose class an entry keeps, and no other. An entry of one of these classes is
	 *  usable only once its file has been downloaded and verified against the class entry. */
	classes: ListedClass[]
}

/**
 * Verifies the envelope before parsing a byte of its payload, and refuses a sequence below `floor`.
 * Throws `EnvelopeError` or `PayloadError`.
 */
export async function readTokenList(
	text: string,
	keys: readonly PinnedKey[] = PINNED_KEYS,
	floor: number = SEQUENCE_FLOOR,
): Promise<VerifiedTokenList> {
	const { keyId, payload } = await verifyEnvelope(text, keys)
	const parsed = parsePayload(payload, "wallet")
	if (parsed.sequence < floor) throw new PayloadError("payload.sequence")
	const feeds = parsed.priceFeeds ?? {}
	const listed = parsed.classes ?? []
	const entries = selectEntries(parsed.tokens, feeds, [...BUNDLED_TOKEN_CLASS_IDS, ...listed.map((c) => c.classId)])
	const priceFeeds = Object.fromEntries(entries.flatMap((e) => (e.priceId === undefined ? [] : [[e.priceId, feeds[e.priceId]]])))
	const kept = new Set(entries.map((e) => e.classId))
	const classes = listed.filter((c) => kept.has(c.classId))
	return { keyId, sequence: parsed.sequence, issuedAt: parsed.issuedAt, entries, flagged: parsed.flagged, priceFeeds, classes }
}
