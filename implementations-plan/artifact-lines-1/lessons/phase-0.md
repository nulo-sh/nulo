# Phase 0 — planning log

## Consults

- **Recon** (2 Sonnet explorers): reuse sweep + runtime paths. Driver verified the load-bearing claims and
  measured upstream artifacts read-only (`npm pack`, class ids from the installed stdlib 6.0.0).
- **Codex draft** (deep step 1, `gpt-6.1-sol`, high, read-only): picked D (bundled append-only catalog +
  dApp fallback); four arcs; flagged that `vendor-chunks.ts` cuts artifact chunks only under
  `node_modules/`, and that a multi-class scanner must keep its original == current check.
- **Gemini draft** (deep step 1, neon, high):
  `GEMINI: answered (neon high rev=d43142b-dirty in=300404 out=32889 cached=4105521 tools=104 5m6s tree=changed)`.
  `tree=changed` attributed: the driver wrote `STATUS.md` during the call (14:40:58Z; the call began
  14:36:35Z); no other path changed, `conf=` unmarked. Picked A + dApp fallback; same chunking finding.
- **Fable draft** (deep step 1, Opus 5.5 Plan subagent): picked D but no multi-class code now; keep
  `private-fee-juice` declared for fixtures and the playground; defer the SponsoredFPC to the bump;
  asks the owner to make the upstream package stop moving the address; flags the duplicate
  `Token.js` copy and the event ABI being committed through `outputs`.

## Contradiction check (deep step 3)

- **Codex** (resumed): `conditional approve` — seven findings, all verified and applied: alias
  importers missed in Phases 1.2 and 2.2 (`note-schemas.test.ts`, `known-artifacts-order.test.ts`,
  `default-tokens.test.ts`, `execute.fixture.ts`, `OperationCard.wire.test.ts`); two aztec-runtime tests
  resolving aztec-standards; `behavior-gating.test.ts` pins the canary inventory exactly; the sample
  rationale overstated (O3 gains a freeze option); the backup shedding order was reversed; PublicChecks
  is not preloaded (HandshakeRegistry measured unchanged, `0x2169…`); the account has no SLSA record.
- **Gemini** (resumed):
  `GEMINI: unavailable (limit in=77190 out=13003 cached=2440916 tree=changed)`. Out for this loop.
  `tree=changed` attributed: the driver appended to `STATUS.md` at 15:13:12Z after writing the prompt
  file (15:12:59Z); the config/hooks listing found nothing; `config.worktree` never existed.

### Contradiction check — Fable (resumed draft agent, opus)

Verdict: conditional approve. Findings 1, 2, 4 duplicated Codex's (already applied). Verified against the tree and applied:
- 3: `apps/playground/package.json` declares no `@nulo/aztec-runtime`; `phase.ts:93,164,188,207` need the artifact (instance derivation, registration, `Contract.at`). Accepted as D12, with the CLAUDE.md playground-rule amendment in 1.5.
- 5: `typecheck:all` timed again in 2.1, 20% stop rule.
- 6: `incoming-public-transfers.test.ts` carries no `@requires-proverless`; added to 2.3's proverless run.
- 7: `received-display.ts:9` imports `public-events` for a constant, and `artifact-catalog.ts` imports JSON eagerly; one record per module and a per-entry chunk-reach check in Gate B.
- 8: 1.2's e2e coverage stated (1.4 closes it); `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0` for the new playground test.
- 9: ledger sources fixed (D3, D4, D10 marked as Fable's withdrawn draft positions).
Fable's view of its rejected positions: D2 partly holds (costs now listed), D3/D4/D10 hold.

### Triple audit (step 4) — Codex (`codex-3`, session 01a265ba…, gpt-6.1-sol high, read-only)

Verdict: conditional approve. Both findings verified and applied:
- `nightly.yml:210`'s in-browser leg must list the lane's canary files exactly (`behavior-gating.test.ts:1696-1705`); Phase 1.4 now names it.
- Builds write `dist/chrome` and `dist/firefox` (`vite.chrome.config.mts:19`, `vite.firefox.config.mts:19`), not `dist/`; Phase 2.2's one-copy check and Gate B's reach check name both.
No security, assumption or ask findings.

### Triple audit (step 4) — Gemini (`gemini-3`)

GEMINI: answered (neon high rev=d43142b-dirty in=277633 out=49949 cached=3999806 tools=130 6m59s tree=changed)

tree=changed: my own edits to `plan.md` and `lessons/phase-0.md` (applying Codex's step-4 findings) during the run; `find -newer` on the prompt file and `git status` show no other file.

Verdict: conditional approve. Every finding opened at its cited lines; dispositions:
- 1 cross-anchor class equality (demonstrated gap in the test list): third `public-events.test.ts` case and an explicit check. Applied.
- 2 playground reach into all of `@nulo/aztec-runtime` (demonstrated: no Biome override for `apps/playground`): `./artifacts/*.json` export plus a Biome `noRestrictedImports` override. Applied (D12).
- 3a sentinel per entry (plausible): the record test checks the sentinel in `file_map`. Applied. 3b `content-script-validator.test.ts:297-305` scans package dirs only: vendored root added in 1.2. Applied.
- 4 class-commitment wording (demonstrated: `contract_class.js:33` vkHash; `contract_artifact.js:201-225,253` storageLayout derived on raw load; `errorTypes` uncommitted). Corrected.
- 5 `SOURCE-BUILD.md:78` alias count; `layout-identity.test.ts:53-68` title. Applied in 1.3 and 2.3.
- 6 I2 wrapper fallback: no change (the plan's fallback already covers it).
- 7 nightly canary leg: duplicate of Codex's, already applied; plus the canary's agent-runner setup test and `retry: 0` (`frozen-account-canary.test.ts:43-52`). Applied.
- 8 jsdom aggregate (demonstrated: `apps/extension/vitest.config.ts:46,65`): `// @vitest-environment node` on both new tests. Applied.
- 9 `strip-artifact-debug-info.test.ts:49-51` symlink assumption (demonstrated). Applied in 1.2.
- 10 ported builder imports `@aztec-labs/protocol-contracts` (undeclared in the playground) and foundation throws under `bun test` (demonstrated: `private.js:2`, `connect.test.ts:46-47`): `@aztec-labs/aztec.js/protocol` and a plain-`bun` child. Applied.
- 11 exports for the TS records, test-only oracle helper (it reads `node:fs` and `@nulo/resolve-asset`, `artifact-freeze.test.ts:32-45`), JSON import attribute in fixtures. Applied.
- 12 `seed-preflight-metadata.ts:69` also reads `name`: reads each entry's `storageLayout`. Popup reach through `received-display.ts:9`: the sentinel moves to a JSON-free module (Phase 2.2.6). Applied.

### Triple audit (step 4) — Fable (fresh Plan agent, opus)

Verdict: conditional approve (findings 6–9 as conditions). Verified and dispositions:
- 8 (blocking): `scripts/check-no-local-paths.sh:15` allowlists only the account's JSON; the PrivateFPC has 97 runner-home path hits and the Token 132 (counted in the packed tarballs). Allowlist glob added in 1.1.
- 9: `fee-methods.test.ts:184` waits 60 s for the submit toast; prover-ON needs 300 s (`fixtures/transfers.ts:57-59`). Applied in 1.4, plus `waitForTxConfirmation`.
- 10: duplicate of Gemini 10. Resolved by dropping the unit test: `selfpay-phase.test.ts:328-359` sends `fpc-fuel` through the playground helper.
- 11: Biome ignores JSON only (the root holds code).
- 12: the record test pins `0x70a1894e` (`Token.js:133`) and field names against `outputs.structs.events`.
- 13: `frozen.ts` types only, `import type`; the oracle helper is test-only (already applied from Gemini 11).
- 14: typecheck stop rule at 2.2.
- 15: reach criterion stated (entries, contract names, expected changes per phase, one-off script).
- 1: R3 reworded (unleashed's pin and the SLSA source share the owner account; the lockfile integrity `bun.lock:386,432` predates the plan).
- 2: `contract_store.js:87-89` early return on a cached class id: one clause in Known limit 2.
- 3: duplicate of Gemini 4 (already corrected).
- 4: 6.1.0 ids computed with the 6.0.0 stdlib: caveat added to the Fact.
- 5: citation `_extension-network-e2e-lane.yml:72-79,122`.
- 6: I6 added.
- 7: D12 raised as O6 in OWNER-ASKS.md (recommendation: read the wallet's frozen file; alternative: the playground's own copy).
- Proportion note: Phase 1.2.5's test dropped; `register-contract.test.ts:126-134` already pins the own-copy rule.

### Final fresh-context passes (step 5)

- Codex (new session 01a265d3…, gpt-6.1-sol high, read-only): conditional approve, three findings, all verified and applied (add-by-address after dApp registration, `token/service.ts:808-815`; canary total timeout 300 s → 900 s, `fee-methods.test.ts:141`, `frozen-account-canary.test.ts:52`; O6 gates Phase 1.2 step 3 and 1.5's clause).
- Gemini (new run): GEMINI: answered (neon high rev=d43142b-dirty in=261625 out=35984 cached=4200888 tools=115 5m39s). Conditional approve, six findings, verified and applied: the popup also reaches `public-events.ts` via `incoming-transfer/spec.ts:43` (value import of `PublicEventCursorSchema`), so the sentinel move was dropped and deferred to Phase 2.4 before a second entry; Known limit 2 corrected (`contract_store.js:85-100,133-147` persist and reload); canary timeout; the step-4 `SOURCE-BUILD.md` edit was wrong (its "three module aliases" are `detect-node` and two `function-bind`, `listing.md:244-248`) and was reverted; preflight script selects by class; Known limit 6; reach-check markers.
- Verification round 1 (both resumed): Codex conditional approve (O1 line in OWNER-ASKS.md still wrong; `Token::Transfer` marker ambiguous: both Tokens carry it, `noir-contracts.js/dest/Token.js:131`, `aztec-standards/.../Token.js:131`). Gemini: GEMINI: answered (neon high rev=d43142b-dirty in=26588 out=2760 cached=828987 tools=4 0m51s); conditional approve (O1 line; Phase 2.4 must repoint the service-worker importers too; Known limits numbering). All applied.
- Verification round 2 (both resumed): Codex `approve`; Gemini: GEMINI: answered (neon high rev=d43142b-dirty in=6664 out=955 cached=588012 tools=4 0m19s), `approve`.
- No tree=changed on the step-5 runs; I edited no file while a leg ran.

## Revision 2 (2026-12-11, after the owner's answers)

The owner reversed D1 (tokens: artifacts beside the signed list, one entry per class) and D3 (the
PrivateFPC package stays and freezes its own artifact). Evidence gathered for the revision, at dev
`9e0609210` (the two commits since `d43142b30` touch no artifact path):

- **Linker probe (demonstrated, Bun 1.4.2, isolated linker).** Scratch trees under the lane's cache dir,
  `bun install --lockfile-only --ignore-scripts`, then a full `--ignore-scripts` install for two of them:
  (a) a workspace declaring `aztec.js`, `stdlib`, `protocol-contracts` 6.1.0 plus
  `private-fee-juice@6.0.0`; (b) the same without `protocol-contracts` (the playground's shape); (d) a
  two-workspace monorepo of (a) and (b); (e) `private-fee-juice` with no Aztec package. In (a), (b), (d)
  Bun printed `warn: incorrect peer dependency "@aztec-labs/<pkg>@6.1.0"` per peer, the lockfile held no
  `@aztec-labs/*@6.0.0`, and `readlink -f` from the package's peer links and from the workspace's links
  reached the same `node_modules/.bun/@aztec-labs+<pkg>@6.1.0+<hash>` entries. In (e) the peers resolved at
  6.0.0. So the runbook Gotcha ("the isolated linker nests that version's generation beneath it") and the
  residue check's header ("only re-binds … when the consuming workspace DECLARES") do not hold on 1.4.2 for
  a peer already in the workspace's tree. The plan corrects both in Arc 1.
- **Raw digests.** `private-fee-juice@6.0.0` `target/private_contract-PrivateFPC.json` sha256
  `bc1e27b0…9bde` (unleashed's pin); its `dist/target` copy `446a94b5…cf1f` (equal without `file_map`, as
  `protocol-fpcs.test.ts` asserts); `aztec-standards@6.0.0` Token `f18cccf8…43e0`. aztec-standards declares
  no `dependencies`, `peerDependencies` or `exports`.
- **Sizes.** Standards Token raw 5,098,645 B, gzip 2,002,527 B (stripped gzip 1.20 MB per recon). v1.3.0
  zips: Chrome 37,149,784 B, Firefox 37,149,938 B.
- **aztec-standards 5.2.0 Token** (packed read-only): `ORACLE_VERSION_MAJOR = 30`, minor 8, so it serves
  as the oracle-refusal fixture for the download path. 6.0.0 ships `dripper-Dripper.json`, a real artifact
  the bundle lacks, for the download-and-resolve test.
- **npm (2026-12-11).** `@aztec-labs/aztec.js` latest 6.1.0 (published 2026-11-24); dist-tags show
  `6.2.0-nightly.20261211` only. `aztec-standards` latest 6.0.0. `private-fee-juice` releases: 5.0.1,
  6.0.0 and canaries.
- **Store policy text** (fetched 2026-12-11 into the lane cache): Chrome's program policies, Additional
  Requirements for Manifest V3, items 1–4 (quoted in the plan); Chrome's remotely-hosted-code migration
  page ("It *does not* include data or things like JSON or CSS"); Chrome's dashboard privacy page ("Extensions
  that call remote code and do not declare and justify it … will be rejected"); Firefox Add-on Policies, last
  update Dec 01, 2026, § 4 and § 3.1. Cloudflare Workers static assets: 25 MiB per file.
- **Recon (one Sonnet Explore agent).** Wallet list path (`parse.ts:92-95` ignores unknown keys in wallet
  mode, `:244` refuses an unknown format, `:296-311` skips unbundled classes), the host (`check.ts:18`
  serves two files only), the PXE store (encrypted SQLite on OPFS per profile and chain; no artifact size
  bound in the wallet), backups (`normalize.ts:338-379` sheds app classes first), the add-token strings
  (`useTokenImport.ts:59`), the Send caveat (`publish-facts.ts:65`, `send.vue:451,956`) and the policy
  sentences. A drifted citation found on the way: `remote-code.md` cites `offscreen/index.ts:109`, now a
  closing brace (the messaging listener is at `:24`); Arc 4.3 refreshes it.
- **Not done:** no public node was read (the rules forbid it); the nodes' 6.1.0 versions stay the
  orchestrator's reading.

### Revision 2 review (one prompt file to both legs)

- Codex (`gpt-6.1-sol`, high, read-only), session `01a2665a-ccc5-…`: conditional approve. Blocking F1 (seeding
  simulates private metadata getters under the account before any check: `descriptors.ts:150-169`,
  `token/service.ts:859-907`, `seeder.ts:655-676`), F2 (upstream keeps the first copy of a class:
  `contract_store.js:85-100,133-147`), F3 (the first-digest rule had no durable home), F4 (cache unbounded
  over successive lists). Should-fix: download deadlines and isolation; the mutation gate (a flag change keeps
  the class id); the store-policy framing. Q4 and Q5: no finding. All verified at the cited lines; applied.
- Gemini: `GEMINI: answered (neon high rev=30c7f67 in=280955 out=62504 cached=3961141 tools=100 9m8s)`.
  Conditional approve. Blocking Q1-1 (= F1), Q2-1 (= F3), Q2-2 (= F2), Q3-1 (`read-capped.ts:15-39`
  returns decoded text, so hashing it is not hashing the wire bytes; no deadline), Q4-1 (pins read from one
  workspace while three declare the package; today all three resolve one store entry, checked with
  `readlink -f`, but a later peer context could split them, so the digest is read from each). Should-fix,
  applied: fake balances and history in § e, the floor bound, backup shedding and restore through the
  `listed` source, classes pushed at host start (`token-list/service.ts:127-132` loads without an event), the
  e2e host's flattened `_headers` (`fixtures/token-list.ts:145-150`), per-entry tolerance, citations
  (`privacy.md:451`, `selfpay-phase.ts:83`, `pxe/artifact-debug-info.ts`). Not applied: Q4-2 (a unit pin of
  `PrivateFPCContract.artifact`): the fixture and the playground refuse a non-canonical derived address at
  run time (`fixtures/aztec.ts:638`, `phase.ts:99`). Gemini's claim that a material privacy bump forces
  re-acceptance does not hold: CLAUDE.md § Terms acceptance derives status from the Terms alone.
- No `tree=` mark; no file was edited while either leg ran.
- A first resume call was started with a mistyped follow-up path while the prompt file was still being
  created; `resume-agy.sh` refused it before sending (the run dir gained no turn files, checked by listing
  it). The real resume followed. Write the follow-up file, then start the call, never in parallel.
- Verification round (both resumed once on one follow-up file):
  Codex: F1–F4 fixed; one new blocking finding, verified: the Q4-2 disposition cited run-time guards that do
  not exist (`fixtures/aztec.ts:645-653` funds whatever the wrapper derives; `phase.ts:95-99` compares only
  optional input). Applied: the fixture asserts `PRIVATE_FPC_ADDRESS` before registering or funding (Phase
  1.2); the disposition corrected. Not re-verified by a second resume (one per leg, as briefed).
  Gemini: `GEMINI: answered (neon high rev=77abcde in=53804 out=7206 cached=900914 tools=4 1m6s)`, `approve`;
  its note that an on-demand download should join the whole prefetch was applied (§ c).

## Revision 3 (2026-12-15, after the owner's answers to O9–O11)

Facts re-read at dev `e18514c70` for the revision (one Sonnet explorer for storage, resets and
backups; the driver checked each cited line):

- **Who holds the routine key.** `nulo-ci-1` is the `TOKEN_LIST_SIGNING_KEY` secret of the `token-list`
  environment, read in one step of `sign`, which runs from `dev` after the owner approves the run
  (`publish-token-list.yml:13-16,69-104`); the seed also lives in the owner's 1Password vault
  (`infra/token-list/README.md` § Keys). `nulo-recovery-1` is offline. A release that drops a key
  discards a kept list it signed (`packages/token-list/src/keys.ts:9`, `token-list/service.ts:184-196`);
  until then the leaked key verifies, and no sequence the recovery key signs can be guaranteed above one
  the leaked key signs.
- **What the approval binds today.** `prepare` summarizes and `sign` refuses any other
  `listSha256({ tokens, flagged, priceFeeds })` (`summary.ts:189`, `sign.ts:23-24,77`,
  `--expect-tokens-sha256`). A class entry outside that digest would be signed unreviewed, so the revision
  extends it (D24).
- **Older readers.** Wallet mode ignores unknown keys (`parse.ts:90-96`), accepts an unbundled class at
  parse (`:190`) and skips it in `selectEntries` before the 16-per-chain cap (`:305-306`); an unknown
  `format` refuses the list (`:244`); the envelope is capped at 64 KiB (`envelope.ts:15`).
- **Storage.** The list's state is `nulo:core:token-list`, a plaintext described JSON key
  (`stored-shapes.ts:244`, census `root-census.test.ts:27`, goldens stamp 0). The registry and its scans
  cover `chrome.storage.local` only. The offscreen document has no `chrome.storage`
  (`offscreen/index.ts:94`). Every OPFS removal is under `pxe/` (`opfs-store.ts:245-316`; the orphan sweep
  `pxe/service.ts:261-297`; chain purge `:770-805`; profile erase `:857-870`). No backup slice names a
  device-wide root (`backup-migration-registry.ts:204-224`); `account-state` caps at 32 contracts a
  network and a 40 MiB slice under a 64 MiB file (`normalize.ts:43-60`, `full-backup-helpers.ts:32`).
  `unlimitedStorage` is granted (`manifest.config.ts:46`).
- **Decision D20** (the record in `chrome.storage.local`, the files in OPFS): the registry, goldens,
  census and migration rule bind only `chrome.storage.local`, and the list's trust state already lives in
  the token-list service; a pair enters the record only after the host verified its file, so a list cannot
  block a future class by pinning a digest no real file has. Revision 2 had the record in OPFS beside the
  files, outside every shape guard.
- **O13.** Revision 2's ceilings (8 classes × 16 MiB) allow 128 MiB per device; about one class arrives
  per Aztec line (I3). A 7-day first-seen wait was weighed: it is the only cheap bound that changes what a
  stolen key achieves (a release can drop the key first), but it delays every new device, including the
  default tokens on a network whose tokens use a listed class. Put to the owner with B recommended.
- **O12-4 re-judged.** With no second key, dropping the note still holds: its claim would be false for a
  listed class (the file is checked against the signed list and its class recomputed), it would mark
  default tokens, and the stolen-key case it would warn about controls the token's name too.

### Revision 3 review (one prompt file to both legs, each resumed once)

- Codex (`gpt-6.1-sol`, high, read-only), session `01a27ad6-244d-…`: conditional approve, F1–F7; round 2
  conditional approve (items 1–3, 5, 7–10 fixed; 4 a new gap: a delisted class with its file gone could not
  restore after a chain reset; 6 editorial). Applied; not re-verified by a third call.
- Gemini: `GEMINI: answered (neon high rev=e18514c-dirty in=587582 out=31629 cached=3749905 tools=98 4m41s tree=changed)`.
  `tree=changed` attributed: the driver appended to this file during the call; the render subagent's
  untracked capture kit under `apps/extension/capture/` (scratch, removed before any commit); git config
  and hooks digests unchanged. Conditional approve, F1–F7; F1 (the record survives rotation), F2 (the
  message bound), F3 (`own ?? artifact`), F4 (other privacy sections) blocking; all verified and applied.
- Gemini round 2: `GEMINI: answered (neon high rev=e18514c-dirty in=413736 out=5519 cached=720670 tools=3 1m8s)`,
  `approve`, editorial carryovers applied.
- The plan had cited closed known limit #355 (large dApp registrations over the secure-message bound) as
  if it covered the service worker ↔ host messaging; it does not. Read the issue before citing it.

## The answers of 2026-12-18 (recorded at dev `7f5d8a937`)

The owner answered O13, Chrome's declaration and the Privacy Policy version in chat, and the rest on
decision page 217 (signed 14:40Z). Quotes are in `OWNER-ASKS.md` § Answered and the ledger (D25–D30).
Evidence gathered for the record (scratch under the lane's cache dir; nothing committed but this file
and the plan):

- **The signed sentences equal § g.** Each of the fifteen sentences on the page was searched in § g with
  whitespace and backticks normalized: thirteen match as one string, and the two composite ones (the
  Firefox note that "gains" a sentence, and privacy § 2's replacement) match in their parts.
- **The three sample contracts, measured.** `@aztec-labs/noir-contracts.js@6.0.0` as installed: Token
  7,513,407 B raw (132 runner home paths in `file_map`), NFT 2,762,539 B (128), FPC 1,796,600 B (102);
  12,072,546 B together. Stripped as `withoutDebugInfo` strips (raw deflate, level 6): 3,977,569 →
  2,365,995 B, 646,020 → 316,592 B, 250,075 → 122,648 B; 4,873,664 B unpacked, 2,805,235 B compressed.
  v1.4.0's Chrome zip (37,164,329 B, sha256 matching the release's `SHASUMS256.txt`) ships them as one
  chunk each: Token 3,942,876 / 2,366,612 B (stripped by the build), NFT 2,274,414 / 758,219 B and FPC
  1,556,515 / 437,456 B (not stripped); 7,773,805 B unpacked, 3,562,287 B compressed (9.6 % of the zip).
  The only production importer of the three is `pxe/artifact-catalog.ts`, so copies that replace those
  imports leave the bundle's size unchanged while the line is 6.0.0.
- **Why the samples cannot be held like aztec-standards.** `noir-contracts.js@6.0.0` declares
  `dependencies: { "@aztec-labs/aztec.js": "6.0.0", tslib }`, so holding or aliasing it at 6.0.0 beside a
  later line locks a second Aztec generation, which `scripts/aztec-hold-residue-check.ts` refuses
  (`HELD_ROOTS` empty; the header names the prover path's `instanceof` check). aztec-standards declares no
  dependency, which is why Arc 2 could hold it (revision 2, b).
- **Notices.** A file copied under a workspace's `src/` is first-party to the module walk
  (`packages/third-party-notices/src/packages.ts:40-44`), so it needs a `DERIVED` record
  (`packages/third-party-notices/README.md` § Known limits); the package's own `OVERRIDES` entry names the
  aztec-node `LICENSE` at `v6.0.0` and the existing `aztec-node.Apache-2.0.txt`.
- **O13 A against revision 3's review.** The 8 MiB ceiling was the review's answer to an artifact crossing
  the service worker ↔ host messaging (§ Revision 3 review); 16 MiB is not shown to fail, so Phase 4.1
  measures it and stops for the owner on a red rather than lowering his ceiling.
- **Home already draws pending rows from the list.** `seedsFromList` (`default-tokens.ts:31`) passes every
  snapshot entry to the seeder, whose status (`seeder.ts:683`) Home turns into a pending row named from
  the list's entry (`home-slots.ts:87-91`) until the token lands; Holdings reads no seed status. So a
  listed-class token would show on Home as soon as Phase 3.1 keeps it, whatever its class: Phase 4.2 keeps
  it out of `getSeeds()` until its class verified, and Phase 5b widens that only for runnable classes in
  flight. The page's item 6 said a listed token appears "once Nulo has checked it"; on Home a default of
  the bundled class already shows before the check.

### Review of the record (one prompt file to both legs)

- Codex (`gpt-6.1-sol`, high, read-only), session `01a289ac-ce92-…`: conditional approve. Should-fix, all
  verified and applied: the release-order rule let a wallet on an Arc 4 release without Arc 5 meet the
  declined refusal once a later list named a class (Arc 4 now merges together with Arc 5); Arc 6 claimed
  the chunk rule and the registration-size scan already cover copied files (`vendor-chunks.ts:20` and
  `content-script-validator.test.ts:297` read `node_modules` only; both are extended); "no canary" said a
  sample class runs only on a dApp's call (a person's add by address runs it too, `useTokenImport.ts:159`),
  and Known limit 3's retirement implied the pins prove execution (I1 says they do not).
- Gemini: `GEMINI: answered (neon high rev=22d83d1-dirty in=256626 out=58268 cached=3572313 tools=81 7m56s tree=changed)`.
  `tree=changed` attributed: the driver applied Codex's findings to `plan.md` and `OWNER-ASKS.md` during
  the call; `git status` shows no other path and the config, `info/exclude` and hooks listing found
  nothing (`config.worktree` never existed). Conditional approve, eleven findings, each opened at its
  cited lines. Applied: D30 cited D29, which the owner never saw (now D25–D28), and Arc 6 was cleared to
  start although his O3 reason names contracts that are not the samples (O15, Arc 6 waits on it); Send's
  note dropped on the device-wide verified set, against § c's per-store rule (5a takes a per-store set);
  Home's existing pending rows would show unrunnable and pending listed classes (4.2 filters `getSeeds()`);
  the strip plugin fails the build on a listed file it never transforms, and `SOURCE-BUILD.md` lists
  vendored inputs; § c's prefetch join conflicted with the caller-owned wait (the add path does not
  join); three tests that read the package, the `DERIVED` name and literal tag, the nested allowlist
  glob; two leftover phrases. Duplicate of Codex: the release order. Not applied: the quotation marks on
  items 5 and 7, which are the page's own option labels (`items.json`), verbatim.
- Round 2 (both resumed once on one follow-up file): Gemini
  `GEMINI: answered (neon high rev=22d83d1-dirty in=43008 out=7031 cached=835809 tools=5 1m3s)`, `approve`,
  one carryover (the index line still read Arc 6 as ready). Codex conditional approve: the same index
  line, and O15's option A promised that sample NFTs stay addable by address, which the add screen refuses
  for any contract without a decimals getter (`token/utils.ts:21`, `useTokenImport.ts:163`). Both applied;
  not re-verified by a third call (two rounds, as briefed).
