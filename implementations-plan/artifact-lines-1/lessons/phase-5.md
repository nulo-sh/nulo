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
