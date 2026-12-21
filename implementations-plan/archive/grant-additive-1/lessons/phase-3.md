# Phase 3: the window

## Attempts

- The first built capture listed the consent row twice: back among the new rows On (O3-A) and again
  under "Already allowed". The held authorizations row now drops when the new one returns On; one a
  widening to any contract switches Off keeps the held row beside it, which says what it was.
- Details listed the request's contracts before the held ones, unlike `ga1-details-o2`. The first fix
  fed the held grants ahead of the join, which also fed back what the join had dropped: a held pattern
  the request widens showed its narrower functions beside "Any function" (Gemini round 1, F1). Details
  now reads the join alone; the held grants only order its rows (`buildDetailsTable`'s `leading`).
- Dropping the held consent row can leave the fold empty, and the heading, the Allow word and the new
  note were keyed on drawn rows, so an app holding only that row, or only records that draw none, read
  as a first connect (Codex round 1, P2a; Gemini F2). They now follow the snapshot's held grants; the
  fold shows only when it has rows.

## Checks

- Built window at 400 px, light and dark, against `ga1-claim-o2`, `ga1-details-o2` and
  `ga1-claim-consentA`: the claim matches `consentA` but for the held simulation row's O4 line (the
  frames predate O4, and that row lists `'*'`); against `claim-o2` the consent row sits among the new
  rows and the fold counts 6, per O3-A. Details matches `details-o2`. The round 1 fixes left all four
  captures byte-identical: the frames' states hold no subsumed record and keep a held row.
- Network specs at 590f2a0 (Chrome): cap-window, cap-widening, cap-request-accounts, authwit-variants,
  4 files, 11 tests green; Firefox cap-window 4 passed, 1 skipped.
- After merging dev (86cc070): Chrome, Phase 2's nine files, 17 tests green; Firefox cap-window 4 passed,
  1 skipped.

## Review

- Round 1 at 590f2a0: Codex `approve-with-fixes` (P2a above; P2b, the keyed line never reaches
  Settings), Gemini `approve-with-fixes` (F1, F2 above; F3 a fixture address above the field modulus).
  P2b is not changed in code: Connected apps draws no simulation row and its Details lists no keyed
  contract, a gap that predates this plan, which keeps Connected apps as it is. The PR text that said
  Settings shares the row is corrected, and the gap is filed for the owner.
- Round 2 at 86cc070: Codex `approve` (P2b withdrawn as a blocker), Gemini `approve`.

## Merging dev

- #2085 added `RegistrationsUsedUpError` under -32005 beside `PermissionsFullError`. Both keep the
  code and are told apart by `data.walletErrorCode`; neither is backpressure, and both are expected
  refusals logged at debug.
- #2085 changed `admitDappRegistration` to take the listed registration; T4 now passes the keyed one,
  and with the old string its keyed list stayed empty and the send failed `SCOPE_VIOLATION`.

## The cross-arc pass (at 1048633, after stamp 9)

- Codex `approve`. Gemini `approve-with-fixes`, both verified:
  - A request whose accounts entry the held grant covers (D4 made a narrower one covered), beside a new
    right, was blocked by "Select an account to add" until the person shared another account; dev
    already did so for an equal entry. The gate now applies only when membership is all it adds.
  - The preflight counted the rejection marks of the types the decision clears, so a request near the
    ceiling that re-asked a declined type was refused before its window. It now measures as the
    writer stores.
- On verifying them, Codex found one more path of the same class: with the session's account not listed
  in the picker, nothing is preselected and "Select at least one account" still blocked. Both account
  refusals now follow `accountRefusal`, which needs no pick when the held grant covers the request and
  another right is new. Codex `approve`; Gemini had approved the first two.
- Each fix has a test that fails without it. After them: `test:all` green at 92e2104; window tests,
  `typecheck:all` and `lint` green at f6f17f4; `cap-widening` and `cap-request-accounts` (Chrome) green.

## Merging dev again

- #2094 landed stamp 9 first. The merge took dev's snapshot, goldens and pins as they were, and the
  generator cut this plan's stamp again as 10 from the same goldens and reason; no pin was edited.
