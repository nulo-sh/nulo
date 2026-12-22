/**
 * Signed token lists for the smoke suite. No launch fetches one by itself: a launch records Terms
 * acceptance by writing storage, which no listener hears, and the worker that booted before that
 * write saw no acceptance. A launch that needs the list's entries (a priced token, the defaults)
 * holds one from its first boot instead: `launchExtension({ tokenList: "held" })`.
 *
 * A source run holds and serves a fixed two-token list that also flags two pairs, signed with a
 * per-process key that the armed build reads from `nulo:e2e:token-list`, so no spec depends on what
 * the owner lists; its two tokens carry the source's Testnet USDC and USDT pictures. An artifact run
 * holds the published envelope, the only list a release build's pinned keys accept.
 */
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http"
import path from "node:path"
import type { Page } from "puppeteer"
import { type TestContext, inject } from "vitest"
import {
	BUNDLED_TOKEN_CLASS_IDS,
	readTokenList,
	selectEntries,
	type ListedClass,
	parsePayload,
	type PinnedKey,
	type PriceFeeds,
	type TokenListEntry,
	type TokenListPair,
} from "@nulo/token-list"
import { decodeBase64Url, importSeed, publicKeyOf } from "@nulo/token-list/envelope"
import { signList } from "@nulo/token-list/sign"
import { E2E_TOKEN_LIST_KEY_ID, TOKEN_LIST_SOURCE_KEY } from "@/e2e/chrome-storage-token-list"
import { TOKEN_SEEDS_KEY } from "@/e2e/chrome-storage-token-seeds"
import { CHAIN_IDS } from "@/utils/chain-ids"
import { TOKEN_LIST_REFRESH_ALARM_NAME } from "@/wallet/services/token-list/spec"
import { REPO_ROOT } from "../lockfile"
import { listenClaimed } from "./egress-guard"
import { pollUntil } from "./poll"

const LIST_PATH = "/v1/list.json"
const ARTIFACTS_PATH = "/v1/artifacts/"
const PUBLISHED_PATH = path.join(REPO_ROOT, "infra/token-list/public/v1/list.json")
const SOURCE_PATH = path.join(REPO_ROOT, "infra/token-list/list.source.json")
const STORAGE_KEY = "nulo:core:token-list"
/** Inside the service's longest deadline, so it is kept, and past any spec: the held list is never refetched. */
const HELD_FOR_MS = 12 * 60 * 60 * 1000

const sourceTokens = (): TokenListEntry[] => (JSON.parse(readFileSync(SOURCE_PATH, "utf8")) as { tokens: TokenListEntry[] }).tokens

/** The picture the committed source gives its Testnet entry of `symbol`, as the publisher signs it. */
function sourceIcon(symbol: string): string {
	const icon = sourceTokens().find((t) => t.chainId === CHAIN_IDS.TESTNET && t.symbol === symbol)?.icon
	if (icon === undefined) throw new Error(`infra/token-list/list.source.json gives Testnet ${symbol} no picture`)
	return icon
}

const fixtureToken = (byte: string, symbol: string, priceId: string): TokenListEntry => ({
	chainId: CHAIN_IDS.TESTNET,
	address: `0x${"0".repeat(62)}${byte}`,
	classId: BUNDLED_TOKEN_CLASS_IDS[0],
	symbol,
	decimals: 6,
	name: `Test ${symbol}`,
	priceId,
	icon: sourceIcon(symbol),
})

/** The source run's list: two Testnet tokens with their pictures, the first priced as USDC. */
export const E2E_LIST_TOKENS: readonly TokenListEntry[] = [fixtureToken("a1", "USDC", "usd-coin"), fixtureToken("a2", "USDT", "tether")]

/** The bridge picture the committed source gives cUSDC, Shield's published file, the largest the list carries.
 *  Read on call, so a withdrawn picture fails the one spec that draws it, not every file importing the fixtures. */
export function e2eBridgeIcon(): string {
	const icon = sourceTokens().find((t) => t.symbol === "cUSDC")?.bridgeIcon
	if (icon === undefined) throw new Error("infra/token-list/list.source.json gives cUSDC no bridge picture")
	return icon
}

/** The feeds of the source run's price ids, at today's Testnet stable bands. */
export const E2E_PRICE_FEEDS: PriceFeeds = {
	"usd-coin": { min: 0.2, max: 5, ticker: "USDC" },
	tether: { min: 0.2, max: 5, ticker: "USDT" },
}

/** A source of `tokens`, with the feed of each price id they name: strict refuses a record no entry names. */
function sourceOf(tokens: readonly unknown[], flagged?: readonly TokenListPair[], classes?: readonly ListedClass[]): string {
	const ids = new Set(
		tokens.flatMap((t) => ((t as Partial<TokenListEntry>).priceId === undefined ? [] : [(t as TokenListEntry).priceId])),
	)
	const named = Object.entries(E2E_PRICE_FEEDS).filter(([id]) => ids.has(id))
	return JSON.stringify({
		tokens,
		...(flagged && { flagged }),
		...(named.length > 0 && { priceFeeds: Object.fromEntries(named) }),
		...(classes && { classes }),
	})
}

/** The pairs the source run's list flags as a scam; the published list flags none. Each is a curve point
 *  (`…f2` is not), so a pasted one gets an add row, and no spec seeds the second. */
export const E2E_LIST_FLAGGED: readonly TokenListPair[] = [
	{ chainId: CHAIN_IDS.TESTNET, address: `0x${"0".repeat(62)}f1` },
	{ chainId: CHAIN_IDS.TESTNET, address: `0x${"0".repeat(62)}f3` },
]

type Signer = { seedHex: string; pinned: PinnedKey }
let signer: Promise<Signer> | undefined

/** One Ed25519 key per test process. Its seed never leaves this module. */
export function e2eSigner(): Promise<Signer> {
	signer ??= (async () => {
		const seedHex = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")
		const publicKey = await publicKeyOf(await importSeed(seedHex))
		return { seedHex, pinned: { keyId: E2E_TOKEN_LIST_KEY_ID, publicKey } }
	})()
	return signer
}

/** `E2E_LIST_TOKENS` and `E2E_LIST_FLAGGED` (or `tokens` and `flagged` in their place), with `classes`,
 *  signed with the run's key at `nowMs`'s sequence. */
export async function signTestList(
	opts: { tokens?: readonly unknown[]; flagged?: readonly TokenListPair[]; classes?: readonly ListedClass[]; nowMs?: number } = {},
): Promise<string> {
	const { seedHex, pinned } = await e2eSigner()
	const sourceText = sourceOf(opts.tokens ?? E2E_LIST_TOKENS, opts.flagged ?? E2E_LIST_FLAGGED, opts.classes)
	const signed = await signList({ sourceText, seedHex, keyId: pinned.keyId, nowMs: opts.nowMs ?? Date.now(), keys: [pinned] })
	return signed.envelopeText
}

/** A list in the run key's name, signed by another key: what a host that holds no signing key can serve. */
export async function signForgedList(): Promise<string> {
	const { pinned } = await e2eSigner()
	const seedHex = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")
	const forger = { keyId: pinned.keyId, publicKey: await publicKeyOf(await importSeed(seedHex)) }
	const sourceText = sourceOf(E2E_LIST_TOKENS)
	return (await signList({ sourceText, seedHex, keyId: forger.keyId, nowMs: Date.now(), keys: [forger] })).envelopeText
}

export type ListRequest = { cookie?: string; referer?: string; origin?: string; ifNoneMatch?: string }

export interface ListHost {
	/** What the armed build's source names: `http://localhost`, never a granted host. */
	url: string
	/** The page a browser tab opens to store a cookie for the host. */
	cookieUrl: string
	serve(envelope: string): void
	/** Serves `bytes` at `artifacts/<sha256>.json` beside the list, as the production host does; returns the digest. */
	serveArtifact(bytes: Uint8Array): string
	/** The headers of every list request so far, in order. */
	requests(): readonly ListRequest[]
	stop(): Promise<void>
}

/**
 * The production host's headers for `urlPath`, every `_headers` rule that matches it merged in file
 * order, so the browser meets the same CORS and caching rules. A rule is an exact path or a `/*` suffix.
 */
function workerHeaders(urlPath: string): Record<string, string> {
	const headers: Record<string, string> = {}
	let applies = false
	for (const line of readFileSync(path.join(REPO_ROOT, "infra/token-list/public/_headers"), "utf8").split("\n")) {
		if (line.trim() === "" || line.trim().startsWith("#")) continue
		if (!/^\s/.test(line)) {
			const rule = line.trim()
			applies = rule.endsWith("/*") ? urlPath.startsWith(rule.slice(0, -1)) : urlPath === rule
		} else if (applies) {
			const [name, value] = line.trim().split(/:\s*(.*)/s, 2) as [string, string]
			headers[name] = value
		}
	}
	return headers
}

/** A loopback stand-in for `tokens.nulo.sh`, on a port claimed in the host registry. */
export async function serveTokenList(): Promise<ListHost> {
	const headers = { ...workerHeaders(LIST_PATH), "Content-Type": "application/json" }
	const seen: ListRequest[] = []
	const artifacts = new Map<string, Uint8Array>()
	let envelope = ""
	const handle = (req: IncomingMessage, res: ServerResponse) => {
		req.resume()
		if (req.url === "/cookie") return res.writeHead(200, { "Set-Cookie": "nulo-e2e=1; Path=/" }).end("ok")
		const artifact = artifacts.get(req.url ?? "")
		if (artifact) return res.writeHead(200, { ...workerHeaders(req.url ?? ""), "Content-Type": "application/json" }).end(artifact)
		if (req.url !== LIST_PATH) return res.writeHead(404).end()
		seen.push({
			cookie: req.headers.cookie,
			referer: req.headers.referer,
			origin: req.headers.origin,
			ifNoneMatch: req.headers["if-none-match"],
		})
		// A content ETag, as the production host sends, gives a browser that kept the response a validator to send back.
		res.writeHead(200, { ...headers, ETag: `"${createHash("sha256").update(envelope).digest("hex")}"` }).end(envelope)
	}
	const { server, port, release } = await listenClaimed<Server>(() => createServer(handle), "token-list-host")
	let stopping: Promise<void> | undefined
	return {
		url: `http://localhost:${port}${LIST_PATH}`,
		cookieUrl: `http://localhost:${port}/cookie`,
		serve: (text) => {
			envelope = text
		},
		serveArtifact: (bytes) => {
			const sha256 = createHash("sha256").update(bytes).digest("hex")
			artifacts.set(`${ARTIFACTS_PATH}${sha256}.json`, bytes)
			return sha256
		},
		requests: () => seen,
		stop: () => {
			stopping ??= new Promise<void>((resolve) => {
				server.closeAllConnections()
				server.close(() => resolve())
			}).finally(release)
			return stopping
		},
	}
}

/**
 * The scheduled refresh, brought forward: the stored deadline moved to now, then the worker's refresh
 * alarm fired from an extension page. A tick before the deadline fetches nothing.
 */
export async function requestListRefresh(page: Page): Promise<void> {
	await page.evaluate(
		async (key: string, name: string) => {
			const raw = (await chrome.storage.local.get(key))[key]
			const state = typeof raw === "string" ? (JSON.parse(raw) as Record<string, unknown>) : { failures: 0 }
			await chrome.storage.local.set({ [key]: JSON.stringify({ ...state, nextAttemptAt: Date.now() }) })
			await chrome.alarms.create(name, { when: Date.now() })
		},
		STORAGE_KEY,
		TOKEN_LIST_REFRESH_ALARM_NAME,
	)
}

export type StoredListState = { envelope?: string; failures: number }

/** Waits for the worker's stored list state to satisfy `done`, and returns it. */
export async function waitForStoredList(
	page: Page,
	done: (state: StoredListState) => boolean,
	timeoutMs = 15_000,
): Promise<StoredListState> {
	const read = () =>
		page.evaluate(async (key: string) => {
			const raw = (await chrome.storage.local.get(key))[key]
			return typeof raw === "string" ? (JSON.parse(raw) as StoredListState) : { failures: 0 }
		}, STORAGE_KEY)
	return pollUntil(read, done, {
		label: "the stored token list in the expected state",
		timeoutMs,
		intervalMs: 250,
		show: (state) => `failures ${state.failures}`,
	})
}

const isArtifactRun = (): boolean => inject("liveLeg") === true

function publishedEnvelope(): string {
	try {
		return readFileSync(PUBLISHED_PATH, "utf8")
	} catch {
		throw new Error(
			"an artifact run holds the published token list, and infra/token-list/public/v1/list.json does not exist: publish one first",
		)
	}
}

/**
 * The entries the wallet acts on in the list a held launch carries, read without verifying: the
 * wallet verified it, and a spec only needs to know which tokens it names.
 */
export function heldListEntries(): TokenListEntry[] {
	if (!isArtifactRun()) return selectEntries(E2E_LIST_TOKENS, E2E_PRICE_FEEDS)
	const { payload } = JSON.parse(publishedEnvelope()) as { payload: string }
	const bytes = decodeBase64Url(payload)
	if (!bytes) throw new Error("the published token list's payload is not base64url")
	const published = parsePayload(bytes, "wallet")
	return selectEntries(published.tokens, published.priceFeeds ?? {})
}

/** Skips a test that asserts a fiat figure when an artifact run's published list prices no Testnet
 *  token, which is valid. A source run's fixture list always prices one, so there it never skips. */
export function skipUnlessListPrices(skip: TestContext["skip"]): void {
	const prices = heldListEntries().some((e) => e.chainId === CHAIN_IDS.TESTNET && e.priceId !== undefined)
	if (!prices && !isArtifactRun()) throw new Error("E2E_LIST_TOKENS must price a Testnet token")
	skip(!prices, "the published list prices no Testnet token")
}

/**
 * What a held launch writes before the worker restarts: the stored list it boots from, and in a
 * source run the key it verifies with plus an empty seed list, so the profile shows no defaults as
 * before. The source's URL is never fetched: the stored deadline outlives the launch.
 */
export async function heldListStorage(): Promise<{ local: Record<string, string>; session: Record<string, unknown> }> {
	const now = Date.now()
	const envelope = isArtifactRun() ? publishedEnvelope() : await signTestList({ nowMs: now })
	const local = { [STORAGE_KEY]: JSON.stringify({ envelope, failures: 0, nextAttemptAt: now + HELD_FOR_MS }) }
	if (isArtifactRun()) {
		await readTokenList(envelope)
		return { local, session: {} }
	}
	const { pinned } = await e2eSigner()
	await readTokenList(envelope, [pinned])
	return {
		local,
		session: {
			[TOKEN_LIST_SOURCE_KEY]: { url: "http://localhost:9/v1/list.json", publicKey: pinned.publicKey },
			// An array that is not exactly one sandbox seed reads as "seed nothing".
			[TOKEN_SEEDS_KEY]: [],
		},
	}
}
