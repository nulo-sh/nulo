import type { ListedClassSet, VerifiedListedClass } from "@nulo/aztec-runtime/listed-artifacts"
import { Service, defineRpcMethods } from "@nulo/extension-messaging/background"
import {
	tokenKey,
	BUNDLED_TOKEN_CLASS_IDS,
	EnvelopeError,
	MAX_ENVELOPE_BYTES,
	PINNED_KEYS,
	readTokenList,
	type ListedClass,
	type TokenListEntry,
	type VerifiedTokenList,
} from "@nulo/token-list"
import { type ListedClassesRecord, admittedClasses, decodeListedClassesRecord, recordingOf, withoutUnpinned } from "./listed-classes"
import type { BrowserApi } from "@nulo/wallet-core/ports"
import { ValueDecodeError } from "@nulo/wallet-core/storage"
import {
	AlarmDispatcher,
	EventHandler,
	ResponseTooLargeError,
	isObjectLike,
	privateFetchInit,
	readBodyCapped,
} from "@nulo/wallet-core/utils"
import type { ServiceCollection, ServiceSpec } from "@/wallet/base"
import { type ILogger, LogLevel } from "@/wallet/logger"
import type { LegalAcceptanceService, LegalStatus } from "@/wallet/services/legal/service"
import { LEGAL_ACCEPTANCE_SERVICE_NAME } from "@/wallet/services/legal/spec"
import type { ValueStorage } from "@/wallet/storage"
import { valueStorage } from "@/wallet/storage/stores"
import {
	type Events,
	type Methods,
	type RefreshOutcome,
	type RefreshResult,
	TOKEN_LIST_REFRESH_ALARM_NAME,
	TOKEN_LIST_SERVICE_NAME,
	TOKEN_LIST_URL,
	FAILURE_BACKOFF_MS,
	type HeldTokenList,
	type TokenListSnapshot,
	type TokenListSource,
} from "./spec"

export * from "./spec"

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const REFRESH_MS = 6 * HOUR_MS
const JITTER_MS = REFRESH_MS / 12
/** Past every deadline any build has written, the earlier daily cadence's two-hour jitter included,
 *  so a row stored before an update reads as written. */
export const DEADLINE_CEILING_MS = DAY_MS + 2 * HOUR_MS
const FETCH_TIMEOUT_MS = 10_000

const FAILED: ReadonlySet<RefreshOutcome> = new Set(["older-sequence", "refused", "oversize", "http-status", "network"])
/** A served list the wallet refused is worth a line in a bug report; a dead network is not. */
const SUSPECT: ReadonlySet<RefreshOutcome> = new Set(["older-sequence", "refused", "oversize"])

export type TokenListStoredState = { envelope?: string; lastSuccessAt?: number; nextAttemptAt?: number; failures: number }
type StoredState = TokenListStoredState

/** Storage is writable by every extension page: a malformed field reads as absent, and a deadline
 *  past {@link DEADLINE_CEILING_MS} reads as due, so a planted value cannot stop refreshes. */
export function decodeTokenListState(raw: unknown, now: number): TokenListStoredState {
	if (!isObjectLike(raw)) return { failures: 0 }
	const { envelope, lastSuccessAt, nextAttemptAt: due, failures } = raw
	const latest = now + DEADLINE_CEILING_MS
	return {
		envelope: typeof envelope === "string" ? envelope : undefined,
		lastSuccessAt: Number.isFinite(lastSuccessAt) ? (lastSuccessAt as number) : undefined,
		nextAttemptAt: Number.isFinite(due) && (due as number) <= latest ? (due as number) : undefined,
		failures: Number.isSafeInteger(failures) && (failures as number) >= 0 ? (failures as number) : 0,
	}
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export type TokenListServiceOptions = {
	/** Resolves `undefined` to turn the fetcher off: armed e2e builds with no list key. */
	getSource?: () => Promise<TokenListSource | undefined>
	fetchFn?: FetchLike
	now?: () => number
	random?: () => number
	/** Hands the PXE host the current list's classes. A host that is not running pulls them as it starts. */
	pushListedClasses?: (set: ListedClassSet) => Promise<void>
}

/** The one deadline rule: six hours plus up to half an hour of jitter after a usable answer, the backoff after a failure. */
export function nextAttemptAt(outcome: RefreshOutcome, failures: number, now: number, random: () => number): number {
	if (!FAILED.has(outcome)) return now + REFRESH_MS + Math.floor(random() * JITTER_MS)
	return now + FAILURE_BACKOFF_MS[Math.min(failures, FAILURE_BACKOFF_MS.length) - 1]
}

class DownloadError extends Error {
	public constructor(public readonly outcome: RefreshOutcome) {
		super(outcome)
	}
}

/**
 * Keeps the signed token list the default tokens and prices come from. Nothing is requested before
 * the Terms acceptance is current; after that, at boot when due, on each acceptance, at the
 * persisted deadline, and when an extension page asks. A list replaces the kept one only when it
 * verifies against a pinned key and carries a higher sequence, so a host can withhold an update but
 * never swap or roll one back.
 */
export class TokenListService extends Service<Methods, Events> implements ServiceSpec<Methods, Events> {
	protected readonly rpcMethods = defineRpcMethods<Methods>()("refresh", "getListedClasses", "reportListedClass", "listedStatesChanged")
	public static readonly name = TOKEN_LIST_SERVICE_NAME
	public readonly dependencies = [LEGAL_ACCEPTANCE_SERVICE_NAME] as const

	public readonly onListChanged = new EventHandler<TokenListSnapshot>()
	public readonly onListedStatesChanged = new EventHandler<void>()

	/** The boot refresh, observable for tests; startup never awaits it. */
	public booted: Promise<void> = Promise.resolve()

	private readonly storage: ValueStorage<StoredState>
	private readonly recordStorage: ValueStorage<ListedClassesRecord>
	private readonly pushListedClasses?: (set: ListedClassSet) => Promise<void>
	private pushed: Promise<void> = Promise.resolve()
	private record: ListedClassesRecord = { classes: {} }
	private recordRead = false
	private recordLoad: Promise<void> | undefined
	/** The stored list was read and what it held adopted: until then no answer may say there is no list. */
	private storedRead = false
	private storedLoad: Promise<void> | undefined
	private list: VerifiedTokenList | undefined
	private classes: readonly ListedClass[] = []
	private baseUrl: string | undefined
	// Serializes the record's read-modify-write across concurrent reports.
	private recording: Promise<unknown> = Promise.resolve()
	// Only creates and clears: the module-scope shim in `wallet/index.ts` dispatches the tick, since a
	// waking alarm reaches only listeners registered there.
	private readonly dispatcher: AlarmDispatcher
	private readonly getSource: () => Promise<TokenListSource | undefined>
	private readonly fetchFn: FetchLike
	private readonly now: () => number
	private readonly random: () => number

	private legal!: LegalAcceptanceService
	private snapshot: TokenListSnapshot | undefined
	private inflight: Promise<RefreshResult> | undefined

	public constructor(logger: ILogger, browserApi: BrowserApi, options: TokenListServiceOptions = {}) {
		super(TOKEN_LIST_SERVICE_NAME, logger)
		this.storage = valueStorage<StoredState>("tokenList", browserApi.storage.local)
		this.recordStorage = valueStorage<ListedClassesRecord>("listedClasses", browserApi.storage.local)
		this.pushListedClasses = options.pushListedClasses
		this.dispatcher = new AlarmDispatcher(TOKEN_LIST_REFRESH_ALARM_NAME, browserApi.alarms)
		this.getSource = options.getSource ?? (async () => ({ url: TOKEN_LIST_URL, keys: PINNED_KEYS }))
		this.fetchFn = options.fetchFn ?? ((url, init) => fetch(url, init))
		this.now = options.now ?? Date.now
		this.random = options.random ?? Math.random
	}

	protected async init(services: ServiceCollection): Promise<void> {
		this.legal = services.get(LEGAL_ACCEPTANCE_SERVICE_NAME)
		this.legal.onAcceptanceChanged.add(this.onAcceptanceChanged)
		await this.loadRecord()
		const stored = await this.loadStored()
		this.list = stored.list?.list
		this.snapshot = stored.list?.snapshot
		this.classes = stored.list?.classes ?? []
		this.storedRead = stored.read
		this.booted = this.refreshIfDue().catch((error) => this.log(LogLevel.Warn, "token list boot failed", { error }))
	}

	/** The record as stored, without the pairs of keys no longer pinned. Until a read succeeds no listed
	 *  class is admitted and nothing is recorded: either could contradict a pin the stored record holds. */
	private async loadRecord(): Promise<void> {
		const source = await this.getSource()
		let stored: ListedClassesRecord
		try {
			stored = decodeListedClassesRecord(await this.recordStorage.get())
		} catch (error) {
			this.log(LogLevel.Warn, "listed class record unreadable", { error })
			return
		}
		// A read that ends after another succeeded would replace pins recorded since.
		if (this.recordRead) return
		this.recordRead = true
		this.record = source
			? withoutUnpinned(
					stored,
					source.keys.map((key) => key.keyId),
				)
			: stored
		// The pairs of an unpinned key are dropped again at every read, so a failed prune costs nothing.
		if (Object.keys(this.record.classes).length !== Object.keys(stored.classes).length)
			await this.recordStorage
				.set(this.record)
				.catch((error: unknown) => this.log(LogLevel.Warn, "listed class record not pruned", { error }))
	}

	/** Rejects while the record or the stored list is unread: the host takes an empty answer as "no
	 *  class is listed" and admits what it is supplied, so an unread state must make it ask again. */
	public async getListedClasses(): Promise<ListedClassSet | null> {
		await this.ensureRecord()
		if (!this.recordRead) throw new Error("listed class record unreadable")
		if (this.storedLoad || !this.storedRead) await this.ensureStored()
		if (!this.storedRead) throw new Error("stored token list unreadable")
		return this.listedClassSet((await this.legal.getStatus()) === "current")
	}

	/** Retries a failed read of the record, one read at a time; on success the held list's classes are
	 *  admitted anew. */
	private ensureRecord(): Promise<void> {
		// A recovery read sets `recordRead` before its classes are admitted: a caller waits for both.
		if (this.recordLoad) return this.recordLoad
		if (this.recordRead) return Promise.resolve()
		this.recordLoad ??= this.loadRecord()
			.then(() => {
				if (this.recordRead && this.list) this.adopt(this.held(this.list))
			})
			.finally(() => {
				this.recordLoad = undefined
			})
		return this.recordLoad
	}

	/** Without current Terms the host reads the files it holds and downloads none. */
	private listedClassSet(termsCurrent: boolean): ListedClassSet | null {
		const snapshot = this.snapshot
		if (!snapshot || !this.baseUrl) return null
		return { baseUrl: this.baseUrl, download: termsCurrent, classes: this.classes.map((entry) => listedEntry(entry, snapshot.keyId)) }
	}

	/** One push at a time, each reading the set as it starts, so the host ends on the latest one. */
	private pushListed(): void {
		const push = this.pushListedClasses
		if (!push) return
		const pushed = this.pushed
			.catch(() => {})
			.then(() => this.getListedClasses())
			.then((set) => (set ? push(set) : undefined))
		pushed.catch((error: unknown) => this.log(LogLevel.Debug, "listed classes not pushed", { error }))
		this.pushed = pushed
	}

	/** Retries a failed boot read of the stored list, one read at a time, and adopts what it holds. */
	private ensureStored(): Promise<void> {
		this.storedLoad ??= this.loadStored()
			.then(({ read, list }) => {
				if (list && !this.snapshot) this.adopt(list)
				if (read) this.storedRead = true
			})
			.finally(() => {
				this.storedLoad = undefined
			})
		return this.storedLoad
	}

	/** Settles once the host holds the set of the last list change, and rejects when that push failed, so
	 *  a read of what it verified that waits here never answers for the list before. */
	public listedPushed(): Promise<void> {
		return this.pushed
	}

	public async listedStatesChanged(): Promise<void> {
		this.onListedStatesChanged.invoke()
	}

	/** The current list's entries of a listed class this device has not verified yet: the snapshot keeps
	 *  none of them, and their rows show only what the signed list says. */
	public awaitedEntries(): TokenListEntry[] {
		const list = this.list
		if (!list) return []
		const listed = new Set(this.classes.map((entry) => entry.classId))
		const kept = new Set((this.snapshot?.entries ?? []).map((entry) => tokenKey(entry.chainId, entry.address)))
		return list.entries.filter((entry) => listed.has(entry.classId) && !kept.has(tokenKey(entry.chainId, entry.address)))
	}

	/** A newly recorded class's tokens join the entries at once, as a list change. */
	public reportListedClass(verified: VerifiedListedClass): Promise<boolean> {
		const report = this.recording.then(async () => {
			await this.ensureRecord()
			if (!this.recordRead) throw new Error("listed class record unreadable")
			const snapshot = this.snapshot
			// Thrown, so the host retries: with no list held the pair cannot be judged, and a `false` ends it.
			if (!snapshot) throw new Error("no token list held")
			const next = recordingOf(this.record, verified, this.classes, snapshot.keyId)
			if (!next) return false
			await this.recordStorage.set(next)
			this.record = next
			if (this.list) this.adopt(this.held(this.list))
			return true
		})
		this.recording = report.catch(() => {})
		return report
	}

	private adopt({ list, snapshot, classes }: HeldTokenList): void {
		this.list = list
		this.snapshot = snapshot
		this.classes = classes
		this.pushListed()
		this.onListChanged.invoke(snapshot)
	}

	/** The kept list, read synchronously by the seeder, the price map and the connect window. */
	public getSnapshot(): TokenListSnapshot | undefined {
		return this.snapshot
	}

	/** A waking alarm also boots the service, whose refresh may finish before the tick arrives. */
	public onAlarmTick(): Promise<void> {
		return this.refreshIfDue()
	}

	/** Single-flight: a caller that joins a running refresh gets its result. Never rejects: the outcome
	 *  and the next deadline are stored, or the failure is logged and the result is `"error"`. */
	public refresh(): Promise<RefreshResult> {
		this.inflight ??= this.doRefresh()
			.catch((error): RefreshResult => {
				this.log(LogLevel.Warn, "token list refresh failed", { error })
				return "error"
			})
			.finally(() => {
				this.inflight = undefined
			})
		return this.inflight
	}

	private readonly onAcceptanceChanged = (status: LegalStatus): void => {
		this.pushListed()
		if (status === "current") void this.refresh()
	}

	private async refreshIfDue(): Promise<void> {
		if ((await this.legal.getStatus()) !== "current") return this.dispatcher.clear()
		const due = (await this.readState()).nextAttemptAt
		if (due !== undefined && due > this.now()) return this.dispatcher.create({ when: due })
		await this.refresh()
	}

	/** A failed read starts with no list: the first refresh reads again and adopts the stored one
	 *  before it compares, so the stored sequence still bounds what it accepts. */
	private async loadStored(): Promise<{ read: boolean; list?: HeldTokenList }> {
		const source = await this.getSource()
		if (!source) return { read: true }
		this.baseUrl = artifactsBase(source.url)
		let state: StoredState
		try {
			state = await this.readState()
		} catch (error) {
			this.log(LogLevel.Warn, "stored token list unreadable", { error })
			return { read: false }
		}
		return { read: true, list: (await this.adoptStored(state, source)).list }
	}

	/** The list `state` keeps, verified against `source`, and the state as stored after it. A list
	 *  that no longer verifies, its key unpinned by a release included, is dropped and refetched. */
	private async adoptStored(state: StoredState, source: TokenListSource): Promise<{ list?: HeldTokenList; state: StoredState }> {
		if (state.envelope === undefined) return { state }
		try {
			return { list: this.held(await readTokenList(state.envelope, source.keys)), state }
		} catch (error) {
			const outcome = refusalOutcome(error)
			this.log(LogLevel.Warn, "stored token list discarded", { outcome })
			if (outcome === "verify-unsupported") return { state }
			const dropped: StoredState = { ...state, envelope: undefined, nextAttemptAt: undefined }
			await this.storage.set(dropped)
			return { state: dropped }
		}
	}

	private async doRefresh(): Promise<RefreshResult> {
		if ((await this.legal.getStatus()) !== "current") return "terms-not-current"
		await this.ensureRecord()
		const source = await this.getSource()
		if (!source) return "off"
		this.baseUrl = artifactsBase(source.url)
		// Read before the fetch: a failed read fetches and writes nothing. With no list held (the boot
		// read failed), the stored one is adopted first, so a replayed older list cannot pass.
		let state = await this.readState()
		if (!this.snapshot) {
			const stored = await this.adoptStored(state, source)
			state = stored.state
			if (stored.list) this.adopt(stored.list)
		}
		this.storedRead = true
		const { outcome, list, envelope } = await this.fetchList(source)
		const now = this.now()
		const failures = FAILED.has(outcome) ? state.failures + 1 : 0
		const usable = outcome === "accepted" || outcome === "unchanged"
		const next: StoredState = {
			envelope: envelope ?? state.envelope,
			lastSuccessAt: usable ? now : state.lastSuccessAt,
			nextAttemptAt: nextAttemptAt(outcome, failures, now, this.random),
			failures,
		}
		await this.storage.set(next)
		await this.dispatcher.create({ when: next.nextAttemptAt })
		this.log(SUSPECT.has(outcome) ? LogLevel.Warn : LogLevel.Debug, "token list refresh", { outcome, failures })
		// A report may have recorded a class while the writes above ran.
		if (list) this.adopt(this.held(list.list))
		return outcome
	}

	private async fetchList(source: TokenListSource): Promise<{ outcome: RefreshOutcome; list?: HeldTokenList; envelope?: string }> {
		let envelope: string
		try {
			envelope = await this.download(source.url)
		} catch (error) {
			return { outcome: error instanceof DownloadError ? error.outcome : "network" }
		}
		let list: HeldTokenList
		try {
			list = this.held(await readTokenList(envelope, source.keys))
		} catch (error) {
			return { outcome: refusalOutcome(error) }
		}
		const held = this.snapshot?.sequence ?? 0
		if (list.snapshot.sequence < held) return { outcome: "older-sequence" }
		if (list.snapshot.sequence === held) return { outcome: "unchanged" }
		return { outcome: "accepted", list, envelope }
	}

	private async download(url: string): Promise<string> {
		const controller = new AbortController()
		const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
		try {
			const response = await this.fetchFn(url, privateFetchInit(controller.signal))
			if (!response.ok) throw new DownloadError("http-status")
			return await readBodyCapped(response, MAX_ENVELOPE_BYTES).catch((error: unknown) => {
				throw error instanceof ResponseTooLargeError ? new DownloadError("oversize") : error
			})
		} finally {
			clearTimeout(timeout)
		}
	}

	/** A stored value that does not decode reads as empty; a failed read rejects. */
	private async readState(): Promise<StoredState> {
		let raw: unknown
		try {
			raw = await this.storage.get()
		} catch (error) {
			if (!(error instanceof ValueDecodeError)) throw error
			return { failures: 0 }
		}
		return decodeTokenListState(raw, this.now())
	}

	/** A class dropped for a recorded file it no longer names, or past the record's cap, skips its tokens. */
	private held(verified: VerifiedTokenList): HeldTokenList {
		const held = toSnapshot(verified, this.recordRead ? this.record : undefined)
		const dropped = verified.classes.length - held.classes.length
		if (dropped > 0) this.log(LogLevel.Warn, "listed classes not admitted", { dropped })
		return held
	}

	private log(level: LogLevel, message: string, data: Record<string, unknown>): void {
		this.logger.log(TOKEN_LIST_SERVICE_NAME, level, message, data)
	}
}

/** The entries of the bundled classes and of the admitted classes the record holds, which this device
 *  verified: no token of a listed class is kept before its file is, nor any while the record is unread. */
function toSnapshot(list: VerifiedTokenList, record: ListedClassesRecord | undefined): HeldTokenList {
	const { sequence, keyId, entries, flagged, priceFeeds } = list
	const classes = record ? admittedClasses(list.classes, record) : []
	const verified = new Set(classes.flatMap((entry) => (record?.classes[entry.classId] ? [entry.classId] : [])))
	const kept = entries.filter((entry) => BUNDLED_TOKEN_CLASS_IDS.includes(entry.classId) || verified.has(entry.classId))
	const priced = new Set(kept.flatMap((entry) => (entry.priceId === undefined ? [] : [entry.priceId])))
	const snapshot = {
		sequence,
		keyId,
		entries: kept,
		flagged,
		priceFeeds: Object.fromEntries(Object.entries(priceFeeds).filter(([id]) => priced.has(id))),
	}
	return { list, snapshot, classes }
}

/** Contract files sit beside the list: `<origin>/v1/artifacts/` for `<origin>/v1/list.json`. */
const artifactsBase = (listUrl: string): string => new URL("artifacts/", listUrl).href

const listedEntry = ({ classId, sha256, bytes, oracleMajor }: ListedClass, keyId: string) => ({
	classId,
	sha256,
	bytes,
	oracleMajor,
	keyId,
})

function refusalOutcome(error: unknown): RefreshOutcome {
	return error instanceof EnvelopeError && error.reason === "verify-unsupported" ? "verify-unsupported" : "refused"
}
