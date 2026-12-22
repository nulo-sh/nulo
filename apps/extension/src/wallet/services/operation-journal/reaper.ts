/**
 * Durable-job reaper.
 *
 * MV3 service-worker suspend is unobservable to in-flight work. If the
 * SW dies mid-prove and the offscreen survives, the prove completes
 * but the SW (a fresh instance after wake) has no record of the
 * pending request — the offscreen's response message is dropped on
 * arrival because no `requestId` matches. The journal record sits in
 * `proving` forever.
 *
 * The reaper closes that loop with TWO sweep modes:
 *
 * 1. **Boot sweep** (aggressive, `unconditional: true`): runs once at
 *    `start()`. Marks EVERY non-terminal record as failed, ignoring
 *    grace windows. The rationale: a fresh SW has an empty pending-
 *    request map, so any record in proving/submitting from a previous
 *    SW lifetime is unrecoverable regardless of how recently it started.
 *    Error kind = `interrupted_by_restart` (a token import, at any stage) /
 *    `sw_restart_post_prove` (proving) / `stale_on_resume` (others) per the
 *    documented `JobError.kind` set.
 *
 * 2. **Periodic tick** (chrome.alarms, every 1 min): respects the
 *    per-stage grace windows. Catches records that get stuck within
 *    a single SW lifetime — rare, but possible if a downstream call
 *    hangs without throwing. Error kind = `stuck_proving` (proving) /
 *    `stuck_queued` (queued) / `stale_on_resume` (others).
 *
 * Either way, the popup observes the transition via the journal
 * client's `subscribeJob` and shows the user a real terminal state
 * instead of an indefinite "Proving…" spinner.
 *
 * The reaper never tries to RECOVER lost work — Aztec proofs are
 * block-anchored, the offscreen instance that held the proof artifact
 * may have died too, and even if alive its in-memory state isn't
 * addressable from a fresh SW. Marking the record `failed` is the
 * honest outcome.
 *
 * Cleanup: chain-scoped journal purge already runs via
 * `OperationJournalService.clearChainState` (W1, wired into
 * `NetworkService.purgeChain`'s cascade). The reaper doesn't duplicate
 * that — it only reaps stuck records, not chain-removed ones.
 */

import type { ActiveStage } from "@nulo/wallet-core/jobs"
import type { AlarmsPort } from "@nulo/wallet-core/ports"
import { AlarmDispatcher } from "@nulo/wallet-core/utils"
import type { ILogger } from "@/wallet/logger"
import { LogLevel } from "@nulo/wallet-core/logger"
import type { OperationJournalService, OperationRecord } from "./service"
import { OPERATION_JOURNAL_SERVICE_NAME } from "./spec"

export const JOURNAL_REAPER_ALARM_NAME = "nulo:journal:reap"

/** Chrome enforces a 1-minute production minimum floor on alarm periods.
 *  Reap once per minute — fine-grained enough that a stuck record clears
 *  within ~one grace-window of its own stage's deadline. */
export const REAP_PERIOD_MINUTES = 1

/**
 * Per-stage grace windows. A non-terminal record older than its window
 * is declared lost.
 *
 * - `pending` should transition near-instantly to `simulating`; a long
 *   stall here means the SW died between `createOperation` and the
 *   first markJournal.
 * - `simulating` can be slow when fee strategies require a chain RPC,
 *   but 10 min is a generous upper bound for anything reachable.
 * - `proving` is the longest legitimately-long stage (BB.wasm prove can
 *   take tens of minutes); 35 min comfortably covers the 30-min PXE
 *   client timeout + SW restart slack.
 * - `submitting` is short: once the tx is broadcast the node returns
 *   the answer within seconds; 5 min is a safety margin for slow nodes.
 */
/** A token add parked on its contract file holds no work a restart could lose. */
type ReapableStage = Exclude<ActiveStage, "awaiting_contract">

const STAGE_GRACE_MS: Readonly<Record<ReapableStage, number>> = {
	// Matches the wallet-sdk dApp-interaction popup timeout (INTERACTION_TIMEOUT_MS).
	// A queued record that survives 10 minutes means wallet-message.ts either crashed
	// or somehow lost the handler — sweep it so the activity feed doesn't show a
	// permanently-stuck "Queued..." card.
	queued: 10 * 60_000,
	pending: 2 * 60_000,
	simulating: 10 * 60_000,
	proving: 35 * 60_000,
	submitting: 5 * 60_000,
}

const LOG_SOURCE = OPERATION_JOURNAL_SERVICE_NAME

export type JournalReaperOptions = { now?: () => number; bootCutoff?: number }

/**
 * Watches the operation journal for non-terminal records that have
 * exceeded their stage's grace window and transitions them to `failed`
 * with a `lost_during_suspend` error kind.
 *
 * Not a Service — pure SW-internal runtime component. Wired by
 * `runtime.ts` after `services.start()`. One instance per SW lifetime.
 */
export class JournalReaper {
	private readonly journal: OperationJournalService
	private readonly logger: ILogger
	// The name-guarded create/clear/dispatch ritual is owned by the shared
	// AlarmDispatcher; the boot sweep (with its distinct `{unconditional,
	// bootCutoff}` args) and the periodic no-arg tick stay local — the two call
	// shapes genuinely differ, so the wrapper deliberately doesn't own them.
	private readonly dispatcher: AlarmDispatcher
	private readonly now: () => number
	/** The boot-sweep cutoff. When the composition root supplies it (captured
	 *  BEFORE `services.start()`), it protects even ops created by a popup-RPC
	 *  replayed during service startup — records with `createdAt >= bootCutoff` are
	 *  this-lifetime and live. When omitted (unit tests / legacy), `start()` falls
	 *  back to `this.now()` at its first statement. */
	private readonly bootCutoff?: number
	/** The cutoff the boot sweep ran with, kept for the sweep of each profile unlocked later. */
	private sweepCutoff: number | undefined

	public constructor(journal: OperationJournalService, alarms: AlarmsPort, logger: ILogger, options: JournalReaperOptions = {}) {
		this.journal = journal
		this.logger = logger
		this.dispatcher = new AlarmDispatcher(JOURNAL_REAPER_ALARM_NAME, alarms)
		this.now = options.now ?? (() => Date.now())
		this.bootCutoff = options.bootCutoff
	}

	/**
	 * Register the periodic alarm + boot-time sweep. Idempotent within a
	 * single SW lifetime — calling twice replaces the alarm registration
	 * (chrome.alarms.create semantics) and stacks the listener (avoid
	 * calling twice in production; the `alarmUnsubscribe` capture is
	 * a defensive seam for tests).
	 */
	public async start(): Promise<void> {
		// Capture the boot cutoff as the FIRST synchronous statement so it
		// precedes the delayed alarm-create await + RPC-listener install. Prefer the
		// composition-root-supplied cutoff (captured before services.start(), so it
		// also predates any popup-RPC replayed mid-startup).
		const bootCutoff = this.bootCutoff ?? this.now()
		this.sweepCutoff = bootCutoff
		// The caller owns the diagnostic, so this stays byte-identical to the
		// pre-adoption `reap().catch(err => log("reap tick threw", …))`.
		this.dispatcher.listen(
			() => this.reap(),
			(err) => this.logger.log(LOG_SOURCE, LogLevel.Error, "reap tick threw", err),
		)
		await this.dispatcher.create({ periodInMinutes: REAP_PERIOD_MINUTES })

		// Aggressive boot sweep: any non-terminal record at SW startup is
		// from a previous SW lifetime by construction (a fresh SW has an
		// empty activeControllers map + no pending requests in any client).
		// Even if the offscreen prove finishes, its response will be dropped
		// when it arrives because no requestId in the new SW matches it.
		// So at boot we transition EVERY in-flight record to `failed`, with
		// no grace window to wait for, since recovery is impossible.
		try {
			await this.reap({ unconditional: true, bootCutoff })
		} catch (err) {
			this.logger.log(LOG_SOURCE, LogLevel.Error, "boot-reap threw; continuing", err)
		}
	}

	public async stop(): Promise<void> {
		await this.dispatcher.stop()
	}

	/**
	 * The boot sweep of one profile, run when its row keys arrive in this worker. The boot sweep
	 * itself saw only rows it could read: a sealed record of a profile with no keys yet is invisible,
	 * never absent or terminal. Nothing writes a profile's journal before its keys exist in this
	 * worker, so every record of it created before the cutoff belongs to a dead worker. A no-op
	 * before `start()`.
	 */
	public async reapUnlocked(profileId: string): Promise<void> {
		if (this.sweepCutoff === undefined) return
		try {
			await this.reap({ unconditional: true, bootCutoff: this.sweepCutoff, profileId })
		} catch (err) {
			this.logger.log(LOG_SOURCE, LogLevel.Error, "unlock reap threw; continuing", err)
		}
	}

	/**
	 * Single reap pass. Reads all non-terminal records via
	 * `getOperations({ isTerminal: false })` and transitions each one
	 * that has exceeded its stage's grace window.
	 *
	 * Per-record errors are logged but do not abort the pass — a stale
	 * record disappearing between read and transition is expected
	 * (terminated in another flow), not a failure.
	 *
	 * `unconditional: true` skips the grace-window gate — used by the
	 * boot sweep, where every non-terminal record is by construction from
	 * a previous SW lifetime and unrecoverable (the new SW has an empty
	 * pending-request map); `classifyReapKind` names the kind. Periodic
	 * ticks (the normal path) keep the grace window — a proving op started
	 * 10s ago in THIS SW instance should NOT be reaped.
	 */
	public async reap(opts?: { unconditional?: boolean; bootCutoff?: number; profileId?: string }): Promise<void> {
		const inflight = await this.journal.getOperations({
			isTerminal: false,
			...(opts?.profileId === undefined ? {} : { profileId: opts.profileId }),
		})
		const now = this.now()
		const unconditional = opts?.unconditional === true
		const bootCutoff = opts?.bootCutoff
		for (const op of inflight) {
			const stage = op.progress.stage
			const age = now - op.updatedAt
			if (shouldSkipRecord(op, age, unconditional, bootCutoff)) continue
			const grace = STAGE_GRACE_MS[stage as ReapableStage]
			const kind = classifyReapKind(op, unconditional)
			const reason = unconditional
				? `SW restart with non-terminal record in ${stage} — unrecoverable`
				: `${stage} stage exceeded grace window (${age}ms ≥ ${grace}ms)`
			try {
				// CAS transition: the snapshot goes stale across this loop's awaits —
				// a record claimed (stage moved) or heartbeat-touched (updatedAt
				// moved) since the snapshot must NOT be failed on obsolete age. The
				// boot sweep is age-blind by design, so it pins only the stage.
				const result = await this.journal.transitionIfStage(
					op.id,
					[stage],
					{ stage: "failed" },
					{ kind, message: `Job declared lost: ${reason}`, normalizedRaw: null },
					unconditional ? undefined : { ifUpdatedAtIs: op.updatedAt },
				)
				if (result.outcome === "transitioned") {
					this.logger.log(LOG_SOURCE, LogLevel.Warn, `reaped ${op.id} (${stage}, ${kind}, age=${age}ms)`)
				} else {
					this.logger.log(LOG_SOURCE, LogLevel.Debug, `reap stood down for ${op.id}: ${result.outcome}`)
				}
			} catch (err) {
				// Most common cause: the record was terminated by its
				// owning flow between getOperations and the transition
				// (e.g. cancelJob landed first). Log + move on.
				this.logger.log(LOG_SOURCE, LogLevel.Debug, `reap skipped ${op.id}`, err)
			}
		}
	}
}

/** Terminal records never reap; the boot sweep must NOT fail a record
 *  created in THIS SW lifetime (createdAt >= bootCutoff) — e.g. by the request
 *  that woke the SW; such an op is live, the pipeline still owns it. `>=` errs
 *  toward NOT sweeping (clock skew / same-ms) — the periodic tick catches
 *  genuine intra-lifetime staleness under its grace window, enforced here. */
function shouldSkipRecord(op: OperationRecord, age: number, unconditional: boolean, bootCutoff: number | undefined): boolean {
	const stage = op.progress.stage
	if (stage === "succeeded" || stage === "failed" || stage === "cancelled" || stage === "awaiting_contract") return true
	if (unconditional && bootCutoff !== undefined && op.createdAt >= bootCutoff) return true
	return !unconditional && age < STAGE_GRACE_MS[stage]
}

/** Stage → canonical error kind documented on JobError.kind. The boot sweep
 *  uses `sw_restart_post_prove` for proving — the exact post-SW-restart-mid-prove
 *  case where the new SW can't deliver the offscreen's prove result (no matching
 *  requestId); periodic ticks use `stuck_proving` — the proving op exceeded its
 *  35-min sanity ceiling within THIS SW's lifetime. A queued record the restart
 *  ended is interrupted like every other stage it ends; one past its grace window
 *  within a lifetime is "stuck" — it never made it past the message-arrival
 *  surface — tagged distinctly for observability. A token import has no
 *  transaction for the send check to look up, so the restart that ended it is its
 *  whole reason, apart from the stall kind a periodic tick gives it. */
function classifyReapKind(op: OperationRecord, unconditional: boolean): string {
	const stage = op.progress.stage
	if (unconditional && op.kind === "token_import") return "interrupted_by_restart"
	if (stage === "proving") return unconditional ? "sw_restart_post_prove" : "stuck_proving"
	if (stage === "queued" && !unconditional) return "stuck_queued"
	return "stale_on_resume"
}
