---
plan: artifact-lines-1
tier: deep
status: awaiting owner approval
base: dev @ d43142b30
trunk: dev
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
post_implementation_standard: implementations-plan/README.md § Post-implementation standard, at d43142b30
---

# Carry contract artifacts across Aztec version lines

## Summary

The wallet takes every contract artifact from npm packages pinned to the Aztec line, so a line bump
replaces all of them. That is right for code that must agree with the network (the PXE, the protocol
and standard contracts) and wrong for bytecode that an existing address or deployed instance commits
to. This plan freezes the second kind on the 6.0.0 line, now; the line bump comes later and is not an
arc:

1. **Arc 1 — PrivateFPC freeze.** Vendor the 6.0.0 PrivateFPC artifact byte-exact into
   `packages/aztec-runtime`, read it everywhere, remove `@alejoamiras/private-fee-juice` from the
   repository, and prove the frozen bytes natively in the prover-ON canary job.
2. **Arc 2 — standards-token catalog.** Vendor the aztec-standards 6.0.0 Token as the one entry of an
   append-only record keyed by class id, and route every consumer through that record. A later
   standards release is then one appended entry, and 6.0.0 tokens keep working beside it.

A token class outside the record keeps today's path: a dApp registers its artifact. Delivering
artifacts beside the signed token list is rejected (§ Token classes across lines). The SponsoredFPC
question belongs to the bump, because its answer depends on what the Testnet funds then.

## Outcome & Quality Bar

- **For whom.** A person holding funds in a 6.0.0 account, Private Fee Juice credit or a listed token
  when the wallet moves to a later Aztec line; and the maintainer who runs the next `aztec-update`.
- **Excellent looks like:**
  - After a JavaScript-only bump, no frozen address, class id or artifact byte moves: the freeze tests
    pass with zero pin edits, and the prover-ON canaries prove the account, the PrivateFPC and the
    standards Token on both browsers.
  - Admitting a token class from a later standards release is one appended entry plus its evidence,
    and leaves every earlier entry and every listed token working.
  - Each frozen file states where it came from (package, tarball integrity, and its SLSA source commit
    where the package has one) and what pins it, so a reviewer can re-derive it without trusting the
    repository. The account's record keeps its honest "no attestation" line.
  - No arc changes a screen, a stored shape, the token-list format, a published package, the
    extension's shipped size or a store declaration.
- **Good enough.** No new delivery channel, no screen work, no contract upgrades, and no answer to an
  oracle-major move (§ Known limits).

## Inventory

"Bump" means a move of the Aztec line with no network reset. Class ids are measured in `recon.md`.

| Artifact (source today) | Identity it fixes | Who depends on it | A bump today | Caught by | Disposition |
|---|---|---|---|---|---|
| SchnorrAccount (vendored) | every account address | accounts, funds, account files, backups | nothing moves | `artifact-freeze.test.ts`, `derivation-vectors.test.ts`, two canaries | frozen already |
| PrivateFPC (`private-fee-juice` `target/`) | address `0x0516…6915` (class `0x2288…`, salt 1, deployer zero) | Private Fee Juice credit (notes under that address), unleashed's bridge, stored PrivateFpc rows (`fpc/service.ts:301-314`), the fee window | the package must move (exact Aztec peers) and its own manifest moves the address with each bump | `protocol-fpcs.test.ts` | **freeze** (Arc 1) |
| aztec-standards Token (alias + `Token.js`, one file loaded twice) | class `0x2ff0…ea9f`; slots 3/5; balance-note slot `0x7`; Transfer event | seven listed tokens (three on Mainnet), user-added tokens, public-transfer scanning, the Send check | holdable (no Aztec deps); a standards bump replaces the class and strands every deployed token | `default-tokens.test.ts`, `token-list-pins.test.ts` | **freeze, append-only** (Arc 2) |
| SponsoredFPC (`noir-contracts.js`, salt 0) | `0x2d8fff…69d3` on Testnet; the sandbox's genesis sponsor locally | sponsored fees on Testnet and the Local Network, stored sponsor rows | moves to `0x2d6d5d…c761` at 6.1.0; the Local Network follows correctly, the Testnet may not | `protocol-fpcs.test.ts` | decide at the bump (§ The bump) |
| FeeJuice, Class/Instance registries (`protocol-contracts`) | protocol classes at addresses 1–3 | the network; the PrivateFPC calls FeeJuice | unchanged 6.0.0 → 6.1.0 | rollupVersion probe (runbook Phase 0) | follow the line |
| AuthRegistry, MultiCallEntrypoint, HandshakeRegistry (`standard-contracts`) | the PXE's three preloaded canonical instances (`pxe-provided.test.ts:13-26`) | authwits, entrypoint, handshake sync | unchanged 6.0.0 → 6.1.0 | `pxe-provided.test.ts`, `handshake-delivery.sources.test.ts`, canaries | follow the line |
| PublicChecks (`standard-contracts`) | a catalog class, not preloaded | public checks a dApp call reaches | unchanged 6.0.0 → 6.1.0 | catalog wiring only | follow the line |
| Sample Token, NFT, FPC (`noir-contracts.js`) | sample classes | dApps that skip registration; the notes viewer's labels | every class moves at 6.1.0 | none for identity | follow the line (O3) |
| Stub Schnorr account (`accounts`) | none (simulation only) | fee estimation | follows | `stub-overrides.test.ts` | follow the line |
| dApp- or backup-supplied artifacts | the class an instance commits to | contracts outside the bundle | stay in the per-profile, per-chain PXE store | `registration-executor.ts:201`, `account-state/service.ts:560` | unchanged |

## Architecture & Implementation

### Principle

**Line-bound runtime** follows the Aztec line: everything that must agree with the node and the
prover. **Deployment-bound bytecode** never follows it: an artifact whose class id an instance or a
derived address commits to. The second kind becomes vendored data with provenance, pinned by the raw
sha256 of its file and the class id of its loaded form. Whether it still runs on a new PXE is a
separate question: the oracle-major tripwire is necessary, the prover-ON canaries are sufficient for
the paths they run.

### Home and shape of a frozen artifact

All new frozen files live under one root, so the chunk rule, the debug-strip list, Biome's ignore
list, the home-path guard's allowlist and the oracle check name one glob,
`packages/aztec-runtime/src/artifacts/**/*.json` (the root also holds code, which stays linted):

```
packages/aztec-runtime/src/artifacts/
├── frozen.ts                  # FrozenArtifact type only (`import type`); imports no JSON
├── oracle-major.test-helper.ts        # test-only: reads `file_map` and the installed PXE's major
├── private-fpc.ts (+ .test.ts)        # FROZEN_PRIVATE_FPC; imports only its JSON      — Arc 1
├── standards-tokens.ts (+ .test.ts)   # STANDARDS_TOKENS; imports only its entries' JSON — Arc 2
├── private-fpc/PrivateFPC.json + PROVENANCE.md
└── standards-tokens/6.0.0/Token.json + standards-tokens/PROVENANCE.md   # one section per entry
```

One record per module, so a module that reads one record never pulls the other's JSON into its
graph: the popup reaches `public-events.ts` for a constant (`received-display.ts:9`), and must not
gain the PrivateFPC through it. Each test pins, per record, the raw sha256, the loaded class id and
the oracle major against the installed PXE; each starts with `// @vitest-environment node`, because
the extension's jsdom aggregate also runs `aztec-runtime` tests and bb.js poseidon2 fails under
jsdom (`apps/extension/vitest.config.ts:46,65`, `default-tokens.test.ts:1-2`).

The account stays in `src/account/artifacts/` (its regime record, KAT generator and Mozilla source
note name that path) and shares only the oracle-major helper. Inside `aztec-runtime` the files are
imported relatively, as `frozen-artifact.ts` imports the account; the two Vite aliases
(`vite.shared.ts:63-66`) go. Outside it, three new exports serve the bytes: `./artifacts/private-fpc`
and `./artifacts/standards-tokens` (the records, for `apps/extension`), and `./artifacts/*.json` (the
raw files, for the e2e fixtures and the playground). A Biome `noRestrictedImports` override on
`apps/playground/src/**` allows only the `.json` subpath of `@nulo/aztec-runtime`. The fixtures import
JSON `with { type: "json" }`, which Node 24 requires outside Vite's transform.

```ts
type FrozenArtifact = {
  json: NoirCompiledContract  // raw, as vendored; the build strips debug info, which keeps the class id
  sha256: string              // of the vendored file's bytes
  classId: string             // of loadContractArtifact(json)
}

/** Append-only. An entry is never edited; removing one is an owner decision. */
type StandardsTokenEntry = FrozenArtifact & {
  release: string                                   // "aztec-standards@6.0.0"
  metadataSlots: { symbol: number; decimals: number }
  balanceNoteSlot: string                           // "0x7"
}
export const FROZEN_PRIVATE_FPC: FrozenArtifact
export const STANDARDS_TOKENS: readonly StandardsTokenEntry[]
```

### Token classes across lines

A token class is fully supported today when: its artifact resolves by class id
(`artifact-registry.ts:96`); its functions match by ABI shape (`descriptors.ts`); the seeder knows its
metadata slots (`packages/token-list/src/class-ids.ts`); a balance-note schema names it
(`note-schemas.ts:71`); the public-transfer gate admits it (`public-events.ts:183,441`); and the Send
check admits it (`token-class.ts:9`). The signed list may name only bundled classes
(`parse.ts:190`), and an older wallet skips a class it lacks (`parse.ts:296`).

What a class id commits to (`@aztec-labs/stdlib` `dest/contract/artifact_hash.js`, installed 6.0.0):
the private and utility functions' selectors (name and parameter types), bytecode and return type;
the contract `name` and `outputs` (which hold the events, so the Transfer event is committed); and the
public bytecode; and each private function's verification-key hash (`contract_class.js:33`). It does
**not** commit to function flags (`isStatic`, `isInitializer`, `isOnlySelf`), parameter names,
`errorTypes`, or the non-dispatch public functions' ABI. `storageLayout` is derived from the committed
`outputs` when a raw file loads (`contract_artifact.js:201-225,253`), but a dApp sends a loaded
artifact whose `storageLayout` is its own, uncommitted field. A class match proves the executable code,
not all the metadata the wallet reads to build and show calls.

| | A. Vendored, append-only catalog | B. Artifacts beside the signed list | C. dApp-supplied only (today) | D. A + C |
|---|---|---|---|---|
| **Trust** | the release review, with exact bytes pinned | the list signing key (`nulo-ci-1`) gains authority over code the wallet runs and over the uncommitted metadata | the first dApp to register a class in that PXE (`pxe/service.ts:453`), bounded by the class binding and the session's consent | A for admitted classes, C for the rest |
| **Cost** | +2.09 MB stripped, +1.20 MB gzip per admitted class; no upkeep per bump unless the oracle major moves | no size growth; a fetch path, size bound, cache (a new stored key family), failure states, a publishing job, a list format change | none | A's, for admitted classes only |
| **Policy** | unchanged: `store/remote-code.md` ("it cannot supply bytecode"), both store declarations, `legal/privacy.md` § 13; a `DERIVED` notices record | rewrites `remote-code.md`, the Chrome justification, the Firefox reviewer notes and `FORMAT.md`; the stores' reviewers decide | unchanged | unchanged |
| **Delivery** | a new class needs a store release, and the list can name it after that; a backup over its size budget sheds app classes first and keeps the wallet's own (`normalize.ts:319-326`) | no release; fetched classes travel in backups as app classes, shed first under size pressure (#2003) | per dApp, per profile and chain; shed first under size pressure | a release per admitted class |
| **Adding a token of an unknown class** | "Something went wrong. Try again." (`useTokenImport.ts:59`) unless admitted, or a dApp registered it in that profile | could work after a download, with new download and offline screens | works only after a dApp registered it | as C for unadmitted classes (O2) |
| **Limits** | oracle-major move; release lag | oracle-major move; a key compromise now ships code metadata | oracle-major move; no listing; add-by-address only after a dApp | as A |

**Decision: D.** It extends the resolver the wallet already has, keeps every public statement true,
and puts the uncommitted metadata under the same review as the code. B's only advantage, no release
lag, has no demonstrated need: aztec-standards publishes one final release per Aztec line (5.0.1,
5.2.0, 6.0.0), and a list entry cannot name a class before a reviewed artifact exists anyway. A
6.2.0-compiled token is not shut out under D: any dApp can register it on the standard surface,
provided its oracle major matches, and a person can then add it by address in that profile
(`token/service.ts:808-815` resolves the PXE's copy); only listing, add-by-address before any dApp
registered it, receipts, note labels and the caveat-free Send wait for admission.

### Data and control flow (after Arc 2)

1. `STANDARDS_TOKENS` → `artifact-catalog.ts` registers one catalog key per entry (lazy, memoized, as
   today) → `known-artifacts.ts` maps class id → artifact → `ArtifactRegistry.resolve` serves it before
   any PXE copy (`artifact-registry.ts:15`), and `registerContract` prefers it over a dApp's copy
   (`pxe/service.ts:453`).
2. `note-schemas.ts` adds one row per entry at its `balanceNoteSlot`.
3. `public-events.ts` takes the Transfer event from the entry's committed `outputs` and the admitted
   classes from the record. Its rule stays: a contract's original and current class are equal, and the
   same at both anchors (`public-events.ts:430-467`). Set membership replaces equality with one class;
   two explicit checks replace what one class made implicit: original == current at each anchor, and
   the class at the checkpoint equal to the class at `finalized`. The Transfer selector comes from the
   event's ABI (`EventSelector.fromSignature`, inside the existing memo), not the wrapper's literal
   `0x70a1894e`, which the record test pins. The popup reaches `public-events.ts` (and so the Token
   chunk) today, through `received-display.ts:9` and `incoming-transfer/spec.ts:43`; that stays. Before
   a second entry lands, Phase 2.4's procedure moves those JSON-free exports to their own module, so
   the popup does not grow per class.
4. `packages/token-list/src/class-ids.ts` keeps its literal `TOKEN_METADATA_SLOTS` (that package must
   not depend on the Aztec runtime); `token-list-pins.test.ts` pins its keys and slots to the record.

### Non-obvious mechanics

- **Chunking.** `vendor-chunks.ts:6,20-35` cuts a JSON module into its own chunk only under
  `node_modules/` for the heavy scopes. A workspace file joins a code chunk; the account JSON (1.73 MB,
  unstripped) already does. Arc 1 extends the rule to `packages/aztec-runtime/src/**/artifacts/**/*.json`,
  so each frozen file has a chunk of its own and the 4.5 MiB parse guard (`parse-limit-guard.ts:9`)
  judges it alone. The account JSON moves to its own chunk too; no behaviour changes.
- **Debug info.** `debugStrippedArtifacts` (`vite.shared.ts:69`) lists the two alias targets today; it
  lists the vendored files instead. The repository keeps raw bytes (the oracle check reads `file_map`);
  only the build strips (`strip-artifact-debug-info.test.ts` proves the class id survives).
- **Oracle check.** The PXE throws on another `ORACLE_VERSION_MAJOR` when a contract runs, never at
  registration (`utility_execution_oracle.js:104-116`, `pxe.js:673-680`); a newer contract minor is only
  recorded. The helper parses `aztec/src/oracle/version.nr` from each file's `file_map`, as
  `artifact-freeze.test.ts:35-46` does for the account.
- **One Aztec generation.** `private-fee-juice` peers exactly on `aztec.js`, `stdlib` and
  `protocol-contracts` 6.0.0; held across a bump, the isolated linker nests a second generation under it
  (runbook Gotchas). It must leave the lockfile, the playground included. aztec-standards declares no
  dependency, so the e2e fixtures and the playground may keep its typed wrapper, held at 6.0.0, under a
  test that its artifact bytes equal the frozen entry.
- **One Token copy in the bundle.** `public-events.ts:36` imports `Token.js`, which loads the same JSON
  as the alias. If the alias goes but that import stays, the build ships a second, unstripped 5.1 MB
  copy, which the parse guard refuses. Arc 2 drops both in one change and checks for one copy.

### Trade-offs and alternatives not taken

- **B, or A + B** — rejected (above). **C alone** — rejected: it cannot list a 6.2.0 token.
- **No multi-class code until a second class exists** (Fable) — rejected: Arc 2 rewires every consumer
  to the frozen copy anyway, and reading a one-entry record costs no more than reading one key. The
  public-transfer admission rule is subtle enough to settle with tests now, not in a release under
  time pressure. The production record still has one entry.
- **Freeze the sample contracts** (Codex) or **drop them** (Gemini) — both offered to the owner (O3);
  the plan keeps today's behaviour, following the line. The playground and the fixtures deploy samples
  from the installed line (`apps/playground/src/sections/transactions.ts:109,276`,
  `tests/e2e/fixtures/aztec.ts:791`), so a frozen sample would sit beside the line's after a bump
  rather than replace it; whether value sits in a sample class on a public network is unknown (I4).
- **Also rejected**, reasons in § Decision ledger: keeping `private-fee-juice` until the bump (D3),
  removing aztec-standards from the fixtures and the playground (D7), freezing the Testnet sponsor
  now (D6; nothing to prove while Testnet and sandbox share a class).
- **Keep the Vite aliases, retargeted** (Fable) — rejected: `aztec-runtime`'s vitest config defines no
  aliases, so only relative imports let its own tests load the real artifacts, and a workspace file
  needs no `exports` bypass. The cost: every alias importer is edited (Phases 1.2, 2.2), the playground
  declares `@nulo/aztec-runtime` (D12), and `typecheck:all` now reads the JSON (timed in 1.1 and 2.1).
- **A new data package** (D12), or **a raw-only PrivateFPC digest** (D11) — rejected: `aztec-runtime`
  owns the frozen account; the raw digest equals unleashed's pin, the normalized one the review record.

## Arcs, phases and validation gates

Both arcs ship on the 6.0.0 line and change no address, class id, catalog class, listed entry, stored
shape, screen or public contract. A phase is ✓ only when its gate passes.

- **Gate G** (every phase), from the repository root, each command alone, each exit 0 at retry 0:
  `bun run lint`, `bun run typecheck:all`, `bun run test`, `bun run test:all`, `bun run test:ci-gating`.
  G fails if any pin, vector or literal was edited to make it green.
- **Gate B** (build): `bun run build:chrome`, `bun run build:firefox`, `bun run --cwd apps/playground build`,
  each exit 0 with the notices generator, the parse guard and the chunk-cycle guard green, and the
  contract artifacts each entry reaches equal the base build's. Entries: popup, onboarding, service
  worker, offscreen document, content script. Read each entry's static `import` closure in
  `apps/extension/dist/chrome` and `dist/firefox` with a one-off `bun` script (not committed), and name
  each frozen artifact by a marker string found in any chunk of the closure, each checked to occur in
  one artifact's built form only (the two Tokens share `Token::Transfer`). Expected changes: none. Add
  `bun run --cwd apps/extension build-storybook` when an import moves under
  `apps/extension/src/{utils,components,composables,stores}`.
- **Gate D** (a phase that removes a dependency): on a fresh install, `bun install --frozen-lockfile --force`
  exits 0, then `bun scripts/aztec-hold-residue-check.ts` exits 0.

### Arc 1 — PrivateFPC freeze

**Phase 1.1 — vendor and pin.**
1. Copy `@alejoamiras/private-fee-juice@6.0.0` `target/private_contract-PrivateFPC.json` byte-exact to
   `packages/aztec-runtime/src/artifacts/private-fpc/PrivateFPC.json`.
2. Write its `PROVENANCE.md`: tarball integrity `sha512-HZkczvDO…qUg==`; SLSA source
   `alejoamiras/ecosystem-tooling` tag v6.0.0 at `3e358bb`; raw sha256 `bc1e27b0…`; normalized digest
   `e527c5dd…`; class id `0x2288f658…0c90`; address, salt, deployer; oracle 33.0; the extraction
   command; "never bumped with the line".
3. Before vendoring, check the tarball's SLSA attestation and `npm audit signatures`, and diff the
   copy against the tarball file.
4. Add `frozen.ts`, `private-fpc.ts` and its test. Move the oracle-major parse
   (`artifact-freeze.test.ts:32-45`) into `oracle-major.test-helper.ts`, which both tests call.
5. Extend `vendor-chunks.ts` and `vendor-chunks.test.ts` to the artifact roots. Add the JSON glob to
   Biome's ignore list beside the account's, and to the allowlist in `scripts/check-no-local-paths.sh:15`:
   upstream `file_map`s hold Aztec CI build paths under the runner home (97 in the PrivateFPC, 132 in the Token),
   which the guard, the pre-commit hook and `no-local-paths.test.ts` refuse otherwise.
- Gate: G, B. Pass: the new test pins raw sha256, class id and oracle major; `vendor-chunks.test.ts`
  asserts the vendored file gets its own chunk; `typecheck:all` time is recorded before and after.

**Phase 1.2 — read it everywhere.**
1. Every `@private-fpc-artifact` importer reads the frozen record: `artifact-catalog.ts:17`,
   `protocol-fpcs.ts:8`, `note-schemas.test.ts:13` and `known-artifacts-order.test.ts:36` (with its
   expected order). Then remove that alias and list the vendored file in `debugStrippedArtifacts`.
   `strip-artifact-debug-info.test.ts:49-51` takes the list's first entry as a symlinked package file:
   point it at the `noir-contracts.js` entry, and add a case for the plain workspace file. Add the
   vendored root to the artifact scan in `content-script-validator.test.ts:297-305`.
2. `protocol-fpcs.test.ts`: keep the address, salt, deployer and normalized-digest pins (the digest now
   read from the vendored file). Retire the `canonical-deployment.json` and `dist == target` tests with
   the package.
3. The e2e fixtures (`tests/e2e/fixtures/aztec.ts:632-646`, `selfpay-phase.ts:83`) and the playground
   (`phase.ts:93,164,188,207`) bind `Contract.at(address, artifact, wallet)` over the frozen artifact,
   read through the subpath export; the playground declares `"@nulo/aztec-runtime": "workspace:*"`
   for that JSON-only import (D12). Warning: do the playground part only after the owner answers O6.
4. Port the package's two fee-payment builders (`FPCFeePaymentMethod`, `PrivateMintAndPayFeePaymentMethod`,
   95 lines) into a playground-local helper with an MIT attribution line, used by `phase.ts:110`. It
   takes `ProtocolContractAddress` from `@aztec-labs/aztec.js/protocol`, which the playground declares.
   No unit test: `selfpay-phase.test.ts` sends on the `fpc-credit` and `fpc-fuel` routes through this
   helper (`:328-359`), in Phase 1.4's run.
- Gate: G, B. Pass: `protocol-fpcs.test.ts` green with every literal untouched. The fixture and
  playground edits are proven by Phase 1.4's e2e run, which closes 1.2 and 1.3 together.

**Phase 1.3 — remove the package.**
1. Remove `@alejoamiras/private-fee-juice` from `apps/extension`, `apps/playground` and
   `packages/aztec-runtime` package.json, and from `SINGLE_GENERATION_ROOTS`.
2. Drop its path checks from `layout-identity.test.ts` and `note-owner-scope.sources.test.ts` (read the
   vendored file there); repoint `packages/resolve-asset/src/index.test.ts`'s fixture to a package that
   stays.
3. Add a `DERIVED` notices record (MIT, the package's LICENSE at `3e358bb`) with its text, and the name
   in `expected-minimum.txt`.
4. Name the vendored file in `apps/extension/store/SOURCE-BUILD.md` beside the account's (its "three
   module aliases" are `detect-node` and the two `function-bind` ones, which stay). Recheck the line
   citations in `store/listing.md:253-254` after each edit to `vite.shared.ts` or `vite.config.ts`.
- Gate: G, B, D. Pass: no `private-fee-juice` entry in `bun.lock`; both builds' `THIRD-PARTY-NOTICES.txt`
  name the record.

**Phase 1.4 — prove it executes natively.**
1. Add one prover-ON PrivateFPC scenario to the canary job: `test_files` in
   `.github/workflows/_extension-network-e2e-lane.yml`, the proverless `exclude_files`,
   `scripts/ci-cd/canary-expectations.json`, and nightly's in-browser leg (`nightly.yml:210`), which
   must list the same files (`behavior-gating.test.ts:1696-1705`). Failure mode: the frozen bytecode fails to simulate or
   prove on a new PXE or bb; today `pay_fee` runs only proverless in CI, and no cheaper layer proves
   natively. Use the existing "transfer with private Fee Juice" test (`network/fee-methods.test.ts`),
   moved to its own spec, `tests/e2e/network/private-fpc-canary.test.ts`, so the file's other tests do
   not run prover-ON. Give it the frozen-account canary's shape (`frozen-account-canary.test.ts:43-52`):
   the agent-runner setup test and `retry: 0`. Raise its toast wait from 60 s (`fee-methods.test.ts:184`)
   to 300 s prover-ON, as `fixtures/transfers.ts:57-59` does, end on `waitForTxConfirmation`, and
   raise the test's total from 300 s (`fee-methods.test.ts:141`) to the frozen canary's 900 s (`:52`). Estimate 3–6 min per browser; the PR records CI's measured time per browser
   before and after.
2. Add the spec to the canary inventory in `scripts/ci-cd/behavior-gating.test.ts:1610-1620`, which
   lists every `*-canary.test.ts` exactly; keep its exactly-once, prover-ON and shard-exclusion
   assertions as they are.
- Gate: G; `bun run lint:actions`; `bun run test:release`;
  `NULO_E2E_PROVERLESS=1 bun run e2e:agent tests/e2e/network/fee-methods.test.ts tests/e2e/network/selfpay-phase.test.ts`
  on Chrome, then with `NULO_E2E_BROWSER=firefox` (the fixtures changed); the new spec prover-ON once
  per browser by the runbook's canary procedure (Presto required, at least one `Proving succeeded`).
  Pass: every listed spec green at retry 0.

**Phase 1.5 — docs.** The `aztec-update` skill (the pin surface, the drift detector reading the
vendored file, Phase 0's oracle check over every frozen file, the canary list), CLAUDE.md § Dependency
policy's pin sentence, § The wallet repo's PrivateFPC sentence and its playground rule (it may also
read the frozen artifact data `@nulo/aztec-runtime/artifacts/*` exports, which any dApp could hold),
`UPDATE.md`.
- Gate: G; `bun run check:plans`.

### Arc 2 — standards-token catalog

**Phase 2.1 — vendor and record.**
1. Copy `@aztec-foundation/aztec-standards@6.0.0` `artifacts/target/token_contract-Token.json` to
   `standards-tokens/6.0.0/Token.json`. `PROVENANCE.md` section: integrity `sha512-eBIotpHp…QA==`; SLSA
   source `AztecProtocol/aztec-standards` tag v6.0.0 at `ed402d8`; raw sha256 `f18cccf8…`; class id
   `0x2ff0939914ff…ea9f`; oracle 33.0; why it was admitted (the listed tokens).
2. Add `STANDARDS_TOKENS` with this entry. Its test hardcodes every entry independently and fails on an
   edited, removed or reordered one (the `address-freeze.test.ts` pattern). Per entry it checks: raw
   sha256, class id, oracle major; metadata and note slots against `storageLayout`; unique class ids;
   the Transfer event in `outputs.structs.events` matches the hardcoded selector `0x70a1894e` and field
   names (today's wrapper literal, `Token.js:133`); the source in `file_map` holds the private-address
   sentinel `PRIVATE_ADDRESS_MAGIC_VALUE` names.
- Gate: G. Pass: the record test green; `typecheck:all` time recorded.

**Phase 2.2 — route every consumer through the record.**
1. `artifact-catalog.ts`: one key per entry replaces `wonderlandToken`. Every `@wonderland-token-artifact`
   importer reads the record: `artifact-catalog.ts:15`, `note-schemas.test.ts:11`,
   `known-artifacts-order.test.ts:34`, `default-tokens.test.ts:7`, `execute.fixture.ts:12`,
   `OperationCard.wire.test.ts:10`. Then delete `artifactAliases` and its uses (`vite.config.ts:21,45`,
   `vitest.config.ts:5,22`, the comment at `service.test.ts:15`); `debugStrippedArtifacts` lists the
   vendored files.
2. `note-schemas.ts`: one row per entry. `public-events.ts`: the class set and the Transfer event come
   from the record; the `Token.js` import goes; the original == current, same-at-both-anchors rule stays.
3. Tests read the vendored entries: `token-list-pins.test.ts` and `default-tokens.test.ts` (set
   equality), `descriptors-real-artifact.test.ts` (per entry), `token-transfer-vocabulary.real.test.ts`,
   `call-surface.real.test.ts`, `call-decoder.test.ts`, `service.display-decode.test.ts`,
   `note-schemas.test.ts`, `note-owner-scope.sources.test.ts`, and in `aztec-runtime`
   `artifact-debug-info.test.ts:14` and `public-events.test.ts:17`, which resolve the package from a
   workspace that will no longer declare it.
4. Add three `public-events.test.ts` cases over an injected two-class record (the standards Token and
   the sample Token, both real artifacts): a second admitted class is accepted; a contract whose
   original and current classes differ is refused; a contract with one admitted class at `finalized`
   and the other at the checkpoint is refused.
5. `apps/extension/scripts/seed-preflight-metadata.ts` selects the entry whose class id is the token's
   current class (from `node.getContract`), fails on an unadmitted class, and reads `name`, `symbol`
   and `decimals` from that entry's `storageLayout`, as it reads the package's today (`:69`).
- Gate: G, B. Pass: `BUNDLED_TOKEN_CLASS_IDS` and `TOKEN_METADATA_SLOTS` unchanged (asserted); the
  build holds exactly one aztec-standards artifact chunk per browser (`rg -l 'Token::Transfer'` in
  `apps/extension/dist/chrome/assets` and in `apps/extension/dist/firefox/assets`, each read against
  the sample Token's chunk). `typecheck:all` time against Phase 1.1's base: a rise above 20% stops
  the arc until the JSON import's type is narrowed (2.2 is where the extension's checkers first read
  the Token JSON).

**Phase 2.3 — dependencies, notices, proof.**
1. Remove aztec-standards from `packages/aztec-runtime` dependencies; make it an `apps/extension`
   devDependency (fixtures, the preflight script); keep it in the playground. Add a test that its
   `artifacts/target/token_contract-Token.json` bytes equal the 6.0.0 entry. Retitle the
   aztec-standards check in `layout-identity.test.ts:53-68`, which no longer serves an alias.
2. Add a `DERIVED` notices record (MIT, aztec-standards LICENSE at v6.0.0) with its text and the name in
   `expected-minimum.txt`; add the `SOURCE-BUILD.md` line.
- Gate: G, B, D; prover-ON `bun run e2e:agent tests/e2e/network/transfers.test.ts`; proverless
  `NULO_E2E_PROVERLESS=1 bun run e2e:agent tests/e2e/network/public-events-capability.test.ts tests/e2e/network/receive-unregistered.test.ts tests/e2e/network/incoming-public-transfers.test.ts`
  (the last is the only spec that turns real Transfer logs into rows);
  from `apps/extension`, `bun run test:e2e -- tests/e2e/shipped-token-list.test.ts tests/e2e/token-list.test.ts --retry=0`.
  Pass: all green at retry 0.

**Phase 2.4 — docs.** The `aztec-update` skill gains the procedure to admit a class: vendor and
provenance; before the second entry, move `public-events.ts`'s JSON-free exports (the sentinel, the
cursor schemas, `comparePublicPositions`) to their own module and repoint their importers
(`received-display.ts:9`, `incoming-transfer/spec.ts:43`, `public-event-indexer.ts:22`, `pxe/spec.ts:32`);
append the entry; append `TOKEN_METADATA_SLOTS`; run the record, descriptor and event
checks; deploy that class in one e2e scenario; release before the list names it; owner sign-off (it
also lifts the Send caveat for that class). Update `UPDATE.md` and CLAUDE.md § Dependency policy.
- Gate: G; `bun run check:plans`.

## The bump afterwards (not an arc)

It starts once `@aztec-labs/aztec.js` 6.2.0 is published, with both arcs on `dev`. Beyond today's
runbook it then needs:

- **Phase 0.** Compare every frozen file's oracle major with the new PXE's (one command over
  `src/artifacts/` and the account); a different major holds the bump. Probe the Testnet (read only):
  is `0x2d8fff…69d3` still deployed and funded, and is the new line's sponsor deployed?
- **SponsoredFPC.** The Local Network's sponsor follows the sandbox. If the Testnet kept the 6.0.0
  sponsor, the options are a frozen Testnet sponsor beside the line's for the sandbox (per-chain
  state), or no sponsor offered on Testnet; stored sponsor rows hold the old address
  (`fpc/service.ts:301-314`), so either needs a decision on those rows. An owner decision at the bump.
- **Pin surface.** `@alejoamiras/private-fee-juice` is gone; aztec-standards stays held at 6.0.0 for
  the fixtures and the playground (its byte-equality test stays green; a broken wrapper moves those
  callers to generic `Contract` calls). `@alejoamiras/presto` still moves with the line, so a 6.2.0
  Presto must be published first.
- **Moves by design.** The sample contracts' classes and note rows. No frozen pin moves.
- **Must not move.** Every frozen pin, with zero edits. The canaries (account, passkey, PrivateFPC,
  token transfers) run prover-ON on both browsers; a red one holds the bump.
- **A new standards release** is admitted by Phase 2.4's procedure, never by replacing the 6.0.0 entry.

**Data handed to unleashed** (it reads nothing from here): PrivateFPC address
`0x0516ebb4f9c7988eb3cf6dd9459a47556f7a92db06b17cfa47ffb37fd35c6915`, salt `0x…01`, deployer zero,
class id `0x2288f65803e51d4b0be2242b33fd2ce79a73560128a2902b0a3be25f6d380c90`, raw sha256
`bc1e27b0cfb48c8c1483071453288a27e302283c5da5fa40869a179a41079bde` (already its pin), oracle 33.0,
source as in `PROVENANCE.md`, and the rule: this address no longer moves with the line, so freeze your
copy on the same bytes before your next bump (O5).

## Security & Adversarial Considerations

- **Threat model.** A malicious dApp (supplies artifacts), a hostile backup file, a compromised npm
  publish or maintainer, a compromised token-list key or CDN. What they target: the code the wallet
  runs, the metadata it uses to build and show calls, and the PrivateFPC address that receives funds.
- **R1 — PrivateFPC drift (demonstrated mechanism).** A bump moves the package → the alias loads new
  bytes → `derivePrivateFpc` yields a new address → credit under the old address leaves the wallet's
  view and the bridge funds an address the wallet no longer spends. `protocol-fpcs.test.ts` catches
  it today; Arc 1 removes the cause.
- **R2 — metadata substitution within a class (demonstrated gap; harm plausible but unverified).** An
  artifact with the right class id and altered flags or public ABI passes every class check. For a
  frozen class the wallet's copy wins at resolution and registration (`artifact-registry.ts:15`,
  `pxe/service.ts:453`); `register-contract.test.ts:126-134` pins the rule, and
  `known-artifacts-order.test.ts` keeps the frozen classes among the compiled-in ones. For an unbundled class it is today's dApp trust
  (Known limits, 2).
- **R3 — supply chain at vendoring.** A tampered tarball would be vendored and pinned. Controls: the
  SLSA attestation's source commit, `npm audit signatures`, a diff against the tarball, and the
  recorded integrity. The raw sha256 makes any later edit visible. unleashed's pin of the same digest
  and the SLSA source repository sit under the same owner account, so they are one key, not two; the
  anchor that predates this plan is the lockfile integrity (`bun.lock:386,432`).
- **R4 — multi-class gate admission (plausible).** A set check alone would accept a contract upgraded
  from one admitted class to another and decode its logs under the wrong schema. Phase 2.2 keeps the
  equality rule and adds the refusal test.
- **R5 — chunk merge (demonstrated routing gap).** Without Phase 1.1's rule, vendored JSON joins a code
  chunk and can pass 4.5 MiB; the Firefox linter then scans nothing in that file.
- **R6 — lost attribution (demonstrated).** A vendored MIT artifact counts as first-party once its
  package leaves the bundle; the `DERIVED` records keep its notice.
- **R7 — unleashed divergence (plausible, cross-repo).** The package's own instructions recompile it
  at the next line, and unleashed's SDK re-exports it; its bridge would then credit an address the
  wallet never spends. No code here fixes it: O5 and the data handoff.
- **Least privilege, crypto, supply chain.** No new credential, network request or cryptography;
  class ids use upstream `getContractClassFromArtifact`. The 7-day age gate and frozen lockfile stay;
  one dependency leaves the lockfile.

## Assumptions

**Facts** (verified; sources in `recon.md` unless cited):
- Every brief fact held at `d43142b30`; `recon.md` lists the refinements.
- 6.0.0 → 6.1.0: protocol and standard contracts kept their classes; the sample Token, NFT, FPC and
  SponsoredFPC moved; the oracle went 33.0 → 33.2. The 6.1.0 class ids were computed with the 6.0.0
  stdlib, so they hold only if the derivation itself did not change.
- The class-commitment boundary above (`artifact_hash.js`, installed 6.0.0).
- `vendor-chunks.ts` cuts JSON chunks only under `node_modules/` (`:6,20-35`).
- Both source packages are MIT, ship a LICENSE, and carry SLSA provenance naming a tagged commit.
- `pay_fee` runs only proverless in CI today (`_extension-network-e2e-lane.yml:72-79,122`).

**Inferences** (unverified; the audits attack these):
- I1. A 6.2.0 PXE keeps oracle major 33 (its nightly reports 33.2), so the 33.0 files still run; only
  the canaries prove it.
- I2. The aztec-standards typed wrapper, held at 6.0.0, keeps working on the next `aztec.js`.
- I3. Admitted classes grow by about one per Aztec line.
- I4. Nobody holds value in a sample-contract class on a public network.
- I5. Typechecking the vendored JSON relatively adds little time (the account's 1.73 MB already is).
- I6. A later stdlib computes the same class id and address from the same bytes. No circuit recomputes
  the artifact hash (`artifact_hash.js:11-12`), so upstream code alone could move them. The freeze
  tests then go red and the bump holds; nothing is lost (`frozen-artifact.ts:11-12` says the same).

**Asks:** O1–O6 in `OWNER-ASKS.md`; each recommendation is the working assumption. O1–O5 block
neither arc. O6 changes an owner rule, so Phase 1.2 step 3's playground part and Phase 1.5's
CLAUDE.md clause wait for the owner's O6 answer. A live Testnet read (is `0x2d8fff…69d3` deployed and funded? both nodes' versions?) is
for the orchestrator at bump time, not for these arcs.

## Decision ledger

| # | Decision | Source | Rejected | Why |
|---|---|---|---|---|
| D1 | Architecture D (vendored append-only catalog + dApp registration) | all four drafts | B, C, A + B | trust, store declarations, no demonstrated need for B |
| D2 | One root, `aztec-runtime/src/artifacts/`, one module per record, relative imports, one subpath export | main, Codex | Gemini's per-domain dirs; Fable's retargeted aliases | `aztec-runtime`'s tests load the real artifacts; costs listed in Trade-offs |
| D3 | Remove `private-fee-juice` now, the playground included | main, Codex, Gemini | Fable's draft (keep until the bump; withdrawn at the contradiction check) | exact peers would block a JavaScript-only bump |
| D4 | Route consumers through a one-entry record now, with the admission rule tested | main, Codex, Gemini | Fable's draft (no multi-class code yet; conceded at the contradiction check) | the rewiring happens anyway; the rule is subtle |
| D5 | Sample contracts follow the line until the owner picks | main, Fable | Codex (freeze), Gemini (drop) | both are O3 options; the contradiction check showed the first rationale overstated |
| D6 | SponsoredFPC at the bump | Gemini, Fable | main, Codex (freeze Testnet now) | nothing to prove today; the answer depends on the Testnet then |
| D7 | Keep aztec-standards for fixtures and the playground, held, with a byte test | main, Gemini, Fable | Codex (remove everywhere) | no Aztec dependency; drift is caught |
| D8 | Chunk rule for vendored JSON | Codex, Gemini, Fable | — | demonstrated routing gap |
| D9 | `DERIVED` notices records | all four | — | attribution leaves with the package |
| D10 | Native PrivateFPC canary in Arc 1 | main, Codex, Gemini | Fable's draft (own arc; withdrawn) | it proves Arc 1's freeze and reverts with it |
| D11 | Keep both PrivateFPC digests | Codex, Gemini, Fable | main (raw only) | no pin removed; each ties to a different record |
| D12 | The playground declares `@nulo/aztec-runtime` for the `.json` subpath only, held by a Biome override; CLAUDE.md's playground rule names it | Fable (contradiction check), Gemini (audit) | a playground copy of the file; a new data package | one copy; it amends an owner rule, so it is O6 |

Disputed and open: none beyond the owner asks.

## Audit verdicts

**Contradiction check** (step 3). Codex: conditional approve, seven findings, all applied (missed
alias importers; two `aztec-runtime` tests on aztec-standards; the canary inventory; the sample
rationale; the backup shedding order; PublicChecks not preloaded; the account's missing SLSA line).
Fable: conditional approve, nine findings (three duplicates), applied: D12; typecheck timing; the
receipt spec in 2.3; one module per record and a reach check; 1.2's e2e coverage; ledger sources. It
conceded D3, D4 and D10, and accepted D2 with its costs listed. Gemini: unavailable (token limit).

**Triple audit** (step 4); every finding opened at its cited lines before it was applied:
- Codex: conditional approve, two findings, both applied: nightly's in-browser canary leg must list
  the new spec (`behavior-gating.test.ts:1696-1705`); builds write `dist/chrome` and `dist/firefox`.
- Gemini: conditional approve, twelve findings. Applied: the cross-anchor case; the playground limited
  to the `.json` subpath by a Biome override; the sentinel and the artifact-size scan per entry; the
  class-commitment wording; `layout-identity.test.ts`; `@vitest-environment node` on the new tests;
  the strip test's symlink assumption; the ported builder's imports; TS exports and a test-only oracle
  helper; the preflight script's `name` slot. Superseded at step 5: the `SOURCE-BUILD.md` count and the
  sentinel move. Not changed: I2 (the fallback already stands).
- Fable (fresh, opus): conditional approve, fifteen findings, applied: the home-path allowlist
  (blocking, `check-no-local-paths.sh:15`); the canary's waits; Biome ignores JSON only; the reach
  criterion; the selector pin; the typecheck stop rule at 2.2; R3 (one key); I6; the 6.1.0 caveat;
  Known limit 2; O6. Dropped as redundant: two tests (`selfpay-phase`, `register-contract.test.ts`).

**Final fresh-context passes** (step 5), new sessions; after two resumed rounds both end `approve`:
- Codex: conditional approve, three findings, applied: add-by-address works for an unadmitted class
  once a dApp registered it (`token/service.ts:808-815`); the canary's total timeout to 900 s; O6
  gates the playground step instead of "none blocks".
- Gemini: conditional approve, six findings, applied: the sentinel move dropped (the popup also reaches
  `public-events.ts` via `incoming-transfer/spec.ts:43`) and deferred to the second entry; Known limit
  2's cross-session persistence; the canary timeout; the step-4 `SOURCE-BUILD.md` edit reverted; the
  preflight script selects by class; Known limit 6; the reach check's markers.

## Known limits

Each becomes a closed `known-limit` issue at close-out:
1. **Oracle-major move.** A PXE with another major refuses every frozen file and every contract
   compiled for the old one; no wallet-side design fixes it. Reopen: a PXE release with a new major.
2. **Unadmitted token classes.** Add-by-address shows the generic refusal until a dApp registers the
   class in that profile; the list cannot name them. The first dApp to register one fixes its
   uncommitted metadata in that PXE's store, and the PXE keeps reading that copy across sessions after
   the class is admitted, unless the wallet re-registers the class before any read
   (`contract_store.js:85-100,133-147`). Reopen: a user report, or a class the owner wants listed.
3. **Release lag.** A new class reaches users only with a store release. Reopen: a listed token that
   needs a class faster than a release (then B).
4. **Sample contracts on public networks** lose bundled support at each bump. Reopen: a report of value
   held in one.
5. **Bundle growth.** Each admitted class adds about 1.2 MB to the package. Reopen: more than four
   admitted classes within one oracle major, or a store size limit.
6. **One Transfer ABI and one sentinel across entries.** The decoder reads every admitted class with
   one event ABI and one private-address sentinel; the record test refuses an entry that differs.
   Reopen: a standards release that changes either (then per-class decoding).

## Delivery

One `gh stack` on trunk `dev`: `artifact-lines-1` (Arc 1) → `artifact-lines-1-tokens` (Arc 2) →
`artifact-lines-1-close-out` (docs only). `code_review: off` for both arcs. The arcs share
`artifact-catalog.ts`, `vite.shared.ts`, `vendor-chunks.ts`, the notices policy and the runbook, so
they run serially; no lanes. Critical path about three working days, most of it e2e and review.

## Post-implementation

Execution contract: this plan plus `implementations-plan/README.md` § Post-implementation standard at
`d43142b30`. Plan-specific values:

- Review loop per arc, at its boundary, while it is the stack tip. Codex:
  `~/.claude/skills/codex/scripts/run-codex.sh <prompt> <worktree> high read-only gpt-6.1-sol`. Gemini:
  `~/.claude/skills/gemini/scripts/run-agy.sh <prompt> <worktree> high open neon`. One prompt file for
  both; resume with `resume-codex.sh` and `resume-agy.sh "" <followup> <GEMINI_DIR> high`. Arc map for
  the prompt: "arc 1 of 2 freezes the PrivateFPC; arc 2 builds the standards-token record on its
  artifact root and chunk rule". Then one fresh cross-arc pass over the net diff from `d43142b30`.
  Hard stop at three rounds.
- Delivery: `gh stack submit --auto`, then `gh pr edit` for each body; titles at most 92 characters;
  each body states each browser's canary-job wall-clock before and after.
- Close-out as the top layer; teardown after the merge with `agent-worktree done artifact-lines-1 --merged`.
  A `/loop` session notices the merge on its next firing; a `/goal` session arms one background wait.

## Seeds

```
/goal All phases in implementations-plan/artifact-lines-1/plan.md are marked ✓, each backed by its gate reported passing in the transcript; LESSONS_FILE=implementations-plan/artifact-lines-1/lessons/phase-N.md printed per phase; the Codex and Gemini loop converged for each arc and for the cross-arc pass; the gh stack exists with the close-out that archived the plan; bun run test:all and bun run lint exit 0.
```

```
/loop 15m Drive implementations-plan/artifact-lines-1 forward per its plan.md and implementations-plan/README.md § Post-implementation standard at d43142b30. Never idle; decide with Codex; stop at every owner ask in OWNER-ASKS.md.
```
