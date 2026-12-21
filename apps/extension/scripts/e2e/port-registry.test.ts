// @vitest-environment node
import { type ChildProcess, spawn, spawnSync } from "node:child_process"
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	unlinkSync,
	utimesSync,
	writeFileSync,
} from "node:fs"
import { hostname, tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, test } from "vitest"
import {
	PortClaimConflict,
	RegistryLocked,
	claimPorts,
	registeredPorts,
	releaseDeadRows,
	releasePorts,
	withRegistry,
	withRegistryLock,
} from "../../tests/e2e/port-registry"

const ROOT = mkdtempSync(path.join(tmpdir(), "nulo-port-registry-test-"))
// Belt and braces: a case that forgot its `file` must never reach the host's registry or its locks.
process.env.NULO_E2E_PORT_REGISTRY = path.join(ROOT, "default", "ports.md")

const MODULE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../tests/e2e/port-registry.ts")
const HEADER = [
	"# Ports registry — who is RUNNING what, where (atomic-locked)",
	"| port | service | owner (run) | worktree | pid-hint | claimed |",
	"|---|---|---|---|---|---|",
]
/** What a registry's directory holds once every lock is released. */
const QUIET = ["ports.md", "ports.md.lock.db"]
const HELD = ["ports.lock", "ports.md", "ports.md.lock", "ports.md.lock.db"]

let n = 0
/** A registry in a directory of its own, where its locks live too. */
const registry = (lines?: string[]): string => {
	const dir = path.join(ROOT, `r${n++}`)
	mkdirSync(dir)
	const file = path.join(dir, "ports.md")
	if (lines) writeFileSync(file, `${lines.join("\n")}\n`)
	return file
}
const read = (file: string) => readFileSync(file, "utf8")
const listed = (file: string) => readdirSync(path.dirname(file)).sort()
const opts = (file: string) => ({ file, lockWaitMs: 300, pollMs: 10 })
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
function written(file: string, body: string): string {
	writeFileSync(file, body)
	return file
}
/** A lock as another client would see it: its mtime, and its body or its directory's entries. */
const snapshot = (lock: string) => ({
	mtime: statSync(lock).mtimeMs,
	body: statSync(lock).isDirectory() ? readdirSync(lock) : read(lock),
})
const sixteenSecondsAgo = () => new Date(Date.now() - 16_000)

/** A pid the kernel has just reaped: nothing reissues it within a test. */
function deadPid(): number {
	const pid = spawnSync("true").pid
	if (!pid) throw new Error("could not spawn")
	return pid
}

const row = (port: number, service: string, runId: string, worktree: string, pid: number | string) =>
	`| ${port} | ${service} | ${runId} | ${worktree} | ${pid} | 2026-10-09T00:00:00.000Z |`

// A client in a process of its own: `<file> hold <ready>` takes the locks, lets a second caller in the same process
// time out on them (its own SQLite connection, opened and closed while the holder is inside), creates <ready> and
// stays inside until killed; `<file> write <id> <log>` makes five rewrites, logging each entry and exit. The registry
// is an argument, and HOME is the suite's directory, so a child never falls back to the host's registry.
const CHILD = path.join(ROOT, "child.mjs")
writeFileSync(
	CHILD,
	`import { appendFileSync, writeFileSync } from "node:fs"
const [file, mode, ...a] = process.argv.slice(2)
if (!file) throw new Error("no registry file given")
process.env.NULO_E2E_PORT_REGISTRY = file
const { RegistryLocked, withRegistry, withRegistryLock } = await import(${JSON.stringify(MODULE)})
if (mode === "hold") {
	await withRegistryLock(async () => {
		const second = await withRegistryLock(() => "entered", { file, lockWaitMs: 200, pollMs: 10 }).catch((err) => err)
		if (!(second instanceof RegistryLocked)) throw new Error("a second caller in the holder's process got: " + second)
		writeFileSync(a[0], "")
		await new Promise((resolve) => setTimeout(resolve, 60_000))
	}, { file })
} else {
	const [id, log] = a
	const spin = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
	for (let i = 0; i < 5; i++) {
		await withRegistry((lines) => {
			appendFileSync(log, id + " enter\\n")
			spin(15)
			appendFileSync(log, id + " exit\\n")
			const end = lines[lines.length - 1] === "" ? lines.length - 1 : lines.length
			return [...lines.slice(0, end), "| " + (20000 + Number(id) * 10 + i) + " | nulo-e2e-t | w" + id + " | /w | " + process.pid + " | t |", ""]
		}, { file, lockWaitMs: 15000, pollMs: 2 })
	}
}
`,
)
/** Every child still running; a case that fails or times out leaves its own here, and the suite kills them. */
const children = new Set<ChildProcess>()
function child(runtime: string, file: string, ...args: string[]): ChildProcess {
	const proc = spawn(runtime, [CHILD, file, ...args], {
		stdio: ["ignore", "ignore", "inherit"],
		env: { ...process.env, HOME: ROOT, NULO_E2E_PORT_REGISTRY: file },
	})
	children.add(proc)
	proc.once("exit", () => children.delete(proc))
	return proc
}
const exited = (proc: ChildProcess) =>
	new Promise<number | null>((resolve) => (proc.exitCode !== null ? resolve(proc.exitCode) : proc.once("exit", resolve)))

/**
 * The first `node` on PATH that is Node with `node:sqlite` and type stripping (Node 24 and 26 are): `bun --bun` puts a
 * `node` that runs Bun ahead of it. A unit run without one proves Bun alone; the e2e lanes load the client under
 * setup-aztec's Node 26 on every guarded launch.
 */
function nodeBinary(): string | undefined {
	const probe = "require('node:sqlite'); process.exit(process.features.typescript && !process.versions.bun ? 0 : 1)"
	for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
		const bin = path.join(dir, "node")
		if (existsSync(bin) && spawnSync(bin, ["-e", probe]).status === 0) return bin
	}
	return undefined
}
const NODE = nodeBinary()
const RUNTIMES = NODE ? ["bun", NODE] : ["bun"]
const runtimeName = (runtime: string) => (runtime === "bun" ? "Bun" : "Node")

/** A holder in a process of its own, once it is inside the locks. */
async function holdIn(runtime: string, file: string): Promise<ChildProcess> {
	const ready = path.join(ROOT, `ready-${n++}`)
	const holder = child(runtime, file, "hold", ready)
	for (const t0 = Date.now(); !existsSync(ready); await sleep(20)) {
		if (holder.exitCode !== null) throw new Error(`the ${runtimeName(runtime)} holder exited before it held the locks`)
		if (Date.now() - t0 > 15_000) throw new Error(`the ${runtimeName(runtime)} holder did not hold the locks within 15 s`)
	}
	return holder
}

afterAll(async () => {
	for (const proc of children) {
		proc.kill("SIGKILL")
		await exited(proc)
	}
	rmSync(ROOT, { recursive: true, force: true })
})

describe("host port registry", { timeout: 20_000 }, () => {
	test("a claim on a host with no registry writes the header and one six-cell row per service", async () => {
		const file = registry()
		await claimPorts(
			{ runId: "nulo-e2e-1-aa", ports: { anvil: 11001, aztec: 11002 }, ownerPid: process.pid, worktree: "/w" },
			opts(file),
		)
		const lines = read(file).split("\n")
		expect(lines.slice(0, 3)).toEqual(HEADER)
		expect(
			lines.slice(3, 5).map((l) =>
				l
					.split("|")
					.slice(1, 6)
					.map((c) => c.trim()),
			),
		).toEqual([
			["11001", "nulo-e2e-anvil", "nulo-e2e-1-aa", "/w", String(process.pid)],
			["11002", "nulo-e2e-aztec", "nulo-e2e-1-aa", "/w", String(process.pid)],
		])
		expect(lines.slice(3, 5).every((l) => l.split("|").length === 8)).toBe(true)
		expect(registeredPorts(file)).toEqual(new Set([11001, 11002]))
		expect(listed(file)).toEqual(QUIET)
	})

	test("a port another row lists is refused and nothing is written", async () => {
		const file = registry([...HEADER, row(12001, "tools-e2e-tools", "tools-1", "/other", deadPid())])
		const before = read(file)
		const claim = claimPorts({ runId: "r", ports: { anvil: 12000, aztec: 12001 }, ownerPid: process.pid, worktree: "/w" }, opts(file))
		await expect(claim).rejects.toBeInstanceOf(PortClaimConflict)
		await expect(claim).rejects.toMatchObject({ ports: [12001] })
		expect(read(file)).toBe(before)
	})

	test("a claim drops only dead nulo-e2e rows; live, unsignallable, foreign and unparsed lines survive byte for byte", async () => {
		const dead = row(13001, "nulo-e2e-anvil", "old", "/w", deadPid())
		const survivors = [
			row(13002, "nulo-e2e-anvil", "live", "/w", process.pid),
			// pid 1 answers EPERM to an unprivileged probe: alive, and not ours to judge.
			row(13003, "nulo-e2e-aztec", "init", "/w", 1),
			row(13004, "bridge-sandbox-anvil", "foreign", "/w", deadPid()),
			`| 13005 | nulo-e2e-anvil | seven | /w | ${deadPid()} | x | extra |`,
			"some note a human left",
		]
		const file = registry([...HEADER, dead, ...survivors])
		await claimPorts({ runId: "new", ports: { playground: 13006 }, ownerPid: process.pid, worktree: "/w" }, opts(file))
		const lines = read(file).split("\n")
		expect(lines).not.toContain(dead)
		expect(lines.slice(0, 3 + survivors.length)).toEqual([...HEADER, ...survivors])
		expect(lines[3 + survivors.length]).toContain("| 13006 | nulo-e2e-playground | new |")
	})

	test("a foreign row with a '|' inside a later cell still excludes its port", async () => {
		const file = registry([...HEADER, `| 14001 | hd-shots-x | run | /a|b | ${process.pid} | t |`])
		expect(registeredPorts(file).has(14001)).toBe(true)
		await expect(
			claimPorts({ runId: "r", ports: { anvil: 14001 }, ownerPid: process.pid, worktree: "/w" }, opts(file)),
		).rejects.toBeInstanceOf(PortClaimConflict)
	})

	test("a cell holding '|' or a newline is refused before the registry is touched", async () => {
		const file = registry()
		await expect(
			claimPorts({ runId: "r", ports: { anvil: 15001 }, ownerPid: process.pid, worktree: "/a|b" }, opts(file)),
		).rejects.toThrow(/cell/)
		await expect(
			claimPorts({ runId: "r\n| 1 |", ports: { anvil: 15001 }, ownerPid: process.pid, worktree: "/w" }, opts(file)),
		).rejects.toThrow(/cell/)
		expect(existsSync(file)).toBe(false)
	})

	test("release drops only this run's rows", async () => {
		const others = [row(16002, "nulo-e2e-anvil", "other", "/w", process.pid), row(16003, "tools-e2e-tools", "mine", "/w", process.pid)]
		const file = registry([...HEADER, row(16001, "nulo-e2e-anvil", "mine", "/w", process.pid), ...others])
		expect(await releasePorts("mine", opts(file))).toBe(true)
		expect(read(file)).toBe(`${[...HEADER, ...others].join("\n")}\n`)
	})

	// The rewrite is a rename onto a new inode, which would otherwise take the umask's mode.
	test("a rewrite keeps the registry's own mode", async () => {
		const file = registry([...HEADER, row(16101, "nulo-e2e-anvil", "mine", "/w", process.pid)])
		chmodSync(file, 0o600)
		expect(await releasePorts("mine", opts(file))).toBe(true)
		expect(statSync(file).mode & 0o777).toBe(0o600)
	})

	test("releaseDeadRows drops only the named worktree's dead nulo-e2e rows", async () => {
		const keep = [
			row(17002, "nulo-e2e-anvil", "live", "/w", process.pid),
			row(17003, "nulo-e2e-anvil", "elsewhere", "/other", deadPid()),
			row(17004, "tools-e2e-tools", "foreign", "/w", deadPid()),
		]
		const file = registry([...HEADER, row(17001, "nulo-e2e-anvil", "dead", "/w", deadPid()), ...keep])
		expect(await releaseDeadRows("/w", opts(file))).toBe(1)
		expect(read(file)).toBe(`${[...HEADER, ...keep].join("\n")}\n`)
	})

	describe("the locks", () => {
		const claimIn = (file: string, port: number, wait = opts(file)) =>
			claimPorts({ runId: "r", ports: { anvil: port }, ownerPid: process.pid, worktree: "/w" }, wait)

		test.each<[string, string, (lock: string) => string]>([
			["a fresh file lock with no token", "ports.md.lock", (lock) => written(lock, "")],
			["a fresh file lock another host wrote", "ports.md.lock", (lock) => written(lock, "k1:another-host:1:00")],
			[
				"a directory lock whose owner is alive",
				"ports.lock",
				(lock) => {
					mkdirSync(lock)
					return written(path.join(lock, "owner"), String(process.ppid))
				},
			],
			[
				"a directory lock that names no owner yet",
				"ports.lock",
				(lock) => {
					mkdirSync(lock)
					// Dated ahead, so a loaded host cannot age it past the owner grace during the wait.
					const later = new Date(Date.now() + 60_000)
					utimesSync(lock, later, later)
					return lock
				},
			],
		])("%s fails the claim closed and is left as it was", async (_, held, hold) => {
			const file = registry([...HEADER])
			const lock = hold(path.join(path.dirname(file), held))
			const before = { registry: read(file), lock: snapshot(lock) }
			await expect(claimIn(file, 18001)).rejects.toBeInstanceOf(RegistryLocked)
			expect({ registry: read(file), lock: snapshot(lock) }).toEqual(before)
			expect(await releasePorts("r", opts(file))).toBe(false)
			// The refused calls left no lock of their own, the kernel lock included: once the held one goes, a claim lands.
			expect(listed(file)).toEqual([...QUIET, held].sort())
			rmSync(path.join(path.dirname(file), held), { recursive: true })
			await claimIn(file, 18001)
			expect(listed(file)).toEqual(QUIET)
		})

		test("a lock released during the wait lets the claim through", async () => {
			const file = registry([...HEADER])
			writeFileSync(`${file}.lock`, "")
			setTimeout(() => unlinkSync(`${file}.lock`), 150)
			await claimIn(file, 18101, { file, lockWaitMs: 3_000, pollMs: 10 })
			expect(registeredPorts(file).has(18101)).toBe(true)
			expect(listed(file)).toEqual(QUIET)
		})

		test.each<[string, (file: string) => void]>([
			[
				"a file lock 16 s old",
				(file) => {
					writeFileSync(`${file}.lock`, "")
					utimesSync(`${file}.lock`, sixteenSecondsAgo(), sixteenSecondsAgo())
				},
			],
			[
				"this protocol's own fresh leftover",
				(file) => writeFileSync(`${file}.lock`, `k1:${encodeURIComponent(hostname())}:${deadPid()}:00`),
			],
			[
				"a directory lock whose owner is dead",
				(file) => {
					mkdirSync(path.join(path.dirname(file), "ports.lock"))
					writeFileSync(path.join(path.dirname(file), "ports.lock", "owner"), String(deadPid()))
				},
			],
			["a directory lock that names no owner past its grace", (file) => mkdirSync(path.join(path.dirname(file), "ports.lock"))],
		])("an abandoned lock is reclaimed: %s", async (name, leave) => {
			const file = registry([...HEADER])
			leave(file)
			// No pid yet may be a live holder between its mkdir and its owner file, so that one waits out the grace,
			// measured from the mtime the client judges.
			const grace = name.endsWith("past its grace")
			const born = grace ? statSync(path.join(path.dirname(file), "ports.lock")).mtimeMs : 0
			await claimIn(file, 18201, { file, lockWaitMs: 5_000, pollMs: 10 })
			expect(registeredPorts(file).has(18201)).toBe(true)
			expect(listed(file)).toEqual(QUIET)
			if (grace) expect(Date.now() - born).toBeGreaterThanOrEqual(2_000)
		})

		test.each(RUNTIMES.map((runtime) => [runtimeName(runtime), runtime]))(
			"a %s holder shuts a claim out by its kernel lock alone, and frees every lock the moment it is killed",
			async (_, runtime) => {
				for (const kernelOnly of [true, false]) {
					const file = registry([...HEADER])
					const holder = await holdIn(runtime, file)
					try {
						expect(listed(file)).toEqual(HELD)
						if (kernelOnly) {
							rmSync(`${file}.lock`)
							rmSync(path.join(path.dirname(file), "ports.lock"), { recursive: true })
						}
						await expect(claimIn(file, 18301)).rejects.toThrow(/\.lock\.db stayed held/)
					} finally {
						holder.kill("SIGKILL")
						await exited(holder)
					}
					const t0 = Date.now()
					await claimIn(file, 18301, { file, lockWaitMs: 14_000, pollMs: 10 })
					// Well under the 15 s after which an older client's rule would free the holder's renewed file lock.
					expect(Date.now() - t0).toBeLessThan(10_000)
					expect(listed(file)).toEqual(QUIET)
				}
			},
			30_000,
		)

		test("a holder renews its file lock every few seconds while inside, so an older client never finds it 15 s old", async () => {
			const file = registry([...HEADER])
			const lock = `${file}.lock`
			await withRegistryLock(
				async () => {
					for (const beat of [1, 2]) {
						utimesSync(lock, sixteenSecondsAgo(), sixteenSecondsAgo())
						const aged = statSync(lock).mtimeMs
						for (const t0 = Date.now(); statSync(lock).mtimeMs === aged; await sleep(100))
							if (Date.now() - t0 > 12_000) throw new Error(`renewal ${beat} did not come within 12 s`)
					}
				},
				{ file },
			)
			expect(listed(file)).toEqual(QUIET)
		}, 30_000)

		test("release leaves the locks an older client took after breaking the holder's", async () => {
			const file = registry([...HEADER])
			const dirLock = path.join(path.dirname(file), "ports.lock")
			await withRegistryLock(() => {
				rmSync(`${file}.lock`)
				writeFileSync(`${file}.lock`, "")
				writeFileSync(path.join(dirLock, "owner"), String(process.ppid))
			}, opts(file))
			expect(listed(file)).toEqual(HELD)
			expect([read(`${file}.lock`), read(path.join(dirLock, "owner"))]).toEqual(["", String(process.ppid)])
		})

		test("a section that throws releases every lock, the kernel lock included", async () => {
			const file = registry([...HEADER])
			await expect(
				withRegistry(() => {
					throw new Error("mutate failed")
				}, opts(file)),
			).rejects.toThrow("mutate failed")
			expect(listed(file)).toEqual(QUIET)
			await claimIn(file, 18401)
			expect(registeredPorts(file).has(18401)).toBe(true)
		})

		test(`writers in separate processes (${RUNTIMES.map(runtimeName).join(" and ")}) never overlap, and a foreign row survives every rewrite`, async () => {
			const foreign = row(19999, "bridge-sandbox-anvil", "foreign", "/w|x", deadPid())
			const file = registry([...HEADER, foreign])
			const log = path.join(path.dirname(file), "critical.log")
			const writers = [1, 2, 3, 4].map((id) => child(RUNTIMES[id % RUNTIMES.length], file, "write", String(id), log))
			expect(await Promise.all(writers.map(exited))).toEqual([0, 0, 0, 0])
			const events = read(log).trim().split("\n")
			expect(events).toHaveLength(40)
			for (let i = 0; i < events.length; i += 2) {
				const [id] = events[i].split(" ")
				expect([events[i], events[i + 1]]).toEqual([`${id} enter`, `${id} exit`])
			}
			expect(read(file).split("\n")).toContain(foreign)
			expect(registeredPorts(file).size).toBe(21)
		}, 60_000)

		test("two concurrent claims for one port in one process: exactly one wins", async () => {
			const file = registry([...HEADER])
			const claim = (runId: string) =>
				claimPorts(
					{ runId, ports: { anvil: 21001 }, ownerPid: process.pid, worktree: "/w" },
					{ file, lockWaitMs: 3_000, pollMs: 5 },
				)
			const outcomes = await Promise.allSettled([claim("a"), claim("b")])
			expect(outcomes.map((o) => o.status).sort()).toEqual(["fulfilled", "rejected"])
			expect(outcomes.find((o) => o.status === "rejected")).toMatchObject({ reason: expect.any(PortClaimConflict) })
			expect(
				read(file)
					.split("\n")
					.filter((l) => l.startsWith("| 21001 ")),
			).toHaveLength(1)
		})
	})
})
