/**
 * Client for the host port registry, `~/.agents/ports.md`: the table every agent on this host reads
 * to see which ports another run holds, and the one place a run claims its ports before anything
 * listens on them.
 *
 * Other repositories' clients write the same file, so its rows and its locks are a contract this
 * module matches rather than defines. Rows are `| port | service | owner (run) | worktree | pid-hint |
 * claimed |`. A rewrite holds three locks, taken in this order and released in reverse: an exclusive
 * SQLite transaction on `<registry>.lock.db`, which the kernel frees when its holder dies; the `O_EXCL`
 * file `<registry>.lock`, its mtime renewed every 5 s; and the directory `ports.lock` beside the
 * registry, whose `owner` file names the holder's pid. Clients of this protocol exclude each other by
 * the kernel lock alone, which is what makes reclaiming a path lock safe: a holder takes the file lock
 * only while it holds the kernel lock, so a file lock this protocol wrote on this host, found by a
 * caller that holds the kernel lock, is a dead holder's. The path locks keep out older clients, which
 * take one of them alone: their file lock is reclaimed once 15 s old, their directory lock once its
 * owner is dead or it names none for 2 s. An older client that breaks a lock under its holder can still
 * split it, and only every client taking the kernel lock ends that.
 *
 * Only rows this repository writes (`nulo-e2e-*`) are ever parsed whole or dropped; every other line
 * is copied through byte for byte, and every port any line lists is treated as taken.
 */
import { randomBytes } from "node:crypto"
import {
	type Stats,
	chmodSync,
	closeSync,
	existsSync,
	fstatSync,
	futimesSync,
	linkSync,
	mkdirSync,
	openSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	unlinkSync,
	writeFileSync,
	writeSync,
} from "node:fs"
import { homedir, hostname } from "node:os"
import path from "node:path"

export const SERVICE_PREFIX = "nulo-e2e-"

const HEADER = [
	"# Ports registry — who is RUNNING what, where (atomic-locked)",
	"| port | service | owner (run) | worktree | pid-hint | claimed |",
	"|---|---|---|---|---|---|",
]

/** Older clients take a file lock this old for abandoned; a holder renews its own every third of it. */
const STALE_MS = 15_000
/** Longer than {@link STALE_MS}, so one wait outlasts an older client's abandoned file lock. */
const DEFAULT_LOCK_WAIT_MS = STALE_MS + 5_000
const DEFAULT_POLL_MS = 50
/** A holder writes its pid right after `mkdir`, so a directory lock naming none this long after its last change is abandoned. */
const OWNER_GRACE_MS = 2_000
/** Opens every file lock this protocol writes on this host; another host sharing the directory does not share the kernel lock. */
const TOKEN = `k1:${encodeURIComponent(hostname())}:`
/** Linux's ceiling for `pid_max`; a larger pid-hint names no process. */
const PID_MAX = 4_194_304

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const errCode = (err: unknown): string | undefined => (err as NodeJS.ErrnoException | undefined)?.code

export interface RegistryOptions {
	/** Defaults to `NULO_E2E_PORT_REGISTRY`, then `~/.agents/ports.md`. */
	file?: string
	/** How long each of the three locks is waited for. */
	lockWaitMs?: number
	pollMs?: number
}

export interface PortClaim {
	runId: string
	/** Service name (the row gets `nulo-e2e-<service>`) to port. */
	ports: Record<string, number>
	/** The process whose life the claim lasts: a row whose owner is dead is dropped by the next claim. */
	ownerPid: number
	worktree: string
}

export class PortClaimConflict extends Error {
	readonly ports: number[]
	constructor(ports: number[]) {
		super(`ports already listed in the host registry: ${ports.join(", ")}`)
		this.ports = ports
	}
}

export class RegistryLocked extends Error {
	constructor(lockPath: string) {
		super(`${lockPath} stayed held: ${describeLock(lockPath)}`)
	}
}

export function registryPath(file?: string): string {
	return file ?? process.env.NULO_E2E_PORT_REGISTRY ?? path.join(homedir(), ".agents", "ports.md")
}

/** The first cell as an integer, read the way the other writers read it, so a line they would
 *  count as a claim is one this client counts too. */
function firstCellPort(line: string): number | undefined {
	const port = Number.parseInt(line.split("|")[1]?.trim() ?? "", 10)
	return Number.isInteger(port) ? port : undefined
}

/** Every port the registry lists, any owner; empty when the file is absent. Read without the lock,
 *  so it is a hint for drawing ports, never the check a claim rests on. */
export function registeredPorts(file?: string): Set<number> {
	const ports = new Set<number>()
	let text: string
	try {
		text = readFileSync(registryPath(file), "utf8")
	} catch {
		return ports
	}
	for (const line of text.split("\n")) {
		const port = firstCellPort(line)
		if (port !== undefined) ports.add(port)
	}
	return ports
}

interface OwnRow {
	port: number
	runId: string
	worktree: string
	pidHint: string
}

/** A row this repository wrote, parsed whole; anything else is not ours to drop. */
function parseOwnRow(line: string): OwnRow | undefined {
	const parts = line.split("|")
	if (parts.length !== 8 || parts[0] !== "" || parts[7] !== "") return undefined
	const [port, service, runId, worktree, pidHint] = parts.slice(1, 6).map((cell) => cell.trim())
	if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return undefined
	if (!service.startsWith(SERVICE_PREFIX)) return undefined
	return { port: Number(port), runId, worktree, pidHint }
}

const isPid = (hint: string): boolean => /^\d+$/.test(hint) && Number(hint) > 0 && Number(hint) <= PID_MAX

/** True only when the kernel says no such process. A hint that is not a plain positive pid, or a
 *  process this user may not signal, is alive. This is never a signal: `kill(pid, 0)` only asks. */
function ownerIsDead(pidHint: string): boolean {
	if (!isPid(pidHint)) return false
	try {
		process.kill(Number(pidHint), 0)
		return false
	} catch (err) {
		return errCode(err) === "ESRCH"
	}
}

const isDeadOwnRow = (line: string): boolean => {
	const row = parseOwnRow(line)
	return row !== undefined && ownerIsDead(row.pidHint)
}

function describeLock(lockPath: string): string {
	if (lockPath.endsWith(".lock.db")) return "a live registry client holds its kernel lock"
	let st: Stats
	try {
		st = statSync(lockPath)
	} catch {
		return "released while being read"
	}
	const ageS = Math.round((Date.now() - st.mtimeMs) / 1000)
	const holder = readHolder(st.isDirectory() ? path.join(lockPath, "owner") : lockPath)
	return `age ${ageS}s, ${holder ? `holder "${holder}"` : "no holder recorded"}`
}

function readHolder(file: string): string {
	try {
		return readFileSync(file, "utf8").trim()
	} catch {
		return ""
	}
}

type KernelDb = { exec(sql: string): void; close(): void }

/** SQLITE_BUSY, which Node reports as `errcode` and Bun as `errno`. */
function sqliteBusy(err: unknown): boolean {
	const { errcode, errno } = (err ?? {}) as { errcode?: unknown; errno?: unknown }
	const code = typeof errcode === "number" ? errcode : errno
	return typeof code === "number" && (code & 0xff) === 5
}

async function openKernelDb(dbPath: string): Promise<KernelDb> {
	// Named at run time, so neither a bundler nor Vite resolves the other runtime's module.
	const sqlite = await import(process.versions.bun ? "bun:sqlite" : "node:sqlite")
	return new (sqlite.Database ?? sqlite.DatabaseSync)(dbPath)
}

function takeKernelLock(db: KernelDb): true | undefined {
	try {
		// No journal file beside a database that is only ever locked.
		db.exec("PRAGMA journal_mode = MEMORY")
		db.exec("BEGIN EXCLUSIVE")
		return true
	} catch (err) {
		if (sqliteBusy(err)) return undefined
		throw err
	}
}

function releaseKernelLock(db: KernelDb): void {
	try {
		db.exec("ROLLBACK")
	} catch {
		// No transaction: the lock was never taken.
	}
	db.close()
}

const inodeStamp = (st: { dev: bigint; ino: bigint; mtimeNs: bigint }) => `${st.dev}:${st.ino}:${st.mtimeNs}`

/** The stamp of the lock `pin` holds, once it is judged abandoned and moved to `aside`; `undefined` when it is live or
 *  could not be judged. */
function moveAsideIfAbandoned(pin: number, lock: string, aside: string): string | undefined {
	try {
		const st = fstatSync(pin, { bigint: true })
		if (!readFileSync(pin, "utf8").startsWith(TOKEN) && Date.now() - Number(st.mtimeMs) <= STALE_MS) return undefined
		renameSync(lock, aside)
		return inodeStamp(st)
	} catch {
		return undefined
	}
}

/**
 * Removes an abandoned `<registry>.lock`: one this protocol wrote on this host, or any other once
 * {@link STALE_MS} old. An older client can replace or renew it at any moment, so the candidate is pinned by
 * an open descriptor (its inode cannot be reused) and moved to a name of this call's own. What was moved is
 * deleted when its inode and mtime are the ones judged, and otherwise linked back, unless an acquirer has won
 * the name meanwhile.
 */
function reclaimFileLock(lock: string, token: string): void {
	const aside = `${lock}.${token.replaceAll(":", "-")}.reclaim`
	let pin: number
	try {
		pin = openSync(lock, "r")
	} catch {
		return
	}
	try {
		const judged = moveAsideIfAbandoned(pin, lock, aside)
		if (judged === undefined) return
		let unchanged = false
		try {
			unchanged = inodeStamp(statSync(aside, { bigint: true })) === judged
		} catch {
			// Unreadable is not judged unchanged.
		}
		if (!unchanged) relinkUnlessTaken(aside, lock)
		unlinkSync(aside)
	} finally {
		closeSync(pin)
	}
}

function relinkUnlessTaken(aside: string, lock: string): void {
	try {
		linkSync(aside, lock)
	} catch (err) {
		// Left aside, not deleted: it may be a live lock.
		if (errCode(err) !== "EEXIST") throw err
	}
}

function takeFileLock(lock: string, token: string): number | undefined {
	let fd: number
	try {
		fd = openSync(lock, "wx", 0o600)
	} catch (err) {
		if (errCode(err) !== "EEXIST") throw err
		reclaimFileLock(lock, token)
		return undefined
	}
	try {
		writeSync(fd, token)
	} catch (err) {
		releaseFileLock(lock, fd)
		throw err
	}
	return fd
}

/** Unlinks the lock only while its name still holds the inode this holder created. */
function releaseFileLock(lock: string, fd: number): void {
	try {
		const at = statSync(lock, { bigint: true })
		const own = fstatSync(fd, { bigint: true })
		if (at.ino === own.ino && at.dev === own.dev) unlinkSync(lock)
	} catch {
		// Already gone.
	} finally {
		closeSync(fd)
	}
}

function renewFileLock(fd: number): void {
	try {
		const now = new Date()
		futimesSync(fd, now, now)
	} catch {
		// Released meanwhile.
	}
}

function breakDeadDirLock(lock: string): void {
	try {
		const st = statSync(lock)
		let owner = ""
		try {
			owner = readFileSync(path.join(lock, "owner"), "utf8").trim()
		} catch (err) {
			// Unreadable is not ownerless.
			if (errCode(err) !== "ENOENT" && errCode(err) !== "ENOTDIR") return
		}
		if (isPid(owner) ? ownerIsDead(owner) : Date.now() - st.mtimeMs > OWNER_GRACE_MS) rmSync(lock, { recursive: true, force: true })
	} catch {
		// Released meanwhile.
	}
}

function takeDirLock(lock: string): true | undefined {
	try {
		mkdirSync(lock)
	} catch (err) {
		if (errCode(err) !== "EEXIST") throw err
		breakDeadDirLock(lock)
		return undefined
	}
	// Renamed into place, so a crash never leaves an owner file without its pid.
	const staged = path.join(lock, `owner.${process.pid}`)
	writeFileSync(staged, String(process.pid))
	renameSync(staged, path.join(lock, "owner"))
	return true
}

function releaseDirLock(lock: string): void {
	try {
		if (readFileSync(path.join(lock, "owner"), "utf8") === String(process.pid)) rmSync(lock, { recursive: true, force: true })
	} catch {
		// Already gone, or another holder's.
	}
}

async function waitFor<T>(attempt: () => T | undefined, lock: string, opts: RegistryOptions): Promise<T> {
	const deadline = Date.now() + (opts.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS)
	for (;;) {
		const got = attempt()
		if (got !== undefined) return got
		if (Date.now() >= deadline) throw new RegistryLocked(lock)
		await sleep(opts.pollMs ?? DEFAULT_POLL_MS)
	}
}

/**
 * Runs `fn` holding the registry's three locks, each waited for up to `lockWaitMs` before
 * {@link RegistryLocked}. They last until `fn` settles or the process dies, and each is released, in reverse
 * order, only while it is still the one this call took. Nothing else in the process may open
 * `<registry>.lock.db`: closing any descriptor on it drops the kernel lock. `fn` must not take the lock
 * again: it would wait for itself.
 */
export async function withRegistryLock<T>(fn: () => T | Promise<T>, opts: RegistryOptions = {}): Promise<T> {
	const file = registryPath(opts.file)
	const dirLock = path.join(path.dirname(file), "ports.lock")
	// A fresh CI runner has no `~/.agents`; no lock can be created without it.
	mkdirSync(path.dirname(file), { recursive: true })
	const db = await openKernelDb(`${file}.lock.db`)
	let fd: number | undefined
	let renewal: ReturnType<typeof setInterval> | undefined
	let dirHeld = false
	try {
		try {
			// SQLite made it under the umask: another user's read lock would shut every claim out.
			chmodSync(`${file}.lock.db`, 0o600)
		} catch {
			// Not ours to change: another user made it.
		}
		db.exec("PRAGMA busy_timeout = 0")
		await waitFor(() => takeKernelLock(db), `${file}.lock.db`, opts)
		const token = `${TOKEN}${process.pid}:${randomBytes(8).toString("hex")}`
		const held = await waitFor(() => takeFileLock(`${file}.lock`, token), `${file}.lock`, opts)
		fd = held
		renewal = setInterval(() => renewFileLock(held), STALE_MS / 3)
		// A process with nothing else pending exits rather than hold the locks for good.
		renewal.unref()
		dirHeld = await waitFor(() => takeDirLock(dirLock), dirLock, opts)
		return await fn()
	} finally {
		clearInterval(renewal)
		if (dirHeld) releaseDirLock(dirLock)
		if (fd !== undefined) releaseFileLock(`${file}.lock`, fd)
		releaseKernelLock(db)
	}
}

/**
 * Rewrites the registry under its locks. `mutate` gets the file's lines (header included; the last
 * is `""` when the file ends in a newline) and returns the new lines, or `undefined` to write
 * nothing. The rewrite goes through a rename, so a reader never sees a torn file and a writer
 * killed mid-write leaves the old one whole.
 */
export async function withRegistry(
	mutate: (lines: string[] | undefined) => string[] | undefined,
	opts: RegistryOptions = {},
): Promise<void> {
	const file = registryPath(opts.file)
	await withRegistryLock(() => rewrite(file, mutate), { ...opts, file })
}

function rewrite(file: string, mutate: (lines: string[] | undefined) => string[] | undefined): void {
	const current = existsSync(file) ? readFileSync(file, "utf8") : undefined
	const next = mutate(current?.split("\n"))
	if (next === undefined) return
	const text = next.join("\n")
	if (text === current) return
	const target = current === undefined ? file : realpathSync(file)
	const tmp = `${target}.${SERVICE_PREFIX}${randomBytes(6).toString("hex")}.tmp`
	try {
		writeFileSync(tmp, text, "utf8")
		// The rename replaces the inode, so the file would take the umask's mode instead of its own.
		if (current !== undefined) chmodSync(tmp, statSync(target).mode & 0o777)
		renameSync(tmp, target)
	} finally {
		rmSync(tmp, { force: true })
	}
}

/** A table cell holds no `|` or newline; anything else would split or end the row. */
function assertCell(value: string, name: string): void {
	if (value.length === 0 || /[|\r\n]/.test(value))
		throw new Error(`registry cell ${name} must be non-empty and hold no '|' or newline: ${JSON.stringify(value)}`)
}

/** Appends rows before the trailing empty line a newline-terminated file splits into. */
function appendRows(lines: string[] | undefined, rows: string[]): string[] {
	const base = lines === undefined || lines.every((l) => l.trim() === "") ? [...HEADER, ""] : lines
	const end = base[base.length - 1] === "" ? base.length - 1 : base.length
	return [...base.slice(0, end), ...rows, ""]
}

/**
 * Under the locks: drops `nulo-e2e-*` rows whose owner is dead, refuses with
 * {@link PortClaimConflict} (writing nothing) when any line lists a wanted port, and otherwise
 * appends one row per service.
 */
export async function claimPorts(claim: PortClaim, opts: RegistryOptions = {}): Promise<void> {
	assertCell(claim.runId, "runId")
	assertCell(claim.worktree, "worktree")
	if (!Number.isInteger(claim.ownerPid) || claim.ownerPid <= 0) throw new Error(`invalid owner pid ${claim.ownerPid}`)
	const entries = Object.entries(claim.ports)
	for (const [service, port] of entries) {
		assertCell(service, "service")
		if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`invalid port ${port} for ${service}`)
	}
	if (new Set(entries.map(([, port]) => port)).size !== entries.length) throw new Error("a claim lists one port twice")

	const claimed = new Date().toISOString()
	const rows = entries.map(
		([service, port]) =>
			`| ${port} | ${SERVICE_PREFIX}${service} | ${claim.runId} | ${claim.worktree} | ${claim.ownerPid} | ${claimed} |`,
	)
	let conflicts: number[] = []
	await withRegistry((lines) => {
		const kept = lines?.filter((line) => !isDeadOwnRow(line))
		const listed = new Set((kept ?? []).map(firstCellPort))
		conflicts = entries.map(([, port]) => port).filter((port) => listed.has(port))
		return conflicts.length > 0 ? undefined : appendRows(kept, rows)
	}, opts)
	if (conflicts.length > 0) throw new PortClaimConflict(conflicts)
}

/** Drops the `nulo-e2e-*` rows `drop` accepts, under the locks. The count dropped, or `undefined`
 *  when a lock never came free or the file could not be rewritten; never throws, so a registry
 *  problem cannot change a finished run's exit status. */
async function dropOwnRows(drop: (row: OwnRow) => boolean, opts: RegistryOptions): Promise<number | undefined> {
	let dropped = 0
	try {
		await withRegistry((lines) => {
			if (lines === undefined) return undefined
			const kept = lines.filter((line) => {
				const row = parseOwnRow(line)
				return row === undefined || !drop(row)
			})
			dropped = lines.length - kept.length
			return kept
		}, opts)
		return dropped
	} catch (err) {
		console.warn(`[port-registry] ${err instanceof Error ? err.message : String(err)}`)
		return undefined
	}
}

/** Drops this run's rows. `false` when they could not be dropped; the next claim on the host drops
 *  them once the run's owner is dead. */
export async function releasePorts(runId: string, opts: RegistryOptions = {}): Promise<boolean> {
	return (await dropOwnRows((row) => row.runId === runId, opts)) !== undefined
}

/** Drops this worktree's rows whose owner is dead, and only those: a live run's rows, or another
 *  worktree's, are never released here. The count dropped, or `undefined` as {@link releasePorts}. */
export function releaseDeadRows(worktree: string, opts: RegistryOptions = {}): Promise<number | undefined> {
	return dropOwnRows((row) => row.worktree === worktree && ownerIsDead(row.pidHint), opts)
}
