---
plan: send-unconfirmed-1
tier: mid
status: revision 3, approved by Codex and Gemini; awaiting the owner's approval and O1–O6
base: dev @ c5fdf9ed7
trunk: dev
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
post_implementation_standard: implementations-plan/README.md § Post-implementation standard, at c5fdf9ed7
---

# A failed dApp send says whether the transaction may have been sent

## Status

A plan only: nothing is built until the owner approves it and answers O1–O6 (`OWNER-ASKS.md`).

The owner's decision (dialog, 2026-12-21): "1 now, 2 as a plan (Recommended)", the option reading "Now
(1–2 days): timeouts and disconnects get their existing answers. Later (1–2 weeks, a plan): node failures
on a send get 'nothing was sent' or 'may have been sent', the latter with the transaction hash." The first
half is #2107 (c5fdf9ed7). Where a dApp met the problem: #2083.

Names, texts and `data` below are the recommended answers (option A of every ask); the owner's answers
replace them before the build.

Past the 350-line target: the two audit rounds below take 40 lines.

UI impact: none. No screen, History row, notification or task text changes: the journal, the task and the
log keep the original error, and only the dApp's envelope changes.

## Outcome & Quality Bar

For a dApp developer whose `sendTx` or `grantPublicAuthwit` rejects.

- After the wallet has handed a transaction to a node, every failure answers `SEND_UNCONFIRMED` with the
  transaction's hash: the send call itself, the wallet's own bookkeeping, and the receipt wait (a timeout,
  a dropped receipt, a revert).
- Before that moment, a failure with no code of its own answers `NOTHING_SENT`, and repeating the request
  cannot send the first transaction twice.
- A wrong `NOTHING_SENT` is the one unacceptable result: it invites a second payment. When the wallet
  cannot tell, the answer is `SEND_UNCONFIRMED` or today's unclassified envelope, never `NOTHING_SENT`.
- `data.txHash` is there whenever that transaction may be on the network. It can also name one that never
  left (a refused connection): the safe direction (known limit K1).

Good enough: the answer does not say which failure it was, nor whether a retry can help; the wallet does
not look the transaction up before answering (the research's option 3, D4).

## Assumptions

Facts: `recon.md` F1–F12, each with its `file:line`. The ones the design turns on:
- One statement in the wallet sends (`execution/execution-coordinator.ts:326`); three dApp pipelines and
  the popup's own transfer reach it through `proveAndSend` (reuse map, row 1).
- The journal row alone cannot classify, either way (F3, F4, F5; D1).
- Five throws can follow the send (F2). Today each reaches the dApp unclassified, but for one relabelled
  refusal (F6), and none with the hash.
- The envelope of a failed request is logged at `error` for every user (F8).

Inferences (each checked by the test named):
- I1. A callback run in the tick that issues `node.sendTx` is a sound "may have been sent" mark. Before it
  no proven transaction left the wallet: a simulation sends the node a copy with an empty proof (PXE 6.0.0,
  `pxe.ts:731`; `simulated_tx.ts:80`), which no network includes. After it any outcome is possible (T1).
- I2. No failure of a send is composed by a layer that cannot see the mark, except those listed in
  § What stays unclassified (the source scan of #2107, T2; Phase 1 re-reads the callers).
- I3. A node that took the transaction and lost the answer ends, after the client's three retries, in a
  thrown error, not a hang: four attempts of at most 60 s and 6 s of backoff (F1) (T5).

Asks: O1 the names; O2 the texts; O3 the shape of `data`; O4 which failures answer `NOTHING_SENT`; O5 what
an account's refused first transaction answers; O6 what a node's clear refusal answers. All are public
contract, so none goes to a panel.

## Architecture & Implementation

### The fact

`ProveAndSendContext` gains a required member:

```ts
/** Called in the tick that issues `node.sendTx`, before it: from here the transaction may be on the
 *  network, whatever the call answers. */
onHandOver: (txHash: string) => void
```

`proveAndSend` composes it into the liveness check it already gives `sendTxTask`:

```ts
await this.sendTxTask(picked.node, tx, () => {
	ctx.assertLive()
	ctx.onHandOver(txHash.toString())
}, …)
```

`sendTxTask` runs Terms, then that check, then the send, with nothing awaited between the last two, and
`legal/call-sites.test.ts:24-32` pins the three statements. The mark therefore needs no new statement
there, and it lands only if the check passed. It must not throw (it assigns a variable). `onSent` (`:142`)
is not enough: it runs after the node accepts, so it misses the lost answer.

### Who holds it

`executeOperations` (`execution/service.ts:983`) holds one `handedOver: string | undefined` per operation,
declared inside the loop, and passes the executor its hooks plus a setter:

- `SendRunHooks = ExecutionHooks & { onHandOver?: (txHash: string) => void }`, an extension type beside
  `ProveAndSendContext`. The bridge's `IExecutionHooks` does not get it: a dispatcher must not be able to
  supply or observe the mark.
- It is built as `{ ...hooks, onHandOver: (hash) => { handedOver = hash } }`, the setter last, so no caller's
  object can erase it. Its type is carried by `dispatchOperation` and the facade `executeSendTransaction`
  (`service.ts:1100, 1182`), and by the executor's `runInSlot`, `executeSendTransaction`,
  `executeAztecSendTx` and `executeNoFromSendTx` (`:276, 563, 715, 957`). The dispatch arm keeps going through
  the facade, as `service.fence-entry.test.ts:277-288` pins.
- `runInSlot` (`dapp-send-executor.ts`) puts a required `onHandOver` on the `SlotRun` it builds, a wrapper
  that calls the hook when there is one; each of the three `proveAndSend` calls (`:648`, `:851`, `:1016`)
  passes it on.
- `auth-registry/service.ts:438, 485` (the person's own revokes) and `transfer-executor.ts:255` do not pass
  through `executeOperations`; they give no setter and keep throwing their original errors.

The variable outlives `proveAndSend`, so the activity record, the authorization index and the receipt wait
need no catch.

### The classification

`classifyOperationCatch(error, task, errorMessage, send?)`, where `send` is
`{ handedOver: string | undefined }` for a kind in `BROADCASTING_OPERATION_KINDS` and absent for others:

| # | Condition | Result | `task` |
|---|---|---|---|
| 1 | handed over, whatever the error, a cancel sentinel included | `SEND_UNCONFIRMED`, `txHash` | fail(original) |
| 2 | cancel sentinel | `cancelled`, as today | cancel |
| 3 | a class on today's code channel | its code, as today | fail(original) |
| 4 | a send | `NOTHING_SENT` | fail(original) |
| 5 | anything else | no code, as today | fail(original) |

Row 1 comes first because a class says what failed, not when: a lock during the activity record throws
`WalletLockedError`, and a session or timeout class reaching the dApp after a hand-over would read as
"nothing was sent" (the README since #2107). No cancel sentinel can follow a hand-over today (nothing checks
for one after the send, and `submitting → cancelled` is illegal); row 1 covers it so that a later change
cannot turn a sent transaction into "cancelled".

`DuplicateInitializationError` is thrown only by the send itself (`execution-coordinator.ts:327-332`), so row 1
takes every one: it leaves the code channel and its envelope arm is deleted. Its sentence told the app to
wait and retry, after a lost answer the very payment that went through (F6). The class, its History kind
and the popup's text for the person's own transfer stay.

`error` keeps the original message on every row, so what the task and the journal store is unchanged.
`logOperationOutcome` still logs the original error's class.

### Crossing the bridge

- `FailedOperationResult` gains `txHash?: string`: "set when the transaction may be on the network,
  whatever `code` says".
- `unwrapOperationResult` (`packages/wallet-bridge/src/dispatcher.ts:188`) passes
  `details: { txHash }` when the result has one.
- Two classes in `packages/extension-messaging/src/errors.ts`, both in `REBUILT_AS` and in the exhaustive
  table of `errors.test.ts`: `NothingSentError` and `SendUnconfirmedError`, each
  `(message = X.MESSAGE, details?)`, the shape `walletErrorFromPayload` calls. They keep the message they are
  given, since a row still `queued` stores it (`queued-journal.ts:306-313`) and History's details show it;
  the envelope's text is the constant. `NothingSentError` drops `details`. `SendUnconfirmedError` keeps
  `{ txHash }` when the unvalidated `details` holds one that passes `isHex32`
  (`packages/wallet-core/src/utils/field.ts:7`), else none.
- `wallet-sdk/error-envelope.ts`: `NothingSentError` is a `CONSTANT_ENVELOPES` row; `SendUnconfirmedError`
  takes the deleted arm's place and answers through a small `sendUnconfirmedEnvelope(error)`, which leaves
  `txHash` out when there is none: the function is one branch under its complexity ceiling. The comment at
  `:61` that cites the deleted arm goes with it.

```jsonc
{ "code": -32603,
  "message": "Nothing was sent. The request failed before it reached the network.",
  "data": { "walletErrorCode": "NOTHING_SENT", "walletTraceId": "1a2b3c4d" } }
{ "code": -32603,
  "message": "This transaction may have been sent. Check it on the network before sending it again.",
  "data": { "walletErrorCode": "SEND_UNCONFIRMED", "txHash": "0x…", "walletTraceId": "1a2b3c4d" } }
```

The number and the JSON shape are today's; a dApp that matches today's exact text on a send stops matching.
No wallet method, argument or feature string is added (the surface is frozen), so an app cannot ask in
advance whether a wallet knows these codes: it sees them, or today's envelope, which still means "unknown".

### Pre-broadcast node failures

The transport kind is a symbol that does not survive the offscreen boundary (F7). With the mark these
failures need no class of their own: a node failure before it is row 4 like any other. Naming "the node
failed" (O4-B) would need a walk of the `cause` chain in the offscreen document before
`buildErrorResponseContent` drops the symbol, a rebuilt class, and the same call in the worker, and would
still miss a failure rethrown without its cause: a second arc, only if the owner picks O4-B.

### What stays unclassified

These answer today's envelope on a send, and the README keeps saying it means "unknown, check first":
- Failures before `executeOperations` runs the operation: an unknown network or account, a window that
  could not open or that showed a refusal and was closed (pinned at `tx-sendTx-noFrom.test.ts:84`), a
  profile that changed since approval (`dapp-interaction/service.ts:419-460`). All come before any
  hand-over, but the layers that throw them do not hold the mark.
- A failure after a successful result, while the wallet encodes or delivers it
  (`wallet-message.ts`, `toJsonSafe`, `live.respond`). No known input reaches one.
- A service worker that dies mid-send answers nothing, as today.

### Logging

`wallet-message.ts:465-471` logs the envelope at `error`. A hash links private activity (F8), so the line
gets a copy without `txHash`, made by a small helper beside `withWalletTraceId`.

### README contract (`packages/wallet-bridge/README.md`)

- The unclassified paragraph for sends is replaced by the two envelopes and one rule: **an answer with
  `data.txHash` may be on the network; look the hash up before sending again.**
- How to look it up: poll its receipt. Mined, reverted included, is the answer. `pending`: keep waiting.
  `dropped` is not proof, whatever the time: the node can be behind, on a branch the chain leaves, or wrong.
  The wallet keeps checking against the finalized chain (`send-check.ts:270-295`) and shows the person what it
  found in History: point them there before offering to send again.
- `NOTHING_SENT` is safe to repeat and says nothing about whether a repeat will succeed.
- `RPC_TIMEOUT`, `RPC_DISCONNECTED`, `SESSION_ENDED`, `JOB_CANCELLED` on a send keep "nothing was
  broadcast"; now the classification order guarantees it, not only the absence of PXE calls after a send.
- § the locked wallet (`:350-352`): a request running when the lock lands can answer either new code.
- The `OperationResult` table's `failed` row gains `code?` and `txHash?`.

### File map

`X` is `apps/extension/src/wallet/services`, `T` is `apps/extension/tests`.

| File | Change |
|---|---|
| `X/execution/execution-coordinator.ts` | `onHandOver`, the composed check, `SendRunHooks`, the sequence comment |
| `X/execution/dapp-send-executor.ts` | `SlotRun.onHandOver`, three calls, four signatures |
| `X/execution/transfer-executor.ts` | an empty `onHandOver` |
| `X/execution/service.ts` | the per-operation variable, the fourth argument, two signatures |
| `X/execution/rpc-cancel.ts` | the order above; `txHash?` on `CancelOrFailResult` |
| `packages/wallet-bridge/src/{operation-result,dispatcher}.ts` | `txHash?`, `details` |
| `packages/extension-messaging/src/errors.ts` | two classes |
| `X/wallet-sdk/{error-envelope,wallet-message}.ts` | one row, one arm for another, the logged copy |
| `packages/wallet-bridge/README.md`, `T/COMPOSITION-TESTS.md:63` | the contract; what the test pins |
| `T/e2e/fixtures/rpc-relay.ts`, `apps/extension/scripts/e2e/rpc-relay.test.ts` | the `lose` fault |
| `T/e2e/network/rpc-failover-send.test.ts` | one step |

## Security & Adversarial Considerations

Attackers: a node (chosen by the person, or on the path) that answers falsely; a connected dApp. The asset:
the person's funds, through a second payment sent on a wrong answer; and the link between a person and a
transaction hash.

| Path | Why it fails (test) |
|---|---|
| A node takes the transaction and answers an error, or nothing, so the app sends again | `SEND_UNCONFIRMED` and the hash (T1, T5). Today: unclassified, no hash. |
| A node answers "existing nullifier" to an account's first transaction it took on an earlier attempt, and the app is told to retry | `SEND_UNCONFIRMED` and the hash (T1; O5). |
| The wallet locks, or the profile is deleted, between the send and the activity record | Row 1 wins over the class (T1). |
| The Terms change or the session ends between the `submitting` write and the send | The check throws before the mark: the class's own code, no hash (T1). |
| A second operation of one run inherits the first one's mark | The variable is per loop turn (T1's two-operation case). |
| A dApp reads internal state out of the new answers | Constant texts, no reason; the one variable is a validated 32-byte hash of the app's own transaction, which success would have returned (T3). |
| A hash reaches every user's log | The logged copy has none (T4). |

Known limits, each with its reopening condition:
- K1: the client can fail after the mark and before a byte leaves (a refused connection, a transaction over
  the client's size cap), and the app gets a hash that never reached a node. Safe; the browser's `fetch`
  cannot tell the two apart. Reopen if apps report it as a problem.
- K2: a setter dropped on its way would compile and answer `NOTHING_SENT`. T1 drives every pipeline through
  the real service, and T2 fails on a new one. Reopen with a fourth pipeline.

No key, token, permission or dependency is added.

## Phases

### Phase 1: the mark, the order, the contract

Everything in the file map but the e2e rows; T1–T4.

Validation gate: `bun run lint && bun run typecheck:all && bun run test:all && bun run check:plans`.
Pass: exit 0; `legal/call-sites.test.ts` green with no edit; T1's lost-answer rows fail when the mark is
moved to `onSent`, and T3's `SessionEndedError` row when row 3 is put above row 1 (each checked once, noted
in lessons).
Layers: lint, typecheck, unit, composition.

### Phase 2: the lost answer on a real chain

The relay fault, its unit test and the new step; T5.

Validation gate, from the root, for each of Chrome and Firefox (`NULO_E2E_BROWSER=firefox`), since
`tests/e2e/fixtures/**` changes: `NODE_OPTIONS=--dns-result-order=ipv4first NULO_E2E_PROVERLESS=1
NULO_E2E_RETRY=0 bun run e2e:agent tests/e2e/network/rpc-failover-send.test.ts`, plus any spec `git grep`
finds for a changed string. Pass: green at retry 0. Layers: unit (relay), network e2e.

## Tests (the smallest set)

- **T1** `execution/send-tail.composition.test.ts`, through the real service. For each of the three
  pipelines: the node rejects → `SEND_UNCONFIRMED` with the hash, row `failed`. Once each: the activity
  record throws `WalletLockedError` → the same answer; the authorization index throws → the same; a receipt
  wait that times out, and one that reads a revert → the same, row `succeeded`; an account's first
  transaction refused → the same; a build that fails plainly, for `sendTx` and for `grantPublicAuthwit` →
  `NOTHING_SENT`, `sendTx` never called; the Terms check and the session check refusing at the send → their
  own codes, no hash, never called; a send that succeeds, then one whose build fails, in one run →
  `NOTHING_SENT`, no hash; `executeUtility` failing plainly → today's envelope. The Terms stub passes until
  the check at the send line, since `executeOperations` and the facade ask first.
- **T2** the source scan already there (every caller of `proveAndSend` and `sendTxTask`) stays, unedited.
- **T3** `rpc-cancel.test.ts` (the five rows, row 1 with a `SessionEndedError`; its
  `DuplicateInitializationError` pin goes), `errors.test.ts` (two table rows; a malformed, missing or
  oversized `txHash` is dropped), `dispatcher.test.ts` (result to error), `error-envelope.test.ts` (the exact
  objects; its `DUPLICATE_INITIALIZATION` pin becomes the unclassified envelope).
- **T4** `wallet-sdk/wallet-message.trace.test.ts`: the `error` line of a `SEND_UNCONFIRMED` answer holds no
  32-byte value, and the response sent still has the hash.
- **T5** the one network e2e addition: a step of `rpc-failover-send.test.ts`, before its lock, not a new
  file. Both relays get the new fault `lose` on `sendTx`: forward the request, then answer 502; the step
  clears both when it ends. The playground mints; the dApp's error carries `SEND_UNCONFIRMED` and a hash, and
  that hash is mined.
  - The failure only it shows: that the answer built in the worker reaches the page whole, for a transaction
    a real client gave up on and the chain included. T1 stops at `executeOperations` and fakes the node and
    its client; the approval service, the ingress and the SDK's channel between them and the page are pinned
    one at a time, with fakes on both sides.
  - Why not cheaper: a case in `rpc-routing.sandbox.test.ts` (real relays, node and client, no browser) shows
    only that the client gives up on a transaction that lands. It passes without this change.
  - Why there: the file already builds the two relays, the funded minter and the routed network, the costly
    part. Estimate 60 to 90 s per browser (one proverless mint, 6 s of backoff, one block), against 1,200 s
    of budget; the measured figures and each browser's suite wall-clock, from CI's envelopes, go in the PR.

## Decisions

- **D1 A mark at the send, not the journal row** (the brief's "by what the operation journal proves").
  The competing outline reads the row through History's own predicates, one truth for both. It fails three
  ways: `submitting` can mean nothing was sent (F3), `succeeded` hides a failed wait (F4), and a lock hides
  the row (F5). The mark agrees with the journal where it speaks: before `submitting` it is never set.
- **D2 A clean node refusal is `SEND_UNCONFIRMED` too** (O6-A). A refusal can answer the wallet's own retry
  of an attempt that landed (F1, F6), and a node can lie. History ends two final refusals early by the owner's
  choice in #112 (`final-refusal.ts`), and still watches them; that is a display, this is advice about money.
- **D3 `NOTHING_SENT` only from the layer that holds the mark.** Stamping it at the ingress for any
  unclassified send failure would cover more cases by inference, and a later throw after the send would
  silently become a wrong "nothing was sent".
- **D4 No look-up before answering** (option 3). The mark and the hash already make the answer true; a
  look-up would hold the request open for up to a receipt timeout, and one node's "not found" proves
  nothing. It is not necessary, so it is not an owner ask.

## Delivery

Branch `worktree-send-unconfirmed-1` (or a fresh one off `dev`), one PR to `dev`:
`feat(dapp): a failed send says whether it may have been sent`. Size: one arc, two phases, about 150 lines
of source and 350 of tests. O4-B adds a second arc; O3-B, O3-C, O5-B, O6-B and O6-C each add a
field or an arm and a row of T1.

## Post-implementation

`implementations-plan/README.md` § Post-implementation standard at c5fdf9ed7, with: diff review off; the
review loop by Codex (`gpt-6.1-sol`, high) and Gemini (Neon, high) on one prompt, once, after Phase 2;
lessons in `lessons/phase-N.md`; trunk `dev`; K1 and K2 filed as closed `known-limit` issues;
merging is the owner's or the orchestrator's call.
Close-out: tell the owner the text to post on #2083 (opened outside the project, so no agent comments), and
that unleashed can read `data.txHash`.
Approval boundary: a new method, argument or feature string, any change to a screen, a name, a text or a
`data` field other than the owner's answers, or a look-up before answering stops for the owner.

## Audit verdicts

Round 1, on revision 1 (Codex, Gemini, Opus; consults in `lessons/phase-0.md`). All three: the mark is sound,
the order is right, the competing outline is worse, and no path to a wrong `NOTHING_SENT` was found.

| Finding | From | Disposition |
|---|---|---|
| Keeping `DUPLICATE_INITIALIZATION`'s "then retry" beside a hash invites the second payment | Codex (blocking), Opus, Gemini | Accepted: O5-A is now `SEND_UNCONFIRMED`; one row fewer |
| O3-B and the README said time alone makes a repeat safe | Codex, Opus | Accepted (then round 2) |
| O4-C read the absence of a code as proof | Codex, Opus | Accepted: C now adds only the other code word |
| A node's clear refusal is a public answer nobody asked about | Opus | Accepted: O6 |
| A constant-message class changes what a queued row stores; its constructor was unspecified | Opus, Gemini | Accepted: the classes keep their message; the shape is written |
| `runInSlot` needs a default for the required callback; the setter's way through the service is untyped | Codex, Gemini | Accepted: a wrapper, typed signatures. Rejected: calling the executor directly, past the facade a test pins |
| `detach` may leave the window's timer running | Gemini | Checked: it clears it (`window-manager.ts:146-159`) |
| Move the lost-answer test to the browser-free sandbox file | Opus (Codex: justified as it is) | Rejected: that case passes without this change (T5) |
| Per-pipeline repeats and a second scan in T1, T2, T5 | Opus, Gemini | Accepted: cut; the first send of the two-operation case succeeds |
| "Every", "exactly when", "no byte" overstated; missed README lines, test tables, the composition doc | all | Accepted |

Round 2, fresh passes on revision 2. Both walked every layer from the send to the page and found no path to a
wrong `NOTHING_SENT`; both confirm that dropping `DuplicateInitializationError` from the dApp's codes is safe.

| Finding | From | Disposition |
|---|---|---|
| The README and O3-B read one node's `dropped` past the expiry as proof; a chain change can undo it | Codex (blocking) | Accepted: `dropped` is never proof; the app points the person at History |
| The ordering check named a class outside the allow-list, so it could not fail | Codex | Accepted: `SessionEndedError`, in T3 |
| O4-A promised more than the design covers | Codex | Accepted: its exclusions are in the ask |
| O6 said History ends every refusal at once | Gemini | Accepted: two refusals only |
| Signatures, the setter's place in the object, `details` rules, the complexity ceiling | Gemini, Codex | Accepted: written |
| T1's Terms stub, T4's unmutated response, T5's cleanup | Gemini | Accepted |
| O6-B offered `NOTHING_SENT`, which the design rules out; "at most a day" ignored transactions with no expiry | Codex | Accepted: B is now a flag beside the hash; the exception is in O3-B |
| A throw inside `onSent` would lose the hash | Gemini (known limit) | It leaves the send's subtask open, so `task.fail` throws (`task/service.ts:142-146`) and the answer is the unclassified one: safe. `noteSent` only writes maps in memory |

Both verified the fixes on revision 3 and answered `approve`; no finding is open.

## Seeds

```
/goal Both phases of implementations-plan/send-unconfirmed-1/plan.md marked ✓, each backed by its validation gate reported passing in the transcript; LESSONS_FILE=implementations-plan/send-unconfirmed-1/lessons/phase-N.md printed per phase; code_review is off and /code-review was NOT run; the Codex and Gemini fix loop converged; the PR exists on GitHub, opened only after the loop, with the archive-move commit shown by git show --stat; bun run test and bun run lint exit 0.
```

```
/loop 15m Drive implementations-plan/send-unconfirmed-1 forward per its plan.md and the README's Post-implementation standard at c5fdf9ed7: reality check (plan, lessons, git status, PR); next pending phase; fast gates after each edit; phase gate before ✓; the Codex and Gemini loop after Phase 2; delivery only after the loop; close-out; teardown once the archived plan is on dev. Decide with Codex, never cross the plan's approval boundary.
```

Recommended: `/goal` (completion is visible in the transcript).
