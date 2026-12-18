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
