# Arc 5 — screens

Branch `artifact-lines-1-screens`, stacked on `artifact-lines-1-wallet` (Arc 4).

## Phase 5a — the signed picks (`48e057db8`)

- **(h) 2, 3, 4**: `useTokenImport`'s refusal copy maps `ListedClassDownloadError`,
  `ListedClassUnrunnableError` and `UnsupportedContractClassError` to the owner's sentences, word for
  word. The composable serves both surfaces the plan names, Holdings' add row and the New token
  popup, so each sentence has one source. Component tests on both surfaces feed the error as the
  wire rebuilds it (`walletErrorFromPayload` of the payload); each fails without the mapping.
- **(h) 5**: Send's note drops for a listed class only where the active store runs it from its signed
  file. The PXE answers that set (`getSignedListedClasses`: a verified class the store holds in no
  other copy, or not yet at all), the token service carries it to the popup as an internal RPC (no
  dApp method, the custom RPC surface untouched), and `isValidatedTokenClass(classId, listed)` takes
  it beside the compiled-in classes. A failed read keeps the note. One test keeps the note where the
  store holds another copy; the PXE surface count moves 31 → 32 (`descriptors.test.ts`).
- **(h) 7** builds nothing: Arc 4's seeding rule already keeps a class this version cannot run off
  every screen.
- **O14 seams, left as they are**: a file still downloading (`ListedClassPendingError`) keeps the
  generic "Something went wrong. Try again." in both add surfaces, and a listed-class token shows on
  Home and Holdings only once its file verified (`toSnapshot`'s seeding rule), so no row is shown at
  once with its balance loading. Both are Phase 5b's to design.
- **Pictures**: the four refusals and Send before/after were captured from a scratch network spec on
  the local stack (three extra classes: one whose file is never served, one for another oracle major,
  one the list does not name). The spec was not committed: each frame is a case a component test
  already pins, and the capture costs about 1.5 min of network e2e.
- **Gates**: G (`test:all` green after the surface count; lint, `typecheck:all`), B (both builds),
  Storybook build, smoke `send-keyboard`, `send-picker-add`, `rows`, `token-list` on Chrome (19 of 19).
  Firefox smoke not run locally: no focus, activation or window behaviour changed; CI's Firefox lane
  runs them.

## Arc 5 review (`42ee740c4`, `e02327428`)

- **Round 1**: Codex reject, Gemini conditional approve, converging on the same defects. Send kept
  the last network's signed set while the next network's read was in flight (blocking), never
  refreshed while open, and the PXE's read could name a class the list removed mid-read; a case
  test was vacuous; one comment narrated. Fixed in `42ee740c4` with failing-first tests.
  `GEMINI: answered (neon high rev=e1dc77f in=264113 out=43060 cached=3361265 tools=75 6m9s)`
- **Round 2**: both conditional. The seeder's status event is deduplicated per chain, so a list
  change elsewhere never reached Send; `adopt()` fired its listeners before the push began; a
  rejected push released the barrier. Fixed in `e02327428`: the token service emits
  `onSignedListChanged` on every list change, the push starts before the listeners, pushes run one
  at a time, and `listedPushed()` rejects on a failed push, so the note stays.
  `GEMINI: answered (neon high rev=42ee740 in=43684 out=14670 cached=1434902 tools=9 1m55s)`
- **Round 3**: Codex approve, Gemini approve.
  `GEMINI: answered (neon high rev=e023274 in=14204 out=3739 cached=624852 tools=4 0m36s)`
- **Left as is, the safe direction**: a host that re-verifies a file this device already recorded
  (after a restart) reports nothing new, so an open Send keeps its note until the next list change
  or until it is reopened. The note is never dropped early.
- **Gates after the review**: G green at `e02327428` (lint, `typecheck:all`, `test:all`); smoke
  `send-keyboard`, `send-picker-add`, `token-list` on Chrome 9 of 9; `listed-class.test.ts` on
  Chrome green against the private toolchain.

## Phase 5b — the owner's page 220 picks (`230c18dc2`, `08f6636a6`, `cce3dbce8`, `e2eff04fb`)

The owner signed page 220 on 2026-12-18 at 16:41Z, no notes: P220-01 B, 02 A, 03 A, 04 A, 05 A (moot
under B), 06 A, 07 B (D31, D32).

- **Where a pending add lives**: a journal row of a new initial stage, `awaiting_contract`, holding the
  class id the network named; only `token_import` from `popup` with a field-address contract may open
  in it, and the reaper skips it. `ParkedAdds` finishes a row once its class verifies: it parses first,
  then claims `awaiting_contract → simulating` with `transitionIfStage`, so a removal and a finish
  cannot both win. The stage is one additive stamp, golden `journal.awaitingContract`.
- **Triggers**: a list change, a listed state change (the host's `changed`) and the active profile
  changing. Not the unlock hook: `unlock-conversions.scan.test.ts` refuses a new callee there, and
  `onActiveProfileChanged` fires at the same moment.
- **Decided where the picks are silent**: a dApp's add keeps today's refusal; a pending row whose class
  turns unlisted, or whose verified file the finish refuses, reads "Nulo doesn't support this token's
  contract version yet." (or the newer-version text) with REMOVE, and stays until removed; Settings →
  Tokens offers what the row offers elsewhere (RETRY and ×, or REMOVE alone); Home's total waits on a
  listed row still downloading (06 A) but not on a pending add; an add whose finished interface is
  incomplete fails its row with the existing sentence.
- **Traps**: a fake journal record without `terminalAt: null` is filtered out of Home as finished; the
  type-roles inventory is a generated file read by the sweep, so a new identifier site needs both the
  entry and a smoke observation (`expectParkedAdd`), and at 240 px the address must not wrap.
- **Pictures against the picked frames**: the built screens were captured over the same fixtures as
  page 220's direction B, light and dark, 13 scenes. One difference was the code's: Home's count took
  in the pending row (5 against the frame's 4), fixed in `e2eff04fb`. The search field's scroll and one
  toast caught mid-animation were the capture's. After the fix the 13 scenes match.
- **Local network e2e**: not run. The host's pinned Aztec 6.0.0 install is missing; the network lanes
  in CI are the proof.

## Phase 5b review (`083b30da1`, `719e96371`, `b78ebd407`, `800ed952f`)

- **Round 1**: Codex reject, Gemini reject, converging on most findings. A parked add finished
  without its class pinned, so an address naming another class later finished under that class; a
  refusal at the finish left the row "downloading" for good; `awaiting_contract → failed` wrote a
  `from` the codec refuses, so the row would vanish on read; two presses at once kept two rows; a
  worker that started after a file verified, or a host that verified before, announced nothing; the
  host's new set announced no class it added or dropped, and reads did not wait for the push; a
  listed row came back for a token held or deleted; the three surfaces never re-read the journal
  on a profile switch; Settings lacked the pick's RETRY and REMOVE; the composition tests ran on a
  recording journal. All fixed in `083b30da1`, each test checked to fail with its fix reverted.
  `GEMINI: answered (neon high rev=cce3dbc in=390532 out=39581 cached=4107480 tools=55 5m33s)`
- **Round 2**: Codex conditional. A refused add left Holdings and Settings at once, and Home after
  30 s, against "says so with REMOVE only": fixed in `b78ebd407` (the row stays, read by its error
  kind, until the person removes it). Declined: a lock landing inside the claim's one storage write
  fails the add as a lock does any add today, and adding again finishes at once; resuming a claimed
  add needs a new recovery policy, the owner's call under Proportion. Codex agreed in round 3.
  Gemini's first answer stopped at its per-call token limit
  (`GEMINI: unavailable (limit in=70956 out=12494 cached=2616206)`), and was re-run at 4,000,000.
- **Round 3**: Codex approve; Gemini approve with three nits, applied in `800ed952f`.
  `GEMINI: answered (neon high rev=b78ebd4 in=39614 out=5260 cached=944759 tools=4 0m45s)`
- **A test-only trap**: the park's own pass is a `void` call that can read a class state after the
  test changed it, so a test of a later trigger passed with the trigger removed; it now waits for
  that pass (`vi.spyOn(parkedAdds, "finishReady")`) before the file verifies.

## CI after the sync onto `9cacfc207`

- All five required checks green on the four PRs. `quality-status` on #2088 went red once:
  `@nulo/wallet-crypto`'s `password-secret-box.test.ts` "reseals BOTH secrets…" hit vitest's 5 s
  timeout. The file took 18.7 s in that run against 8.2 s for the same file inside the extension
  run, so the runner was contended. The stack leaves `packages/wallet-crypto` alone, so it was rerun
  once, green. Several KDF rounds under a 5 s default is a standing flake risk.
- `listed-class.test.ts` in CI: 26.3 s → 40.8 s on Chrome, 34.6 s → 41.6 s on Firefox (#2095 →
  #2105). Suite envelopes moved with queueing (both PRs pushed at once); the longest job moved by at
  most 43 s. The table is in #2105's body.

## Sync onto dev at `c5fdf9ed7` (2026-12-21, after #2092, #2104, #2106 and #2107)

- **#2092 appended stamp 10**, so this stack's two are now 11 (the listed-class record, `-wallet`) and
  12 (the journal's `awaiting_contract` stage, `-loading`): dev's three files taken whole, this stack's
  goldens put back verbatim under the new numbers, each stamp and its pin from the generator with the
  original reason. Dev's stamps, pins and goldens are untouched.
- **A clean rebase is not a correct one.** The journal's stamp commit applied with no conflict, keeping
  the golden's old stamp number and a pin of the old chain. After every rebase onto a new dev stamp,
  regenerate each stamp above it, conflict or not. This record names no stamp number outside the sync
  notes, since each sync moves it.
- `@nulo/aztec-runtime`'s exports conflicted twice with #2104's `./frozen-samples`; both kept. Every
  other commit is unchanged (`git range-diff`), and `remote-code.md`'s citations of this stack's files
  still hold.
- **Gates on the synced tip**: G green (lint, `typecheck:all`, every workspace's tests, the stored-shape
  tests among them); smoke type-roles, token-list, send-keyboard and send-picker-add on Chrome, type-roles
  on Firefox; network `listed-class` on both browsers, `contracts-register` and `data-registerSender` on
  Chrome, against a private Aztec 6.0.0 install.
