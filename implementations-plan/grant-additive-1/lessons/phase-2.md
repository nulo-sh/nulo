# Phase 2: decision, writer, ceiling, answer

## Attempts

- Reading a data field of the popup's answer as On when it held any object let an echoed held record
  switch a field the person left Off. The answer is now read strictly (`=== true`); a test helper
  (`selectAll`) builds an all-On selection from a delta.
- `addsCallsOrSigners` first counted `canGet` as a new signer right; it reads the signer list only now.
- Two pins outside the change's files went red on the full run: the error table in
  `packages/extension-messaging/src/errors.test.ts` (a new `WalletError` subclass takes a row, and a
  class whose constructor ignores its arguments rebuilds as `constant`), and the type-roles
  inventory's digest of `dispatcher.ts` (`apps/extension/scripts/type-roles/identifier-sites.expected.json`:
  its producer hits and evidence still matched, so the attestation held and only the digest moved).

## Checks

- T4 (`grant-additive.composition.test.ts`) run against the base commit's production files: the bid's
  send is refused with `SCOPE_VIOLATION`, as the claim had replaced the bid's transaction record; it
  passes at HEAD. The production files were checked out from the base and restored from HEAD; the
  test drives a stand-in execution boundary, since a keyed registration hashes the artifact
  (COMPOSITION-TESTS D6).
- Network specs (Chrome, retry 0, at a0a23a37c): cap-window, cap-widening, cap-request-rerequest,
  cap-request-partial, cap-request-repeat-noPopup, err-scope-and-cap, cap-request-accounts,
  keyed-scope, authwit-variants: 9 files, 17 tests green.
- The host had no pinned Aztec 6.0.0 under the shared `~/.aztec`; the repo's own pin-verified
  installer (`.github/actions/setup-aztec/install.sh`) installed it into a private `AZTEC_HOME` under
  the lane's cache, which `global-setup.ts` honours, so the shared install was left alone.
- The Codex leg ran with `sandbox=approve-for-me`: the host's opt-in file upgrades a read-only
  request. The prompt told it to run nothing that writes.

## Review round 1 (arc 1, at a0a23a37c)

- Codex (gpt-6.1-sol, high; session `01a28ae6-7d54-7153-92a8-7862d3bbd750`): `approve-with-fixes`, four minor.
- Gemini: `GEMINI: answered (neon high rev=a0a23a3 in=294022 out=69338 cached=3992741 tools=47 8m49s tree=changed)`;
  `reject` (one blocker, four major, one minor). `tree=changed`, accounted for: this lane wrote the
  untracked `lessons/phase-2.md` during the call; nothing else moved.
- Fixed, each with a test that fails without it:
  - Both legs: an empty simulation transactions branch was dropped by the join when a utilities record
    "admitted" it, which lifted its narrowing of `createAuthWit` (`hasTxCaps`). T1's simulation probes
    had no `createAuthWit`; they now do, and `admits` is checked as "holding the request beside the
    record changes no right", since that branch narrows rather than adds.
  - Codex: normalising an older row could grow a non-growing decision past the ceiling. A decision
    that changes no grant now keeps the records as stored; § Stored shape says so.
  - Both legs: `simulationAnswer` dropped a held branch (one combined record; a branch asked empty).
  - Both legs: `PermissionsFullError` logged at Error; now an expected refusal, at debug.
  - Gemini: Settings fingerprinted the row's accounts, not the accounts the page had listed, so an On
    could consent over an account shared while the page was open. The list now re-reads when the
    row's accounts move, and the switch carries the accounts listed.
  - Gemini: the consent row did not come back when a request that also changes a flag offered an
    account to share. The window now reads whether the picker offers one (`windowParamsOf`, shared
    with the composition test).
- Not changed: the golden and its stamp (Gemini F5) land as the last commit before the final review
  round, after merging `origin/dev`, as the lane brief orders.

## Review round 2 (arc 1, at 118fc6e58)

- Codex (resumed, same session): `approve`; every round-1 finding closed, no new one.
- Gemini: the resume stopped at its token limit (`GEMINI: unavailable (limit in=33689 out=11157 cached=2424823)`);
  a fresh run over the whole arc with the round-1 list answered
  `GEMINI: answered (neon high rev=118fc6e in=290144 out=59163 cached=3620647 tools=42 7m37s)`:
  `approve-with-fixes`, every round-1 fix verified, two new:
  - major: `dataFieldsCovered` had moved onto `coversRequest`, which over no held record calls an
    empty private-events list uncovered while the projection reads it as asking nothing: the window
    showed a "0 contracts" row and a selection of it failed the projection. One `asksPrivateEvents`
    predicate now serves the projection, the coverage and the selection reader.
  - minor: a decision naming one type several times stored several marks; the writer keeps one.

## Review round 3 (arc 1, at 49dfaf2ab)

- Codex (resumed): `approve`, no finding.
- Gemini (fresh, focused prompt): `GEMINI: answered (neon high rev=49dfaf2 in=147596 out=39251 cached=1579315 tools=32 5m21s)`;
  `approve-with-fixes`, two minor from one cause: an empty private-events list survived the
  projection, so the join stored it (33 bytes, enough to trip the ceiling preflight on a request
  whose approval would store nothing more) and a held row drew "0 contracts". `projectData` now drops
  an empty list, which covers requests, additions and held rows, and `joinData` leaves one out of the
  normal form. A row stored before with an empty list still draws that row in Settings until a
  decision rewrites it, as it did before this change.
- Round 3 was the loop's last; its fix is verified in the cross-arc pass.
