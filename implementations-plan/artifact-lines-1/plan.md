---
plan: artifact-lines-1
tier: deep
status: awaiting owner approval (revision 2, after the owner's answers of 2026-12-11)
base: dev @ d43142b30 (facts re-read at dev 9e0609210; the two commits between touch no artifact path)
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

## Status

Revision 1 was put to the owner as asks O1–O6. The owner's answers of 2026-12-11, quoted in full:

- O1: "Download beside the list, but we should have one pointer per version, bc if not it will be huge."
- O6: "Do we then need to do this? If I'm the owner of private-fee-juice, maybe there is a better way? And
  actually I need to freeze the artifact on private-fee-juice, and just update it's javascript part. Thoughts? "
- O5: "Read my previous answer"
- Approval: "Read my previous messages, and adjust the plan if needed?"
- Earlier the same day, on timing: "yeah, no bump until 6.2.0 aztec.js exists, but all the other work we've
  talked about (freezing artifacts) should go in either way. I had been postponing it."

The owner reversed D1 (tokens: B, artifacts beside the signed list) and D3 (the PrivateFPC package stays;
the freeze happens in it); this revision follows. It awaits approval again; `OWNER-ASKS.md` leads with O7.

## Summary

The wallet takes every contract artifact from npm packages on the Aztec line, so a line bump replaces
all of them. That is right for code that must agree with the network, and wrong for bytecode an address
or a deployed instance commits to. Four arcs, in order:

1. **Arc 1 — PrivateFPC pins and native canary (now).** The package stays and keeps the bytes (§ Handoff);
   the wallet adds raw-digest, class-id and oracle pins to the address and digest it already pins, and a
   prover-ON canary proves the 6.0.0 bytecode on each line.
2. **Arc 2 — the 6.0.0 Token freeze (now).** The 6.0.0 Token stays compiled in, from
   `@aztec-foundation/aztec-standards` held at `6.0.0` under the same pins; production stops running the
   package's generated TypeScript.
3. **Arc 3 — class entries on the signed list.** An additive revision of `nulo-token-list/1`: one entry
   per token class, naming the sha256 and size of a file under `tokens.nulo.sh/v1/artifacts/`; publisher
   checks and host.
4. **Arc 4 — the wallet's download path.** Fetch, verify (size, digest, class id, oracle major), keep, and
   support the listed classes; the store declarations and Privacy Policy change in the same arc. Screens
   change only as the owner picks (O12, Arc 5).

Arcs 1–2 depend on nothing in B and start on approval; Arcs 3–4 wait for O7 (store policy, timing) and O9–O11.

## Outcome & Quality Bar

- **For whom.** A person holding a 6.0.0 account, Private Fee Juice credit or a listed token when the
  wallet moves to a later line; the list's publisher; the next `aztec-update`'s maintainer.
- **Excellent looks like:** after a JavaScript-only bump no address, class id or artifact byte the wallet
  depends on moves (pins green with zero edits; prover-ON canaries for the account, the PrivateFPC and the
  standards Token on both browsers); a package release with other artifact bytes reds a test before any
  address moves; a later standards class reaches wallets by a signed list entry, with no release, while
  every bundled class, listed token and older wallet keeps working; the list key's added authority is
  stated, bounded as the owner picks (O9), and declared in the release that ships it.
- **Good enough.** No answer to an oracle-major move (§ Known limits); no contract upgrades.

## Inventory

"Bump" means a move of the Aztec line with no network reset. Class ids in `recon.md`.

| Artifact (source) | Identity it fixes | Who depends on it | A bump today | Caught by | Disposition |
|---|---|---|---|---|---|
| SchnorrAccount (vendored) | every account address | accounts, funds, files, backups | nothing moves | `artifact-freeze.test.ts`, KAT, two canaries | frozen already |
| PrivateFPC (`private-fee-juice` `target/`, alias `@private-fpc-artifact`) | address `0x0516…6915` (class `0x2288…`, salt 1, deployer zero) | Private Fee Juice credit, unleashed's bridge, stored PrivateFpc rows, the fee window | a release for the new line moves the address unless the package keeps the bytes | `protocol-fpcs.test.ts` (address, normalized digest) | **package-held, pinned** (Arc 1) |
| aztec-standards Token (alias `@wonderland-token-artifact` + `Token.js`) | class `0x2ff0…ea9f`; Transfer event | all seven listed tokens, user-added tokens, public-transfer scanning, the Send check | no Aztec deps, holdable; a standards release replaces the class | `default-tokens.test.ts`, `token-list-pins.test.ts` | **compiled in, held at 6.0.0** (Arc 2) |
| Later token classes | their class ids | tokens deployed from later standards releases | not supported unless a dApp registers the artifact | none | **list-delivered** (Arcs 3–4) |
| SponsoredFPC (`noir-contracts.js`, salt 0) | `0x2d8fff…69d3` on Testnet | sponsored fees, stored sponsor rows | moves at 6.1.0 | `protocol-fpcs.test.ts` | decide at the bump |
| Protocol (FeeJuice, registries) and standard contracts (AuthRegistry, MultiCall, Handshake, PublicChecks) | protocol and preloaded classes | the network, authwits, entrypoint | unchanged 6.0.0 → 6.1.0 | rollupVersion probe, `pxe-provided.test.ts`, canaries | follow the line |
| Sample Token, NFT, FPC (`noir-contracts.js`) | sample classes | dApps that skip registration; note labels | every class moves at 6.1.0 | none | follow the line (O3) |
| dApp- or backup-supplied artifacts | the class an instance commits to | contracts outside the bundle | per-profile, per-chain PXE store | `registration-executor.ts:201` | unchanged |

## Architecture & Implementation

### Principle

**Line-bound runtime** follows the Aztec line: everything that must agree with the node and the prover.
**Deployment-bound bytecode** never does: an artifact whose class id an instance or a derived address
commits to. Its bytes are pinned by the raw sha256 of the file and the class id of its loaded form,
whatever delivers them (a held npm version, the vendored account, a signed list entry). Whether it still
runs on a new PXE is separate: the oracle-major tripwire is necessary, the prover-ON canaries are
sufficient for the paths they run.

What a class id commits to (`@aztec-labs/stdlib` `dest/contract/artifact_hash.js`, installed 6.0.0): the
private and utility functions' selectors, bytecode and return types; the contract `name` and `outputs`
(the events); the public bytecode; each private function's verification-key hash
(`contract_class.js:33`). It does **not** commit to function flags (`isStatic`, `isInitializer`,
`isOnlySelf`), parameter names, `errorTypes` or the non-dispatch public ABI. A raw file's `storageLayout`
is derived from the committed `outputs` on load (`contract_artifact.js:201-225,253`). A class match proves
the code, not the metadata the wallet reads to build and show calls; a raw-file sha256 proves both.

### PrivateFPC: the package keeps the bytes, the wallet pins them

The owner's model: every later `@alejoamiras/private-fee-juice` release ships the 6.0.0 artifact byte for
byte; only its TypeScript and its Aztec peers move. The wallet's production code reads only the artifact
file (the alias in `apps/extension/vite.shared.ts:64`, `protocol-fpcs.ts:8`, `artifact-catalog.ts`); the
package's JavaScript runs only in the e2e fixtures (`tests/e2e/fixtures/aztec.ts:635`) and the playground
(`apps/playground/src/sections/phase.ts:93,110`). Both verified at dev `9e0609210`.

**What the wallet pins.** Exists today in `protocol-fpcs.test.ts`: the derived address, salt and deployer;
the sha256 of the key-sorted artifact without `file_map` (`e527c5dd…`); the package's
`canonical-deployment.json` naming the same address and salt; `dist/target` equal to `target/` without
`file_map`. New, in Arc 1: the raw sha256 of the `target/` file (`bc1e27b0…`, equal to unleashed's pin);
the class id of its loaded form (`0x2288f658…0c90`); its oracle major equal to the installed PXE's. Order of
detection on a release with other bytes: the raw digest reds on any byte (even a flag or a reformatted
file that keeps the address), the normalized digest on any non-debug change, the class id on executable
code, the address last. A red pin holds the bump; it is never re-pinned to match.

**What the isolated linker does (demonstrated, Bun 1.4.2, the repository's pin).** Probes in a scratch
tree with `linker = "isolated"` and `@alejoamiras/private-fee-juice@6.0.0` beside the 6.1.0 line: a
workspace declaring all three peers at 6.1.0 (the extension's shape), one declaring `aztec.js` and `stdlib`
only (the playground's), and a two-workspace monorepo of both. In each, Bun warns `incorrect peer
dependency` and binds every peer to the 6.1.0 copy in the workspace's tree; the lockfile holds no 6.0.0
Aztec package, and after a full install the package's peer links and the workspace's reach the same store
entries. Only a workspace with no Aztec package at all gets the peers at 6.0.0.

So the runbook's "nests that version's generation beneath it" (`aztec-update` § Gotchas) and the residue
check's header ("only re-binds … when the consuming workspace DECLARES that package") do not hold on Bun
1.4.2 for a peer in the workspace's tree, as in all three consumers; Arc 1 corrects both. The real cost of
holding `6.0.0` is quieter: 6.0.0-built JavaScript on a later `aztec.js` behind a warning, on linker
behaviour no document promises. What the package declares is O8.

**The bump afterwards.** The wallet takes the package's release for the new line; the pins stay green with
zero edits. The release is as young as the line, which the bump already resolves under the `aztec-update`
exception to the age gate (`bunfig.toml` `minimumReleaseAgeExcludes`, naming the package when it moves,
removed in the same PR and proven by `bun install --frozen-lockfile --force`; `SECURITY.md` § Dependency
policy). The pins make the artifact independent of the gate; what it lets through unaged is the package's
JavaScript, which reaches CI's fixtures and the playground, not the shipped wallet. Publishing the release
seven days before the bump avoids even that.

### The 6.0.0 Token: compiled in, from the held package

**a. The 6.0.0 class stays compiled in.** All seven listed tokens use it (`list.source.json`: four on chain
`685146337`, three on `2070860441`, every `classId` `0x2ff0939914ff…`), so a fresh install shows them with
no download and offline, and the freeze the owner wants now does not wait for the download path. Its
cost is already paid: one class is about 1.2 MB of the 37.1 MB release zip (`nulo-chrome-1.3.0.zip`
37,149,784 bytes, `nulo-firefox-1.3.0.zip` 37,149,938), about 3 %. Every class from the list instead would
make a first run depend on `tokens.nulo.sh` for the tokens it shows today and make the PR that removes the
class a regression for offline use, for no gain.

**b. Frozen by holding the package, not by vendoring.** `@aztec-foundation/aztec-standards@6.0.0` declares no
dependency and no `exports` (read from the installed `package.json`), an npm version is immutable, and
`bun.lock` holds its integrity. Holding it at `6.0.0` (the residue check's `STANDARDS_LINE` already does)
under a raw-sha256 pin (`f18cccf8…`), a class-id pin and the oracle tripwire gives the guarantee
vendoring gave: the bytes can change only by a reviewed version edit, and then a pin reds. What vendoring
cost and holding does not: a 5.1 MB file in the repository, the home-path allowlist widened for 132
runner paths in its `file_map`, a `DERIVED` notices record, a chunk-rule change, an alias rewrite. The
strongest case for vendoring, surviving registry loss, buys nothing: Mozilla's source rebuild installs
every other package from npm anyway. A later standards class arrives through the list, never here.

**The wrapper leaves production.** `pxe/public-events.ts:36` imports the package's generated
`Token.js`, which imports `aztec.js` while the package declares no dependency, so it resolves through the
store fallback (CLAUDE.md, the linker rule). After a bump that is 6.0.0-generated code on a later
`aztec.js` in the service worker's indexing path. Arc 2 reads the artifact JSON by its deep path (the
module the catalog's alias already names, so the build keeps one copy) and takes the Transfer event from
its committed `outputs`.

### Later token classes: artifacts beside the signed list

The owner chose B with a shape: the list points at one artifact per token contract class and never
carries, or points at, code per token.

**d. The list format.** An additive revision of `nulo-token-list/1`, not `/v2/`: today's reader ignores an
unknown payload key (`parse.ts:92-95`) and skips an entry whose class it does not bundle
(`parse.ts:296-311`), while an unknown `format` refuses the whole list (`parse.ts:244`). A wallet that
predates the revision therefore reads a newer list exactly as today: every bundled-class token kept, the
new class's tokens skipped. The payload gains `classes`, an optional array of at most 8:

```json
{ "classId": "0x…", "release": "@aztec-foundation/aztec-standards@6.2.0", "sha256": "…64 hex…",
  "bytes": 5098645, "oracleMajor": 33, "metadataSlots": { "symbol": 3, "decimals": 5 } }
```

- The file is served at `https://tokens.nulo.sh/v1/artifacts/<sha256>.json`; the wallet derives the path
  from the digest, so the list names no URL and no host. Each class appears once; a token entry's `classId`
  is bundled or named in `classes`; a `classes` entry names no bundled class and is named by at least one
  token; `bytes` is at most 16 MiB (a compiled-in ceiling; the largest artifact measured is 7.51 MB raw).
- The file is the upstream artifact **byte for byte**, as its npm tarball ships it. Its sha256 then equals
  the tarball file's, which anyone can check against `npm pack`, and the wallet reads the oracle major and
  the private-address sentinel from its own `file_map` rather than trusting a field. The cost is 0.8 MB on
  the wire per class (2.00 MB gzip raw against 1.20 MB stripped), once per device; the wallet strips debug
  info in memory before registering, which keeps the class id (`strip-artifact-debug-info.test.ts`).
- `oracleMajor` lets a wallet skip a file its PXE cannot run before downloading it; the wallet checks it
  against `file_map` after. `metadataSlots` serve the publisher's live check (`live-check.ts:100-117`); the
  wallet ignores them. The balance-note slot is not carried: the wallet derives it from the verified
  artifact's `storageLayout`, which the class id commits.
- **Immutability.** A published `classId` keeps its `sha256`, `bytes` and `release` forever; its file is
  never deleted from `public/`; a class entry leaves the list only with its last token, which raises the
  floor as any delisting does (`infra/token-list/README.md` § Invariants). A wallet enforces its half:
  a class keeps the first digest it accepted, and a later list naming another digest for it is refused
  for that class. The sequence floor already refuses an older list.
- **Host.** Workers static assets allow 25 MiB a file. `check.ts`'s `SERVED` (`:18`) admits
  `v1/artifacts/<sha256>.json` when the file's digest is its name and a `README.md` § Artifacts row records
  it (release, npm tarball integrity, upstream path, sha256, class id, oracle, date), append-only like
  § Pictures. `_headers` gains `/v1/artifacts/*` with `Cache-Control: public, max-age=31536000, immutable`.
  The source PR adds the file and its row, so Workers Builds serves the file before any signed list names it.
- **Publisher checks** (Phase 3.2): the strict parser (`parse.ts:190`) and `checkSource` (`:270`) admit
  listed classes; a repository test recomputes each class id and checks it fits the wallet's one decoder.

**c. Where a fetched artifact lives** (recommended; O10). A content-addressed cache in the PXE host's
origin-private file system, one file per digest under a root of its own, outside every encrypted
`pxe/<profile>/<chain>` store (`opfs-store.ts`, `chain-coordinates.ts:14,27-29`), shared by every profile:
it holds public files and, with every listed class prefetched (f), reveals only what the public list says.
The `ArtifactRegistry` gains a `listed` source between `known` and `pxe-local`
(`artifact-registry.ts:15`): it reads the file, rechecks its digest, parses it, checks the oracle major and
recomputes the class id once per object, so the signed copy wins over any dApp's copy at resolution and at
registration (`pxe/service.ts:450-454` writes the wallet's own copy first). No `chrome.storage` key family
is added: the class-to-digest map is the kept, signed list (`nulo:core:token-list`), handed to the PXE host
by the token-list service after each accepted list (an internal message, not a dApp RPC). The cache never
shrinks (bounded by the classes ever listed); profile and network resets keep it (no profile data), and the
PXE stores re-register from it on use. Backups are unchanged:
a listed class registered in a PXE store travels as an app class and is shed first under the size budget
(`normalize.ts:338-379`, #2003); a restore re-fetches it while the list names it.

**f. Privacy of the fetch** (recommended; O11). The PXE host downloads every listed class whose oracle
major it supports, at its next start after a list naming an uncached class, so every wallet requests the
same files and `legal/privacy.md:302` (§ 5.11), "every wallet requests the same file", stays true. Fetching on
need would tell the host which kind of token a person adds or holds: today one class, later one per line,
so the request nearly names the token. Cost of prefetching: about 2 MB per new class per device, once.
The request uses `privateFetchInit` (`packages/wallet-core/src/utils/private-fetch.ts:8-16`: no
credentials, no referrer, no redirect) and a body capped at the entry's `bytes` (`readBodyCapped`).

**e. What the list key gains.** In the terms of `store/remote-code.md` § What the bytecode can reach:
today the key can name a bundled class at an address, flag tokens and set price bands; the code that runs
is code the release shipped. After Arc 4 the key, with the host serving the file, can make every wallet
download and keep a class of its choosing and, because listed tokens are seeded into every profile
(`default-tokens.ts:35`, `seeder.ts`), run that class's utility functions (the balance read,
`descriptors.ts:125`) with no click, in every wallet that accepted the list. Inside the VM such code
reaches what any contract reaches: its own notes and app-siloed keys, nested utility calls, and node reads
it chooses, sent to the configured node, a channel that can carry what it read; and the uncommitted
metadata the wallet builds and shows calls from is the key holder's choice. A send still needs the
approval window. What bounds it: the VM's reach (unchanged), the on-chain checks (the token must be
deployed with that class and match symbol and decimals), 16 tokens a chain, 8 classes, 16 MiB a file.
What does not bound it: the class id, which binds the bytes to the instance but lets the key choose the
class. Mitigations are O9: a second, offline key that must sign every class entry (recommended); listed
classes run nothing until the person adds a token of that class; or a compiled-in allowlist of digests,
which keeps the download but needs a release per class.

**g. The store declarations** (drafts for O11). `remote-code.md` § The token list ends "it cannot supply
bytecode, a script, or a host to call", and `store/listing.md:150-153` (Chrome) and `:264-268` (Firefox)
and `legal/privacy.md:452-453` (§ 13) rest on it. Drafts, for sign-off:
- `remote-code.md`, replacing that sentence: "So a list can name which token contract to track at which
  address, which tokens to warn about, and which contract classes' artifacts to download. An artifact is
  data of the kind an application registers (§ What arrives): the wallet fetches it only from
  `tokens.nulo.sh/v1/artifacts/<sha256>.json`, keeps it only when its size and SHA-256 equal the signed
  entry and its recomputed class id equals the entry's, and the PXE runs it in the bundled virtual machine
  described above. A list cannot supply a script, WebAssembly, or a host to call." Plus, in § When it runs
  without a click: "A token the list names is added to every profile, and its balance read runs that
  class's utility function with no window."
- Chrome justification: "The package bundles all of its code. Applications, and the signed token list,
  supply contract artifacts as data; a bundled WASM virtual machine interprets them under a
  `script-src 'self' 'wasm-unsafe-eval'` policy, with no `eval`, no script injection and no fetched
  JavaScript or WebAssembly. A listed artifact is accepted only when its SHA-256 matches the signed list.
  Details: `store/remote-code.md` in the repository."
- Firefox notes, after "verified before use": "It may name a contract artifact by SHA-256; the wallet
  downloads it from tokens.nulo.sh, checks size, digest and class id, and the same bundled virtual
  machine interprets it."
- `privacy.md` § 13: "The extension loads no remote code. The token list it downloads is data, used only
  after its signature is checked (§ 5.11), and so are the contract files the list names, which the wallet
  downloads beside it and checks against the list before use." § 5.11 gains: "When the list names a
  contract version the wallet can run, the wallet downloads that version's contract file from
  `tokens.nulo.sh` once. Every wallet downloads the same files; the request carries no wallet data."
- Patch or minor: a new download is "what leaves the device" (`legal/README.md:124-127`), so a minor,
  `material: true` bump, recommended; status derives from the Terms alone, so it blocks nothing and shows
  the non-blocking notice in Settings → About. Fetching on need would make it plainly material.

**The store policies (read 2026-12-11).** Chrome Web Store, Additional Requirements for Manifest V3: "the
full functionality of an extension must be easily discernible from its submitted code"; "The extension may
reference and load data and other information sources that are external to the extension, but these
external resources must not contain any logic"; and among common violations, "Building an interpreter to
run complex commands fetched from a remote source, even if those commands are fetched as data". The
exemption is narrow: "code run in contexts that are isolated from extension APIs (such as iframes and
sandboxed pages)"; the PXE host is the offscreen document, which talks over `chrome.runtime`
(`apps/extension/src/offscreen/index.ts:24`). Chrome's migration page pulls the other way: remotely hosted
code is "anything that is executed by the browser that is loaded from someplace other than the extension's
own files. Things like JavaScript and WASM. It *does not* include data or things like JSON or CSS." Firefox
Add-on Policies (last update Dec 01, 2026): "Add-ons must be self-contained and not load remote code for
execution", and "If external resources are used in combination with add-on code, the functionality of the
code must not be obscured."

The risk as it is: the wallet already declares "No remote code" on both stores for artifacts an
application sends, on the reading that ACIR and Brillig bytecode, interpreted by bundled WASM that reaches
only the oracle, is data. A list artifact differs in source and consent: it comes from the publisher's
own server, chosen after review, and runs in every wallet without anyone connecting an application, which
is the case "full functionality … discernible from its submitted code" and the interpreter example
describe most directly. Neither text settles it, and the reviewers' answer is unknown until asked. A
rejected update blocks every later update until it is withdrawn. This is O7, the first ask.

**h. UI impact** (Arc 4 changes no screen; Arc 5 builds what O12 picks). Every surface B can change:
1. Holdings → Add token, a token of a listed class whose file is still downloading. Today: "Something went
   wrong. Try again." (`useTokenImport.ts:59`).
2. The same, download failed or offline; 3. a listed class this wallet cannot run (another oracle major,
   a refused file). Today, both: the same text.
4. Send, the note `TOKEN_CAVEAT` ("Nulo can't check this token's contract. What a send publishes depends
   on its code.", `utils/fee/publish-facts.ts:65`, `send.vue:451,956`) for a listed class: keep it, drop it,
   or reword it.
5. Home and Holdings: a listed token of a new class appears only once its file is cached, so minutes after
   the others on a new list; the bundled ones appear as today. A behaviour, not a layout.
6. Optional: a notice that the list names tokens this version cannot show (oracle major), today silent.
Three candidate wordings for each are in `OWNER-ASKS.md` O12.

### Trade-offs and alternatives not taken

- **Vendoring, every class from the list, a `/v2/` list, stripped files** — rejected in (a), (b), (d).
- **Fetched artifacts in each PXE store only** — O10's second option, not recommended: the first
  registration of a class fixes its uncommitted metadata in that store (`contract_store.js:85-100` returns
  early on a cached class id), so a dApp's earlier copy would shadow the signed one, and each profile and
  chain would fetch again.
- **Multi-class consumers in Arc 2** (revision 1's D4) — moved to Arc 4, where the set becomes dynamic.
- **The PXE in a sandboxed page** to meet Chrome's exemption — not taken: no extension APIs there; a
  rewrite of the wallet's architecture for one feature.

## Arcs, phases and validation gates

Arcs 1–2 ship on the 6.0.0 line and change no address, class id, catalog class, listed entry, stored
shape, screen or public contract. A phase is ✓ only when its gate passes.

- **Gate G** (every phase), from the root, each alone, each exit 0 at retry 0: `bun run lint`,
  `bun run typecheck:all`, `bun run test`, `bun run test:all`, `bun run test:ci-gating`. G fails if any
  pin, vector or literal was edited to make it green.
- **Gate B** (build): `bun run build:chrome`, `bun run build:firefox`, `bun run --cwd apps/playground build`,
  exit 0 with the notices, parse and chunk-cycle guards green; `dist/chrome` and `dist/firefox` each hold one
  aztec-standards Token chunk and one PrivateFPC chunk (`rg -l` on a marker unique to each). Add
  `build-storybook` when an import moves under `apps/extension/src/{utils,components,composables,stores}`.

### Arc 1 — PrivateFPC pins and native canary

**Phase 1.1 — pins.**
1. Add `packages/aztec-runtime/src/pxe/held-artifacts.test.ts` (`// @vitest-environment node`): for the
   PrivateFPC file the package ships at `target/` (resolved with `@nulo/resolve-asset` from
   `packages/aztec-runtime`), assert the raw sha256 `bc1e27b0cfb48c8c1483071453288a27e302283c5da5fa40869a179a41079bde`,
   the class id `0x2288f65803e51d4b0be2242b33fd2ce79a73560128a2902b0a3be25f6d380c90` of
   `loadContractArtifact(json)`, and its oracle major equal to the installed PXE's. Move the oracle parse out
   of `account/artifact-freeze.test.ts:32-46` into a test-only helper both tests import.
2. Keep `protocol-fpcs.test.ts` as it is; reword its `REVIEWED_PRIVATE_FPC_ARTIFACT` and
   `canonical-deployment.json` comments to the invariant: every release of the package ships these bytes.
- Gate: G. Pass: the new test green with no literal derived from the run; flipping one byte of a scratch
  copy reds each of raw digest and class id (shown once, not committed).

**Phase 1.2 — prove it executes natively.**
1. Move the "transfer with private Fee Juice" test out of `network/fee-methods.test.ts` into
   `tests/e2e/network/private-fpc-canary.test.ts`, shaped as `frozen-account-canary.test.ts:43-52` (agent-runner
   setup test, `retry: 0`; toast wait 300 s, `fixtures/transfers.ts:57-59`; `waitForTxConfirmation`; total
   900 s), listed in `_extension-network-e2e-lane.yml` `test_files` and the proverless `exclude_files`,
   `canary-expectations.json`, nightly's leg (`nightly.yml:210`) and `behavior-gating.test.ts:1610-1620,1696-1705`.
   Failure mode: the 6.0.0 bytecode fails to simulate or prove on a later PXE or bb; today `pay_fee` runs
   only proverless in CI (`_extension-network-e2e-lane.yml:72-79,122`). Estimate 3–6 min per browser.
- Gate: G; `bun run lint:actions`; `bun run test:release`; proverless
  `NULO_E2E_PROVERLESS=1 bun run e2e:agent tests/e2e/network/fee-methods.test.ts`; the new spec prover-ON once
  per browser by the runbook's canary procedure (Presto, at least one `Proving succeeded`). Pass: green at
  retry 0; the PR states CI's canary-job wall-clock per browser before and after.

**Phase 1.3 — docs.** The `aztec-update` skill: the package moves with the line, its artifact never (pins
green with zero edits, its release under the line's age-gate excludes); the exact-peer Gotcha replaced by
the probe's result; Phase 0's oracle check over the held files and listed classes. The header comment of
`scripts/aztec-hold-residue-check.ts` corrected the same way (the gate is unchanged). `UPDATE.md`.
- Gate: G; `bun run check:plans`.

### Arc 2 — the 6.0.0 Token freeze

**Phase 2.1 — pins.** `held-artifacts.test.ts` gains the Token file the package ships at
`artifacts/target/token_contract-Token.json`: raw sha256
`f18cccf8dd26bd50417d09ec2dbd94f69e536ddf99bdec231d8ef10815f343e0`, class id `0x2ff0939914ff…ea9f` (the full
value `token-list-pins.test.ts` already pins), oracle major. The residue check keeps `STANDARDS_LINE =
"6.0.0"`; its comment states the line is held for the compiled-in class, not followed.
- Gate: G.

**Phase 2.2 — the wrapper leaves production.**
1. `pxe/public-events.ts`: import `@aztec-foundation/aztec-standards/artifacts/target/token_contract-Token.json`
   `with { type: "json" }`, load it, compute the bundled class id from it, and take the Transfer event from
   its `outputs` (`EventSelector.fromSignature` inside the existing memo); the `Token.js` import goes. A test
   pins the selector to today's literal `0x70a1894e` (`Token.js:133`) and the field names.
2. Keep the single-class equality and the original == current rule as they are.
- Gate: G, B (one Token chunk per browser); proverless
  `NULO_E2E_PROVERLESS=1 bun run e2e:agent tests/e2e/network/public-events-capability.test.ts tests/e2e/network/receive-unregistered.test.ts tests/e2e/network/incoming-public-transfers.test.ts`;
  prover-ON `bun run e2e:agent tests/e2e/network/transfers.test.ts`. Pass: all green at retry 0.

**Phase 2.3 — docs.** `aztec-update` and `UPDATE.md`: aztec-standards held at `6.0.0` for the compiled-in
class; a later class arrives through the list; fixtures needing a later Token use an npm alias.
- Gate: G; `bun run check:plans`.

### Arc 3 — class entries on the signed list (starts after O7, O9, O11)

**Phase 3.1 — format and parser.** `FORMAT.md` § Revisions gains "Contract classes" (d); with O9's second
key, each entry also carries `keyId` and `signature` over `nulo-token-class/1\n` and the entry's canonical
bytes. `packages/token-list/src/parse.ts`: `classes` in `PAYLOAD_KEYS`; strict rules per (d); wallet mode
returns the class entries and keeps tokens of bundled or listed classes; a `classes` value that is not an
array makes the list unreadable, as `priceFeeds` does. Tests: one per refused class (bad digest, size over
the ceiling, duplicate class, a bundled class listed, an unused class, a token naming an unlisted class, a
changed digest for a published class); unchanged tests keep today's lenient rules, which are what an older
wallet runs.
- Gate: G; from `apps/extension`, `bun run test:e2e -- tests/e2e/shipped-token-list.test.ts tests/e2e/token-list.test.ts --retry=0`.

**Phase 3.2 — host and publisher.** `infra/token-list`: `scripts/add-artifact.ts <tarball> <path-in-tarball>`
copies the file byte-exact to `public/v1/artifacts/<sha256>.json` and prints its row and source entry (the
operator packs the tarball after `npm audit signatures` and the SLSA check, recorded in the row);
`check.ts` admits the files per (d); `_headers` rule; `summary.ts` class diff; `live-check.ts` reads a
listed class's slots from its entry; the immutability rule checked against the served list; README
§ Artifacts and § Publishing a change. A repository test in `apps/extension` (where the descriptors live)
reads `list.source.json` and the committed files and checks class id, oracle major, descriptors, Transfer
ABI and sentinel (d). No class is listed in this arc.
  Gate: G; `bun run --cwd infra/token-list test`; `bun run lint:actions` if the workflow changes.

### Arc 4 — the wallet's download path (starts after O7, O9–O11)

**Phase 4.1 — cache and resolution.** `packages/aztec-runtime/src/pxe/listed-artifacts.ts`: the cache (c),
its download (f), the first-digest rule, the 16 MiB ceiling and 8-class cap; the `listed` source in
`ArtifactRegistry`; note-schema rows for listed classes from `storageLayout`; the token-list service hands
the accepted class entries to the PXE host. Tests: a real 6.0.0 artifact the bundle lacks (aztec-standards
`Dripper`) downloads, verifies and resolves ahead of a dApp's copy of the same class; refused, one test each:
wrong length, wrong digest, over the ceiling, class id mismatch, oracle major mismatch (aztec-standards
5.2.0's Token is oracle 30.8), malformed JSON with a matching digest, a second digest for a known class; a
refused file is never written and its tokens stay skipped. Gate: G, B.

**Phase 4.2 — consumers.** The supported class set becomes compiled-in ∪ usable listed: the seeder skips a
listed-class token until its file is cached and retries after; `public-events.ts` admits the set, keeps
original == current at each anchor, requires the same class at both anchors, and admits a listed class only
if its Transfer ABI equals the compiled-in one; `isValidatedTokenClass` as O12 decides (until then,
unchanged: the note shows). Three `public-events.test.ts` cases over an injected two-class set (a second
class accepted; original ≠ current refused; different classes at the two anchors refused).
- Gate: G, B; the Phase 2.2 e2e set; a new network scenario, `tests/e2e/network/listed-class.test.ts`: the
  loopback list host (`tests/e2e/fixtures/token-list.ts:152`) serves a list and artifact naming the 6.0.0
  Token as a listed class, in an e2e build whose compiled-in set omits it (an e2e-only define, kept out of
  release builds by `_build-extension.yml`'s negative bundle grep); the token is seeded, its balance shows,
  a send confirms. Failure mode: a downloaded class does not run in the real PXE; composition tests cannot
  simulate or prove. Estimate 4–6 min per browser; Chrome and Firefox (a fetch in the PXE host).

**Phase 4.3 — declarations.** `remote-code.md`, `store/listing.md` (Chrome justification, Firefox notes,
the data table row at `:56`), `legal/privacy.md` § 5.11 and § 13 with its archive copy and manifest entry,
as O11 signs off (refreshing `remote-code.md`'s drifted citations, such as `offscreen/index.ts:109`);
`ARCHITECTURE.md`'s artifact paragraph. Gate: G; `bun run check:plans`; `store-listing.test.ts` green.

**Arc 5 — screens (only as O12 picks).** Each picked surface of (h) with its component test on a
wire-shaped fixture and a screenshot in the PR. If O12 picks no change, Arc 5 does not exist.

## The bump afterwards (not an arc)

It starts once `@aztec-labs/aztec.js` 6.2.0 is published, with Arcs 1–2 on `dev`. Beyond today's runbook:
Phase 0 compares every held or listed artifact's oracle major with the new PXE's (a different major holds
the bump) and probes the Testnet read-only (is `0x2d8fff…69d3` deployed and funded?); the package's release
for the new line is taken (O8) with every pin green unedited, aztec-standards stays at `6.0.0`, Presto
moves; the SponsoredFPC is an owner decision then; the four canaries (account, passkey, PrivateFPC, token
transfers) run prover-ON on both browsers and a red one holds the bump; a later standards class is listed
by Arc 3's procedure once its oracle major runs on the shipped PXE, never replacing the 6.0.0 class.

## Handoff to the package's repository (data, not work here)

No session of this program opens or edits `alejoamiras/ecosystem-tooling`. What its releases must keep:
- `target/private_contract-PrivateFPC.json`: raw sha256
  `bc1e27b0cfb48c8c1483071453288a27e302283c5da5fa40869a179a41079bde`; normalized digest (key-sorted, no
  `file_map`) `e527c5dd4b59a4c62dfbba2bc4f6abf24380a83befa8ef38d6ae65909cfd0369`; class id
  `0x2288f65803e51d4b0be2242b33fd2ce79a73560128a2902b0a3be25f6d380c90`; address
  `0x0516ebb4f9c7988eb3cf6dd9459a47556f7a92db06b17cfa47ffb37fd35c6915` at salt `0x…01`, deployer zero;
  oracle 33.0. `dist/target/` may differ only in `file_map` (today raw `446a94b5…`).
- `canonical-deployment.json`'s `$comment` says to "regenerate via `PRIVATE_FPC_SALT=<salt> bun run compute`
  after any Aztec version bump and update this file in the same commit". Proposed: "The artifact under
  `target/` is frozen: every release ships these bytes (sha256 bc1e27b0…), so the address never moves with
  the Aztec line; only the TypeScript and its peers move. A recompiled contract is a new contract at a new
  address and ships under a new name, never as a release of this package."
- Its `build` script runs `aztec compile` first; a frozen release builds without recompiling. A test it
  should run in `verify:package`: the `target/` sha256 equals the pin, the address at salt 1 and deployer
  zero equals `expectedAddress`, and `dist/target` equals `target` without `file_map`.
- unleashed pins the same raw digest (`packages/sdk/src/protocol/private-fpc-canonical.json`) and needs the
  same rule: a release whose digest differs is refused.

## Security & Adversarial Considerations

- **Threat model.** A malicious dApp, a hostile backup, a compromised npm publish, list key or host.
  Targets: the code the wallet runs, the metadata it builds calls from, the PrivateFPC address, and what
  fetching reveals.
- **R1 — PrivateFPC drift (demonstrated mechanism).** A package release recompiled for the new line →
  the alias loads new bytes → a new address; credit and the bridge's deposits sit under the old one.
  Arc 1's raw digest reds on any byte; the address test reds on a moved address; both before release.
- **R2 — metadata substitution within a class (demonstrated gap; harm plausible).** A file with the right
  class id and altered flags passes every class check. Bundled and listed classes: the wallet's copy wins at
  resolution and registration, and a listed file is accepted only at its signed digest. Unbundled classes:
  today's dApp trust (Known limit 2).
- **R3 — list key or host compromise (the authority B adds; § e).** With the key and the host: every
  wallet downloads and runs, without a click, utility code of the attacker's choosing inside the VM, with
  metadata of its choosing; bounded as § e says; O9's second key removes the online key's ability to add a
  class. With the host alone: nothing runs; a file whose digest differs is refused, a missing file leaves
  that class's tokens skipped. Replay: the sequence floor refuses an older list; the first-digest rule
  refuses another file for a known class.
- **R4 — resource exhaustion (plausible, bounded).** A huge file: refused past the entry's `bytes` and the
  16 MiB ceiling before parsing; 8 classes cap the cache at 128 MiB. A malformed file with the signed
  digest: refused at parse, never cached, its tokens skipped. Neither path is on unlock or on backup: the
  download runs in the PXE host after list acceptance, and backups carry only what PXE stores hold.
- **R5 — multi-class gate admission (plausible).** A set check alone admits a contract upgraded between two
  admitted classes; Phase 4.2 keeps both equality rules and tests them. **R6 — fetch privacy** (on-need
  names the class; O11). **R7 — store rejection** (unknown; O7).
- **R8 — unleashed divergence (plausible, cross-repo).** If the package recompiles, the bridge credits an
  address the wallet never spends. No code here fixes it: the handoff and unleashed's digest pin.
- **Least privilege, crypto, supply chain.** Arcs 1–2 add no credential, request or cryptography. Arc 4
  adds one request host already contacted, SHA-256 via WebCrypto, Ed25519 for O9's key; class ids use
  upstream `getContractClassFromArtifact`. The age gate and frozen lockfile stay.

## Assumptions

**Facts** (verified; `recon.md` and `lessons/phase-0.md` hold the evidence):
- Every fact the revision brief listed held at dev `9e0609210` but the runbook's linker claim (above); the
  public nodes' versions were not re-read (no run here touches a public network). `aztec.js` latest is 6.1.0
  (2026-11-24), only `6.2.0-nightly` beyond; `aztec-standards` latest 6.0.0; the fee package peers exactly
  on 6.0.0 and names `alejoamiras/ecosystem-tooling`; `pay_fee` runs only proverless in CI today.

**Inferences** (the audits attack these):
- I1. A 6.2.0 PXE keeps oracle major 33, so 33.0 files still run; only the canaries prove it.
- I3. Listed classes grow by about one per Aztec line.
- I4. Nobody holds value in a sample-contract class on a public network.
- I6. A later stdlib computes the same class id and address from the same bytes; if not, the pins red and
  the bump holds.
- I7. The PXE host can fetch from `tokens.nulo.sh` on both browsers (CSP `connect-src` admits HTTPS); Phase
  4.1 proves it.
- I8. The token descriptors match a later standards Token's functions; Arc 3's repository test refuses a
  class they do not.

**Asks:** `OWNER-ASKS.md`. Arcs 1–2 depend on none of them. Arcs 3–4 wait for O7 and O9–O11; Arc 5 for
O12; the package's declaration (O8) is needed before the bump, not before any arc.

## Decision ledger

| # | Decision | Source | Rejected | Why |
|---|---|---|---|---|
| D1 | **Reversed by the owner** (O1 quote, § Status): B, artifacts beside the signed list, one entry per class, with the 6.0.0 class compiled in | owner | revision 1's D (bundled catalog) | the owner's call; store risk carried as O7 |
| D3 | **Reversed by the owner** (O6 quote): the PrivateFPC package stays; the package keeps the bytes; the wallet pins them | owner | revision 1's removal | the owner owns the package |
| D4 | No multi-class code in the freeze arcs; the class set becomes dynamic in Arc 4 | this revision | revision 1's static record now | built once, where it is needed |
| D5, D6 | Samples follow the line until O3; SponsoredFPC decided at the bump | revision 1 | freeze, drop; freeze now | unchanged |
| D7 | Hold aztec-standards at 6.0.0, now also the compiled-in Token's source, under pins | this revision | vendoring | same guarantee, less cost (b) |
| D2, D8, D9, D12 | Withdrawn: the vendored root, its chunk rule, `DERIVED` records, the playground's import | — | — | nothing vendored; O6 withdrawn |
| D10 | Native PrivateFPC canary in Arc 1 | revision 1 | own arc | proves the pins' premise |
| D11 | Keep both PrivateFPC digests and add raw digest and class id | revision 1, this revision | one digest | each catches a different change |
| D13 | Serve the upstream file byte-exact; path derived from the digest | this revision | stripped files; a URL in the entry | npm-checkable digest; the list names no host |
| D14 | Additive `nulo-token-list/1` revision | this revision | `/v2/` | older wallets keep reading |
| D15 | Wallet-side first-digest rule per class | this revision | publisher rule alone | replay of another file for a known class |
| D16 | Arc 2 takes the Token JSON by deep path and the event from `outputs` | this revision | keep `Token.js` | no 6.0.0-generated code on a later `aztec.js` |

Recommendations awaiting the owner, not decisions: c (O10), e (O9), f and g (O11), h (O12), timing (O7),
the package's declaration (O8).

## Audit verdicts

**Revision 1 (given on the earlier, vendoring design; kept for the record).** Contradiction check: Codex
conditional approve (seven findings, applied), Fable conditional approve (nine, applied), Gemini
unavailable (token limit). Triple audit: Codex conditional approve (two), Gemini conditional approve
(twelve), Fable conditional approve (fifteen); all verified and applied. Final passes: Codex and Gemini
conditional approve, then `approve` after two verification rounds. Details in `lessons/phase-0.md`.

**Revision 2.** Appended after the review below.

## Known limits

Each becomes a closed `known-limit` issue at close-out:
1. **Oracle-major move.** A PXE with another major refuses every artifact compiled for the old one,
   bundled or listed. Reopen: a PXE release with a new major.
2. **Unlisted token classes.** Add-by-address works only after a dApp registered the class in that
   profile, and that dApp's copy fixes the class's uncommitted metadata in that store
   (`contract_store.js:85-100,133-147`). Reopen: a user report.
3. **Sample contracts on public networks** lose bundled support at each bump. Reopen: value held in one.
4. **One Transfer ABI and sentinel across classes.** A class that differs is not listed. Reopen: a
   standards release that changes either.
5. **A delisted class shed from a backup** cannot be restored from the list. Reopen: a user report.
6. **Linker leniency.** A held package with unmet exact peers works today only because Bun binds them to
   the workspace's copy; no document promises it. Reopen: a Bun release that changes it (O8 removes the case).

## Delivery

One `gh stack` on `dev`: `artifact-lines-1` (Arc 1) → `artifact-lines-1-token` (Arc 2), serial (they share
`held-artifacts.test.ts` and the runbook), about two working days. Arcs 3–5 become a second stack
(`-list` → `-wallet` → `-screens`) only after their asks are answered, on this plan re-confirmed then.

## Post-implementation

Execution contract: this plan plus `implementations-plan/README.md` § Post-implementation standard at
`d43142b30`. Review loop per arc at its boundary: Codex (`run-codex.sh <prompt> <worktree> high read-only
gpt-6.1-sol`) and Gemini (`run-agy.sh <prompt> <worktree> high open neon`) on one prompt file, resumed per
round, hard stop at three. `gh stack submit --auto`, then `gh pr edit` per body; titles at most 92
characters; Arc 1's body states the canary wall-clock per browser before and after. Teardown after the
close-out merges: `agent-worktree done artifact-lines-1 --merged`.

## Seeds

```
/goal Arcs 1 and 2 of implementations-plan/artifact-lines-1/plan.md are marked ✓, each phase backed by its gate reported passing in the transcript; LESSONS_FILE=implementations-plan/artifact-lines-1/lessons/phase-N.md printed per phase; the Codex and Gemini loop converged per arc; the gh stack exists; bun run test:all and bun run lint exit 0. Arcs 3–5 untouched until their owner asks are answered.
```

```
/loop 15m Drive Arcs 1–2 of implementations-plan/artifact-lines-1 per its plan.md and implementations-plan/README.md § Post-implementation standard at d43142b30. Never idle; decide with Codex; stop at every owner ask in OWNER-ASKS.md; never start Arc 3 without the owner's answers to O7 and O9–O11.
```
