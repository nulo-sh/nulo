---
plan: extra-scopes-1
tier: light
status: delivered (one PR against dev, merge pending; the owner chose B, Q2 to Q4 and the window line's wording B on 2026-12-11)
issues: "#2055"
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
budget: recon by the lead and one Sonnet trace; one Codex pass (gpt-6.1-sol high, read-only) and one Gemini run (neon) on one prompt file, each resumed once to verify a material fix
base: origin/dev at d43142b30
trunk: dev
post_implementation_hardening: not scheduled
---

## Outcome

- **Date:** 2026-12-11.
- **Status:** delivered as the single PR against `dev`, with this close-out as its final commits; it closes #2055 and merges on the orchestrator's word.
- **Shipped:** option B (D7) with the answers to Q2 to Q4 (D8). A send, a simulation or a utility call may name a contract in its scope field when the same app registered it with its key on this profile and network and the grant lists it, or `'*'`, on every call's pattern (D6). The app's keyed list lives in the sealed registration-counts row, additive stamp 7, read only from a sealed row (D10); a repeat registration of a listed address is free. Patterns keep `additionalScopes` through projection, coverage and the stored grant, and an empty list reads as none (D9). Builder, discovery stubs and scope registrar treat a keyed scope as a contract, never an account (D4). The capabilities window's transaction row reads wording B under such a pattern (D11).
- **Review:** as § Audit verdicts records: Codex r1 and r2 on the plan, Gemini unavailable there; Codex and Gemini on the build, each resumed once to approve. The wording change got no review round: a copy change the owner chose.
- **Gates:** at the build, `lint`, `typecheck:all` and `test:all` green, and `keyed-scope.test.ts` with the prover on, Chrome 51.8 s and Firefox 105.6 s; CI's five required checks green on the build head. On wording B: `lint`, `typecheck:all`, the two capabilities test files (77 tests) and `keyed-scope.test.ts` on Chrome (48.4 s) green; `test:ci-gating` on the close-out.
- **Deviations:** the build shipped the plan's wording A until the owner chose B the same day.
- **Dispositions:** D1-D11 as the ledger records. Options A, C and keep refusing rejected (D7). No typed envelope for the -32603 a send gets when it leaves the escrow out (D5). No line on a simulation permission (D11).
- **Known limits:** #2061 (an app that spent its 32 registrations on a network before this change has no list), closed as not planned.
- **Open items:** none.
- **Lessons:** none promoted; `lessons.md` stands at 8,148 of 8,192 bytes, its Aztec section already holds the field-element fixture gotcha, and the rest is specific to this change.
- **Seeds retired:** the `/goal` and `/loop` seeds below; never run them.

# extra-scopes-1: a send may name a contract its own app registered with a key

#2055: a dApp registers undeployed contracts with `registerContract(instance, artifact, secretKey)`, then sends with their addresses in `additionalScopes` so the PXE can read and spend their notes. Nulo answers 4100 SCOPE_VIOLATION; without the addresses, -32603. Aztec's own wallets pass the list through unchecked. The owner picked B on 2026-12-11 and accepted the three recommendations of Q2 to Q4 ([OWNER-ASKS.md](OWNER-ASKS.md)); the same day the owner signed off wording B of the window line (Q5).

**UI impact:** one line under a pattern that carries `additionalScopes` in the capabilities window: "Can also use funds held in contracts this app added with their own keys." The owner signed it off on 2026-12-11 (OWNER-ASKS.md § Q5, D11).

## Outcome & Quality Bar

- **For whom:** a dApp that keeps funds in contracts with keys of their own (the aztec-standards `Escrow` pattern), and the person who sends through it.
- **Excellent:** (1) a send naming a contract the same app registered with its key reaches the approval window, is estimated and proves; (2) a send naming the person's unapproved account, a key another app registered, or an address the app never registered with a key, is refused with 4100 before any window or PXE work, even when the app's grant lists it. The red test proves the admission and refusal at the dispatcher and the scopes it forwards; estimation and proving are the e2e's (phase 3).
- **Good enough:** a contract whose keys the PXE lost (a restore on another device, a network reset) is refused until the app registers it again.

## Reproduction

The red test is `apps/extension/src/wallet/services/wallet-sdk/additional-scopes.real.test.ts`. It runs the real dispatcher, the real `ExecutionService` (keyed `registerContract`, real key derivation) and the real `DappSessionService`. Node environment, as in `register-contract-account.real.test.ts`; not a composition test, since key derivation is bb (COMPOSITION-TESTS D6). Each refused address is also listed in the app's granted pattern, so a rule that reads only the grant fails the controls. At base, 1 of 5 is red:

| Case | At base |
|---|---|
| a session account reaches the approval window with its scopes (success control) | green |
| a contract the app registered with its own key reaches the window with its scopes | **red**: 4100 from `scope-enforcement.ts:80` |
| refused, nothing reaches the window: another account of the person | green |
| refused: a contract another app registered with its key | green |
| refused: a contract the app may register but never registered with a key | green |

**The -32603 path (no fix here).** Without the escrow in scope, the PXE cannot read or nullify the escrow's notes. The first simulation is the execute window's fee estimate (`execution/service.ts:829` → `dapp-send-estimation.ts:205`, which routes through discovery only without an embedded fee payment). It fails as a Noir assertion (`ContractAssertionError`, `aztec-runtime/src/pxe/service.ts:82-90`) or as the PXE's "Key validation request denied" (`pxe/dest/.../utility_execution_oracle.js:135-143`). A failed send then loses its type in `classifyOperationCatch` (`execution/rpc-cancel.ts:86-100`, no `ContractAssertionError` in its code channel). It settles as `failed` (`dapp-interaction/service.ts:472`), `unwrapOperationResult` throws a plain `Error` (`wallet-bridge/src/dispatcher.ts:181`), and the ingress answers `UNCLASSIFIED_ERROR_ENVELOPE` (`wallet-sdk/error-envelope.ts:226,237`). `describeApprovalFailure` (`dapp-interaction/service.ts:512-523`) covers only throws outside the execution. The reporter's exact hop is unverified (their trace ids are not available). No standard wallet-sdk code fits a failed simulation: 4100 means a refused permission, -32602 an unregistered contract. A typed assertion envelope would be a new dApp-facing contract, out of this lane.

## Claims checked

- 4100 cause: holds. `validateAccountScopes` admits only session accounts (`packages/wallet-bridge/src/scope-enforcement.ts:28-35,80`).
- "The grant lacks the requested additionalScopes": holds. `patternOf` copies only `contract` and `function` (`capability-negotiation.ts:159-164`); coverage ignores the field (`:60-70`), and a covered request answers the stored grant (`dispatcher.ts:741-745`, `:924`).
- "The CLI wallet works": consistent with the code. `BaseWallet.scopesFrom` passes `additionalScopes` to the PXE unchecked (`wallet-sdk/dest/base-wallet/base_wallet.js:43-60,290,377`).
- "Order of register, request and send": not the cause. Every non-session address is refused at any order.

## Options

Every option keeps session accounts admitted in any scope field, as today, and leaves `getPrivateEvents`' scopes at session accounts only (its capability has no function pattern).

| | A. Own keys | B. Own keys, as the grant lists them (recommended) | C. Any non-person key the wallet holds |
|---|---|---|---|
| A non-session entry of `additionalScopes` (sendTx, simulateTx) or of executeUtility's `scopes` is admitted when | this app registered that address with its key on this profile and chain | as A, and in one grant covering every call, each call's matching pattern lists it or `'*'` (the PXE gets one scope set for the whole send, `tx-request-builder.ts:255`) | the PXE holds its keys and it is not one of the person's accounts |
| Grant | cannot be honest: aztec.js reads no field as "none", a list as "only these", `'*'` as "all known"; A admits by key, whatever the grant says | the approved list or `'*'`, echoed and enforced; `'*'` admits only A's set; no field admits no non-session scope; an outer `scope: '*'` grants none | as A |
| Stores | per profile, chain and app: the addresses it registered with a key (≤ 32, in the sealed registration-counts row; additive mark) | A's record, plus the field on stored grant patterns (`capabilityGrants` is kept as stored, `dapp-session/spec.ts:116`: a golden carrying it) | nothing |
| Window | nothing new | one line under a pattern with the field (wording: Q1) | nothing new |
| Boundary | held: only keys the app supplied | held, as A, and per pattern | **crossed**: app X names app Y's escrow and the shared PXE uses Y's keys in X's call (`aztec-runtime/src/pxe/scope-guard.ts:11-15` checks registration, not the app) |
| Tests | the five cases above | the five, plus a key the app registered but its grant does not list is refused | case 4 stays red: a proven crossing |

**Baseline, not an option:** keep refusing. The pattern stays impossible on Nulo; #2055 closes as a known limit.

**Recommendation: B.** aztec.js puts this permission on the capability pattern, per function. Under B the request, the window, the stored grant, coverage and the send check read one value, and the record keeps the key boundary under it. One deliberate exception to aztec.js, kept from today: session accounts pass without being listed (the standard says "beyond the sender's"). Under A the grant misstates what the wallet admits, under any echo. C cannot tell whose key a PXE account is. B costs over A one field through projection and coverage, one check in the send's scope path and a window line. An app with one escrow per bid asks `'*'` once.

## Architecture & Implementation (option B; after the owner's word)

- **Record.** `RegistrationAllowance.admit` takes the keyed address and adds it to the app's list in the same locked write that spends the count; `ChainCountsSchema` gains an optional `keyed: Record<origin, address[]>`; `keyedOf(profileId, chainId, origin)` reads it. Recording before the PXE write records a verified key (`registration-executor.ts:206-214`), not a completed registration; a missing key fails the PXE scope guard. Lifecycle: `purgeForChain` on a network reset (`network-reset/service.ts:547`) and the profile purge clear it. A deleted network keeps it, as it keeps sessions and counts (`dapp-session/service.ts:563-566`).
- **Bridge.** `patternOf` keeps `additionalScopes` (field addresses or `'*'`); `scopeCovers` covers a requested pattern's field only from a held pattern whose field is `'*'` or a superset; an outer `scope: '*'` (`capability-negotiation.ts:61`) covers the call targets but never a requested field, for transactions and both simulation holders alike. `IDappSessionWriter` gains `keyedRegistrationsOf(origin, profileId, chainId)`, read once per dispatch, only when a scope field names a non-session entry. `enforceScopeWithSession` checks such an entry against that set and the grant, compared as field addresses (`sameFieldAddress`): one grant must cover every call with a pattern that lists the entry or `'*'`.
- **Downstream:** each place that assumes every scope is a wallet account changes (upstream `EmbeddedWallet.buildAccountOverrides` filters the same way).
  1. `tx-request-builder.ts:302-313` resolves only scopes with an account row. A lookup tells "no row" from a storage or derivation failure.
  2. The stub lists of classic and NO_FROM discovery (`authwit-discoverer.ts:126-135`, `dapp-send-estimation.ts:390-394`) keep only wallet accounts.
  3. The scope registrar (`pxe/scope-registrar.ts`) gets the whole scope list (`aztec-runtime/src/pxe/client.ts:272`). It skips scopes the PXE already holds and registers missing wallet accounts. A missing non-wallet scope is refused with `ContractNotRegisteredError` (-32602, "Register it and retry").
  4. The comments that state the old invariant change: `sendScopes` (`tx-request-builder.ts:125-127`) and `AuthwitSend.scopes` (`decode-authwit-effects.ts:38-39`).
- **Unchanged, checked:** the view simulation and the folded estimate stub only the sender (`view-executor.ts:391`, `fee/fee-strategy.ts:215`). `readsAnotherAccount` routes such a send to classic discovery (`discovery-aware-estimator.ts:171-176`). The send lines key on the address (`dapp-send-executor.ts:373-381`).

## Security & Adversarial Considerations

- **Attacker:** a connected app with a transaction or simulation grant. It can register keyed contracts its contracts grant lists, ask for any pattern, and name any address in a scope field.
- **Boundary:** the person's accounts are reachable only through the session's approved list. Keyed state is reachable only where the app supplied the key. The key check binds the key to the instance's address and public keys, so an app cannot record an address whose secret it does not hold.
- **What the key gives:** the app can read the escrow's state and derive its nullifiers. Spending still needs the escrow's own check (`withdraw` asserts `msg_sender` is the instance salt). The wallet adds the person's call, which the person approves per send.
- **`'*'`:** never "every account the PXE holds" (the person's every account and every app's keys). At send time aztec.js sends a list only (`aztec.js/dest/wallet/wallet.js:64`).
- **Privacy:** the record says which escrows an app holds (bids). It is sealed, never in a backup, never logged; `additionalScopes` is already in `REDACTED_KEYS`.
- **Origin as identity:** a later holder of the same origin inherits the record, as it inherits every grant today.

## Assumptions

- **Facts.** (F1) The PXE is one per profile and chain, so a keyed registration's keys serve every app's calls (`scope-guard.ts:11-15`). (F2) A keyed contract registration and a sender registration each spend one of the app's 32 per chain (and the chain's 128), a repeat included; an unkeyed contract registration spends none (`registration-allowance.ts:7-14,55-69`; `registration-executor.ts:168,218`). No address is stored. (F3) aztec.js 6.0.0's capability pattern has `additionalScopes?: AztecAddress[] | '*'` (`aztec.js/dest/wallet/capabilities.d.ts:31-38`). (F4) No window shows an additional scope today (no use under `apps/extension/src/popup`). (F5) Nulo ignores `sendMessagesAs` and tags with the first scope (`aztec-runtime/src/pxe/service.ts:500,585`). (F6) `@aztec-foundation/aztec-standards` 6.0.0 ships `Escrow`, whose `withdraw` asserts `msg_sender` equals the instance salt and spends the escrow's own notes.
- **Inferences.** (I1) The reporter's escrow is that `Escrow`, with the auction as the salt. (I2) An e2e can prove the path: the playground registers an `Escrow` (salt = the account, keys from a secret), funds it privately, and the account calls `withdraw` with the escrow in scope. (I3) `DeployAccountMethod` puts the new account's address in `additionalScopes` (`aztec.js/dest/wallet/deploy_account_method.js:107-116`). The option removes that refusal for an app that registered the account with its key. Full deploy support through Nulo is unverified (F5).
- **Asks** (OWNER-ASKS.md). (Q1) The rule: B (D7). (Q2) A repeat registration of an address in the app's list is free; (Q3) a disconnect keeps the list; (Q4) an app that spent its 32 before this change is a known limit (all D8). (Q5) The window line's wording: B (D11).

## Phases (after the owner's answer; option B)

1. **Record and rule.** Record, bridge rule, projection, coverage and the storage mark with goldens. Tests: the red file goes green; `scope-enforcement.test.ts` gets one case per refused class, the grant-not-listed case and a two-call send where only one call's pattern lists the entry; coverage tests get the field and a held outer `'*'` that must re-ask; `registration-allowance.test.ts` covers the record and its clear. **Gate:** `bun run lint && bun run typecheck:all && bun run test:all`; `bun run baseline:storage -- --additive "<why>"` green.
2. **Downstream and window.** The downstream changes, each with a unit test: the stub lists without the escrow; the build skips it; a mixed `[account, escrow]` scope list through the registrar. The window line on the owner's wording, with a component test on a wire-shaped grant and a screenshot. **Gate:** as phase 1, plus `bun run --cwd apps/extension build-storybook` if an import moves.
3. **E2E.** One network scenario (I2): an escrow named in `additionalScopes` is estimated, proven and spent. A cheaper layer cannot prove the PXE's use of the keys (COMPOSITION-TESTS D2). Estimate 90 s. **Gate:** `NODE_OPTIONS=--dns-result-order=ipv4first bun run e2e:agent tests/e2e/network/<file>.test.ts`; Firefox twin if a fixture changes.

## Decision ledger

| # | Decision | Rejected | Why |
|---|---|---|---|
| D1 | Recommend B | A (the lead's first draft), C, keep refusing | Codex r1: under A the grant misstates the rule whatever it echoes; B makes request, grant, coverage and enforcement one value at a bounded cost. C crosses the boundary. |
| D2 | Red test on the real graph, node env | a bridge unit test with a fake record | a fake record encodes the design under test |
| D3 | Each refused address is listed in the grant; an unregistered listed address is a control | controls with unlisted addresses | Codex r1: a grant-only rule would pass the weaker controls |
| D4 | Registrar skips held scopes, registers wallet accounts, refuses a missing non-wallet scope | refuse any scope with no account row | Codex r1: a mixed `[account, escrow]` list would be refused while valid (`client.ts:272`) |
| D5 | No -32603 change here | a typed assertion envelope | a new dApp-facing contract; the cause is the missing scope |
| D6 | Every call's pattern must list a non-session entry; an outer `'*'` never covers a requested field | one matching call admits it; outer `'*'` covers all | Codex r2: one scope set serves every call, so one listing call would hand the entry to an unlisted one; an outer `'*'` would mark the request covered and strand it |
| D7 | Option B | A, C, keep refusing | The owner, 2026-12-11, Q1: "B: own keys, listed (Recommended)" |
| D8 | A repeat keyed registration of an address already in the app's list spends none of its 32; the list survives a disconnect; an app that spent its 32 before this change stays stuck until a network reset (known limit #2061) | spend on repeat; end the list on disconnect; a fresh allowance | The owner, 2026-12-11, Q2 to Q4 as one question: "Yes, all three (Recommended)" |
| D9 | An empty `additionalScopes` reads as no field in coverage, enforcement and the window: a held outer `'*'` covers it | re-ask for `[]` | Build review (Codex P3, declined): it asks for no address and admits none, so a re-ask would show an identical window and narrow the held `'*'` for nothing; D6 is about a field that names addresses |
| D10 | An app's keyed list is read only from a sealed row; a plaintext row's list is never read nor sealed | trust the dual read | Build review (Codex P1): the list postdates the root's seal, so a plaintext one was planted by an offline storage writer (SECURITY.md T3), and it is authority, unlike the counts |
| D11 | The window line reads "Can also use funds held in contracts this app added with their own keys."; no line on a simulation permission | wording A (the plan's), wording C | The owner, 2026-12-11, Q5, shown rendered captures of the three wordings in both themes: "B (Recommended)". B uses the verb the window's contracts row already uses; C says more than the wallet allows |

## Audit verdicts

- **Codex r1** (gpt-6.1-sol, high): approve with changes; recommends B. Accepted, verified in the tree: A's grant cannot be honest (D1); coverage and the stored-grant answer drop the field (Claims); the registrar's mixed-scope refusal (D4); weak controls and unchecked forwarded scopes (D3, test updated); the -32603 trace (corrected); deletion keeps counts (Record); "the app could already spend it" too strong (Security); F2/F3 precision; `decode-authwit-effects.ts` comment; I3 narrowed. Q4 added from its asks.
- **Codex r2** (resume, verification): approve with changes. Accepted and applied, no further round: per-call listing (D6), outer `'*'` coverage (D6), the session-account exception stated, the red test's reach stated. Every round-1 fix verified correct.
- **Gemini** (neon): `GEMINI: unavailable (limit …)`; out of this loop (lessons/phase-0.md).
- **Build review, Codex** (gpt-6.1-sol, high, read-only, over the diff): request changes. Accepted: a planted plaintext keyed list (D10); four comments. Declined: an empty list under an outer `'*'` (D9). Resumed: approve.
- **Build review, Gemini** (neon, high): approve with changes. Accepted: a fence check after the scope's account-row read; the registrar refuses before it registers; one comment. Declined: a non-string call name (the wire schema refuses it first). Resumed: approve.

## Post-implementation

Steps 1–4 of [`implementations-plan/README.md` § Post-implementation standard](../../README.md#post-implementation-standard) at `d43142b30`, bounded-work form: one Codex pass (`gpt-6.1-sol`, `high`) and one Gemini run over the plan and the diff, each resumed once. One arc, `gh pr create` against `dev`, title ≤ 92 characters, `Closes #2055`. Owner approval boundary: anything beyond the chosen option's record, rule, downstream edits and the signed-off window line.

## Seeds

- `/goal` Implement option <owner's pick> of implementations-plan/extra-scopes-1/plan.md, phases 1–3, each gate green.
- `/loop` Babysit the extra-scopes-1 PR: `gh pr checks <n>`; one rerun for a known flake; report when green.
