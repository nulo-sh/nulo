---
plan: extra-scopes-1
tier: light
status: planning — stopped for the owner's decision on the additionalScopes rule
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

# extra-scopes-1: a send may name a contract its own app registered with a key

#2055: a dApp registers undeployed contracts with `registerContract(instance, artifact, secretKey)`, then sends with their addresses in `additionalScopes` so the PXE can read and spend their notes. Nulo answers 4100 SCOPE_VIOLATION; without the addresses, -32603. Aztec's own wallets pass the list through unchecked. This run reproduces and plans; the rule is the owner's call ([OWNER-ASKS.md](OWNER-ASKS.md)).

**UI impact:** option A, none. Option B adds a line to the capabilities window (owner sign-off needed). Option C, none.

## Outcome & Quality Bar

- **For whom:** a dApp that keeps funds in contracts with keys of their own (the aztec-standards `Escrow` pattern), and the person who sends through it.
- **Excellent:** (1) a send naming a contract the same app registered with its key reaches the approval window, is estimated and proves; (2) a send naming the person's unapproved account, or a key another app registered, is refused with 4100 before any window or PXE work. The tests below prove both.
- **Good enough:** no new screen. A contract whose keys the PXE lost (a restore on another device, a network reset) is refused until the app registers it again.

## Reproduction

The red test is `apps/extension/src/wallet/services/wallet-sdk/additional-scopes.real.test.ts`. It runs the real dispatcher, the real `ExecutionService` (keyed `registerContract`, real key derivation) and the real `DappSessionService`. Node environment, as in `register-contract-account.real.test.ts`; not a composition test, since key derivation is bb (COMPOSITION-TESTS D6). At base, 1 of 4 is red:

| Case | At base |
|---|---|
| a session account in `additionalScopes` reaches the approval window (success control) | green |
| a contract the app registered with its own key reaches the approval window | **red**: 4100 from `scope-enforcement.ts:80` |
| another account of the person is refused, nothing reaches the window | green |
| a contract another app registered with its key is refused, nothing reaches the window | green |

**The -32603 path (no fix here).** Without the escrow in scope, the PXE cannot read or nullify the escrow's notes. The failure surfaces at the first simulation, the execute window's fee estimate (`execution/service.ts:829` → `dapp-send-estimation.ts:206` → `discovery-aware-estimator.ts:118`). It fails either as a Noir assertion (`ContractAssertionError`, `aztec-runtime/src/pxe/service.ts:82-90`) or as the PXE's "Key validation request denied" (`pxe/dest/.../utility_execution_oracle.js:134-143`). The window shows the app's assertion or a "Couldn't estimate fee" toast. If the request then ends through execution, `describeApprovalFailure` flattens it to a string (`dapp-interaction/service.ts:512-523`). The ingress then answers the constant `UNCLASSIFIED_ERROR_ENVELOPE` (`wallet-sdk/error-envelope.ts:226-237`). Which hop the reporter hit is unverified: their trace ids are not available. No standard wallet-sdk code exists for a failed simulation. A typed `CONTRACT_ASSERTION` envelope with a constant message would be a new dApp-facing contract, so it is out of this lane (report only).

## Claims checked

- 4100 cause: holds. `validateAccountScopes` admits only session accounts (`packages/wallet-bridge/src/scope-enforcement.ts:28-35,80`). The red test proves it.
- "The grant lacks the requested additionalScopes": holds. `patternOf` copies only `contract` and `function` (`capability-negotiation.ts:159-164`); `ScopePattern` has no such field (`capabilities.ts:11`).
- "The CLI wallet works": consistent with the code. `BaseWallet.scopesFrom` passes `additionalScopes` to the PXE unchecked (`wallet-sdk/dest/base-wallet/base_wallet.js:43-60,290,377`).
- "Order of register, request and send": order is not the cause. Every non-session address is refused at any order.

## Options

| | A. Own keys (recommended) | B. Own keys, and the person approves each | C. Any non-person key the wallet holds |
|---|---|---|---|
| Rule for every account-scope field (`additionalScopes` of sendTx/simulateTx/profileTx, `scopes` of executeUtility and getPrivateEvents) | a session account, or an address this app registered with its key on this profile and chain | as A, and the address is in a granted pattern's `additionalScopes` that covers every call of the send (`'*'` = any of A's set) | a session account, or any address the PXE holds keys for that is not one of the person's accounts |
| Grant echo | the request's value, unchanged: a list, or `'*'` (documented as A's set) | the approved list, or `'*'` approved as A's set | as A |
| Stores | per profile, chain and app: the addresses it registered with a key (≤ 32, in the sealed registration-counts row; additive stamp) | A's record, and `additionalScopes` on stored grant patterns (additive stamp) | nothing |
| Window | nothing new | the capabilities window lists the addresses, or "contracts this app registers with their own keys" for `'*'` | nothing new |
| Boundary | holds: the app reaches only state whose key it supplied | holds, as A; the approval protects nothing of the person's (the app holds the key) | **crossed**: app X names app Y's escrow and reads or spends it through the person's send |
| Tests | the four cases above go green | A's tests, plus an own address outside the granted list is refused | case 4 stays red, a proven crossing |

**Baseline, not an option:** keep refusing. The pattern stays impossible on Nulo; issue closed as a known limit.

**Recommendation: A.** The rule follows the key: an app may name an address only when it gave the wallet that address's secret. With the key it could already read and spend that state in its own PXE, so the wallet grants nothing new. The person's other accounts and other apps' keys stay out. C has no record and so cannot tell whose key a PXE account is. B adds a screen and a prompt per new escrow (or a `'*'` that says nothing a person can judge) and no protection over A. A also unblocks `DeployAccountMethod`, which adds the new account's address to `additionalScopes` (`aztec.js/dest/wallet/deploy_account_method.js:107-116`). Today a dApp account deploy through Nulo gets the same 4100.

## Architecture & Implementation (option A; after the owner's word)

The bridge holds the rule; the extension holds the record. A admitted scope breaks four places downstream that today assume every scope is a wallet account. Each moves to the rule upstream Aztec uses (`EmbeddedWallet.buildAccountOverrides` filters to its own accounts).

- **Record.** `RegistrationAllowance.admit` gains the keyed address and writes it into the app's list, in the same locked write that spends the count. `ChainCountsSchema` gains an optional `keyed: Record<origin, address[]>`. `keyedOf(profileId, chainId, origin)` reads it, and `clearChain` and `purgeProfile` already drop it. `admitDappRegistration` passes `account.address` from the keyed branch (`registration-executor.ts:216-220`). Recording at admission is safe: a recorded address whose PXE write failed reaches the PXE scope guard (`aztec-runtime/src/pxe/scope-guard.ts`), which refuses it.
- **Bridge.** `IDappSessionWriter` gains `keyedRegistrationsOf(origin, profileId, chainId)`. `enforceScopeFor` reads it once per dispatch, only when an account-scope field names a non-session entry. `validateAccountScopes` then admits session accounts plus that set, compared as field addresses (`sameFieldAddress`). `patternOf` keeps `additionalScopes` (a field-address list or `'*'`), so the grant echoes it.
- **Downstream:** (1) `tx-request-builder.ts:302-313` `registerScopeContracts` resolves only scopes with an account row. (2) The stub lists of classic discovery (`authwit-discoverer.ts:126-135`) and NO_FROM discovery (`dapp-send-estimation.ts:390-394`) keep only wallet accounts; stubbing the escrow would swap its class for the account stub. (3) The scope registrar (`pxe/scope-registrar.ts`) refuses a scope with no account row with `ContractNotRegisteredError` (-32602, "Register it and retry"), not the plain "unknown account address". (4) `sendScopes`' comment states the new invariant.
- **Alternative not taken:** a separate sealed key family for the record. Same lifecycle as the counts, so one row and one lock.

## Security & Adversarial Considerations

- **Attacker:** a connected app with a transaction grant. It can register keyed contracts (with a contracts grant listing the address) and name any address in a scope field.
- **Boundary (A):** it reaches the person's accounts only through the session's approved list, and keyed state only where it supplied the key. The key check (`registration-executor.ts:206-214`) binds the key to the instance's address and public keys. So an app cannot record an address whose secret it does not hold.
- **`'*'`:** in aztec.js, "all known addresses". In Nulo, under every option, it never means the PXE's registered accounts (the person's every account and every app's keys). Under A it is echoed but admits only A's set.
- **Privacy:** the record says which escrows an app holds (bids). It is sealed, never in a backup, never logged; `additionalScopes` is already in `REDACTED_KEYS`.
- **Origin as identity:** a later holder of the same origin inherits the record. The same holds for every grant today. Exploitability needs a domain takeover plus the person's new connection.

## Assumptions

- **Facts.** (F1) The PXE is one per profile and chain, so a keyed registration's keys serve every app's sends (`aztec-runtime/src/pxe/scope-guard.ts:11-15`). (F2) A registration spends one of the app's 32 per chain, a repeat included (`dapp-session/registration-allowance.ts:7,55-69`); no address is stored. (F3) aztec.js 6.0.0 defines `additionalScopes?: AztecAddress[] | '*'`: undefined = none, `'*'` = all known addresses (`aztec.js/dest/wallet/capabilities.d.ts:31-38`). (F4) The window shows no additional scope today (no use under `apps/extension/src/popup`). (F5) Nulo ignores `sendMessagesAs` (no reference in `packages/wallet-bridge/src` or `apps/extension/src`). (F6) `@aztec-foundation/aztec-standards` 6.0.0 ships `Escrow`: `withdraw` asserts `msg_sender` equals the instance salt and spends the escrow's own notes.
- **Inferences.** (I1) The reporter's escrow is that `Escrow` pattern, with the auction as the salt. (I2) An e2e can prove the path: the playground registers an `Escrow` (salt = the account, keys from a secret), funds it privately, and the account calls `withdraw` with the escrow in scope.
- **Asks** (in OWNER-ASKS.md). (Q1) The rule: A, B, C or keep refusing. (Q2) Does a repeat registration of an address the app already registered still spend one of its 32? A per-bid app that re-registers on every page load runs out. (Q3) Does the record end when the person disconnects the app? The app would register again.

## Phases (after the owner's answer; option A)

1. **Record and rule.** Apply the bridge and record changes, the storage stamp with a `full` golden, and tests: the red file goes green; `scope-enforcement.test.ts` gets one case per refused class; `registration-allowance.test.ts` covers the record and its clear. **Gate:** `bun run lint && bun run typecheck:all && bun run test:all`, then `bun run baseline:storage -- --additive "<why>"` green.
2. **Downstream.** Apply the four downstream changes, with a unit test each: the stub list without the escrow; the build skips the escrow; the registrar's typed refusal. **Gate:** as phase 1.
3. **E2E.** One network scenario (I2): an escrow named in `additionalScopes` is estimated, proven and spent. A cheaper layer cannot prove the PXE's use of the keys (COMPOSITION-TESTS D2). Estimate 90 s. **Gate:** `NODE_OPTIONS=--dns-result-order=ipv4first bun run e2e:agent tests/e2e/network/<file>.test.ts`, plus the Firefox twin if a fixture changes.

## Decision ledger

| # | Decision | Rejected | Why |
|---|---|---|---|
| D1 | Recommend A | B, C, keep refusing | see Recommendation |
| D2 | Red test on the real graph, node env | a bridge unit test with a fake record | a fake record encodes the design under test; the real path holds for any option |

## Audit verdicts

Pending: Codex and Gemini, one pass each over this plan and the red test.

## Post-implementation

Steps 1–4 of [`implementations-plan/README.md` § Post-implementation standard](../README.md#post-implementation-standard) at `d43142b30`, bounded-work form: one Codex pass (`gpt-6.1-sol`, `high`) and one Gemini run over the plan and the diff, each resumed once. One arc, `gh pr create` against `dev`, title ≤ 92 characters, `Closes #2055`. Owner approval boundary: anything beyond the chosen option's record, rule and downstream edits.

## Seeds

- `/goal` Implement option <owner's pick> of implementations-plan/extra-scopes-1/plan.md, phases 1–3, each gate green.
- `/loop` Babysit the extra-scopes-1 PR: `gh pr checks <n>`; one rerun for a known flake; report when green.
