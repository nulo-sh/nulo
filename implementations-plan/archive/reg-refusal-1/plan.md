---
plan: reg-refusal-1
tier: light
status: delivered (one draft PR against dev, #2085, merge pending)
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
base: origin/dev 7f5d8a937
issues: "#2083, #2076"
---

## Outcome

- **Date:** 2026-12-18.
- **Status:** delivered as the single draft PR #2085 against `dev`, with this close-out as its final commits; it merges on the orchestrator's word. It closes neither issue: #2083's remaining refusal is the per-app figure (item 1), and #2076 changes no figure here; each got a comment.
- **Shipped:** items 2 and 3 of decision page 218. A sender on the app's own list is admitted free, even used up; a new one spends one and joins the list in the same locked write (D1), in an optional `senders` field of the sealed counts row, additive stamp 8, read only from a sealed row (D4). Removing a sender returns one count to each app that paid for it, refund first under the session fence, then the PXE removal (D2). Running out answers `-32005` `REGISTRATIONS_USED_UP`, "This app has no registrations left on this network.", from a new `RegistrationsUsedUpError` that crosses every typed hop and logs at `debug` (D3, D5). Keyed counts unchanged.
- **Review:** as § Audit verdicts records: Codex and Gemini on the plan, Codex and Gemini on the build, each resumed once to approve.
- **Gates:** `lint`, `typecheck:all`, `test:all` and `check:plans` green locally; red proofs in `lessons/phase-1.md`. The network specs `senders-advanced` and `data-registerSender` did not run locally (`lessons/phase-1.md`); CI's network lanes run them on both browsers.
- **Deviations:** `biome.json` raises `files.maxSize` to 4 MiB (§ Audit verdicts (diff)).
- **Dispositions:** D1-D6 as the ledger records. A PXE read for "already holds", senders on the keyed list, PXE removal first, an in-memory removal map, one ordering boundary across admission and removal, and an off-curve pre-check rejected (D1, D2, D6). The `sealLegacy` check-then-seal window not taken (§ Audit verdicts (diff)). OA-1 built as option A, the subset of every option.
- **Known limits:** #2086 (a removed sender's count can come back while the wallet still holds it), closed as not planned. A sender registered before this build has no record: #2061, extended.
- **Open items:** OA-1, on #2076 (owner-decision).
- **Lessons:** none promoted; `lessons.md` stands at 8,148 of 8,192 bytes, and the one gotcha (Biome skips a file past `files.maxSize`) is specific to the stored-shape snapshot, which `biome.json` now covers.
- **Seeds retired:** this plan carries no seed prompts; never run the `/goal` and `/loop` templates its Seeds section names.

# A repeat sender spends no registration, and running out answers with its own error

**UI impact:** none on any screen; one error a dApp receives changes, by the owner's pick.

## Owner decisions (decision page 218, signed 2026-12-18)

- **Item 2, approved:** "Approve to build this, whatever item 1 says: registering a sender the wallet already holds spends nothing, and a sender removed from the wallet returns its count. Registrations with a key keep their count for good, since nothing removes their cost."
- **Item 3, option C:** "Code -32005, "Limit exceeded", which the wallet already gives when too many sends are waiting, with the same code word and text as B." B's code word and text: `REGISTRATIONS_USED_UP`, "This app has no registrations left on this network."

Out of scope: the figures (32 per app, 128 per network), any control a person sees, a second `requestCapabilities` (other lanes). No new wallet method.

## Outcome & Quality Bar

**For whom:** the developer of a dApp that registers senders and keyed escrows (#2083), and the person whose wallet scans every registered secret after each block (#2076).

**Excellent:**
1. A dApp that registers the same sender on every load spends one registration for that address, once. A dApp that runs out gets `-32005` `REGISTRATIONS_USED_UP` with a constant text, never the permission refusal. Every other refusal is byte-identical.
2. The count stays a bound under concurrency, except the one removal race D2 names: a planted list is ignored, two calls never spend one remaining count twice, and no answer tells an app anything about another app's registrations or the person's senders. (A deleted or rolled-back row stays the sealing limit `SECURITY.md:476` documents.)

**Good enough:** a sender an app spent for before this build has no record: its next repeat spends once more (or is refused if the app is used up), and removing it returns nothing. Same shape as known limit #2061 for keyed lists; extended there at close-out.

## Assumptions

**Facts** (at `7f5d8a937`):
- F1 `RegistrationAllowance.admit` reads, checks both counts and writes in one locked section. A keyed address already on the app's list returns before the used-up check (`apps/extension/src/wallet/services/dapp-session/registration-allowance.ts:88-105`).
- F2 `executeAztecRegisterSender` admits before the PXE write and passes no address (`apps/extension/src/wallet/services/execution/registration-executor.ts:166-170`).
- F3 Since #976 the admission depends only on the counts row, never on what the PXE holds (`registration-allowance.ts:61-64`). `register-bounds.test.ts` pins it: "an address the chain holds and a fresh one get the same answer".
- F4 The only remover of a PXE sender is `AccountStateService.deleteSender` (`apps/extension/src/wallet/services/account-state/service.ts:187-195`), called only from Settings → Developer → Account state → Senders (`popup/pages/settings/developer/account-state/senders/index.vue:81`). The PXE (6.0.0) treats removing an absent sender, or adding a held one or a local account, as a no-op, and throws on an off-curve address (`pxe/dest/pxe.js:556-563, 598-610`). `deleteSender` runs inside `viaPxe`, which turns any failure into "PXE request failed" (`account-state/service.ts:230-241`); the screen's confirm callback is not awaited and shows no error (`components/ConfirmPopup.vue:31-34`).
- F5 The counts row has no per-sender attribution: `{ total, apps, keyed? }` per chain.
- F6 Running out throws `ScopeViolationError(REGISTRATIONS_USED_UP)`, which answers the frozen 4100 envelope (`apps/extension/src/wallet/services/wallet-sdk/error-envelope.ts:141-145, 289-294`).
- F7 A typed failure crosses from the executor to the dispatcher only through `classifyOperationCatch`'s code channel (`execution/rpc-cancel.ts:96-106`) and `walletErrorFromPayload`'s `REBUILT_AS` (`packages/extension-messaging/src/errors.ts:792-831`; `packages/wallet-bridge/src/dispatcher.ts:186`).
- F8 `-32005` today answers only `TooManyPendingError` (`error-envelope.ts:176-186`); its in-wallet handling keys on that class (`failureKind` → `too_many_pending`, `execution/mark-failed-unless-cancelled.ts:62-67`).
- F9 `logOperationOutcome` (`execution/service.ts:1064-1086`) and `isExpectedRefusal` (`wallet-sdk/wallet-message.ts:505-515`) log a scope refusal at `debug`; an unknown class logs at `error`, which every user's buffer keeps.
- F10 The counts row is a sealed, registered stored shape (`wallet/storage/stored-shapes.ts:246`); `keyed` entered as additive stamp 7 with its pin and goldens (#2062).

**Inferences:**
- I1 The reported case is an app registering its own counterparties again on each load (the reproduction's case A3); a per-app record covers it. How often an app registers an address someone else added is unknown (OA-1).

**Asks:** OA-1 in [OWNER-ASKS.md](OWNER-ASKS.md): should a sender the wallet holds for another reason (the person's contact, another app's registration) also be free for this app? Working assumption: no (D1).

## Decision ledger

- **D1 "Already holds" is read from the app's own record.** A new optional per-chain field `senders: { [origin]: string[] }` in the counts row, checked and written in `admit`'s locked section, as `keyed` is. A listed sender returns before the used-up check; a new one spends one and joins the list in the same write.
  - Rejected, a PXE read (`getSenders`) before or inside `admit`. It breaks F3: an app that used up its share would learn, free and without limit, whether any address is a sender in this wallet on this network (another app's counterparty, a person's contact), a fact the old answer hid. It also adds a failure mode (a PXE read) to admission. Two concurrent calls for one new sender would both spend, the second refused when the count is gone.
  - Rejected, adding senders to the `keyed` list: that list is authority, since a send may name a listed address in `additionalScopes` (#2062), and keyed counts never come back.
  - Chosen for: refusal before any write; one remaining count admits exactly one call; two concurrent calls for one new sender spend once (the second finds it listed); and D2 gets its attribution from the same field.
  - Cost: a sender held for another reason spends once for this app (OA-1).
- **D2 A removed sender returns its count**, within the brief's bound (one additive optional field, no new family, no lifecycle). `deleteSender` captures the session's fence (a network of another profile than the fence's is refused, `SessionEndedError`, as the executor does), then calls `DappSessionService.returnSenderRegistration(fence, chainId, address)`, then removes the sender from the PXE. Under the allowance's lock, after the fence's deletion epoch is asserted (as `admit` does), each app whose list on that chain holds the address loses the entry, and its count and the total drop by one; a keyed entry for the same address is untouched. Two apps may each have spent for one address (D1 is per app); each gets its one back, the quote's "returns its count" for each payer.
  - Order, refund first: an app's call admitted after the refund finds the address unlisted and spends, so that interleaving over-counts (the app paid for a sender the removal then took), never under-counts. A failed refund changes nothing and leaves the sender on the Senders screen, so the person's retry is real. A failed PXE removal after the refund leaves the sender held and listed on the screen; the retry returns nothing more and removes it.
  - Rejected, PXE removal first (the draft): an app call admitted free between the removal and the refund registers the address again, and the refund then strips its record and count (Codex, demonstrated); a failed refund strands the count with the sender gone from the screen, so no retry.
  - `returnSender` writes nothing when no list holds the address, reads with `Object.hasOwn`, never takes a count below zero (a negative count would make the chain's entry fail its schema and read as empty), and drops emptied lists.
  - Rejected, an in-memory map of removals in flight that a sender's `admit` awaits (Gemini): a coordination protocol between two services; refund-first already turns an admission during the removal into an over-count, and neither closes the remaining gap.
  - Remaining gap, a known limit: refund and removal are not atomic, so an address can stay held with its count returned when the removal does not complete after a committed refund (it fails and the person does not retry, or the worker stops between the two), or when a registration admitted before the refund, free or paid, has its PXE write land after the removal (plausible but unverified: that write is sent once its admission returns, before the refund's storage round trip). Between refund and removal the count briefly understates what is held. Each needs a removal by the person in Developer Mode; the app's next registration of the address spends again. Closing it needs one ordering boundary, or a durable record, across admission, the PXE write, the refund and the removal: a coordination protocol out of proportion to one tagging secret.
- **D3 A new `RegistrationsUsedUpError extends WalletError`**, `CODE = "REGISTRATIONS_USED_UP"`, constant `MESSAGE` (the B text), not a `ScopeViolationError` subclass: the owner picked C because the person did grant the permission, so the logs ("refused: outside its grant") and the History kind must not call it a scope refusal. One `CONSTANT_ENVELOPES` entry maps it to `-32005`. It joins `REBUILT_AS`, the code channel, and both debug-level refusal lists. One throw site answers both the app's share and the network total.
- **D4 A plaintext row's `senders` list is never read nor sealed**, as for `keyed` (both postdate the seal): `withoutKeyed`/`plaintextHoldsKeyed` cover both lists.
- **D5 Nothing retries it.** It is not a `TooManyPendingError`, so it gets no `too_many_pending` kind. A registration writes no journal row (only a top-level `sendTx` gets one, `wallet-sdk/wallet-message.ts:139-142`); its request report prints the envelope's code and code word generically (`wallet/logger/request-log.ts:121-124`). `@aztec-labs/wallet-sdk` 6.0.0 has no `-32005` handling (grep of its `dest`).

- **D6 Out of scope:** an admitted call the PXE then refuses (an off-curve address) still spends, as today; with D1 its repeat is free. A count back for a failed call is a design of its own (the diagnosis's refinement), not this lane.

## Security & Adversarial Considerations

- **Attackers:** a connected dApp holding the address-book or contracts grant; a writer of extension storage.
- **Free paths after this change:** a listed keyed address (unchanged), a listed sender (new; the list only grows with a spend in the same locked write), and a count returned by the person's removal. A planted plaintext list is ignored (D4); a sealed row cannot be forged without the row keys.
- **Races:** two calls on one remaining count admit one (one locked section). Removal against registration: D2's order makes the common interleaving over-count; the remaining gap is a known limit (D2). A refund carries the fence captured before it, so a refund overtaken by the profile's deletion and re-import writes nothing.
- **Information:** admission never reads the PXE (D1). The one answer for the share and the total adds nothing: an app knowing it spent fewer than 32 could already infer the total from the old 4100.
- **Logs:** no address logged; the refusal logs at `debug`. **Supply chain / crypto:** no new dependency; sealing unchanged.

## Audit verdicts (plan)

- **Codex** (`gpt-6.1-sol`, high): reject. Blocking: the removal-first race (adopted: refund first, D2); the unreachable retry (adopted: refund first keeps the sender on screen); no fence on the refund (adopted); OA-1 and the legacy repeats unresolved (OA-1 stays an owner ask, A built as the subset of every option; legacy repeats are the #2061 limit, written in Good enough and OA-1). Also adopted: the quality bar narrowed to what sealing holds (`SECURITY.md:476`), I1 restated, the `register-bounds` wiring, a keyed-preservation control. Rejected: one ordering boundary across admission and removal (a coordination protocol; D2's known limit). Resumed: conditional approve, the condition (name paid pre-refund admissions, a stop between refund and removal, the brief under-count) adopted in D2; OA-1 blocker withdrawn given the brief's delegation.
- **Gemini** (`neon`, high): conditional approve. Adopted: canonical addresses on both sides, the refund outside `viaPxe`, the fence, clamped and hasOwn-guarded refunds, no write when nothing is listed, the harness wiring, the service lookup without a `dependencies` entry, F4 and line fixes. Rejected: the in-memory removal map (D2), the off-curve pre-check (D6). Resumed: approve, with the fence-versus-network profile check, adopted in D2.

## Audit verdicts (diff)

- **Codex:** approve, no findings; resumed on the fix diff: approve.
- **Gemini:** approve; adopted the refund-total fix, the two log-level pins, two comment fixes and live sentinels in the refusal-log test; not taken, the `sealLegacy` check-then-seal window (an online storage writer, outside `SECURITY.md`'s threat model, and pre-existing). Resumed: approve.
- **Deviation:** `biome.json` sets `files.maxSize` to 4 MiB, since stamp 8 took the stored-shape snapshot past Biome's 1 MiB default and the generator's format step skipped it.

## Architecture & file map

- `packages/extension-messaging/src/errors.ts`: the class; `REBUILT_AS`.
- `apps/extension/src/wallet/services/dapp-session/registration-allowance.ts`: `senders` in the schema and type; `admit(…, listed?: { kind: "keyed" | "sender"; address })`; `returnSender`; the plaintext rule over both lists; the throw.
- `…/dapp-session/service.ts`: `admitDappRegistration` takes the listed entry; `returnSenderRegistration`.
- `…/execution/registration-executor.ts`: the sender arm parses `op.address` (the dispatcher casts the wire string, `packages/wallet-bridge/src/dispatcher.ts:1054`) and passes its canonical form.
- `…/account-state/service.ts`: `deleteSender` captures the fence, refunds (outside `viaPxe`, so a storage fault keeps its own error), removes from the PXE, then emits. It reads the session service from the collection when a sender is removed, as `ExecutionService` reads the interaction service (`execution/service.ts:932`), so no `dependencies` entry and no harness change.
- `…/execution/rpc-cancel.ts`, `…/execution/service.ts`, `…/wallet-sdk/wallet-message.ts`, `…/wallet-sdk/error-envelope.ts`: channel, logs, envelope.
- Storage: `bun run baseline:storage -- --additive "<reason>"`, its pin in `stored-shapes/pins.ts`, a golden carrying `senders`.
- Docs: `packages/wallet-bridge/README.md:190-196` (registration paragraph, a `-32005` envelope block), `apps/extension/src/wallet/services/execution/README.md:23`, `SECURITY.md:480-482` (the plaintext-list sentence covers both lists).

## Tests (each red without the change)

- Allowance unit: a listed sender spends nothing, even used up; a first-time sender spends one and joins the list; two concurrent calls for one new sender spend once; a removal returns each payer's count and only theirs, keeps a keyed entry for the same address, and writes nothing under a fence a deletion overtook; a plaintext `senders` list never reads; the refusal is `RegistrationsUsedUpError`.
- `register-bounds.test.ts` (real PXE service, JSON hop): 31 repeats of one sender then two keyed escrows pass (A3); the 33rd new keyed registration writes nothing (A1); an address the PXE holds still gets the same answer as a fresh one (F3).
- `register-counts.composition.test.ts` (real dispatcher, execution and session services): past its share an app's repeat passes and a fresh sender gets the whole wire object `{ code: -32005, message: "This app has no registrations left on this network.", data: { walletErrorCode: "REGISTRATIONS_USED_UP" } }`; another app registering the same address spends its own.
- Controls: a keyed re-registration of a listed address stays free (existing); a keyless one stays uncounted (existing); a missing address-book grant still answers 4100 `SCOPE_VIOLATION` (envelope and dispatcher tests).
- Envelope, rebuild (a rebuilt message stays the constant) and code-channel units for the class; `deleteSender` refunds before the PXE removal, and a failed refund leaves the PXE untouched.
- `register-bounds.test.ts`'s allowance wiring passes the listed entry through (today it drops the fourth argument, so it could not show a free repeat).

## Phases

1. **Allowance, executor, storage** (D1, D4, stamp) ✓. Gate: `bun run lint`, `bun run typecheck:all`, `bun run --cwd apps/extension test -- registration-allowance register-bounds stored-shapes`.
2. **Error** (D3, D5) ✓. Gate: lint, typecheck, `bun run test:all`.
3. **Removal** (D2) ✓. Gate: lint, typecheck, the account-state and allowance tests.
4. **Docs, e2e grep** ✓ (no smoke spec reaches the change; the network specs `senders-advanced` and `data-registerSender` could not run locally, `lessons/phase-1.md`, so CI's network lanes carry them). `git grep` the old text and code under `apps/extension/tests/e2e` and `apps/playground`; run any spec that asserts them, on both browsers. Gate: `bun run test`, `bun run test:all`, `bun run check:plans`.

## Post-implementation

`implementations-plan/README.md` § Post-implementation standard at `7f5d8a937`, bounded-work form: one Codex (`gpt-6.1-sol`, `high`, read-only) and one Gemini (`neon`, `high`) pass on one prompt file over this plan and the completed diff, with the standard's two verbatim rules and the brief's adversarial asks; then targeted verification of material fixes (each leg resumed once). Then one draft PR, `gh pr checks` polled bounded, close-out as the PR's final commits.

## Delivery

Single arc, branch `worktree-reg-refusal-1`, one draft PR to `dev`: `fix(dapp): a repeat sender spends no registration, and running out answers -32005`. Closes #2083 and #2076 only if the orchestrator's scope says so; otherwise each gets a comment. Never merged here.

## Seeds (not run: orchestrator-owned)

`/goal` and `/loop` per the blueprint templates, with `<plan>` = `reg-refusal-1`, `<trunk>` = `dev`, `<test>` = `bun run test:all`, `<lint>` = `bun run lint`.
