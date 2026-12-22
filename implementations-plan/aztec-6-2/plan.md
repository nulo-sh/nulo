---
plan: aztec-6-2
tier: mid
status: revision 4; A0 merged (#2104), A1 built as a draft PR that waits on the upstream bb release, the 7-day gate and OWNER-ASKS O1; A2 follows the merge
base: dev @ 7cb3adeb3
trunk: dev
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
decision_panel: on (lane panel: Codex, Gemini, an Opus lens; the driver decides and records both views)
post_implementation_standard: implementations-plan/README.md § Post-implementation standard, at 7cb3adeb3
---

# Aztec 6.0.0 → 6.2.0, with the Testnet sponsor frozen

## Status

Revision 4 (2026-12-22). A0 is on `dev` (#2104). A1 is built on `aztec-6-2-bump`, with A0s folded in, as a
draft PR (Phases 5–7, results in [lessons/phase-5.md](lessons/phase-5.md)). It merges only when all of these
hold: the `AztecProtocol/aztec-packages` release `v6.2.0` exists, so the prover-ON canary jobs can run; that
release and both owner packages are 7 days old (the packages from 2026-12-29T17:24Z); the Testnet probes of
A1.1 are run and read unchanged; [OWNER-ASKS.md](OWNER-ASKS.md) O1 is answered. A2 follows A1's merge.
Recon: [recon.md](recon.md).

## Owner decisions (verbatim)

- **Rule (2026-12-11):** "yeah, no bump until 6.2.0 aztec.js exists, but all the other work we've talked
  about (freezing artifacts) should go in either way."
- **Q1, the SponsoredFPC (2026-12-21):** "Freeze 6.0.0 artifact (Recommended)", the option reading "Vendor
  the 6.0.0 bytes like PrivateFPC, so the address stays the same. E2E setup funds that address on the 6.2.0
  sandbox."
- **Q2, timing (2026-12-21):** "Prep now, merge later (Recommended)", the option reading "A lane builds the
  part that installs nothing (arc A0) now, staged on a branch. The pins merge once your packages and the bb
  release exist and clear 7 days."
- **Q3, tagging between a person's own accounts (2026-12-21):** "Accept upstream's default", the option
  reading "Take the handshake default without measuring." No hook, no measurement step.
- **Q4, the in-place update across lines (2026-12-15):** "do (4) we should have done it previously to the
  release, shouldn't we!? i thought it was part of the release skill": the live in-place update from v1.4.0
  runs for this bump, beside the replay.
- **Bump class.** The recon the owner answered Q1–Q4 on classified 6.0.0 → 6.2.0 as version-only (the
  Testnet `rollupVersion` unchanged). These answers authorize Branch A of the `aztec-update` skill only
  while A1's Phase 0 probe still reads an unchanged `rollupVersion`; a moved one stops A1 for the owner.

UI impact: none in A0 (the sponsor keeps its address and bytes). A1 changes what a stock 6.2.0 sandbox
shows for the default sponsor: OWNER-ASKS O1.

## Outcome & Quality Bar

- **For whom.** A person on Testnet who pays a fee through the default sponsor; a developer on a local
  sandbox; the maintainer who takes the next Aztec line; CI, which must prove the bump.
- **Excellent looks like.**
  1. Across the bump the sponsor's address is `0x2d8fff…69d3` on every build, proven by the existing
     address pin with zero literal edits, and a 6.2.0 sandbox pays through it prover-ON in the e2e.
  2. Each held or frozen artifact has one pin set of independent literals (raw sha256, class id, oracle
     major); a bump that moves its bytes goes red before anything ships.
  3. A0 keeps wallet behaviour on 6.0.0: the same artifact bytes, class id, address and fee flow. What it
     changes on purpose: one notices record, the copy's chunk name, the service worker no longer importing
     `noir-contracts.js`'s SponsoredFPC module, CI's Node.
  4. A1 is the skill's runbook plus this plan's deltas; a later session re-derives nothing.
- **Good enough.** The sample Token, NFT and FPC classes follow the line until artifact-lines-1 Arc 6 freezes
  them; A0 builds only the parts of Arc 6's design one file needs.

## Arcs

| Arc | Branch | What | State in this run |
|---|---|---|---|
| A0 (merged, #2104) | `worktree-aztec-6-2` | plan; the SponsoredFPC freeze; `randomness` redacted in logs; CI on Node 26.15.0; the skill | on `dev` |
| A0s | `aztec-6-2-staged`, then A1's first three commits | the event seam's `randomness`; the 6.2.0 installer and noir pins; the notices at the v6.2.0 tags | folded into A1 |
| A1 | `aztec-6-2-bump`, off `dev` | pins, patches, lockfile, compile fixes, e2e sponsor, canaries, the cross-line update | draft PR, held as § Status says |
| A2 | after A1 merges | the `@nulo-sh` lockstep version and digests; the owner dispatches the publish | after merge |

## Architecture & Implementation

### Principle

Deployment-bound bytecode never follows the line (artifact-lines-1's principle). The SponsoredFPC's address
commits to its class, and the class to its bytecode, which `noir-contracts.js` recompiled at 6.1.0 and again
at 6.2.0. The Testnet instance at `0x2d8fff…69d3` was deployed from the 6.0.0 bytes and is the one the wallet
offers, so the wallet keeps those bytes. Their oracle major is 33, the 6.2.0 PXE's too (recon), so the PXE
admits them; only a prover-ON sponsored send proves they run (A1.7).

### A0.1 — the frozen SponsoredFPC

- **Copy.** `packages/aztec-runtime/src/pxe/frozen-samples/6.0.0/sponsored_fpc_contract-SponsoredFPC.json`,
  byte-exact, taken from the `@aztec-labs/noir-contracts.js@6.0.0` tarball whose sha512 equals `bun.lock`'s
  (checked 2026-12-21; the installed file is identical). sha256 `a7b23361aab52628615efdf519ddf9a38a8090aac274a05738e0dbaa83bf5536`,
  class `0x233391319da4f9877f724afd66d93a2d0dbb4a288f41e99093dbb30f41ee3335`. The directory is the one
  artifact-lines-1 Arc 6 named for the sample copies (its D29); this plan creates it with one file.
  `PROVENANCE.md` beside it: package, file, tarball integrity, publisher, copy command, sha256, class id,
  address, and that the file never moves with the line.
- **Loader.** `packages/aztec-runtime/src/pxe/frozen-samples.ts`, outside the copy directory:
  `FrozenSponsoredFPCArtifact = loadContractArtifact(json)`, the JSON imported `with { type: "json" }`
  (as `pxe/public-events.ts:46`), so a Node-run fixture can import it in A1. No exported pin constants.
  Exported as `@nulo/aztec-runtime/frozen-samples`.
- **Readers.** `artifact-catalog.ts`'s `sponsoredFpc` key and `apps/extension/.../fpc/protocol-fpcs.ts`'s
  `deriveSponsoredFpc` read the loader; `known-artifacts.ts` derives its instance from the catalog entry, as
  now. One parsed object serves all three, so `known-artifacts-order.test.ts` keeps its identity checks
  against the loader's export.
- **Pins.** `packages/aztec-runtime/src/pxe/frozen-samples.test.ts`, `// @vitest-environment node` (bb.js
  breaks under jsdom): the raw sha256, the loaded class id and the oracle major equal to the installed PXE's,
  each an independent literal, as `held-artifacts.test.ts` holds its own. `protocol-fpcs.test.ts` keeps its
  address literal unedited; its comment names the frozen copy.
- **Build guards (Arc 6's list, for one file).** Biome excludes `packages/aztec-runtime/src/pxe/frozen-samples`
  (the directory, for every later version); `scripts/check-no-local-paths.sh` allowlists
  `packages/aztec-runtime/src/pxe/frozen-samples/*/*.json` (the `file_map` holds upstream CI build paths);
  `vendor-chunks.ts`'s artifact rule also names a chunk for each JSON under `frozen-samples/<version>/`,
  by version and file, so the copy ships as its own chunk as the package's file does today;
  `content-script-validator.test.ts`'s registration-size test reads `frozen-samples/*/` too; one `DERIVED`
  notices record for the frozen copies, named for the copies, not the package (Apache-2.0, aztec-node
  `LICENSE` at the literal `v6.0.0` tag, the existing text, version and integrity in its note) with its
  `expected-minimum.txt` line; `apps/extension/store/SOURCE-BUILD.md` lists the copy beside
  `SchnorrAccount.json`.
- **Not in A0.** The e2e fixtures and the playground still derive from the package (the same address on
  6.0.0); only a 6.2.0 sandbox proves what they need (A1.5).
- **Arc 6 handoff.** Arc 6 adds its three files here and its names to this `DERIVED` record; once no
  production module imports `noir-contracts.js`, its `OVERRIDES` entry goes (`generate.ts:257-261`).

### A0.2 — `randomness` in logs

`randomness` joins `REDACTED_KEYS` (`apps/extension/src/wallet/logger/utils.ts`), one spelling for both
cases, with a test row. `NoteDaoSchema` already carries a note's randomness, unredacted, against CLAUDE.md
§ Logging policy's rule for sensitive fields; A0s adds an event's. No log call passes either today.

### A0.3 — CI on Node 26.15.0

`setup-aztec/action.yml` installs `node-version: 26.15.0` (exact: a major alone takes a runner's cached
26.x first, possibly below 6.2.0's minimum 26.12.0); `docker-ci-like.sh` pins `v26.15.0` with its
`SHASUMS256.txt` hash, and its comment loses the 24.15.0 figure. `setup-aztec-pins.test.ts` gains a check
that the docker runner's Node equals setup-aztec's. 6.0.0's installer needs Node ≥ 24.15.0, so 26.15.0 serves
both lines. Only the jobs that call `setup-aztec` move (the network lanes, nightly, release, soak);
`_unit-tests.yml` and `publish-packages.yml` keep theirs (6.2.0's `engines` is `>=24`). The owner's test-runtime
bars of 2026-10-23 name the unit and component layers, not the Puppeteer e2e runner, so the coverage is the
required network lanes on both browsers on A0's PR. A red lane on 6.0.0 moves this commit to A0s.

### A0.4 — the skill and docs

`.claude/skills/aztec-update/SKILL.md`: the SponsoredFPC joins the held artifacts in Phase 0's oracle-major
check and in the drift detector; the setup-aztec Node rule (an exact pin at or above the manifest's
`node:`, the docker pin equal); a bump that moves the PXE line runs the live in-place update from the last
release on both browsers beside the replay (Q4); an sqlite3mc move re-reads what the amalgamation compiles
in. `UPDATE.md`'s generation-dependent sponsor paragraph names the frozen address.

### A0s — staged, red until the 6.2.0 install

1. **Event seam.** `PackedPrivateEventSchema` gains `randomness: Fr.schema`; the `view-executor.test.ts`
   fixture gains the field. A 6.0.0 PXE sends none (every 6.0.0 read fails); at 6.2.0 its absence fails
   `satisfies ZodFor<PackedPrivateEvent>`.
2. **Installer pins.** `installer-pins.sha256` replaces `6.0.0/install`, `6.0.0/versions` and noir
   rc.3's tarball with 6.2.0's and noir 1.0.0's (full hashes in recon.md); Foundry stays. The 6.2.0
   installer differs only in `VERSION=`.
3. **Notices at v6.2.0.** The two tags, `NOIR_COMMIT` `275d3ab1…`, the seven `reviewedVersion`s and the
   l1-artifacts `VENDORED` trigger; `texts/noir.MIT.txt` from the new commit; sqlite3mc 2.6.1, SQLite
   3.54.0, Emscripten 6.0.3, the zip and its sha256, the bundle header from the 6.2.0 `sqlite3.js`; a
   libsodium (ISC) component under the `sqlite3.wasm` trigger, `texts/libsodium.ISC.txt` and its minimum
   line. The frozen copies' `DERIVED` record keeps `v6.0.0`.

A0s gets no PR: a red PR reruns both network lanes on every push, and each fails at `install.sh`.

### A1 — the bump

A1 runs the `aztec-update` skill's Phase 0, Phase 1 and Branch A in full. Preconditions: presto and
private-fee-juice 6.2.0 published as § What A1 needs says; an aztec-packages `v6.2.0` GitHub release
carrying bb; the presto-server binary pinned in `_extension-network-e2e.yml` fetches that bb; each new
input, the noir 1.0.0 tarball included, 7 days old (Q2); O1 answered. Beyond the skill:
1. **Phase 0**: the bump-class probe (above); `0x2d8fff…69d3` still holds Fee Juice on Testnet (read-only).
2. **Pins**: the skill's `rg -l '6\.0\.0'` sweep (today 20 extension, 13 aztec-runtime, 8 playground, 5
   wallet-bridge, 3 wallet-crypto, 2 schema-patch, 1 rpc-proxy, aztec-standards excluded and held);
   `store/listing.md` and `store/SOURCE-BUILD.md` patch versions; `store/remote-code.md` citations
   (`store-listing.test.ts`); `UPDATE.md` 6.2.0 section with the `NoteDaoSchema` diff.
3. **Patches**: the noir pair renamed and proven by diff; the pxe patch re-created with `bun patch`.
4. **Compile and source pins**: `AppTaggingSecret`'s `deliveryMode` in `logger/utils.test.ts:109` and
   `app-facing-results.fixtures.ts:98`. Q3: each `handshake-delivery.sources.test.ts` pin rewritten to the
   6.2.0 text must still assert the same behaviour (a sender PXE without the recipient's keys tags through a
   non-interactive handshake; a keyless scope only warns); if either changed, stop.
5. **E2E sponsor**: the sandbox spawn env in `global-setup.ts` gains `PREFUND_ADDRESSES=0x2d8fff…69d3`
   (6.2.0 `node-lib` `config/index.js:13-18`: Fee Juice at genesis, local network only), so no bridge or
   claim; never on 6.0.0, whose genesis already funds that address. Harness setup keeps paying through the
   line's genesis sponsor (`createSponsoredFeeOptions`); a separate helper names the wallet's sponsor for
   `sponsoredFpcAddress` and `tx-sendTx-sponsoredFpc.test.ts:74`. `fee-sponsor-funding.test.ts:272-375`
   (the playground's salt-0 sponsor, expected "Nulo verified") meets the line's sponsor at 6.2.0: the
   playground's app-sponsored path takes a sponsor address the wallet already holds, staying generic, or
   the spec asserts the line's sponsor as an app's own; A1 picks with the panel.
6. **Lockfile ritual** as the skill, plus: the root `overrides.zod` deleted (all six declare `~4.6.7`), one
   patched zod, a clean `bun audit`; acks that reopen "at the next Aztec bump" re-triaged.
7. **Gates**: `test:all`, `lint`, `typecheck:all`, `test:ci-gating`, `test:release`, the four builds, the
   drift detectors green unedited (`protocol-fpcs.test.ts` both halves); prover-ON on both browsers, with the
   skill's local presto procedure: the three canaries plus `tx-sendTx-sponsoredFpc.test.ts` and
   `fee-methods.test.ts` (no canary pays through the sponsor); Q4 below; the PR labelled
   `e2e:extension-network` and `e2e:extension-smoke`.
8. **Q4, the cross-line update.** From the A1 head: `build-update-candidate.sh <browser>`, then
   `NULO_E2E_UPDATE_FROM=v1.4.0` with `update-in-place.test.ts` on the runner's 6.2.0 sandbox, then
   `update-replay.test.ts`, on both browsers. The e2e README says the live scenario needs the release's line;
   here v1.4.0 runs against a 6.2.0 node, as it does against Testnet's newer nodes today. If v1.4.0 cannot
   populate there, stop and report. The proof that a 6.0.0-written encrypted store opens is a fresh
   projection, not the rendered value: the page's first paint is the cached `chrome.storage.local` row
   (`tokens/[id].vue:80-83`), so `update-in-place.test.ts:408-409` passes on a store that never opened. A1
   adds `waitForFreshBalanceRow` (`fixtures/tokens.ts:296`, through the service on a production build) to
   `verify()`: the baseline `updatedAt` is read inside `verify()` once the candidate runs (a pre-swap baseline
   lets a late release-side refresh pass), then a newer one with the exact raw balances; the helper's service
   adapter (`tokens.ts:273`) keeps `syncFailure` and its acceptance refuses one. Shown red once, at that
   assertion, by a throwaway candidate whose store open fails, never committed.
   `opfs-store.test.ts` pins only the schema stamp, on a fake store.

A2, after A1 merges: `scripts/publish/readme/*.md` to 6.2.0, rehearse the lockstep version and record its
digests (`scripts/publish/README.md` § A later version), hand the owner the `publish-packages.yml` dispatch.

### The outside inputs (checked 2026-12-22)

- **presto 6.2.0** (published 2026-12-22T00:24Z, SLSA provenance from `alejoamiras/presto`): `dist` and `src`
  equal 6.0.0's; its six Aztec dependencies are exact at 6.2.0. Its npm metadata carries no
  `x-aztec-version`, and nothing here reads one there: the SDK sends its bb.js pin as that header, and
  `vite.shared.ts` reads the extension's own bb.js pin. It depends on `presto-core` 1.3.0, so the extension's
  direct pin moves from 1.2.1 to 1.3.0 (D14).
- **private-fee-juice 6.2.0** (2026-12-22T17:24Z, SLSA provenance from `alejoamiras/ecosystem-tooling`): both
  PrivateFPC files are byte-equal to 6.0.0's at the paths `PRIVATE_FPC_FILES` names; salt `0x…01`, address
  `0x0516…6915`; exact peers at 6.2.0; `held-artifacts.test.ts` and `protocol-fpcs.test.ts` green, unedited.
- **The upstream `v6.2.0` release does not exist** (the tag does; `releases/tags/v6.2.0` is 404, the latest
  release is v6.1.0). One consumer needs it: `presto-server`, which downloads `bb` from it. So CI's two
  prover-ON `canary` jobs and a local native-proving run wait for it. Nothing else does: the hash-pinned
  installer takes its files from install.aztec-labs.com, noir, Foundry and npm, and the sandbox boots.

### Alternatives not taken

Following 6.2.0's sponsor or offering none (Q1 b, c): the owner chose the freeze. Holding
`noir-contracts.js` at 6.0.0: it pins `aztec.js` 6.0.0 exactly, a second generation in the prover path
(Arc 6, D29). The copy's location and the e2e funding: D1, D10.

## Security & Adversarial Considerations

- **A swapped artifact.** The copy's bytecode runs inside a person's transaction (the sponsor's private
  call in setup), and its function flags sit outside the class id. The raw sha256 pin catches any byte, the
  class id and the address any code change; the pins are literals in the test, never imported from the
  loader. The copy was checked against the tarball `bun.lock` names. `@aztec-labs/*` carries no provenance
  attestation, only the registry signature. A red pin holds; never re-pin.
- **Funds.** A wrong or unfunded sponsor fails a sponsored send; it moves no funds. The PrivateFPC (Fee Juice
  credit, unrecoverable on a wrong address) is untouched in A0 and pinned in A1.
- **Privacy.** If Testnet keeps both sponsors funded, the fee payer tells a Nulo transaction from one sent
  through a 6.2.0 dApp's sponsor. OWNER-ASKS O1 carries it.
- **Supply chain.** A0 installs nothing. Node 26.15.0: the docker runner pins its archive's sha256; CI's
  `setup-node` takes Node from GitHub's `node-versions` manifest over TLS with no hash pin, the trust it has
  today (SECURITY.md § Binary dependencies). A1 keeps the 7-day gate, the frozen lockfile and `npm audit
  signatures`. The 6.2.0 installer was diffed against the pinned one before its hash was taken.
- **Least privilege.** No workflow permission changes; the CI pins stay content-addressed.
- **Store encryption.** sqlite3mc 2.6.x decrypts silently wrong on its accelerated ChaCha20 path. The shipped
  `sqlite3.wasm` is the baseline build with no v128 code (recon), and that path needs `__wasm_simd128__`.
  A1's Q4 run reads a 6.0.0-written store through the 6.2.0 PXE.
- **Logs.** `randomness` is redacted by name (A0.2); the seam's parse result reaches only
  `toAppFacingPrivateEvents`, which drops it.

## Assumptions

**Facts** (recon.md has the evidence): the copy derives `0x2d8fff…69d3` and equals the locked tarball's
file; both PXEs' oracle major is 33; the 6.0.0 PXE sends no event `randomness`; the 6.2.0 installer differs
only in `VERSION=`; noir's `LICENSE-MIT` changed one line; the sqlite3mc 2.6.1 zip matches the package and its
wasm has no v128 code; `libchacha20.c` is compiled into the amalgamation; `PREFUND_ADDRESSES` exists at
6.0.0 and 6.2.0; no canary pays through the sponsor; presto 6.2.0, private-fee-juice 6.2.0 and the upstream
release do not exist today.

**Inferences.**
- I1. The 6.0.0 toolchain and the e2e runner work on Node 26.15.0 (bcrypto's rebuild, #997's JSON imports,
  the heap check in `network-setup.ts`). A0's CI proves or refutes it.
- I2. A stock 6.2.0 sandbox does not fund `0x2d8fff…69d3`: its genesis funds the sponsor its own package
  derives (`local-network.js:139-147`). Read in code, not run.
- I3. The frozen SponsoredFPC proves and pays on 6.2.0. A1.7's prover-ON sponsored specs prove it.
- I4. A copied JSON is first-party to the notices walk, so it needs a `DERIVED` record for attribution,
  not for the build to pass (`packages/third-party-notices/README.md` § Known limits).

**Asks**: D1–D15 decided by the lane panel (ledger). O1 is the owner's (OWNER-ASKS.md); O2 is answered.

## Phases

### Phase 1 — the frozen SponsoredFPC (A0.1) and `randomness` in logs (A0.2)
Gate:
- `bun run lint && bun run typecheck:all && bun run test && bun run test:all && bun run test:ci-gating && bun run test:release`, each exit 0.
- `bun run build:chrome && bun run build:firefox`: exit 0; the notices list the `DERIVED` record; one chunk
  named for the copy; no `aztec-labs-noir-contracts-js-artifacts-sponsored…` chunk.
- From the root: `NODE_OPTIONS=--dns-result-order=ipv4first bun run e2e:agent tests/e2e/network/tx-sendTx-sponsoredFpc.test.ts tests/e2e/network/fee-methods.test.ts`: green.
- Layers: lint, typecheck, unit, integration, network e2e.

### Phase 2 — Node 26.15.0 (A0.3)
Gate: `bun run test:ci-gating && bun run lint:actions`, exit 0; then A0's draft PR: both required network
lanes green on 6.0.0 (label `e2e:extension-network` added after open if the filter skips them). Red: move
the commit to A0s and record why.

### Phase 3 — the skill and docs (A0.4)
Gate: `bun run lint && bun run check:plans` (after staging), exit 0.

### Phase 4 — A0s, staged
Gate: `bun run lint` and `bun run --cwd packages/third-party-notices test`, exit 0. Expected red, recorded,
not fixed: `setup-aztec-pins.test.ts`'s installer and manifest checks (they read the extension's 6.0.0 pin),
the extension build's notices refusal, the extension typecheck on the fixture's `randomness` (6.0.0's
`PackedPrivateEvent` has no such key), and every 6.0.0 event read. Each but the last was seen red on
2026-12-21, as listed; the event reads were not run.

### Phase 5 — the line (A1.2–A1.4, A1.6)
Gate: `bun run lint && bun run typecheck:all && bun run test:all && bun run test:ci-gating && bun run test:release`,
each exit 0 (`test:release`'s zip tests need a `zip` binary); the Chrome, Firefox, playground and landing
builds; `bun scripts/aztec-hold-residue-check.ts`; `bun install --frozen-lockfile --force` with no exclude in
`bunfig.toml`; `npm audit signatures` over the moved set; the KAT, freeze, held-artifact and `protocol-fpcs`
tests with no edit. Layers: lint, typecheck, unit, integration.

### Phase 6 — the e2e sponsor (A1.5)
Gate, on both browsers: the three canaries, `tx-sendTx-sponsoredFpc` and `fee-methods` prover-ON;
`fee-sponsor-funding`, `tx-sendTx-feePayer` and `tx-sendTx-noFrom` proverless. Layer: network e2e.

### Phase 7 — the cross-line update (A1.8)
Gate, on both browsers: `update-in-place.test.ts` from v1.4.0 at retry 0, then `update-replay.test.ts`; on
Chrome, the new balance check seen red with a candidate whose store cannot open. Layer: network and smoke e2e.

### A2
Its gate is `scripts/publish/README.md` § A later version.

## Decision ledger

| # | Question | Decision | Rejected | Why |
|---|---|---|---|---|
| D1 | Where the copy lives | `pxe/frozen-samples/6.0.0/` | beside `SchnorrAccount.json`; a new directory | Arc 6 (D29) names it; one set of guards for every frozen copy |
| D2 | E2E fixtures and sandbox funding | A1 | A0 | zero change on 6.0.0; only a 6.2.0 sandbox exercises it |
| D3 | Node 26 | A0, if CI's lanes go green on 6.0.0 | staged | separates the Node move from the line move |
| D4 | Node spec | exact `26.15.0` | major `26`; 26.15.1 | a cached older 26.x fails `install.sh` at 6.2.0; 26.15.1 is under 7 days old |
| D5 | A0s | a pushed branch, no PR | a red draft PR (round 1 draft); dropped into recon (Gemini) | the brief: staged, "not dropped and not faked"; a red PR burns two network lanes a push |
| D6 | Notices for the copy | one `DERIVED` record, named for the copies | silence (Schnorr) | attribution of a copied Apache-2.0 file; Arc 6 extends it |
| D7 | libsodium in sqlite3mc 2.6.1 | an ISC component | none | compiled into the amalgamation, the note's own standard |
| D8 | Copy equals the package | checked once against the locked tarball | a test that reds at A1 | the raw sha256 literal binds the bytes |
| D9 | Q4 as a standing step | in the `aztec-update` skill | release skill only | the release skill runs the live update only on one line |
| D10 | Funding the frozen sponsor in e2e | `PREFUND_ADDRESSES` at genesis | bridge and claim | no wait, no transaction, every shard (Opus M2) |
| D11 | Pin literals | in the test only | exported from the loader | independent of the code they check (Gemini H4, Opus L4) |
| D12 | `randomness` redaction | A0, now | A0s | the rule already applies to `NoteDaoSchema`; independent of 6.2.0 |
| D13 | `fee-sponsor-funding`'s "Nulo verified" case | the playground's app-sponsored send takes a held sponsor's address from its `feePayer` input | assert the line's sponsor as the app's own | keeps the seal, admission and transaction-page checks on Nulo's sponsor; the playground stays generic |
| D14 | `presto-core` in the extension | 1.3.0, with the SDK | stay at 1.2.1 | one copy in the bundle, as before; the change is one more fallback reason, which the wallet does not read |
| D15 | The CLI lockfile's non-empty check | more than 700 packages (was 1000) | keep 1000 | 6.2.0's `epoch-cache` dropped `jest`, a wrong runtime dependency, and its 280 packages |

## Audit verdicts

Round 1 (one prompt file; plan revision 1):
- **Codex** (gpt-6.1-sol, high): `conditional approve`. Q4 not executable as written → A1.8. A0s's pin-test
  reds unlisted → Phase 4. `fee-sponsor-funding.test.ts` → A1.5. Bump-class gate → Owner decisions.
  Neutrality wording → Quality Bar 3. All adopted.
- **Gemini** (neon, high): `conditional approve`. H1 (A0s gate) adopted; its fix "drop A0s" rejected (D5).
  H2 (bootstrap order, the playground spec) adopted, superseded by D10 for funding. H3 (A1 gaps) adopted as
  "the skill in full" plus the deltas it lacks. H4 adopted: literal pins, the `setup-node` and bytecode
  wording, the store-open proof moved to Q4, the SIMD check recorded. M1 adopted (test environment, JSON
  attribute, record name, Biome directory). M2 adopted (A1.7). M3 adopted (A0.2). L1 adopted (full hashes).
  L2 rejected: the loop reviews A0s against the 6.2.0 tarballs, cheaper now than at A1.
- **Opus lens**: `conditional approve`. H1 (stock sandbox sponsor unfunded) → OWNER-ASKS O1, not decided
  here. M1 adopted. M2 adopted (D10). M3 adopted (Arc 6 handoff). M4 adopted (6.2.0 major in recon,
  A1.7). M5 adopted (bump class). M6 adopted (A1.4). L1–L7 adopted. L8 → O1. L9: A0s without a PR adopted;
  A0's merge timing → O2. L10 adopted (Node pin test, engines, age, rpc-proxy via the skill).

Final fresh pass (revision 2, new sessions):
- **Codex** (gpt-6.1-sol, high): `conditional approve`. One medium: Q4's balance check reads the cached
  row, so it cannot prove the store opened → A1.8 now requires a fresh projection. Adopted. Its resumed
  check added two conditions (baseline after the swap; the helper keeps and refuses `syncFailure`), both
  written into A1.8; the leg's last word is that `conditional approve`, its conditions met in the text.
- **Gemini**: unavailable (its subscription limit, mid-run); no Gemini call follows in this run.

Post-implementation loop over A0 and A0s (Codex, gpt-6.1-sol high; Gemini capped for this run):
- Round 1: `approve`, no findings. Its prompt lacked the standard's two rules and adversarial ask.
- Round 2 (resumed, with them): `approve`, three comment findings (a pin comment that misread a
  digest-only red, a comment restating its test title, a long loader header), all verified and applied.
- Round 3 (resumed, on the fix): `approve`; converged.

Post-implementation loop over A1 (Codex, gpt-6.1-sol high, and Gemini, neon high, on one prompt file):
- Round 1: Codex `conditional approve`: O1 stays open (it holds the merge, § Status) and one comment, fixed.
  Gemini `conditional approve`: one high (the fresh-balance wait ran on the token page, where Home's menu
  does not exist), one low and the comments, all verified and fixed.
- Round 2 (resumed, on the fixes): Gemini `approve`. Codex `conditional approve`, no new finding, on two runs
  still in flight: the live update on both browsers and its negative control.
- Round 3 (Codex, resumed, on those runs and the `fee-sponsor-funding` fix): `approve`, no finding; converged.

## Delivery

A0: one draft PR from `worktree-aztec-6-2` to `dev`. A0s: branch `aztec-6-2-staged` on A0's tip, pushed, no
PR. A0 merged first, so A1 is one draft PR from `aztec-6-2-bump` to `dev`, with A0s's commits first; the
orchestrator lands it once § Status holds. No close-out in this run: the plan stays active until A2, and its
close-out ships then. No parallel lanes.

## Post-implementation

Per `implementations-plan/README.md` § Post-implementation standard at 7cb3adeb3, with these values:
- Step 1 absent (`code_review: off`).
- Step 2 over A0 and A0s, one diff from `dev`: `~/.claude/skills/codex/scripts/run-codex.sh <prompt>
  <worktree> high read-only gpt-6.1-sol` and `~/.claude/skills/gemini/scripts/run-agy.sh <prompt>
  <worktree> high open neon` on one prompt file; resumes with `resume-codex.sh` and `resume-agy.sh "" <file>
  <GEMINI_DIR> high`; hard stop at three rounds. The arc map: A1 builds the pins, the e2e sponsor and the
  fixtures on this; A0s is red on 6.0.0 by design and is judged against the 6.2.0 tarballs.
- Step 3: `gh pr create --draft` for A0, body by the standard, no labels at creation; A0s pushed only.
- Steps 4–5 at the plan's end, not in this run. Teardown: `agent-worktree done aztec-6-2 --merged` once
  `implementations-plan/archive/aztec-6-2/plan.md` is on `dev`.
- Failure policy: three failures on one step, stop and reassess.

## Seeds

Not run (orchestrator-owned).

```
/goal A1 of implementations-plan/aztec-6-2/plan.md is marked ✓: every A1 step's gate reported passing in the transcript, the canaries and the sponsored specs prover-ON on Chrome and Firefox, the v1.4.0 live update and replay green on both browsers, the Codex and Gemini loop converged on A1's diff, the PRs exist on GitHub, bun run test:all and bun run lint exit 0.
```

```
/loop 15m Drive A1 of implementations-plan/aztec-6-2 per its plan.md and implementations-plan/README.md § Post-implementation standard at 7cb3adeb3. First check the preconditions (presto 6.2.0, private-fee-juice 6.2.0, the upstream v6.2.0 release, each 7 days old; OWNER-ASKS O1 answered); stop and report if one is missing. Never re-pin a red drift detector; a red canary on either browser holds the bump.
```
