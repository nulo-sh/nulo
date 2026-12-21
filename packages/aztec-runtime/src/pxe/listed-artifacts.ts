/**
 * Contract files the signed token list names: the PXE host downloads each class it can run, keeps the
 * file in the origin-private file system under its SHA-256, and serves the verified artifact to
 * artifact resolution. A file is used only once its size, digest, oracle major and recomputed class id
 * equal the signed entry's; until then no code of it runs and nothing of it is stored.
 */
import {
	FunctionSelector,
	FunctionType,
	type ContractArtifact,
	contractArtifactFromBuffer,
	contractArtifactToBuffer,
	loadContractArtifact,
} from "@aztec-labs/stdlib/abi"
import {
	computeArtifactHash,
	computeArtifactMetadataHash,
	computeFunctionArtifactHash,
	getArtifactMerkleTreeHasher,
	getContractClassFromArtifact,
} from "@aztec-labs/stdlib/contract"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { MerkleTreeCalculator } from "@aztec-labs/foundation/trees"
import type { NoirCompiledContract } from "@aztec-labs/stdlib/noir"
import { artifactOracleMajor } from "@nulo/token-list/artifact-facts"
import { MAX_CLASS_BYTES, MAX_LISTED_CLASSES, isFieldHex } from "@nulo/token-list/parse"
import z from "zod"
import { ResponseTooLargeError, privateFetchInit, readBodyBytesCapped } from "@nulo/wallet-core/utils"
import {
	ListedClassDownloadError,
	ListedClassPendingError,
	ListedClassUnrunnableError,
	UnsupportedContractClassError,
} from "@nulo/extension-messaging/errors"
import { withoutDebugInfo } from "./artifact-debug-info"

/** One class the current list names, as the service worker accepted it. */
export type ListedClassEntry = { classId: string; sha256: string; bytes: number; oracleMajor: number; keyId: string }

/** The current list's classes and where their files are served (`<baseUrl><sha256>.json`). Without
 *  `download` the host only reads files it already holds: no request leaves before the Terms are current. */
export type ListedClassSet = { baseUrl: string; download: boolean; classes: readonly ListedClassEntry[] }

const HEX_64 = /^[0-9a-f]{64}$/

export const ListedClassEntrySchema = z
	.object({
		classId: z.string().refine(isFieldHex),
		sha256: z.string().regex(HEX_64),
		bytes: z.number().int().min(1).max(MAX_CLASS_BYTES),
		oracleMajor: z.number().int().min(0).max(0xffff),
		keyId: z.string().min(1).max(64),
	})
	.strict()

export const ListedClassSetSchema = z
	.object({
		baseUrl: z.string().regex(/^https?:\/\/[^\s]+\/$/),
		download: z.boolean(),
		classes: z.array(ListedClassEntrySchema).max(MAX_LISTED_CLASSES),
	})
	.strict()

/** A file this host verified for a class, reported back for the device's record. */
export type VerifiedListedClass = { classId: string; sha256: string; bytes: number; keyId: string }

/**
 * - `unlisted`: the current list names no such class.
 * - `pending`: not yet downloaded or verified.
 * - `failed`: the last download failed (network, status, size or digest); retried after a backoff.
 * - `unrunnable`: another oracle major, or a file whose digest matches but that this version refuses.
 * - `verified`: the artifact resolves.
 */
export const ListedClassStateSchema = z.enum(["unlisted", "pending", "failed", "unrunnable", "verified"])
export type ListedClassState = z.infer<typeof ListedClassStateSchema>

/** The typed refusal for a class with no artifact to run, by its listed state: a verified or
 *  unlisted class reaching here is one this store cannot run. */
export function listedClassError(state: ListedClassState): Error {
	switch (state) {
		case "pending":
			return new ListedClassPendingError()
		case "failed":
			return new ListedClassDownloadError()
		case "unrunnable":
			return new ListedClassUnrunnableError()
		default:
			return new UnsupportedContractClassError()
	}
}

export type VerifyRefusal = "length" | "digest" | "parse" | "oracle" | "class-id"

/** Refusals of a file whose bytes are the signed ones: this version cannot run it, so it is never retried. */
const PERMANENT: ReadonlySet<VerifyRefusal> = new Set(["parse", "oracle", "class-id"])

/** Ends a stretch of synchronous work so the host answers its health check between functions. */
export const yieldToHost = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

async function functionTreeRoot(artifact: ContractArtifact, type: FunctionType, pause: () => Promise<void>): Promise<Fr> {
	const fns = []
	for (const f of artifact.functions.filter((fn) => fn.functionType === type))
		fns.push({ ...f, selector: await FunctionSelector.fromNameAndParameters(f.name, f.parameters) })
	fns.sort((a, b) => a.selector.value - b.selector.value)
	const leaves: Fr[] = []
	for (const f of fns) {
		leaves.push(await computeFunctionArtifactHash(f))
		await pause()
	}
	if (leaves.length === 0) return Fr.ZERO
	const calculator = await MerkleTreeCalculator.create(
		Math.ceil(Math.log2(leaves.length)),
		Buffer.alloc(32),
		getArtifactMerkleTreeHasher(),
	)
	const tree = await calculator.computeTree(leaves.map((leaf) => leaf.toBuffer()))
	return tree.root ? Fr.fromBuffer(tree.root) : Fr.ZERO
}

/**
 * The class id `getContractClassFromArtifact` computes, with the per-function SHA-256s of the artifact
 * hash run one per step: upstream runs them in one microtask burst, which blocks the host for about a
 * second on a 16 MiB file.
 */
export async function listedClassId(artifact: ContractArtifact, pause: () => Promise<void> = yieldToHost): Promise<string> {
	const privateFunctionRoot = await functionTreeRoot(artifact, FunctionType.PRIVATE, pause)
	const utilityFunctionRoot = await functionTreeRoot(artifact, FunctionType.UTILITY, pause)
	const metadataHash = computeArtifactMetadataHash(artifact)
	await pause()
	const artifactHash = await computeArtifactHash({ privateFunctionRoot, utilityFunctionRoot, metadataHash })
	return (await getContractClassFromArtifact({ ...artifact, artifactHash })).id.toString()
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>))
	return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("")
}

/** The artifact as a store would hold it, without debug info: one form whichever path it came by. */
const canonicalForm = (artifact: ContractArtifact): Buffer =>
	contractArtifactToBuffer(contractArtifactFromBuffer(contractArtifactToBuffer(withoutDebugInfo(artifact))))

/**
 * Whether two artifacts of one class are the same but for debug info. Upstream keeps the first copy a
 * store registered and reads every field of it (flags, return and error types, not only bytecode), so a
 * store holding another copy of a listed class keeps executing that one.
 */
export function sameExecutedCode(a: ContractArtifact, b: ContractArtifact): boolean {
	return canonicalForm(a).equals(canonicalForm(b))
}

export type VerifyDeps = { oracleMajor: number; classIdOf?: (artifact: ContractArtifact) => Promise<string> }

/** Length and digest first, before any byte is decoded; then the parse, the oracle major and the class id. */
export async function verifyListedFile(
	bytes: Uint8Array,
	entry: Pick<ListedClassEntry, "classId" | "sha256" | "bytes" | "oracleMajor">,
	deps: VerifyDeps,
): Promise<{ ok: true; artifact: ContractArtifact } | { ok: false; reason: VerifyRefusal }> {
	if (bytes.length !== entry.bytes) return { ok: false, reason: "length" }
	if ((await sha256Hex(bytes)) !== entry.sha256) return { ok: false, reason: "digest" }
	let raw: unknown
	let artifact: ContractArtifact
	try {
		raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
		if (artifactOracleMajor(raw) !== entry.oracleMajor || entry.oracleMajor !== deps.oracleMajor) return { ok: false, reason: "oracle" }
		artifact = loadContractArtifact(raw as NoirCompiledContract)
	} catch {
		return { ok: false, reason: "parse" }
	}
	try {
		if ((await (deps.classIdOf ?? listedClassId)(artifact)) !== entry.classId) return { ok: false, reason: "class-id" }
	} catch {
		return { ok: false, reason: "class-id" }
	}
	return { ok: true, artifact: withoutDebugInfo(artifact) }
}

/** Where the host keeps the files, by SHA-256. A read returns the bytes as stored; the caller rehashes. */
export interface ListedFileStore {
	read(sha256: string): Promise<Uint8Array | undefined>
	write(sha256: string, bytes: Uint8Array): Promise<void>
	remove(sha256: string): Promise<void>
	list(): Promise<string[]>
}

/** `listed-artifacts/<sha256>.json` in the origin-private file system, beside `pxe/`. Content addressing is
 *  its schema: a torn write fails its digest at the next read and is downloaded again. */
export class OpfsListedFileStore implements ListedFileStore {
	private async dir(create: boolean): Promise<FileSystemDirectoryHandle | undefined> {
		try {
			return await (await navigator.storage.getDirectory()).getDirectoryHandle("listed-artifacts", { create })
		} catch (error) {
			if (!create && error instanceof DOMException && error.name === "NotFoundError") return undefined
			throw error
		}
	}

	public async read(sha256: string): Promise<Uint8Array | undefined> {
		try {
			const file = await (await this.dir(false))?.getFileHandle(`${sha256}.json`)
			return file ? new Uint8Array(await (await file.getFile()).arrayBuffer()) : undefined
		} catch (error) {
			if (error instanceof DOMException && error.name === "NotFoundError") return undefined
			throw error
		}
	}

	public async write(sha256: string, bytes: Uint8Array): Promise<void> {
		const dir = await this.dir(true)
		const writable = await (await (dir as FileSystemDirectoryHandle).getFileHandle(`${sha256}.json`, { create: true })).createWritable()
		await writable.write(bytes as Uint8Array<ArrayBuffer>)
		await writable.close()
	}

	public async remove(sha256: string): Promise<void> {
		await (await this.dir(false))?.removeEntry(`${sha256}.json`).catch((error: unknown) => {
			if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error
		})
	}

	public async list(): Promise<string[]> {
		const dir = await this.dir(false)
		const names: string[] = []
		if (!dir) return names
		for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
			const digest = /^([0-9a-f]{64})\.json$/.exec(name)?.[1]
			if (digest) names.push(digest)
		}
		return names
	}
}

type Slot = {
	entry: ListedClassEntry
	state: Exclude<ListedClassState, "unlisted">
	failures: number
	nextAttemptAt: number
	artifact?: ContractArtifact
	/** The service worker answered the report of this file under `entry.keyId`. */
	reported: boolean
	/** Registrations waiting for this attempt to end. */
	waiters: (() => void)[]
}

export type ListedArtifactsDeps = {
	store: ListedFileStore
	fetch: (url: string, init: RequestInit) => Promise<Response>
	/** The oracle major the bundled PXE runs: a class with another is never downloaded. */
	oracleMajor: number
	/** Delay after the n-th consecutive failure, n from 1; the last applies after. */
	backoffMs: readonly number[]
	/** A rejection is retried after the backoff, from the verified artifact. */
	report?: (verified: VerifiedListedClass) => Promise<unknown>
	log?: (level: "debug" | "warn", message: string, details?: Record<string, unknown>) => void
	/** A class's state changed: a download ended, a retry began, or a set added or dropped it. Carries nothing to trust. */
	changed?: () => void
	now?: () => number
	requestTimeoutMs?: number
	classIdOf?: (artifact: ContractArtifact) => Promise<string>
}

const REQUEST_TIMEOUT_MS = 120_000

/** The current list's classes on this host: one download at a time, never on the start path. */
export class ListedArtifacts {
	private baseUrl = ""
	private download = false
	private readonly slots = new Map<string, Slot>()
	private running: Promise<void> | undefined
	/** A set arrived during a pass, which walks the set it started with. */
	private dirty = false
	private retry: ReturnType<typeof setTimeout> | undefined
	private received = false
	private onFirstSet: () => void = () => {}
	private readonly firstSet = new Promise<void>((resolve) => {
		this.onFirstSet = resolve
	})

	public constructor(private readonly deps: ListedArtifactsDeps) {}

	private now(): number {
		return this.deps.now?.() ?? Date.now()
	}

	/** Replaces the current set. A class whose entry is unchanged keeps its state; every file no
	 *  current class names is removed. */
	public setClasses(set: ListedClassSet): void {
		this.received = true
		this.onFirstSet()
		this.baseUrl = set.baseUrl
		this.download = set.download
		const next = new Map<string, Slot>()
		for (const entry of set.classes) {
			const was = this.slots.get(entry.classId)
			const same =
				was && was.entry.sha256 === entry.sha256 && was.entry.bytes === entry.bytes && was.entry.oracleMajor === entry.oracleMajor
			if (same && was.entry.keyId !== entry.keyId) Object.assign(was, { reported: false, nextAttemptAt: 0 })
			if (same) was.entry = entry
			next.set(entry.classId, same ? was : this.newSlot(entry))
		}
		let moved = next.size !== this.slots.size
		for (const [classId, slot] of this.slots) {
			if (next.get(classId) === slot) continue
			moved = true
			this.release(slot)
		}
		this.slots.clear()
		for (const [classId, slot] of next) this.slots.set(classId, slot)
		this.dirty = true
		this.kick()
		if (moved) this.deps.changed?.()
	}

	private newSlot(entry: ListedClassEntry): Slot {
		const state = entry.oracleMajor === this.deps.oracleMajor ? "pending" : "unrunnable"
		return { entry, state, failures: 0, nextAttemptAt: 0, reported: false, waiters: [] }
	}

	private release(slot: Slot): void {
		for (const resolve of slot.waiters.splice(0)) resolve()
	}

	/** The set the host pulled as it started, unless a push already replaced it. */
	public adopt(set: ListedClassSet | undefined): void {
		if (this.received) return
		if (set) this.setClasses(set)
		else {
			// The service worker holds no list, so no class is listed until one is pushed.
			this.received = true
			this.onFirstSet()
		}
	}

	/** Until the host holds a set, a listed class reads as unlisted: no state may be trusted before. */
	public hasSet(): boolean {
		return this.received
	}

	/** Whether a set arrived, waiting for the first one up to `deadlineMs`. */
	public async known(deadlineMs: number): Promise<boolean> {
		if (this.received) return true
		let timer: ReturnType<typeof setTimeout> | undefined
		await Promise.race([this.firstSet, new Promise<void>((resolve) => (timer = setTimeout(resolve, deadlineMs)))])
		clearTimeout(timer)
		return this.received
	}

	/** Downloads a failed class's file again now, past its backoff: the same file, nothing else. */
	public retryNow(classId: string): boolean {
		const slot = this.slots.get(classId)
		if (slot?.state !== "failed" || !this.download) return false
		Object.assign(slot, { state: "pending", nextAttemptAt: 0 })
		this.deps.changed?.()
		// A pass already running walks its own copy of the slots: another one follows it.
		this.dirty = true
		this.kick()
		return true
	}

	public state(classId: string): ListedClassState {
		return this.slots.get(classId)?.state ?? "unlisted"
	}

	public artifact(classId: string): ContractArtifact | undefined {
		const slot = this.slots.get(classId)
		return slot?.state === "verified" ? slot.artifact : undefined
	}

	public verifiedArtifacts(): [string, ContractArtifact][] {
		return [...this.slots].flatMap(([classId, slot]) => (slot.state === "verified" && slot.artifact ? [[classId, slot.artifact]] : []))
	}

	/** The class's state once its pending attempt ends, or at `deadlineMs`, whichever is first. With
	 *  downloads off and no pass running, nothing will end it: the state is returned at once. */
	public async settled(classId: string, deadlineMs: number): Promise<ListedClassState> {
		const slot = this.slots.get(classId)
		if (slot?.state === "pending" && (this.download || this.running)) {
			let timer: ReturnType<typeof setTimeout> | undefined
			await new Promise<void>((resolve) => {
				slot.waiters.push(resolve)
				timer = setTimeout(resolve, deadlineMs)
			})
			clearTimeout(timer)
		}
		return this.state(classId)
	}

	public idle(): Promise<void> {
		return this.running ?? Promise.resolve()
	}

	private kick(): void {
		if (this.running) return
		// With downloads off nothing else ends a pending slot's wait. Released after `running` clears, in
		// the same turn, so a registration arriving later sees no pass and is answered at once.
		this.running = this.passes().finally(() => {
			this.running = undefined
			if (!this.download) for (const slot of this.slots.values()) if (slot.state === "pending") this.release(slot)
			this.schedule()
		})
	}

	private async passes(): Promise<void> {
		do {
			this.dirty = false
			await this.pass()
		} while (this.dirty)
	}

	/** A failed download, and a verified file whose report failed, wait for their backoff; with downloads
	 *  off a failed one waits for a set that allows them. */
	private retrying(slot: Slot): boolean {
		return (slot.state === "failed" && this.download) || (slot.state === "verified" && !slot.reported)
	}

	private schedule(): void {
		clearTimeout(this.retry)
		const due = [...this.slots.values()].filter((slot) => this.retrying(slot)).map((slot) => slot.nextAttemptAt)
		if (due.length === 0) return
		this.retry = setTimeout(() => this.kick(), Math.max(0, Math.min(...due) - this.now()))
	}

	private async pass(): Promise<void> {
		await this.prune()
		for (const slot of [...this.slots.values()]) {
			if (this.slots.get(slot.entry.classId) !== slot) continue
			if (slot.state === "pending" || (this.retrying(slot) && slot.state === "failed" && slot.nextAttemptAt <= this.now()))
				await this.attempt(slot)
			else if (slot.state === "verified" && !slot.reported && slot.nextAttemptAt <= this.now()) await this.report(slot)
		}
	}

	private async prune(): Promise<void> {
		const named = new Set([...this.slots.values()].map((slot) => slot.entry.sha256))
		try {
			for (const sha256 of await this.deps.store.list()) if (!named.has(sha256)) await this.deps.store.remove(sha256)
		} catch (error) {
			this.deps.log?.("warn", "Listed contract files could not be pruned", { error })
		}
	}

	/** Every await can meet a new set: a slot it replaced or removed is left alone, and its file is pruned
	 *  by the pass the new set started. */
	private async attempt(slot: Slot): Promise<void> {
		const { entry } = slot
		const current = () => this.slots.get(entry.classId) === slot
		const verify = (bytes: Uint8Array) =>
			verifyListedFile(bytes, entry, { oracleMajor: this.deps.oracleMajor, classIdOf: this.deps.classIdOf })
		const cached = await this.deps.store.read(entry.sha256).catch(() => undefined)
		if (cached && current()) {
			const kept = await verify(cached)
			if (!current()) return
			if (kept.ok) return this.verified(slot, kept.artifact)
			await this.deps.store.remove(entry.sha256).catch(() => {})
		}
		if (!current()) return
		if (!this.download) return this.release(slot)
		const downloaded = await this.fetchFile(entry)
		if (!current()) return
		if (typeof downloaded === "string") return this.failed(slot, downloaded)
		const checked = await verify(downloaded)
		if (!current()) return
		if (!checked.ok) return PERMANENT.has(checked.reason) ? this.refused(slot, checked.reason) : this.failed(slot, checked.reason)
		await this.deps.store.write(entry.sha256, downloaded).catch((error: unknown) => {
			this.deps.log?.("warn", "A verified contract file could not be stored", { error })
		})
		if (current()) await this.verified(slot, checked.artifact)
	}

	private async fetchFile(entry: ListedClassEntry): Promise<Uint8Array | "status" | "length" | "network"> {
		const signal = AbortSignal.timeout(this.deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS)
		try {
			const response = await this.deps.fetch(`${this.baseUrl}${entry.sha256}.json`, privateFetchInit(signal))
			if (!response.ok) {
				response.body?.cancel().catch(() => {})
				return "status"
			}
			return await readBodyBytesCapped(response, entry.bytes)
		} catch (error) {
			return error instanceof ResponseTooLargeError ? "length" : "network"
		}
	}

	private async verified(slot: Slot, artifact: ContractArtifact): Promise<void> {
		Object.assign(slot, { state: "verified", artifact, failures: 0, reported: false })
		this.release(slot)
		this.deps.changed?.()
		await this.report(slot)
	}

	private async report(slot: Slot): Promise<void> {
		const { classId, sha256, bytes, keyId } = slot.entry
		try {
			await this.deps.report?.({ classId, sha256, bytes, keyId })
			if (slot.entry.keyId === keyId) Object.assign(slot, { reported: true, failures: 0 })
		} catch (error) {
			this.backOff(slot)
			this.deps.log?.("warn", "A verified contract file could not be reported", { error })
		}
	}

	private backOff(slot: Slot): void {
		slot.failures++
		const backoff = this.deps.backoffMs
		slot.nextAttemptAt = this.now() + backoff[Math.min(slot.failures, backoff.length) - 1]
	}

	private failed(slot: Slot, reason: string): void {
		this.backOff(slot)
		slot.state = "failed"
		this.release(slot)
		this.deps.changed?.()
		this.deps.log?.("debug", "A listed contract file was not downloaded", { reason })
	}

	private refused(slot: Slot, reason: VerifyRefusal): void {
		slot.state = "unrunnable"
		this.release(slot)
		this.deps.changed?.()
		this.deps.log?.("warn", "A listed contract file was refused", { reason })
	}
}
