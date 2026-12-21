---
plan: grant-additive-1
tier: mid
status: delivered (stacked draft PRs against dev, #2092 and #2101, with this close-out; merge pending)
base: dev @ 7f5d8a937
trunk: dev
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
post_implementation_standard: implementations-plan/README.md § Post-implementation standard, at 7f5d8a937
---

## Outcome

- **Date:** 2026-12-21.
- **Status:** delivered as stacked draft PRs against `dev`: #2092 (Arc 1: the join, the writer, the
  ceiling, the answer, stamp 10), #2101 (Arc 2: the window), and this close-out on top; they merge on the
  orchestrator's word. #2083 stays open for its other part, the per-app registration figure; it got a
  comment.
- **Shipped:** page 218 item 4 with page 221's answers. An approved request joins into what the app
  holds (`joinGrants`, its normal form, `admits` exact against the checkers); coverage is containment;
  call scopes keep one record per window, keyed scopes admitted within one record. The stored grants
  are bounded at 64 KiB: the dispatcher refuses a growing request before any window, the writer a
  growing decision, with -32005 `PERMISSIONS_FULL` and O2's text; it shares the code with #2085's
  `REGISTRATIONS_USED_UP`, told apart by `data.walletErrorCode`, both refusals logged at debug. The
  consent to sign without asking is bound to what was shown (`consentFingerprint`). The window shows
  the join with O1-B's line, O3-A's consent row and O4-A's keyed line; Details lists what the app will
  hold, held contracts first. Stamp 10 is additive, `names: []`, with two sealed goldens, cut after dev's stamp 9 (#2094).
- **Review:** the plan as § Audit verdicts records; the build as § Audit verdicts (build) records.
- **Gates:** `lint`, `typecheck:all`, `test:all` and `check:plans` green at the final head; the network
  specs Phase 2 names on Chrome after merging dev, `cap-window` on Firefox, and `cap-widening` and
  `cap-request-accounts` after the last fix (`lessons/phase-3.md`).
- **Deviations:** the window's two account refusals ("Select at least one account", "Select an
  account to add") now apply only when accounts are what Allow would add: D4 made a narrower accounts
  entry covered, and a covered entry beside a new right was blocked until another account was shared
  (dev already blocked an equal one). The note, the heading and the Allow word follow the snapshot's
  held grants, not the drawn rows. Connected apps is unchanged, so it does not show O4's line: #2100.
- **Dispositions:** D1-D14 as the ledger records; the competing outline (one record per approval)
  rejected in revision 2. Arc 2 round 1's P2b (the keyed line in Settings) is #2100, outside this
  plan's scope.
- **Known limits:** #2097 (K1), #2098 (K2), #2099 (K3), each closed as not planned.
- **Open items:** #2100 (owner-decision).
- **Lessons:** none promoted; `lessons.md` stands at 8,148 of 8,192 bytes, and this plan's gotchas
  (a probe address above the field modulus makes a property vacuous; normalising an older row can grow
  it) live in `lessons/phase-1.md` and `phase-2.md`.
- **Seeds retired:** never run the `/goal` and `/loop` seeds in § Seeds.

# An approved later permission request adds to what an app holds

## Status

Approved. The owner's decision (decision page 218, item 4, signed 2026-12-18): "Add instead of replace:
an approved request adds to what the app holds. To shrink an app's permissions a person disconnects it
and connects again." Decision page 221 (signed 2026-12-18 19:45Z, no notes) approves the plan (item 5)
and answers O1–O4, quoted in `OWNER-ASKS.md` § Answers:
- **O1, item 1: B.** "A, plus one line under the new rows: "Allow adds to what this app already has. To
  remove a permission, disconnect the app in Settings.""
- **O3, item 2: A.** "The authorizations row comes back among the new rows, switched On as you left it,
  so Allow shows that it now covers the new calls; you can switch it Off there."
- **O2, item 3: A.** "Code -32005 ("Limit exceeded" …), code word PERMISSIONS_FULL and the text "This app
  holds as many permissions as Nulo keeps. Disconnect it in Nulo and connect again."" 64 KiB per app,
  network and profile.
- **O4, item 4: A.** "Can also read contracts this app added with their own keys."

Issue: #2083, part B of its diagnosis (part A is lane reg-refusal-1). Revisions 2 and 3 answer the audits
(§ Audit verdicts).

UI impact: (1) the window's Details lists what the app holds after Allow, held and new together, where
today a replaced type loses its held rows; (2) held records of one type show as one row, as today; (3) the
window's rows and text per O1, O3 and O4; (4) Connected apps: nothing visible changes (its summary lists
each type once, as it reads today). Sign-off: page 218 item 4 for the semantics; page 221 items 1, 2, 4
(O1-B, O3-A, O4-A) for the window.

## Outcome & Quality Bar

For a dApp developer whose app asks for more as it goes (a claim step, a new escrow), and the person who
approves those windows.

- An approved window never takes a permission away. The #2083 flow (a narrower claim request approved,
  then the next bid) registers and sends; today its send gets 4100.
- What the window lists under "Already allowed" is what the app keeps; Details is what it holds after
  Allow.
- The same windows approved in any order, or at once in two tabs, leave the same stored grants; a request
  the app already holds opens no window and writes nothing.
- No sequence of windows, concurrent ones included, admits a call, read, registration or silent
  authorization no window showed; growth stops at a ceiling the app is told about.

Good enough: no per-grant removal screen (the owner: disconnect to shrink); unknown capability types keep
today's handling, since no method reads them.

## Assumptions

Facts: recon.md F1–F10, each with its `file:line`. The ones the design turns on: every checker reads
several records of a type (`caps.some`); the decision is planned on a snapshot and written against the
latest row under the lock; every dApp call opens every stored session row; `createAuthWit` with no call
scope held asks, and with one held is refused outside it.

Inferences (each checked by the test named):
- I1. No legitimate manifest is near 64 KiB of stored grants: every playground bundle together is
  6.4 KB of source (`apps/playground/src/lib/bundles.ts`); a real app's is unknown (T5 measures the
  largest playground bundle as stored).
- I2. wallet-sdk 6.0.0's answer parse accepts two entries of one type (T2 parses an answer with two
  transaction entries through the SDK's `WalletCapabilities` schema).
- I3. A dApp-sent `accounts` list inside an accounts capability restricts `createAuthWit` by exact string
  (`method-scope-checkers.ts:307-308`), is shown nowhere, and stays a self-restriction within the
  session's accounts (T1).

Asks: none open; O1–O4 answered on page 221.

## Architecture & Implementation

### The rule

The popup's answer is a **selection** (approved types, data fields On, switch states); the dispatcher
builds the **additions** from its own delta, never from popup content. The session writer joins them into
the LATEST row under its lock. One pure module, `packages/wallet-bridge/src/grant-join.ts`, owns the join,
one admission predicate per type (`admits(held, request)`), the normal form and the size; the writer, the
dispatcher's ceiling check, coverage, the consent decision and the window all call it.
`effectiveGrants` (replacement) is deleted.

Invariants (T1 proves each over generated grants, requests, orders and calls):
- **J1 monotone, per type**: what a type's records admit, the joined records of that type admit. One
  cross-type rule is kept as it is: a first call scope bounds `createAuthWit`, which with none held asks
  the person for any call (F10).
- **J2 nothing unshown**: every send, simulation or utility call is admitted by ONE call-scope record, and
  each record is one window's approval; the single-record types are checked one item at a time (an
  address per flag, a class, a data field, a signer), so their union admits only what some window showed.
- **J3 order**: for known types the join is commutative, associative and idempotent: the same approvals
  in any order store the same bytes, up to timestamps. Unknown types are exempt (today's handling).
- **J4 coverage**: a known-type request is covered exactly when ONE held record of its type admits it;
  covered opens no window and writes nothing. An uncovered request adds nothing only when several held
  records admit it together (two reviewers' R1, R2, R3 case): its window lists rights already held and
  Allow stores the record that admits them. It asks; it never grants unshown.
- **J5 bounded**: no decision stores more than the ceiling's bytes of grants and marks, except a row
  already over it that a decision does not grow.

### Per type, stored after a join

Within a record only spelling (`fieldAddressKey`), order (code unit) and duplicates change. No field,
flag or list is dropped but the inert signer list below: an empty signer list allows no signer and an
empty call scope narrows `createAuthWit`, both unlike absent. Grouping uses `Map`, never an object keyed by request strings.

| Type | Stored | Coverage and notes |
|---|---|---|
| accounts | One record. A flag is present when any record has it, true when any is. The signer list counts only beside `canCreateAuthWit` (no checker reads it elsewhere, so a list beside none is not stored): absent when a record holding the flag has none (every session account), else the union of those records' `item` strings (exact, aliases dropped, `[]` kept). | Flags and signer set contained. Membership-only: the whole capability is covered and an account is left to share; it joins no accounts record (today's `keepAccountsGrant`). |
| contracts | Per flag, the set of addresses: one record when both flags hold the same set, else one per flag; a record with neither flag is never stored (`grantsNothing`, today). | Today's coverage already unions per flag. |
| contractClasses | One record: the union of classes of records holding `canGetMetadata`; with none, one inert `{classes: [], canGetMetadata: false}` (the SDK's answer needs the flag). | |
| data | One record: `addressBook` either; `privateEvents.contracts` union, `'*'` absorbing. | |
| transaction | **One record per approved window**, in the form above. The join drops a record another admits, keeps the record whose JSON sorts first among records admitting each other, and sorts records by JSON. | One record admits the request (today's `existing.some`). |
| simulation | As transaction, **one record per branch per window**: a window approving `transactions` and `utilities` stores two records, since no checker reads the two together; a request naming neither branch stores a bare record, which any branch record admits. | Per branch. |
| unknown | Today: stored as asked when its row is On, replacing a record of the same type string. | Exempt from J3. |

`admits(X, Y)` for call scopes: with `M` the calls a record matches and `L(c)` the addresses its patterns
matching call `c` list (`'*'` lists all), X admits Y exactly when `M_Y ⊆ M_X` and `L_Y(c) ⊆ L_X(c)` for
every `c` in `M_Y`. Since a send may use an address only when every call lists it, that is "every send Y
admits, X admits". It is decided over the finite calls built from each contract and function the two
records name, plus one fresh name of each, through an index on the four pattern keys `(c, f)`, `(c, *)`,
`(*, f)`, `(*, *)`; T1 times it on two records at the ceiling.

### Enforcement: one record admits the whole call

All three keyed-scope rules (`scope-enforcement.ts:37-45, 115-140`: `sendTx`'s `additionalScopes`,
`simulateTx`'s, `executeUtility`'s `opts.scopes`) change from "each address in some record" to "ONE
record admits every call and lists every address". With one record per type, as every row holds today,
nothing that passes today is refused.

### The consent to sign without asking

- A window that shows the row answers On or Off; `broad` is `coversAnyContract` over the SNAPSHOT's
  records joined with the additions, never the latest row.
- The decision carries a fingerprint of its snapshot: the call-scope records, the accounts record, the
  session's accounts and the consent. The writer stores: asking when the window showed the row Off; On
  when it showed the row On and the latest row's fingerprint equals the snapshot's, else asking; when the
  row was not shown, asking if the decision adds a call scope or a signer (a call-scope record,
  `canCreateAuthWit`, a signer-list entry or a shared account), else the consent unchanged.
- The window shows the row (O3) when the consent is On and the request adds a call scope or a signer,
  unless its new accounts rows already show it: the guard reads the rows built, not whether an accounts
  capability is in the delta (`build-items.ts:138`); its starting state follows O3, whichever row shows
  it (`authorizationsDefault`, `permission-rows.ts:304`).
- Settings sends the fingerprint of what it showed in place of `shownBroad`; a write against another one
  is refused and the page re-reads the session.

### What a held permission named with fewer rights does

It stays. A covered request opens no window and writes nothing (J4). A partly new request opens a window
for its delta only, and Allow adds to what is held (J1). The diagnosis' replacements (B2 transaction, B3
simulation, B4 contracts, B5 accounts flags) each become a test that the held right survives (T2).

### A disclosure the boundary needs

A simulation record's `additionalScopes` let the app read contracts it added with their own keys, and no
row says so: the transaction row carries "Can also use funds held in contracts this app added with their
own keys." (`permission-rows.ts:106, 260`), the simulation row and Details do not. So a request that only
adds a keyed scope to a held simulation shows a row that reads as held. Arc 2 adds the line to the
simulation row whenever either branch lists additional scopes; its words are O4. The gap predates this
plan; adding makes it the only way a keyed read is granted.

### The ceiling

At most **64 KiB** per app session: the UTF-8 bytes of the stored `capabilityGrants` and
`capabilityRejections` JSON, timestamps included, as the row carries them.
- The dispatcher, before any window: when joining the request's delta as asked would change the grants
  and pass the ceiling, the whole request is refused with the O2 answer; no window, no rejection mark.
- The writer, under the lock: a decision whose join changes the grants and passes the ceiling is refused
  the same way. New rejection marks that would pass it are left out, and the rest of the decision is
  stored; a mark only sets the "asked again" badge (`capability-negotiation.ts:351`).
- A decision or request that changes no grant is never refused, so a row already over keeps working.

Why 64 KiB: every dApp call opens every stored session row (F5) and read cost is linear in bytes (recon:
0.33 ms empty, about 1.3 ms at 64 KiB, 13 ms at 1 MiB on the lane host), so one app at the ceiling adds
about 1 ms to every call of every app. It holds about 750 address entries (87 bytes each, measured): an
app that names each of about 100 escrows in all six places it can, one window each, fits, three times
the 32 contracts an app may register per network today (#2076); 128 do not (67,350 bytes measured).
Bytes, not entries, because a function name or an unknown type has no length cap. A policy figure,
measured on one host.

### What stays

A covered request opens no window, writes nothing and is answered from the stored grant. Disconnect
deletes the row and everything in it; registration counts and the keyed list survive it, and the keyed
list admits nothing without a newly approved `additionalScopes` grant. A declined or closed window writes
only its rejection marks, within the ceiling. No wallet method is added.

### Stored shape (CLAUDE.md § Persisted-storage shape changes)

The schema does not change: `dappSessions` is json-encoded, sealed and MAC-checked (`authenticated`),
and its `capabilityGrants` items are `z.custom(isObjectLike)` (F6), so R1 does not see a change inside
an item; the rule still asks for a reviewed mark. What the key may hold does change (several records of
one type, per-flag contracts records, a split simulation), so it ships one: Phase 2 adds a sealed
(`sealed: true`) `dappSessions` golden at the next stamp index holding two transaction records (one with
`additionalScopes`), per-flag contracts records, per-branch simulation records and an accounts record
with an `item`-only and an empty signer list; then `bun run baseline:storage -- --additive "<reason>"`
appends a stamp with `names: []` and the pin it prints is added. The golden is what makes the stamp:
without it `propose` returns `unchanged`. The reason: "rows stored before hold at most one record per
type, which every checker, the join and `admits` read as they read any set of records; they are
normalised only when a decision next changes the row's grants".

No migration (a sealed, authenticated shape takes none) and no unlock conversion: nothing changes on
read. An old row (a combined simulation, an aliased accounts list, upper-case addresses, `[{*, *}]`) is
a valid input to every checker, the join and `admits`, not yet in normal form; the writer normalises it
through `storage.set`, which re-MACs and re-seals, when a decision changes its grants. A decision that
changes none keeps the records as stored, since normalising an older row can grow it past the ceiling.
The fingerprint and `admits` read the in-memory normal form (`joinGrants(held, [])`), so a write
that only normalises a row moves no fingerprint.
Enforcement reads an old row as today (with one record per type, same-record and per-address keyed
admission coincide); coverage changes as settled (a held `[{*, *}]` covers `'*'`, D4's containment).
Sessions are in no backup slice (`backup-migration-registry.ts`), so nothing imports one. Downgrades
are unsupported; an older build reading a joined row would admit S3's mix (per-address keyed admission
across records): known limit K3.

### Answer to the app (`enrichGrantedCapabilities`)

One record of the type: today's answer. Transaction with several records: each as its own entry, the one
admitting the request first. Simulation: the admitting record of each branch asked, joined into the first
entry, the others after. Contracts with two records: one entry, the request's list, each flag it asks set
to whether that flag's stored set covers the list (D6).

### File map

- New: `packages/wallet-bridge/src/grant-join.ts` (+ `grant-join.test.ts`): `admits`, `joinGrants(held,
  additions)`, `grantsBytes`, `GRANTS_CEILING_BYTES`, `consentFingerprint`, `foldForDisplay`.
- `capability-negotiation.ts`: `isCapabilityCovered` through `admits`; additions from `plan.delta` by the
  popup's selection; `consentDecision` over the snapshot join; the fingerprint on the decision; the answer
  rules. `collectNewGrants`, `accountsCapsEqual` go; `planAccountsWidening` reads whole-capability
  coverage.
- `method-scope-checkers.ts`: delete `effectiveGrants`. `scope-enforcement.ts`: same-record admission.
- `dispatcher.ts`: the ceiling check before `askCapabilities`; `PermissionsFullError` on refusal.
- `packages/extension-messaging/src/errors.ts`, `wallet-sdk/error-envelope.ts`: the O2 error and envelope.
- `dapp-session/{spec,service}.ts`: `CapabilityDecision.additions` and the fingerprint; the writer joins,
  checks the ceiling, applies the consent rule; `setAuthorizationsWithoutAsking` takes the fingerprint.
- `popup/windows/capabilities/{build-items,permission-rows,details-table}.ts`, `index.vue`: `resulting`
  and Details over the join; held rows fold per type (call-scope records concatenate their patterns, `'*'`
  as `{*, *}`, so the keyed line stays; the two contracts records keep their two rows); `buildGrant`
  returns a selection; O1, O3, O4. `settings/connected-apps/{[id],index}.vue`: the fingerprint; the
  summary lists each type once.
- Docs: `packages/wallet-bridge/README.md` § invariants (grants add; per-window call records; the ceiling;
  the answers; -32005 is retryable only with `walletErrorCode` `TOO_MANY_PENDING`).

### Trade-offs

- **D1 join in the writer** (vs. on the snapshot): a stale snapshot drops a concurrent window's addition.
- **D3 one call-scope record per window and branch** (vs. one merged record, revision 1): two windows open
  at once each show only their own patterns, and a merged record admits a send or simulation mixing them
  that neither showed; simulations run without asking. Per-window records hold J2 with no refusal
  protocol and are what enforcement and coverage already read. Cost: held rows fold for display, the
  answer may list several entries, a send mixing two windows' patterns needs one window listing both, and
  J4 can open a window that adds nothing (several records admitting a request together).
- **D5 contracts split by flag** (vs. one record): one record would let `canRegister` reach an address
  another window listed for details only (S1).

## Security & Adversarial Considerations

Attacker: a connected dApp sending any sequence of `requestCapabilities` and calls, from several tabs.
Boundary: a right only through an approved window that showed it; never revived after a disconnect.

| Sequence the app tries | Why it fails (test) |
|---|---|
| S1 `contracts [X] canRegister`, then `[Y] canGetMetadata`, then registers Y | Per-flag sets (T1, T2). |
| S2 `A.f [E1]`, then `B.g [E2]`, one send `[A.f, B.g]` using E1 and E2 | No one record admits both calls (T2). |
| S3 `A.f [E1]` and `A.f [E2]` in two windows, one send, simulation or utility call using both | Same-record admission, all three keyed rules (T2). |
| S4 `'*'`, then `A.f [E]`, then C.h using E | E is in A.f's record only; `'*'` lists nothing (T1). |
| S5 two tabs: windows for `A.f` and `B.g` approved in turn, then a simulation of both | Two records; no one record admits the mix (T2). |
| S6 consent On narrow, then a narrow new pattern (transaction or simulation) | The row comes back among the new rows (O3); not shown means asking (T3, T5). |
| S7 two tabs: consent asked in one, a new pattern in the other, either order | The fingerprint moved: asking (T3). |
| S8 consent narrow On, then a pattern on any contract | Today's widening row: back Off; Allow deletes the consent (kept). |
| S9 a request to change flags or the signer list beside an account to share | Not membership-only: its window shows the change (T2). |
| S10 a window opened before a disconnect, approved after a reconnect | The writer refuses the old id (T2). |
| S11 a popup answer naming a type or content outside the delta | Additions come from the delta; the answer only selects (T2). |
| S12 one new pattern per request | Refused before a window once 64 KiB would be passed (T2). |
| S13 two tabs: one shares account B, the other adds `B.g` with the row On, either order | The fingerprint holds the session's accounts: asking (T3). |
| S14 a new pattern beside `accounts {canGet}`, or a window approved while Settings turns the consent On | The writer stores asking without the row shown; Settings' stale fingerprint is refused (T3). |
| S15 many tabs, each declining a near-ceiling unknown type | Marks past the ceiling are left out (T3). |
| S16 `canCreateAuthWit` with `accounts: []`; or `canGet` with `[A]`, then `canCreateAuthWit` with `[B]` | The empty list is kept; a list beside no `canCreateAuthWit` is not stored, so A never signs (T1). |
| S18 the row shown and switched On (or Off) in a window that adds only `canGet`, beside a concurrent new pattern | On needs an unmoved fingerprint; Off is always stored (T3). |
| S17 a held simulation pattern asked again with `additionalScopes [E]` | Its row says it reads keyed contracts (O4, T5). |

No key, token, CI permission or runtime dependency is added; `fast-check` joins `wallet-bridge`'s dev
dependencies at the version the lockfile holds. The row stays sealed and MAC'd.

## Phases

Approved on page 221; Arc 1 builds O2-A, Arc 2 O1-B, O3-A and O4-A.

### Phase 1: the join (wallet-bridge)

Write `grant-join.ts` and T1. Coverage through `admits`; same-record admission in all three keyed rules;
delete `effectiveGrants`; flip `dapp-grant.characterization.test.ts:150` (a held `[{*, *}]` now covers
`'*'`; both checkers read them alike).

Validation gate: `bun run lint && bun run typecheck:all && bun run --cwd packages/wallet-bridge test`.
Pass: exit 0; T1's properties run 500 cases each and fail with `effectiveGrants` restored locally
(checked once). Layers: lint, typecheck, unit.

### Phase 2: decision, writer, ceiling, answer

Selection and additions; the writer's join, ceiling, marks and consent rule; the Settings fingerprint;
`PermissionsFullError`; answers; `resulting`, Details and the display fold; the O3 row guard on rows
built; the Connected-apps summary; README; the golden and additive stamp (§ Stored shape). Flip and add
T2–T5.

Validation gate: `bun run lint && bun run typecheck:all && bun run test && bun run test:all`, then one
run of the affected network specs: `NODE_OPTIONS=--dns-result-order=ipv4first bun run e2e:agent
tests/e2e/network/cap-window.test.ts tests/e2e/network/cap-widening.test.ts
tests/e2e/network/cap-request-rerequest.test.ts tests/e2e/network/cap-request-partial.test.ts
tests/e2e/network/cap-request-repeat-noPopup.test.ts tests/e2e/network/err-scope-and-cap.test.ts`, plus any
spec `git grep` finds for a changed testid or string. Pass: green at retry 0, or one rerun of a known
flake recorded in lessons. Layers: lint, typecheck, unit, composition, network e2e (Chrome).

### Phase 3 (Arc 2): the window, per O1, O3 and O4

The template and row changes the owner picked, the simulation row's keyed line, their component tests,
screenshots for the PR.

Validation gate: Phase 2's gate, with `cap-window.test.ts` also under `NULO_E2E_BROWSER=firefox` when a
row moves or a switch is added. Pass: green; screenshots attached.

## Tests (the smallest set)

- **T1** `grant-join.test.ts`: one case per table row and normal-form rule (`accounts: []`, empty scopes,
  the inert classes record kept); fast-check properties J1–J4 over generated records, requests (two to
  four, every order) and calls, each type's checker the oracle, `admits` checked against it; the
  several-records case of J4 as an example; J5 at the ceiling and one byte under, non-ASCII names.
- **T2** `dispatcher.test.ts`: the fake writer joins; B2–B5 flipped to "held right survives"; S1–S5,
  S9–S12, S16; `:2036` kept (records split across windows are not covered); answers with two transaction
  entries and with a split simulation parsed by the SDK schema (I2); a declined window changes nothing
  (`:2216`, `:3891` kept); a membership-only request on a row over the ceiling still opens.
- **T3** `dapp-session/service.test.ts`: two decisions against one snapshot both add; S7, S13, S14, S18
  in both orders; `broad` from the snapshot; the writer's ceiling only on adding decisions; S15's marks left out;
  Settings refused on a stale fingerprint.
- **T4** `wallet-sdk/grant-additive.composition.test.ts`: the #2083 flow in process (real dispatcher,
  execution and session services, the window's real `buildCapabilityItems` and `buildGrant`, recording
  PXE): broad manifest, the claim's narrower request approved, the next bid registers and sends. Fails on
  the base commit. Follows `apps/extension/tests/COMPOSITION-TESTS.md`.
- **T5** `build-items.test.ts`, `index.test.ts`, `permission-rows.test.ts`: Details lists the union; two
  transaction records show one row with its keyed line; S6 per O3, with `accounts {canGet}` in the
  delta; S17 per O4; the selection carries no content; the largest playground bundle against the ceiling.

No new e2e scenario: every failure mode above shows in process.

## Delivery

Two arcs on one `gh stack`, then the close-out: Arc 1 `grant-additive-1` (Phases 1–2), Arc 2
`grant-additive-1-window` (Phase 3), close-out
`grant-additive-1-close-out`. `/code-review`: off. No parallel lanes: Arc 2 builds on Arc 1.

Known limits to file at close-out (closed `known-limit` issues): K1 the ceiling bounds one session, not
the sum over connected apps that every call reads (reopen: a profile with enough apps to slow calls, or
an index on origin); K2 an account shared in one window and a call scope approved in a concurrent one
combine (D14; reopen: permissions per account); K3 an older build reading a joined row admits S3's mix
(reopen: a supported downgrade path).

## Post-implementation

`implementations-plan/README.md` § Post-implementation standard at 7f5d8a937, with these values:
- Review loop per arc, at its boundary, then one fresh cross-arc pass: Codex
  `~/.claude/skills/codex/scripts/run-codex.sh <prompt> <worktree> high read-only gpt-6.1-sol` and Gemini
  `~/.claude/skills/gemini/scripts/run-agy.sh <prompt> <worktree> high open neon` on one prompt file
  (resume: `resume-codex.sh`, `resume-agy.sh "" <followup> <GEMINI_DIR> high`). The adversarial ask names
  J1–J5 and S1–S18, concurrency first.
- Approval boundary: a fix that adds stored state, a lifecycle or a public contract beyond O2 stops for
  the owner.
- Delivery: `gh stack submit --auto`; PR bodies quote page 218 item 4 and the O1–O4 answers, and carry
  `Closes #2083` on the PR that lands its last part (with reg-refusal-1's part A).
- Close-out and teardown as the standard says: `agent-worktree done grant-additive-1 --merged` once
  `git fetch -q origin dev && git cat-file -e FETCH_HEAD:implementations-plan/archive/grant-additive-1/plan.md`
  succeeds; a `/loop` session checks it on every firing, a `/goal` session arms one background wait.

## Decision ledger

| Id | Decision | Alternatives rejected, why |
|---|---|---|
| D1 | Join in the writer against the latest row | On the snapshot: drops a concurrent window's addition |
| D2 | One `admits` predicate per type, read by the join, coverage and T1's oracle | Hand-written coverage beside the join: the two drift (round 1, all legs); a normal form unique per admitted rights (revision 2): false across several records (round 2, both legs) |
| D3 | Call scopes: one record per approved window, per simulation branch; same-record admission in all three keyed rules | One merged record: admits mixes two concurrent windows never showed (Codex); kept by Opus and Gemini for sequential use, where it is sound, but neither answered the concurrent path. Both simulation branches in one record: spurious windows, no checker reads them together (round 2) |
| D4 | Accounts: flags and the signer list by containment; membership-only means the whole capability covered | Flag equality (today), flags only (revision 1) or covered flags (revision 2): a changed signer list is lost or Allow deadlocks (round 2, both legs) |
| D5 | Contracts split by flag | One record: a flag crosses to another window's addresses |
| D6 | One contracts entry over the request when two records are held; today's echo for one | Always per request (Opus, Gemini): changes every app's answer today for no right gained |
| D7 | Ceiling 64 KiB of the stored grants and marks; marks that pass it left out | Characters (revision 1): non-ASCII names cost 3x; type strings only (revision 2): the stored marks are ten times larger; refusing declines: a person's No would fail (round 2) |
| D8 | Consent: `broad` from the snapshot; a fingerprint of call scopes, accounts and consent; a decision adding calls or signers keeps On only when it showed the row On on an unmoved fingerprint; Settings sends it too | `broad` over the latest row (round 1); call scopes and consent only (revision 2): a concurrent account share or an undefined answer extends silent signing (round 2, both legs) |
| D9 | Additions from the delta; the popup answer only selects | Store what the popup sent (today): unvalidated content lasts until disconnect (Opus 9) |
| D10 | Whole-request preflight, only when the join would change grants | Preflight only rows the person cannot switch Off (Codex 6): less predictable; on every request: refuses a membership-only share on an old row (round 2) |
| D11 | Within a record only spelling, order and duplicates change | Dropping empty lists and false flags, grouping and subtracting scopes (revision 2): `accounts: []` became every account, an empty scope stopped narrowing `createAuthWit`, the SDK's answer lost a required flag (round 2) |
| D12 | The simulation row says when it reads keyed contracts, in this plan; O4 asks only its words | File it apart: pre-existing, but adding makes a keyed read grantable by a window that reads as held (Codex rounds 2, 3) |
| D13 | O3 offers the row back On or Off; today's silent extension is not offered | Silent extension: a right no window shows (Codex round 2) |
| D14 | A shared account and a call scope approved in two concurrent windows combine: the app's permissions apply to every account it holds, as today | Revalidate a call-scope decision against the accounts it was shown with (Codex round 3): a refusal protocol for a product the session model defines, the same under replacement; known limit K2 |

Disputed: D3 (two legs for one merged record, on the sequential case), settled on the demonstrated
concurrent path; D6 (Gemini twice for a uniform answer), kept: no right gained, every app's answer moves;
D14 (Codex), kept: both rights were shown and approved for the same app, and silent signing, the one
standing authority over them, is fingerprinted.

## Audit verdicts

Round 1, on revision 1 (one prompt file; Opus on the same asks):

| Leg | Verdict | Findings and disposition |
|---|---|---|
| Codex (gpt-6.1-sol, high) | reject | 1 merged record admits mixes from concurrent windows: accepted, D3. 2 S6 under concurrent windows: accepted, D8 and S7. 3 accounts list outside coverage, lower-casing wrong for items: accepted, D4. 4 J3/J4 overpromised (inert classes, empty utilities, `'*'` scopes, the characterization pin): accepted, normal form and Phase 1. 5 characters vs bytes; F5 wording: accepted, D7, recon F5. 6 preflight vs omissible rows: whole request kept, D10. |
| Gemini (neon, high) | reject | F1 consent upgraded to broad across windows: accepted, D8. F2 S6 behind the closed fold: accepted, O3. F3 J1 false across types: accepted, J1 restated. F4 normalisation gaps, `Map`, coverage through the join: accepted, D2. F5 bytes, writer check on adding decisions only, rejections uncapped: accepted, D7 (marks bounded since revision 3). F6 uniform contracts answer: rejected, D6; `existingGrants` cleanup: noted for Phase 2. Judged D3 acceptable for sequential windows. |
| Opus 5.5 (Plan) | conditional approve (C1–C6) | C1 `broad` from the snapshot: D8. C2 J1/J2 per type: done. C3 normal form written out: done. C4 membership-only joins nothing: D4. C5 coverage inside one record: D3. C6 bytes and rejection strings: D7. 9 additions from the delta: D9. 10 uniform contracts answer: rejected, D6. Recommended keeping one merged record: rejected, D3. |

Round 2, fresh passes on revision 2 (one new prompt file, adversarial on the boundary, the order and the
ceiling):

| Leg | Verdict | Findings and disposition |
|---|---|---|
| Codex (gpt-6.1-sol, high) | reject | 1 a concurrent account share plus a new call with the row On: accepted, D8 and S13. 2 concurrent declines pass the ceiling: accepted, D7 and S15; membership-only on an old row: D10. 3 pairwise dropping is no semantic normal form (simulation branches; R1, R2, R3): accepted, J3/J4 restated, D2, D3. 4 `accounts: []` dropped: accepted, D11, S16. 5 membership-only by flags: accepted, D4. 6 keyed simulation scopes shown nowhere: accepted, D12, O4. O3-B breaks the boundary: accepted, D13. |
| Gemini (neon, high) | approve with fixes | 1 an undefined consent answer, and Settings, extend silent signing: accepted, D8, S14. 2 the O3 row hidden by `accounts {canGet}`: accepted, the guard reads rows built. 3 declines, stored-mark size, membership-only lockout: accepted, D7, D10. 4 membership-only by flags deadlocks Allow: accepted, D4. 5 empty lists, the classes flag, empty scopes: accepted, D11. 6 simulation coupling, pattern sort, dedupe before dropping, R1/R2/R3: accepted, D3, the tie-break, J4. 7 `executeUtility` scopes: named. 8 display fold hides the keyed line and overstates contracts: accepted, file map. 9 -32005: README line; simpler normal form: D11; uniform contracts answer: rejected, D6. |

Round 3, both legs resumed on revision 3:

| Leg | Verdict | Findings and disposition |
|---|---|---|
| Codex | reject | Round 2's 1–5 closed; 6 open under O4-B: accepted, O4 now asks only the words (D12). New 1 an explicit Off ignored on a decision adding nothing: accepted, the consent rule. New 2 a shared account and a simulation scope from concurrent windows combine: rejected, D14, K2. Tie-break, `admits`, left-out marks and the branch split checked sound. |
| Gemini | approve with fixes | Round 2's 1–6 closed. A an On answer on a decision adding nothing skips the fingerprint: accepted, the consent rule. B a signer list from a `canGet`-only record bleeds into signing: accepted, the accounts row, S16. C a bare simulation record: accepted. D `admits` cost at the ceiling: accepted, indexed and timed. E O3-B's starting state and a stale seed: fixed. |

Round 4, both legs resumed on revision 3 with the round 3 fixes: Codex `approve` (every round 3 finding
closed; D14 closed as a known limit, its reason holds; `admits` timing left to T1); Gemini `approve`
(every finding closed, D14's reason checked against the session model, no new path).

Round 5, both legs resumed on § Stored shape only (written after round 4), the owner's page 221 item 5:

| Leg | Verdict | Findings and disposition |
|---|---|---|
| Codex | approve with fixes | Mechanism right (`names: []` valid; the golden is what makes the stamp); "structured" wrong: fixed, json-encoded; "no rule fires" overstated: R1 only; "valid joined state" wrong for a combined simulation: valid input, normalised on write; an older build admits S3's mix: K3. All inside the section. |
| Gemini | approve with fixes | Same mechanism and wording fixes; the golden `sealed: true` with multi-record content: done; the fingerprint and `admits` over the in-memory normal form so a normalising write moves no fingerprint: done; backup claim checked true; downgrade fails open on S3: K3. All inside the section. |

## Audit verdicts (build)

| Pass | Codex (gpt-6.1-sol, high) | Gemini (neon, high) |
|---|---|---|
| Arc 1, three rounds | approve with fixes, then approve twice | reject, then approve with fixes twice (one resume ran out of tokens; a fresh pass answered) |
| Arc 2, two rounds | approve with fixes (the note on held grants that draw no row; the keyed line in Settings, moved to #2100), then approve | approve with fixes (Details fed subsumed held functions; the note; a fixture above the modulus), then approve |
| Cross-arc, fresh | approve; on verifying the fixes, one more path of the account gate (the held account not listed), fixed and approved | approve with fixes: the account gate blocked a covered accounts entry beside a new right; the preflight counted the marks Allow clears; both fixed and approved |

Each fix carries a test that fails without it; `lessons/phase-1.md` to `phase-3.md` record them.

## Seeds

```
/goal All phases of implementations-plan/grant-additive-1/plan.md marked ✓, each backed by its validation gate reported passing in the transcript; LESSONS_FILE=implementations-plan/grant-additive-1/lessons/phase-N.md printed per phase; code_review is off and /code-review was NOT run; the Codex and Gemini fix loop converged per arc and in the fresh cross-arc pass; the stack (Arc 1, Arc 2, close-out) exists on GitHub, opened only after the loops, with the archive-move commit shown by git show --stat; bun run test and bun run lint exit 0.
```

```
/loop 15m Drive implementations-plan/grant-additive-1 forward per its plan.md and the README's Post-implementation standard at 7f5d8a937: reality check (plan, lessons, git status, PRs); next pending phase; fast gates after each edit; phase gate before ✓; the arc's Codex and Gemini loop before the next arc; delivery only after the loops; close-out; teardown once the archived plan is on dev. Decide with Codex, never cross the plan's approval boundary.
```

Recommended: `/goal` (completion is visible in the transcript).
