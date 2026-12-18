# Recon: grant-additive-1

Base: `dev` at 7f5d8a937. Two read-only explorers (Sonnet), plus the parent's reading of the negotiation,
the checkers, the writer and the window. Every claim below was opened at the cited line.

## Reuse map

| Capability needed | Existing code | Verdict |
|---|---|---|
| Join two grants of one type | None. `effectiveGrants` (`packages/wallet-bridge/src/method-scope-checkers.ts:466`) replaces by type; `collectNewGrants` (`capability-negotiation.ts:500`) picks one replacement per type; the writer drops `replaceTypes` (`apps/extension/src/wallet/services/dapp-session/service.ts:437`). Searched `merge\|union\|combine\|widen\|join` in `packages/wallet-bridge/src` and `dapp-session/`. | build new: one pure module in `wallet-bridge` |
| Coverage of a request by held grants | `isCapabilityCovered` and its per-type helpers (`capability-negotiation.ts:27-140, 534`). Containment for contracts, classes, data, transaction, simulation; flag EQUALITY for accounts (`:132`); a requested `"*"` scope is covered only by a held `"*"` (`:70`); one held pattern must cover a requested pattern's contract, function and every additional scope (`:69-80`). | adapt: accounts to containment; pattern coverage to the union of broader held patterns |
| Address keys and comparison | `fieldAddressKey`, `sameFieldAddress` (`field-address.ts:16, 25`): the lower-case 64-digit spelling is the one key of a field address. | reuse as is |
| Projection of stored and requested grants | `projectKnownCapability`, `projectStoredGrants` (`capability-negotiation.ts:253-275`) validate and copy known fields; unknown types pass untouched. | reuse as is; the join runs on projected values |
| Consent to sign covered authorizations | `{ broad }` on the row (`dapp-session/spec.ts:86`); `authorizationsEffective`, `coversAnyContract` (`method-scope-checkers.ts:441-462`); `consentDecision` (`capability-negotiation.ts:437`); `consentAfter`, `dropConsentWithoutAuthWit` (`service.ts:47-62`). | adapt: compute over the join |
| Window rows and Details | `buildCapabilityItems`, `buildGrant` (`popup/windows/capabilities/build-items.ts`), `buildDetailsTable` (`details-table.ts`), `index.vue:236-246`; each calls `effectiveGrants`. The data row rebuilds `privateEvents` by replacement in the popup (`build-items.ts:279-289`). | adapt |
| Size limits | None on grants: `capabilityGrants` is `z.array(z.custom(isObjectLike))` (`spec.ts:116`); the projectors cap nothing. Ingress caps a message at 16 MiB, 48 MiB in Developer Mode (`wallet-sdk/content-script-validator.ts:63, 69`). Searched `\.max\(\|MAX_[A-Z_]+ =` in `packages/wallet-bridge/src`, `apps/extension/src`. | build new |
| A limit's answer to a dApp | `TooManyPendingError` maps to -32005 with its own `walletErrorCode` (`wallet-sdk/error-envelope.ts:176-184`); the owner chose the same code for used-up registrations (decision page 218, item 3). | reuse the pattern; the code word and text are an owner ask |
| Storybook or capture of the window | No story of the window; one of a single row (`components/composite/capabilities/PermissionRow.stories.ts`). `index.test.ts` mounts the window from a payload. | build new, scratch only (frames) |

## Facts the plan rests on

- F1. Enforcement already accepts several records of one type: every checker reads `caps.some(...)` (`method-scope-checkers.ts:91, 117, 135, 152, 175, 196, 213`). A send is admitted when ONE transaction record covers every call (`:135`); an additional scope when, in ONE record, every call has a matching pattern that lists it (`everyCallListsScope`, `:53-67`).
- F2. Today every type holds one record: a decision replaces each approved delta type (`service.ts:437-438`), and concurrent same-type approvals are last-completion-wins (`service.ts:405-408`).
- F3. The decision is planned on the dispatch snapshot (`dispatcher.ts:234, 738`) and written against the latest row under the service lock (`service.ts:410-455`). No compare-and-set guards the held grants.
- F4. `deleteDappSession` removes the row and nothing else (`service.ts:456-466`); a window approved after it gets "Invalid id" from the writer (`:413`); a reconnect gets a fresh id. Registration counts and the keyed list survive a disconnect by design; the keyed list admits nothing without an `additionalScopes` grant.
- F5. Every dApp call opens and MAC-verifies EVERY stored session row, of every profile, then filters by profile, origin and chain (`tryGetDappSessionByOriginAndChain`, `service.ts:252`). The MAC covers the whole row minus `mac`, key-sorted (`dapp-session/integrity.ts:27-48`).
- F6. `dappSessions` is a sealed, `authenticated`, `structured` stored shape (`storage/stored-shapes.ts:218`); `capabilityGrants` items are `z.custom(isObjectLike)` in the snapshot (`stored-shapes/snapshot.json:382-388`). A change to record content, not schema, fires no R1.
- F7. Single-record readers: `storedGrantAnswer` and `dataAnswer` take the first record of a type (`capability-negotiation.ts:566, 577`); `planAccountsWidening` reads `[0]` (`:341`), `isCapabilityCovered` too (`:537`), `collectNewGrants` uses `find` (`:510`); the answer's accounts entry (`dispatcher.ts:907`); the window's `heldData` and `dataGrant` (`build-items.ts:149, 280`); Connected apps reads `find` per type (`settings/connected-apps/[id].vue:103`) and lists one label per record (`connected-apps/index.vue:39-40`).
- F8. Settings writes only the consent (`[id].vue:215`); no screen removes a single grant. `setCapabilityGrants` has one caller, discovery's reset to `[]` (`wallet-sdk/discovery-flow.ts:649`).
- F9. The replace rule was a recorded decision ("approval replaces the grant. Shrinking requests do not re-prompt", `archive/token-identity/plan.md:26`); decision page 218, item 4, supersedes it.
- F10. `createAuthWit` with no transaction or simulation call scope held passes the scope check and opens the confirmation window; with one held, a call outside it is refused (`method-scope-checkers.ts:238, 325`). Silent signing needs the call inside some record and the consent effective (`dispatcher.ts:563-569`).

## Measured (scratch bench, not committed)

One session row with five types, `n` entries in each list and pattern list (about 6n entries), on the
lane host, mean of 50 reads: AES-GCM open, JSON parse, key-sorted HMAC, `projectStoredGrants`.

| n | row bytes | read (ms) | `checkSendTx` + `everyCallListsScope` (ms) |
|---|---|---|---|
| 0 | 792 | 0.33 | 0.03 |
| 64 | 34,070 | 0.98 | 0.20 |
| 128 | 67,350 | 1.27 | 0.20 |
| 512 | 267,030 | 4.30 | 0.66 |
| 2048 | 1,065,750 | 13.37 | 3.14 |

Cost is linear in bytes (0.013 to 0.015 ms per KiB on this host) and is paid on every call of every app,
since F5 reads every row.

## Collisions

- #2083 (this lane's cause, part B of its diagnosis). #2076 and lanes reg-refusal-1, reg-share-1: the
  registration allowance, not the negotiation; no shared file but `dispatcher.test.ts`.
- Closed known limits searched (`capabilities grant`): #322 only, unrelated.
- Tests that encode replacement and flip: `dapp-grant.characterization.test.ts:150-155` (a held `[{*, *}]` does not cover `'*'`); `dispatcher.test.ts:52-53` (fake writer), `:1975`, `:2287`,
  `:2980-2999`, `:3094`, `:3920`; `method-scope-checkers.test.ts:88-109`; `dapp-session/service.test.ts:316-541`;
  `build-items.test.ts:126-163`; `index.test.ts:278, 329, 775, 889, 936`; `details-table.test.ts:180`;
  `permission-rows.test.ts:299`. Kept: `dispatcher.test.ts:2036` (records split across grants are not covered).
