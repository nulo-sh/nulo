/**
 * The `nulo-token-list/1` payload. No dependency, so `sign-cli.ts` validates exactly the bytes it
 * signs under `bun --no-install`, with the same rules the wallet applies.
 *
 * Two modes. `wallet` reads a list a later format revision may have extended: it ignores unknown
 * keys, drops an entry's picture or bridge picture it cannot accept, and drops a price feed record it cannot accept,
 * so `selectEntries` leaves that record's entries unpriced and the rest of the list, flags included,
 * still reads; a feed map that is not an object or holds over `MAX_PRICE_FEEDS` keys refuses the
 * list, as an over-long `tokens` does. `strict` is what the signer and the tree tests demand: known
 * keys only, a bundled or listed class, at most `MAX_ENTRIES_PER_CHAIN` entries per chain, when the
 * list carries `priceFeeds`, a record for every price id and an entry for every record, and, when it
 * carries `classes`, a class entry for every class no release bundles and a token for every class entry.
 * Both refuse a value they would have to normalize: upper-case hex, a field element at or above the
 * modulus, an out-of-range number.
 */

import { BUNDLED_TOKEN_CLASS_IDS, type TokenMetadataSlots } from "./class-ids"
import { PAYLOAD_FORMAT } from "./envelope"
import { isBridgeIcon, isTokenIcon } from "./icon"
import {
	FEE_JUICE_PRICE_ID,
	FEED_ID,
	isFeedId,
	MAX_BAND_RATIO,
	MAX_FEED_USD,
	MAX_PRICE_FEEDS,
	MIN_FEED_USD,
	type PriceFeed,
	type PriceFeeds,
} from "./price-feeds"

/** The BN254 scalar field modulus: an address or class id is a field element below it. The
 *  extension pins this constant to `Fr.MODULUS`. */
export const BN254_FR_MODULUS = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n
export const MAX_ENTRIES_PER_CHAIN = 16
/** At most this many class entries a list, each naming a file of at most `MAX_CLASS_BYTES`: what one
 *  list can make every wallet download and keep is bounded by their product. */
export const MAX_LISTED_CLASSES = 8
export const MAX_CLASS_BYTES = 16 * 1024 * 1024
const MAX_TOKENS = 1024
const MAX_UINT32 = 0xffff_ffff
const MAX_ORACLE_MAJOR = 0xffff

const FIELD_HEX = /^0x[0-9a-f]{64}$/
const SHA256_HEX = /^[0-9a-f]{64}$/
/** An npm package and its exact version, as `npm pack` names the tarball the file is copied from. */
const RELEASE = /^(?:@[a-z0-9][a-z0-9._-]{0,213}\/)?[a-z0-9][a-z0-9._-]{0,213}@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,64})?$/
const TICKER = /^[A-Za-z0-9]{1,12}$/
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/
/** Control, format (bidi overrides, zero-width joiners) and line/paragraph separators. */
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

const ENTRY_KEYS = ["chainId", "address", "classId", "symbol", "decimals", "name", "priceId", "bridgeIcon", "icon"] as const
const PAYLOAD_KEYS = ["format", "sequence", "issuedAt", "tokens", "flagged", "priceFeeds", "classes"] as const
const SOURCE_KEYS = ["tokens", "flagged", "priceFeeds", "classes"] as const
const CLASS_KEYS = ["classId", "release", "sha256", "bytes", "oracleMajor", "metadataSlots"] as const
const SLOT_KEYS = ["symbol", "decimals"] as const
const PAIR_KEYS = ["chainId", "address"] as const
const FEED_KEYS = ["min", "max", "ticker"] as const

export type ParseMode = "wallet" | "strict"

export type TokenListEntry = {
	chainId: number
	/** Lower-case `0x` + 64 hex digits. */
	address: string
	classId: string
	symbol: string
	decimals: number
	name: string
	priceId?: string
	/** The bridge that carries the token, as a picture under `MAX_BRIDGE_ICON_CHARS`: the publisher's
	 *  statement, proving no affiliation. Draw it only as an `<img>`, only as a badge on this entry. */
	bridgeIcon?: string
	/** A `data:` SVG that passed `isTokenIcon`; draw it only as an `<img>`. */
	icon?: string
}

export type TokenListPair = { chainId: number; address: string }

/**
 * A token contract class no release bundles, whose artifact every wallet that runs `oracleMajor`
 * downloads from `/v1/artifacts/<sha256>.json` and keeps only when its size, digest and recomputed
 * class id equal this entry's. The wallet reads `classId`, `sha256`, `bytes` and `oracleMajor`;
 * `release` and `metadataSlots` serve the publisher, and only strict mode reads them.
 */
export type ListedClass = {
	classId: string
	/** Lower-case hex SHA-256 of the file's exact bytes, with no `0x`. */
	sha256: string
	bytes: number
	oracleMajor: number
	/** The npm release whose tarball ships the file byte for byte, as `name@version`. */
	release?: string
	metadataSlots?: TokenMetadataSlots
}

export type TokenListPayload = {
	format: typeof PAYLOAD_FORMAT
	sequence: number
	issuedAt: string
	tokens: TokenListEntry[]
	/** Tokens the publisher flags as scams; never listed in `tokens`. `[]` when the payload has none. */
	flagged: TokenListPair[]
	/** Each price id's feed; absent in a list that prices no entry this way. */
	priceFeeds?: PriceFeeds
	/** The classes the list names a file for; absent in a list that names none. */
	classes?: ListedClass[]
}

/** A refused payload. `path` names the field (`tokens[3].address`) and never echoes its value. */
export class PayloadError extends Error {
	constructor(readonly path: string) {
		super(`token list payload refused at ${path}`)
		this.name = "PayloadError"
	}
}

type Fields = Record<string, unknown>

function record(value: unknown, path: string, keys: readonly string[], mode: ParseMode): Fields {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new PayloadError(path)
	if (mode === "strict") {
		const extra = Object.keys(value).find((key) => !keys.includes(key))
		if (extra !== undefined) throw new PayloadError(`${path}.${extra}`)
	}
	return value as Fields
}

function ensure(ok: boolean, path: string): void {
	if (!ok) throw new PayloadError(path)
}

export function isFieldHex(value: unknown): value is string {
	return typeof value === "string" && FIELD_HEX.test(value) && BigInt(value) < BN254_FR_MODULUS
}

function isText(value: unknown, max: number): value is string {
	if (typeof value !== "string" || UNSAFE_TEXT.test(value)) return false
	const length = [...value].length
	return length >= 1 && length <= max
}

function isIntIn(value: unknown, min: number, max: number): value is number {
	return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
}

function checkPriceId(value: unknown, path: string): string | undefined {
	if (value === undefined) return undefined
	ensure(typeof value === "string" && FEED_ID.test(value), path)
	return value as string
}

const isUsd = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value) && value >= MIN_FEED_USD && value <= MAX_FEED_USD

function checkFeed(value: unknown, path: string, mode: ParseMode): PriceFeed {
	const f = record(value, path, FEED_KEYS, mode)
	ensure(isUsd(f.min), `${path}.min`)
	const min = f.min as number
	ensure(isUsd(f.max) && f.max > min && f.max <= MAX_BAND_RATIO * min, `${path}.max`)
	ensure(typeof f.ticker === "string" && TICKER.test(f.ticker), `${path}.ticker`)
	return { min, max: f.max as number, ticker: f.ticker as string }
}

/**
 * Validates the feed map. Strict refuses any record it cannot accept; wallet mode drops it, so a
 * record a later revision words differently costs its tokens their price, never the list. Both
 * refuse a map that is not an object or holds over `MAX_PRICE_FEEDS` keys. A key is
 * named by its index until it has passed `isFeedId`, and Fee Juice's id is never the list's.
 */
export function checkPriceFeeds(value: unknown, path: string, mode: ParseMode): PriceFeeds {
	ensure(typeof value === "object" && value !== null && !Array.isArray(value), path)
	const fields = Object.entries(value as Fields)
	ensure(fields.length <= MAX_PRICE_FEEDS, path)
	const feeds: Record<string, PriceFeed> = {}
	fields.forEach(([id, feed], i) => {
		try {
			ensure(isFeedId(id) && id !== FEE_JUICE_PRICE_ID, `${path}[${i}]`)
			feeds[id] = checkFeed(feed, `${path}.${id}`, mode)
		} catch (error) {
			if (mode === "strict" || !(error instanceof PayloadError)) throw error
		}
	})
	return feeds
}

/** Strict, with a feed map: each entry's price id has a record and each record names a price id. */
function checkCoverage(tokens: readonly TokenListEntry[], tokensPath: string, feeds: PriceFeeds, feedsPath: string): void {
	const named = new Set<string>()
	tokens.forEach((token, i) => {
		if (token.priceId === undefined) return
		ensure(Object.hasOwn(feeds, token.priceId), `${tokensPath}[${i}].priceId`)
		named.add(token.priceId)
	})
	for (const id of Object.keys(feeds)) ensure(named.has(id), `${feedsPath}.${id}`)
}

/** `chainId:contract` with the hex lower-cased; validates nothing and adds no missing `0x`. A stored
 *  shape: the seeder persists it as a marker key. */
export const tokenKey = (chainId: number, contract: string): string => `${chainId}:${contract.toLowerCase()}`

const pairKey = (pair: TokenListPair) => tokenKey(pair.chainId, pair.address)

function checkPair(f: Fields, path: string): TokenListPair {
	ensure(isIntIn(f.chainId, 0, MAX_UINT32), `${path}.chainId`)
	ensure(isFieldHex(f.address), `${path}.address`)
	return { chainId: f.chainId as number, address: f.address as string }
}

function checkIcon(value: unknown, path: string, mode: ParseMode, accepts: (value: unknown) => value is string): string | undefined {
	if (value === undefined || accepts(value)) return value
	ensure(mode === "wallet", path)
	return undefined
}

function checkEntry(value: unknown, path: string, mode: ParseMode): TokenListEntry {
	const f = record(value, path, ENTRY_KEYS, mode)
	const { chainId, address } = checkPair(f, path)
	ensure(isFieldHex(f.classId), `${path}.classId`)
	ensure(isText(f.symbol, 32), `${path}.symbol`)
	ensure(isIntIn(f.decimals, 0, 18), `${path}.decimals`)
	ensure(isText(f.name, 80), `${path}.name`)
	const priceId = checkPriceId(f.priceId, `${path}.priceId`)
	const bridgeIcon = checkIcon(f.bridgeIcon, `${path}.bridgeIcon`, mode, isBridgeIcon)
	const icon = checkIcon(f.icon, `${path}.icon`, mode, isTokenIcon)
	const entry: TokenListEntry = {
		chainId,
		address,
		classId: f.classId as string,
		symbol: f.symbol as string,
		decimals: f.decimals as number,
		name: f.name as string,
	}
	if (priceId !== undefined) entry.priceId = priceId
	if (bridgeIcon !== undefined) entry.bridgeIcon = bridgeIcon
	if (icon !== undefined) entry.icon = icon
	return entry
}

/** Validates the token array: every entry, (chainId, address) unique, and in `strict` mode the
 *  per-chain cap. Whether each class is bundled or listed is `checkClassCoverage`'s. */
export function checkTokens(value: unknown, path: string, mode: ParseMode): TokenListEntry[] {
	ensure(Array.isArray(value) && value.length <= MAX_TOKENS, path)
	const tokens = (value as unknown[]).map((entry, i) => checkEntry(entry, `${path}[${i}]`, mode))
	const seen = new Set<string>()
	const perChain = new Map<number, number>()
	tokens.forEach((token, i) => {
		const key = pairKey(token)
		ensure(!seen.has(key), `${path}[${i}]`)
		seen.add(key)
		const count = (perChain.get(token.chainId) ?? 0) + 1
		perChain.set(token.chainId, count)
		ensure(mode === "wallet" || count <= MAX_ENTRIES_PER_CHAIN, `${path}[${i}].chainId`)
	})
	return tokens
}

/** Validates the flagged set: every pair unique, and none of them listed in `tokens`, in both modes. */
export function checkFlagged(value: unknown, path: string, mode: ParseMode, tokens: readonly TokenListEntry[]): TokenListPair[] {
	if (value === undefined) return []
	ensure(Array.isArray(value) && value.length <= MAX_TOKENS, path)
	const taken = new Set(tokens.map(pairKey))
	return (value as unknown[]).map((item, i) => {
		const pair = checkPair(record(item, `${path}[${i}]`, PAIR_KEYS, mode), `${path}[${i}]`)
		ensure(!taken.has(pairKey(pair)), `${path}[${i}]`)
		taken.add(pairKey(pair))
		return pair
	})
}

function checkSlots(value: unknown, path: string): TokenMetadataSlots {
	const f = record(value, path, SLOT_KEYS, "strict")
	ensure(isIntIn(f.symbol, 0, MAX_UINT32), `${path}.symbol`)
	ensure(isIntIn(f.decimals, 0, MAX_UINT32), `${path}.decimals`)
	return { symbol: f.symbol as number, decimals: f.decimals as number }
}

function checkClass(value: unknown, path: string, mode: ParseMode): ListedClass {
	const f = record(value, path, CLASS_KEYS, mode)
	ensure(isFieldHex(f.classId) && !BUNDLED_TOKEN_CLASS_IDS.includes(f.classId), `${path}.classId`)
	ensure(typeof f.sha256 === "string" && SHA256_HEX.test(f.sha256), `${path}.sha256`)
	ensure(isIntIn(f.bytes, 1, MAX_CLASS_BYTES), `${path}.bytes`)
	ensure(isIntIn(f.oracleMajor, 0, MAX_ORACLE_MAJOR), `${path}.oracleMajor`)
	const [classId, sha256, bytes, oracleMajor] = [f.classId as string, f.sha256 as string, f.bytes as number, f.oracleMajor as number]
	if (mode === "wallet") return { classId, sha256, bytes, oracleMajor }
	ensure(typeof f.release === "string" && RELEASE.test(f.release), `${path}.release`)
	const metadataSlots = checkSlots(f.metadataSlots, `${path}.metadataSlots`)
	return { classId, release: f.release as string, sha256, bytes, oracleMajor, metadataSlots }
}

/**
 * Validates the class entries. Both modes refuse a value that is not an array or holds over
 * `MAX_LISTED_CLASSES` entries. Strict refuses an entry it cannot accept, a bundled class and a class
 * named twice; wallet mode drops each such entry, every entry of a class named twice included, so the
 * tokens of that class are skipped.
 */
export function checkClasses(value: unknown, path: string, mode: ParseMode): ListedClass[] {
	ensure(Array.isArray(value) && value.length <= MAX_LISTED_CLASSES, path)
	const items = value as unknown[]
	// Counted before any entry is judged, so a malformed twin still removes the class.
	const named = items.map((item) => (typeof item === "object" && item !== null ? (item as Fields).classId : undefined))
	const repeated = new Set(named.filter((id, i) => typeof id === "string" && named.indexOf(id) !== i))
	const entries = items.map((item, i) => {
		try {
			ensure(!repeated.has(named[i] as string) || (mode === "strict" && named.indexOf(named[i]) === i), `${path}[${i}].classId`)
			return checkClass(item, `${path}[${i}]`, mode)
		} catch (error) {
			if (mode === "strict" || !(error instanceof PayloadError)) throw error
			return undefined
		}
	})
	return entries.filter((entry): entry is ListedClass => entry !== undefined && !repeated.has(entry.classId))
}

/** Strict only: a token of a class the list neither bundles nor names cannot run, and a class no token
 *  names is a download nothing uses. */
function checkClassCoverage(
	tokens: readonly TokenListEntry[],
	tokensPath: string,
	classes: readonly ListedClass[],
	classesPath: string,
): void {
	const listed = new Set(classes.map((entry) => entry.classId))
	tokens.forEach((token, i) => {
		ensure(BUNDLED_TOKEN_CLASS_IDS.includes(token.classId) || listed.has(token.classId), `${tokensPath}[${i}].classId`)
	})
	const named = new Set(tokens.map((token) => token.classId))
	classes.forEach((entry, i) => {
		ensure(named.has(entry.classId), `${classesPath}[${i}].classId`)
	})
}

export function checkPayload(value: unknown, mode: ParseMode): TokenListPayload {
	const f = record(value, "payload", PAYLOAD_KEYS, mode)
	ensure(f.format === PAYLOAD_FORMAT, "payload.format")
	ensure(typeof f.sequence === "number" && Number.isSafeInteger(f.sequence) && f.sequence >= 1, "payload.sequence")
	ensure(typeof f.issuedAt === "string" && ISO_INSTANT.test(f.issuedAt) && !Number.isNaN(Date.parse(f.issuedAt)), "payload.issuedAt")
	const tokens = checkTokens(f.tokens, "payload.tokens", mode)
	const flagged = checkFlagged(f.flagged, "payload.flagged", mode, tokens)
	const parsed: TokenListPayload = {
		format: PAYLOAD_FORMAT,
		sequence: f.sequence as number,
		issuedAt: f.issuedAt as string,
		tokens,
		flagged,
	}
	if (f.priceFeeds !== undefined) {
		parsed.priceFeeds = checkPriceFeeds(f.priceFeeds, "payload.priceFeeds", mode)
		if (mode === "strict") checkCoverage(tokens, "payload.tokens", parsed.priceFeeds, "payload.priceFeeds")
	}
	if (f.classes !== undefined) parsed.classes = checkClasses(f.classes, "payload.classes", mode)
	if (mode === "strict") checkClassCoverage(tokens, "payload.tokens", parsed.classes ?? [], "payload.classes")
	return parsed
}

export type TokenListSource = { tokens: TokenListEntry[]; flagged?: TokenListPair[]; priceFeeds?: PriceFeeds; classes?: ListedClass[] }

/**
 * Validates `list.source.json`: `{ tokens, flagged?, priceFeeds?, classes? }` and nothing else, every
 * rule in `strict` mode. An optional key comes back only when the source has it, so a source without
 * one stays canonical.
 */
export function checkSource(value: unknown): TokenListSource {
	const f = record(value, "source", SOURCE_KEYS, "strict")
	const source: TokenListSource = { tokens: checkTokens(f.tokens, "source.tokens", "strict") }
	if (f.flagged !== undefined) source.flagged = checkFlagged(f.flagged, "source.flagged", "strict", source.tokens)
	if (f.priceFeeds !== undefined) {
		source.priceFeeds = checkPriceFeeds(f.priceFeeds, "source.priceFeeds", "strict")
		checkCoverage(source.tokens, "source.tokens", source.priceFeeds, "source.priceFeeds")
	}
	if (f.classes !== undefined) source.classes = checkClasses(f.classes, "source.classes", "strict")
	checkClassCoverage(source.tokens, "source.tokens", source.classes ?? [], "source.classes")
	return source
}

/** Decodes and validates payload bytes, which must already have passed `verifyEnvelope`. */
export function parsePayload(bytes: Uint8Array, mode: ParseMode): TokenListPayload {
	let value: unknown
	try {
		value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
	} catch {
		throw new PayloadError("payload")
	}
	return checkPayload(value, mode)
}

/**
 * The entries a wallet acts on: those whose class is in `classIds` (by default the bundled ones), the
 * first `MAX_ENTRIES_PER_CHAIN` of them per chain in list order, with a price id the list carries no
 * accepted feed for dropped so the entry stays unpriced.
 */
export function selectEntries(
	tokens: readonly TokenListEntry[],
	feeds: PriceFeeds,
	classIds: readonly string[] = BUNDLED_TOKEN_CLASS_IDS,
): TokenListEntry[] {
	const perChain = new Map<number, number>()
	const selected: TokenListEntry[] = []
	for (const token of tokens) {
		if (!classIds.includes(token.classId)) continue
		const count = perChain.get(token.chainId) ?? 0
		if (count >= MAX_ENTRIES_PER_CHAIN) continue
		perChain.set(token.chainId, count + 1)
		const { priceId, ...rest } = token
		selected.push(priceId !== undefined && Object.hasOwn(feeds, priceId) ? { ...rest, priceId } : rest)
	}
	return selected
}
