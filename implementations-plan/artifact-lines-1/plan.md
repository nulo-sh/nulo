---
plan: artifact-lines-1
tier: deep
status: Arcs 1-2 approved and building (owner, 2026-12-11, O7 and O8); Arcs 3-5 wait for O9-O12
base: dev @ d43142b30 (facts re-read at dev 9e0609210; built on dev 0b37c28e8)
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

The owner reversed D1 (tokens: B, artifacts beside the list) and D3 (the PrivateFPC package stays and freezes
its artifact); revision 2 followed. His answers to it, the same day:

- O7: "Freeze, then build download" (option B: Arcs 1–2, then the download, declared at the next store
  submission with the rejection risk accepted; it needs his later answers to O9–O12).
- O8, in his words: "I did not understand this. But my idea is to release private-fee-juice for example on
  6.1.0 or 6.2.0 aztecjs, but keeping a frozen artifact per/release, so maybe a release has a folder that has
  version/6.0.0 version/6.1.0 bc its very important that all users of the package use the same version so
  they share the anonimity set". On who changes the package: "I'll do it myself".

So Arcs 1–2 are approved and built now. Arcs 3–5 are approved in direction only: they start on this plan
re-confirmed once O9–O12 are answered. O8 is read as D19.

## Summary

The wallet takes every contract artifact from npm packages on the Aztec line, so a line bump replaces
all of them. That is right for code that must agree with the network, and wrong for bytecode an address
or a deployed instance commits to. Four arcs, in order:

1. **Arc 1 — PrivateFPC pins and native canary (now).** The package keeps the bytes (§ Handoff); the wallet
   adds raw-digest, class-id and oracle pins, and a prover-ON canary proves the 6.0.0 bytecode on each line.
2. **Arc 2 — the 6.0.0 Token freeze (now).** Compiled in from `@aztec-foundation/aztec-standards` held at
   `6.0.0` under the same pins; production stops running the package's generated TypeScript.
3. **Arc 3 — class entries on the signed list.** An additive `nulo-token-list/1` revision: one entry per
   token class, naming the sha256 and size of a file under `tokens.nulo.sh/v1/artifacts/`.
4. **Arc 4 — the download path.** Fetch, verify, keep and support listed classes; store declarations and
   the Privacy Policy change in the same arc. Screens only as the owner picks (O12, Arc 5).

Arcs 1–2 depend on nothing in B and are approved; Arcs 3–4 wait for O9–O11 (O7 answered: build them next).

## Outcome & Quality Bar

- **For whom.** A person holding a 6.0.0 account, Private Fee Juice credit or a listed token when the
  wallet moves to a later line; the list's publisher; the next `aztec-update`'s maintainer.
- **Excellent looks like:** after a JavaScript-only bump no artifact byte, class id or address the wallet
  depends on moves (pins green unedited; prover-ON canaries on both browsers); a package release with other
  bytes reds a test first; a later class arrives by a signed list entry with no release while older wallets
  keep working; the list key's added authority is stated, bounded (O9) and declared where it ships.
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

## Architecture & Implementation

### Principle

**Line-bound runtime** (what must agree with the node and prover) follows the Aztec line;
**deployment-bound bytecode** (whose class id an instance or address commits to) never does, and is pinned
by its file's raw sha256 and its loaded class id, whatever delivers it (a held npm version, the vendored
account, a signed list entry). Whether it runs on a new PXE is separate: the oracle tripwire is necessary,
the prover-ON canaries sufficient for the paths they run.

What a class id commits to (`@aztec-labs/stdlib` `dest/contract/artifact_hash.js`, 6.0.0): the private and
utility functions' selectors, bytecode and return types, the contract `name` and `outputs` (the events),
the public bytecode, each private function's verification-key hash (`contract_class.js:33`). Not: function
flags (`isStatic`, `isInitializer`, `isOnlySelf`), parameter names, `errorTypes`, the non-dispatch public
ABI. A raw file's `storageLayout` derives from `outputs` on load (`contract_artifact.js:201-225,253`). A
class match proves the code; a raw-file sha256 also proves the metadata the wallet builds and shows calls from.

### PrivateFPC: the package keeps the bytes, the wallet pins them

The owner's model: every later `@alejoamiras/private-fee-juice` release ships the 6.0.0 artifact byte for
byte; only its TypeScript and Aztec peers move. Production reads only the artifact file (alias at
`apps/extension/vite.shared.ts:64`, `protocol-fpcs.ts:8`, `artifact-catalog.ts`); the package's JavaScript
runs only in the e2e fixtures (`fixtures/aztec.ts:635`, `selfpay-phase.ts:83`) and the playground
(`apps/playground/src/sections/phase.ts:93,110`). Verified at dev `9e0609210`.

**What the wallet pins.** Today, `protocol-fpcs.test.ts`: the derived address, salt and deployer; the sha256
of the key-sorted artifact without `file_map` (`e527c5dd…`); `canonical-deployment.json` naming that
address; `dist/target` equal to `target/` without `file_map`. New in Arc 1: the `target/` file's raw sha256
(`bc1e27b0…`, unleashed's pin), its loaded class id (`0x2288f658…0c90`), its oracle major against the
installed PXE's, each read from every workspace that declares the package. On a release
with other bytes the raw digest reds on any byte (a flag, a reformat), the normalized digest on any
non-debug change, the class id on code, the address last. A red pin holds the bump; it is never re-pinned.

**What the isolated linker does (demonstrated, Bun 1.4.2, the repository's pin).** Scratch probes with
`linker = "isolated"` and `@alejoamiras/private-fee-juice@6.0.0` beside the 6.1.0 line, in the extension's
shape (all three peers declared), the playground's (`aztec.js` and `stdlib` only) and a monorepo of both:
Bun warns `incorrect peer dependency` and binds every peer to the 6.1.0 copy in the workspace's tree; the
lockfile holds no 6.0.0 Aztec package and, installed, the package's peer links and the workspace's reach
the same store entries. Only a workspace with no Aztec package gets the peers at 6.0.0. So the runbook's
"nests that version's generation beneath it" (`aztec-update` § Gotchas) and the residue check's header
("only re-binds … when the consuming workspace DECLARES that package") do not hold for a peer in the
workspace's tree, as in all three consumers; Arc 1 corrects both. Holding `6.0.0` would cost something
quieter: 6.0.0-built JavaScript on a later `aztec.js` behind a warning, on behaviour no document promises.
What the package declares is the owner's (D19).

**The bump afterwards.** The wallet takes the package's release for the new line; the pins stay green
unedited. The release is as young as the line, which the bump already resolves under the `aztec-update`
exception to the age gate (`bunfig.toml` `minimumReleaseAgeExcludes`, naming the package when it moves,
removed in the same PR, proven by `bun install --frozen-lockfile --force`; `SECURITY.md` § Dependency
policy). The pins make the artifact independent of the gate; what it lets through unaged is the package's
JavaScript, which reaches CI's fixtures and the playground, not the shipped wallet; publishing the release
seven days early avoids even that.

### The 6.0.0 Token: compiled in, from the held package

**a. The 6.0.0 class stays compiled in.** All seven listed tokens use it (`list.source.json`: four on chain
`685146337`, three on `2070860441`, every `classId` `0x2ff0939914ff…`), so a fresh install shows them with
no download and offline, and the freeze the owner wants now does not wait for the download path. Its
cost is already paid: one class is about 1.2 MB of the 37.1 MB release zip (`nulo-chrome-1.3.0.zip`
37,149,784 bytes, `nulo-firefox-1.3.0.zip` 37,149,938), about 3 %. Taking it from the list would make a
first run depend on `tokens.nulo.sh` for the tokens it shows today, for no gain.

**b. Frozen by holding the package, not by vendoring.** `@aztec-foundation/aztec-standards@6.0.0` declares no
dependency and no `exports`, an npm version is immutable, and `bun.lock` holds its integrity. Held at
`6.0.0` (the residue check's `STANDARDS_LINE`) under raw-sha256 (`f18cccf8…`), class-id and oracle pins,
its bytes change only by a reviewed version edit, and then a pin reds: vendoring's guarantee. What vendoring
cost and holding does not: a 5.1 MB file in the repository, the home-path allowlist widened for 132
runner paths in its `file_map`, a `DERIVED` notices record, a chunk-rule change, an alias rewrite. The
strongest case for vendoring, surviving registry loss, buys nothing: Mozilla's source rebuild installs
every other package from npm anyway. A later standards class arrives through the list, never here.

**The wrapper leaves production.** `pxe/public-events.ts:36` imports the package's generated `Token.js`,
which imports an undeclared `aztec.js` through the store fallback (CLAUDE.md, the linker rule): after a
bump, 6.0.0-generated code on a later `aztec.js`. Arc 2 reads the JSON by its deep path (the module the
alias names, so one copy) and takes the Transfer event from its committed `outputs`.

### Later token classes: artifacts beside the signed list

**d. The list format** (the owner's shape: one artifact per class, never code per token). An additive revision of `nulo-token-list/1`, not `/v2/`: today's reader ignores an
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
  info in memory before registering, which keeps the class id (`pxe/artifact-debug-info.ts`).
- `oracleMajor` lets a wallet skip a file its PXE cannot run before downloading it; the wallet checks it
  against `file_map` after. `metadataSlots` serve the publisher's live check (`live-check.ts:100-117`); the
  wallet ignores them. The balance-note slot is not carried: the wallet derives it from the verified
  artifact's `storageLayout`, which the class id commits.
- **Immutability.** A published `classId` keeps its `sha256`, `bytes` and `release` forever; its file is
  never deleted from `public/`; a class entry leaves the list only with its last token, which raises the
  floor as any delisting does (`infra/token-list/README.md` § Invariants); the wallet's index enforces its
  half (c). Older lists: a wallet refuses any list below the one it holds; the compiled floor stops a
  pre-delisting list only in builds made after that delisting (`token-list/src/index.ts:69-71`).
- **Host.** Workers static assets allow 25 MiB a file. `check.ts`'s `SERVED` (`:18`) admits
  `v1/artifacts/<sha256>.json` when the file's digest is its name and a `README.md` § Artifacts row records
  it (release, npm tarball integrity, upstream path, sha256, class id, oracle, date), append-only like
  § Pictures. `_headers` gains `/v1/artifacts/*` with `Cache-Control: public, max-age=31536000, immutable`.
  The source PR adds the file and its row, so Workers Builds serves the file before any signed list names it.
- **Publisher checks** (Phase 3.2): the strict parser (`parse.ts:190`) and `checkSource` (`:270`) admit
  listed classes; a repository test recomputes each class id and checks it fits the wallet's one decoder.

**c. Where a fetched artifact lives** (recommended; O10). A content-addressed cache in the PXE host's
origin-private file system, under a root of its own outside every encrypted `pxe/<profile>/<chain>` store
(`opfs-store.ts`, `chain-coordinates.ts:14,27-29`), shared by every profile: it holds public files and,
with every listed class prefetched (f), reveals only what the public list says.
- **Contents.** One file per digest, kept only while the current list names its class, so at most 8 files
  and 128 MiB; and an append-only index of every `classId → sha256` ever accepted, which outlives a
  delisting, a restart and an evicted file. A class whose new digest differs from its index entry is
  refused for good. No `chrome.storage` key family is added.
- **Delivery to the host.** The token-list service hands the accepted class entries to the PXE host from
  its snapshot when the host starts and on every list change (an internal message, not a dApp RPC), so a
  list kept before an upgrade is acted on too (`token-list/service.ts:127-132` loads it without an event).
- **Resolution.** The `ArtifactRegistry` gains a `listed` source between `known` and `pxe-local`
  (`artifact-registry.ts:15`): it reads the file, rechecks its digest, parses it, checks the oracle major and
  recomputes the class id once per object; a named class with no file first runs the whole prefetch (f),
  so requests stay the list's, with a deadline. `registerContract` (`pxe/service.ts:450-454`) and a restore's class lookup
  (`account-state/service.ts:583-593`) go through it, so a supplied artifact is never written for a listed
  class: the signed copy is, or the registration fails.
- **A PXE store that already holds the class.** Upstream keeps the first copy registered
  (`contract_store.js:85-100` returns early on a cached id, `:133-147` serves it), so a dApp that registered
  an altered copy before the list named the class would leave it in that store. On first use of a listed
  class in a store, the wallet compares the store's copy with the signed one; if they differ, the class
  stays unsupported in that store (its tokens are not seeded, the Send note stays). Known limit 2.
- **Resets and backups.** Profile and network resets keep the cache (no profile data); PXE stores
  re-register from it. A listed class in a PXE store travels in a full backup as today, but is shed
  before app classes, since the list can supply it again (`normalize.ts:319-327` orders the shedding).

**f. Privacy of the fetch** (recommended; O11). The PXE host downloads every listed class whose oracle
major it supports, at its next start after a list naming an uncached class, so every wallet requests the
same files and `legal/privacy.md:302` (§ 5.11), "every wallet requests the same file", stays true.
Fetching on need would tell the host which kind of token a person adds or holds (one class per line, so
nearly the token). Cost: about 2 MB per new class per device, once.
Each request uses `privateFetchInit` (`packages/wallet-core/src/utils/private-fetch.ts:8-16`: no
credentials, no referrer, no redirect, no HTTP cache), one at a time, with a deadline and the list
service's failure backoff, never on the host's start path. The body is read as bytes, capped at the
entry's `bytes`; length and SHA-256 are checked before any decoding (today's `readBodyCapped`,
`read-capped.ts:15-39`, returns decoded text, so a bytes variant beside it).

**e. What the list key gains.** In the terms of `store/remote-code.md` § What the bytecode can reach:
today the key can name a bundled class at an address, flag tokens and set price bands; the code that runs
is code the release shipped. After Arc 4 the key, with the host serving the file, can make every wallet
download and keep a class of its choosing and, because listed tokens are seeded into every profile
(`default-tokens.ts:35`, `seeder.ts:655-676`), run its code with no click: the seeder simulates its
metadata getters, which may be private functions (`descriptors.ts:150-169`), under the person's account
(`token/service.ts:859-907`, `batched-view-simulation.ts`), and the balance reads run its balance
functions. The symbol and decimals are checked only after that code ran. Inside the VM such code reaches
what any contract reaches through the utility and private oracles: its own notes and app-siloed keys,
nested calls, node reads it chooses, sent to the configured node, a channel that can carry what it read.
It also decides what the wallet shows for that token: any balance, public Transfer logs that become
incoming history (`public-events.ts`), and what Send's standard transfer actually does; the uncommitted
metadata calls are built from is the key holder's choice too. A send still needs the approval window.
What bounds it: the VM's reach (unchanged), the token's deployment with that class, 16 tokens a chain, 8
classes, 16 MiB a file. What does not: the class id, which binds the bytes to the instance but lets the
key choose the class; nor the symbol check, which runs after the code. Mitigations are O9: a second,
offline key that must sign every class entry (recommended); listed classes run nothing until the person
adds a token of that class; or a compiled-in allowlist of digests (a release per class).

**g. The store declarations** (drafts for O11). `remote-code.md` § The token list ends "it cannot supply
bytecode, a script, or a host to call", and `store/listing.md:150-153` (Chrome) and `:264-268` (Firefox)
and `legal/privacy.md:451-453` (§ 13) rest on it. Drafts, for sign-off:
- `remote-code.md`, replacing that sentence: "So a list can name which token contract to track at which
  address, which tokens to warn about, and which contract classes' artifacts to download. An artifact is
  data of the kind an application registers (§ What arrives): the wallet fetches it only from
  `tokens.nulo.sh/v1/artifacts/<sha256>.json`, keeps it only when its size and SHA-256 equal the signed
  entry and its recomputed class id equals the entry's, and the PXE runs it in the bundled virtual machine
  described above. A list cannot supply a script, WebAssembly, or a host to call." Plus, in § When it runs
  without a click: "A token the list names is added to every profile; reading its name, symbol, decimals
  and balance simulates that class's private and utility functions under the person's account, with no
  window."
- Chrome justification: "The package bundles all of its JavaScript and WebAssembly. Applications, and the
  signed token list, supply contract bytecode (ACIR and Brillig) that a bundled WASM virtual machine
  interprets under a `script-src 'self' 'wasm-unsafe-eval'` policy, with no `eval`, no script injection and
  no fetched JavaScript or WebAssembly. A listed artifact is accepted only when its SHA-256 matches the
  signed list. Details: `store/remote-code.md` in the repository."
- Firefox notes, after "verified before use": "It may name a contract artifact by SHA-256; the wallet
  downloads it from tokens.nulo.sh, checks size, digest and class id, and the same bundled virtual
  machine interprets it."
- `privacy.md` § 13: "The extension loads no remote code. The token list it downloads is data, used only
  after its signature is checked (§ 5.11), and so are the contract files the list names, which the wallet
  downloads beside it and checks against the list before use." § 5.11 gains: "When the list names a
  contract version the wallet can run, the wallet downloads that version's contract file from
  `tokens.nulo.sh` once. Every wallet downloads the same files; the request carries no wallet data."
- Patch or minor: a new download is "what leaves the device" (`legal/README.md:124-127`), so a minor,
  `material: true` bump, recommended; status derives from the Terms alone (CLAUDE.md § Terms acceptance),
  so it blocks nothing and shows the non-blocking notice in Settings → About.

**The store policies (read 2026-12-11).** Chrome Web Store, Additional Requirements for Manifest V3: "the
full functionality of an extension must be easily discernible from its submitted code"; "The extension may
reference and load data and other information sources that are external to the extension, but these
external resources must not contain any logic"; and among common violations, "Building an interpreter to
run complex commands fetched from a remote source, even if those commands are fetched as data". The
exemption is narrow: "code run in contexts that are isolated from extension APIs (such as iframes and
sandboxed pages)"; the PXE host is the offscreen document, which talks over `chrome.runtime`
(`apps/extension/src/offscreen/index.ts:24`). Chrome's migration page defines remotely hosted code as
"anything that is executed by the browser … Things like JavaScript and WASM. It *does not* include data or
things like JSON or CSS"; a JSON container does not make the bytecode inside it logic-free, and the
interpreter clause is written for exactly that case. Firefox Add-on Policies (last update Dec 01, 2026):
"Add-ons must be self-contained and not load remote code for execution", and "If external resources are
used in combination with add-on code, the functionality of the code must not be obscured."

The risk as it is: the wallet already declares "No remote code" on both stores for artifacts an
application sends, on the reading that ACIR and Brillig bytecode, interpreted by bundled WASM that reaches
only the oracle, is data. A list artifact differs in source and consent: it comes from the publisher's
own server, chosen after review, and runs in every wallet without anyone connecting an application, which
is the case "full functionality … discernible from its submitted code" and the interpreter example
describe most directly. The policy text leans against B; the reviewers' answer is unknown until asked,
and silence is not an answer. A rejected update blocks every later update until it is withdrawn. O7: the owner accepts the risk.

**h. UI impact** (Arc 4 changes no screen; Arc 5 builds what O12 picks). Every surface B can change:
1–3. Holdings → Add token for a listed class whose file is downloading, failed or offline, or that this
   wallet cannot run (another oracle major, a refused file). Today all three: "Something went wrong. Try
   again." (`useTokenImport.ts:59`).
4. Send, the note `TOKEN_CAVEAT` ("Nulo can't check this token's contract. What a send publishes depends
   on its code.", `utils/fee/publish-facts.ts:65`, `send.vue:451,956`) for a listed class: keep it, drop it,
   or reword it.
5. Home and Holdings: a new class's listed token appears once its file is cached, minutes after the rest.
6. Optional: a notice that the list names tokens this version cannot show, today silent.
Three candidates for each are in `OWNER-ASKS.md` O12.

### Trade-offs and alternatives not taken

Vendoring, every class from the list, a `/v2/` list and stripped files: rejected in (a), (b), (d). Fetched
artifacts in each PXE store only: O10's second option, not recommended (first copy wins, a fetch per
profile and chain). Multi-class consumers in Arc 2: moved to Arc 4, where the set becomes dynamic. The
PXE in a sandboxed page, for Chrome's exemption: no extension APIs there; a rewrite for one feature.

## Arcs, phases and validation gates

Arcs 1–2 ship on 6.0.0 and change no address, class, listed entry, stored shape, screen or public contract; a phase is ✓ only when its gate passes.

- **Gate G** (every phase), from the root, each alone, each exit 0 at retry 0: `bun run lint`,
  `bun run typecheck:all`, `bun run test`, `bun run test:all`, `bun run test:ci-gating`. G fails if any
  pin, vector or literal was edited to make it green.
- **Gate B** (build): `bun run build:chrome`, `bun run build:firefox`, `bun run --cwd apps/playground build`,
  exit 0 with the notices, parse and chunk-cycle guards green; `dist/chrome` and `dist/firefox` each hold one
  aztec-standards Token chunk and one PrivateFPC chunk (`rg -l` on a marker unique to each). Add
  `build-storybook` when an import moves under `apps/extension/src/{utils,components,composables,stores}`.

### Arc 1 — PrivateFPC pins and native canary

**Phase 1.1 — pins.** ✓
1. Add `packages/aztec-runtime/src/pxe/held-artifacts.ts`, the one record of where the package ships the
   pinned file (D19), which the build alias, `protocol-fpcs.test.ts` and the new test read, and
   `held-artifacts.test.ts` (`// @vitest-environment node`): for that file, resolved with `@nulo/resolve-asset` from every workspace
   that declares the package (derived from `bun.lock`, as the residue check derives its consumers; today
   `apps/extension`, whose alias the build reads, `packages/aztec-runtime` and `apps/playground`), assert the
   raw sha256 `bc1e27b0cfb48c8c1483071453288a27e302283c5da5fa40869a179a41079bde`; once, the class id
   `0x2288f65803e51d4b0be2242b33fd2ce79a73560128a2902b0a3be25f6d380c90` of `loadContractArtifact(json)` and the
   oracle major against the installed PXE's. Move the oracle parse out of
   `account/artifact-freeze.test.ts:32-46` into a test-only helper both tests import.
2. Keep `protocol-fpcs.test.ts`; reword its digest and `canonical-deployment.json` comments to the
   invariant: every release of the package ships these bytes.
- Gate: G. Pass: green with no literal derived from the run; on a scratch copy (not committed), a changed
  flag reds only the raw digest and a changed bytecode byte reds raw digest and class id.

**Phase 1.2 — prove it executes natively.** ✓
1. Move the "transfer with private Fee Juice" test out of `network/fee-methods.test.ts` into
   `tests/e2e/network/private-fpc-canary.test.ts`, shaped as `frozen-account-canary.test.ts:43-52` (agent-runner
   setup test, `retry: 0`; toast wait 300 s, `fixtures/transfers.ts:57-59`; `waitForTxConfirmation`; total
   900 s), listed in `_extension-network-e2e-lane.yml` `test_files` and the proverless `exclude_files`,
   `canary-expectations.json`, nightly's leg (`nightly.yml:210`) and `behavior-gating.test.ts:1610-1620,1696-1705`.
   Failure mode: the 6.0.0 bytecode fails to simulate or prove on a later PXE or bb; today `pay_fee` runs
   only proverless in CI (`_extension-network-e2e-lane.yml:72-79,122`). Estimate 3–6 min per browser.
2. `fixtures/aztec.ts:645-653` derives the instance from the wrapper's artifact and funds it: assert it
   equals `PRIVATE_FPC_ADDRESS` (`fpc/private-fpc-address.ts`) before registering or funding.
- Gate: G; `bun run lint:actions`; `bun run test:release`; `NULO_E2E_PROVERLESS=1 bun run e2e:agent
  tests/e2e/network/fee-methods.test.ts`, on Firefox too (a fixture changed); the new spec prover-ON once per
  browser by the runbook's canary procedure (Presto, a `Proving succeeded`). Pass: green at retry 0.

**Phase 1.3 — docs.** ✓ The `aztec-update` skill: the package moves with the line, its artifact never (pins
green with zero edits, its release under the line's age-gate excludes); the exact-peer Gotcha replaced by
the probe's result; Phase 0's oracle check over the held files and listed classes. The header comment of
`scripts/aztec-hold-residue-check.ts` corrected the same way (the gate is unchanged). `UPDATE.md`.
- Gate: G; `bun run check:plans`.

### Arc 2 — the 6.0.0 Token freeze

**Phase 2.1 — pins.** ✓ `held-artifacts.test.ts` gains the Token file the package ships at
`artifacts/target/token_contract-Token.json`: raw sha256
`f18cccf8dd26bd50417d09ec2dbd94f69e536ddf99bdec231d8ef10815f343e0`, class id `0x2ff0939914ff…ea9f` (the full
value `token-list-pins.test.ts` already pins), oracle major. The residue check keeps `STANDARDS_LINE =
"6.0.0"`; its comment states the line is held for the compiled-in class, not followed.
- Gate: G.

**Phase 2.2 — the wrapper leaves production.** ✓
1. `pxe/public-events.ts`: import `@aztec-foundation/aztec-standards/artifacts/target/token_contract-Token.json`
   `with { type: "json" }`, load it, compute the bundled class id from it, and take the Transfer event from
   its `outputs` (`EventSelector.fromSignature` inside the existing memo); the `Token.js` import goes. A test
   pins the selector to today's literal `0x70a1894e` (`Token.js:133`) and the field names.
2. Keep the single-class equality and the original == current rule as they are.
- Gate: G, B (one Token chunk per browser); proverless
  `NULO_E2E_PROVERLESS=1 bun run e2e:agent tests/e2e/network/public-events-capability.test.ts tests/e2e/network/receive-unregistered.test.ts tests/e2e/network/incoming-public-transfers.test.ts`;
  prover-ON `bun run e2e:agent tests/e2e/network/transfers.test.ts`. Pass: all green at retry 0.

**Phase 2.3 — docs.** ✓ `aztec-update` and `UPDATE.md`: aztec-standards held at `6.0.0` for the compiled-in
class; later classes come by the list; fixtures needing one use an npm alias. Gate: G; `bun run check:plans`.

### Arc 3 — class entries on the signed list (starts after O9, O11)

**Phase 3.1 — format and parser.** `FORMAT.md` § Revisions gains "Contract classes" (d); with O9's second
key, each entry also carries `keyId` and `signature` over `nulo-token-class/1\n` and the entry's canonical
bytes. `packages/token-list/src/parse.ts`: `classes` in `PAYLOAD_KEYS`; strict rules per (d); wallet mode
returns the class entries and keeps tokens of bundled or listed classes; a `classes` value that is not an
array, or one of more than 8, makes the list unreadable, as `priceFeeds` does; wallet mode ignores unknown
keys in a class entry and drops a malformed one (its tokens skipped). Tests: one per refused class (bad
digest, over the ceiling, duplicate class, a bundled class listed, an unused class, a token naming an
unlisted class, a changed digest for a published class); today's lenient tests, what an older wallet
runs, stay unchanged.
- Gate: G; from `apps/extension`, `bun run test:e2e -- tests/e2e/shipped-token-list.test.ts tests/e2e/token-list.test.ts --retry=0`.

**Phase 3.2 — host and publisher.** `infra/token-list`: `scripts/add-artifact.ts <tarball> <path-in-tarball>`
copies the file byte-exact to `public/v1/artifacts/<sha256>.json` and prints its row and source entry (the
operator packs the tarball after `npm audit signatures` and the SLSA check, recorded in the row);
`check.ts` admits the files per (d); the `_headers` rule, and the e2e host's `workerHeaders()`
(`tests/e2e/fixtures/token-list.ts:145-150`) parsed per path, since it flattens every block today;
`summary.ts` class diff; `live-check.ts` reads a listed class's slots from its entry; the immutability rule
checked against the served list; README § Artifacts. A repository test in `apps/extension` (where the
descriptors live) checks each committed file's class id, oracle major, descriptors, Transfer ABI and
sentinel. No class is listed in this arc.
- Gate: G; `bun run --cwd infra/token-list test`; `bun run lint:actions` if the workflow changes.

### Arc 4 — the wallet's download path (starts after O9–O11)

**Phase 4.1 — cache and resolution.** `packages/aztec-runtime/src/pxe/listed-artifacts.ts`: the cache and
index (c), the download (f) with a bytes reader in `wallet-core`, the 16 MiB ceiling; the `listed` source;
`registerContract` and restore through it; the store-copy comparison; note-schema rows from
`storageLayout`; the class entries pushed at host start and on list change; listed classes first in
`removalOrder`. Tests: a real 6.0.0 artifact the bundle lacks (aztec-standards `Dripper`) downloads,
verifies and resolves; a dApp's altered copy supplied for a listed class is never written; a store already
holding an altered copy leaves the class unsupported there; refused, one test each: wrong length, wrong
digest, over the ceiling, class id mismatch, oracle major mismatch (aztec-standards 5.2.0's Token is oracle
30.8), malformed JSON with a matching digest, a second digest for a known class after delisting and
restart; a stalled body ends at its deadline and the host keeps serving. Gate: G, B.

**Phase 4.2 — consumers.** The supported class set becomes compiled-in ∪ usable listed: the seeder skips a
listed-class token until its file is cached and retries after; `public-events.ts` admits the set, keeps
original == current at each anchor, requires the same class at both anchors, and admits a listed class only
if its Transfer ABI equals the compiled-in one; `isValidatedTokenClass` as O12 decides (until then,
unchanged: the note shows). Three `public-events.test.ts` cases over an injected two-class set (a second
class accepted; original ≠ current refused; different classes at the two anchors refused).
- Gate: G, B; the Phase 2.2 e2e set; a new network scenario, `tests/e2e/network/listed-class.test.ts`: the
  loopback list host (`tests/e2e/fixtures/token-list.ts:152`, given an artifact route) serves a list and
  artifact naming the 6.0.0 Token as a listed class, in an e2e build whose compiled-in set omits it (an
  e2e-only define, kept out of release builds by `_build-extension.yml`'s negative bundle grep); the token
  is seeded, its balance shows, a send confirms. Failure mode: a downloaded class does not run in the real PXE; composition tests cannot
  simulate or prove. Estimate 4–6 min per browser; Chrome and Firefox (a fetch in the PXE host).

**Phase 4.3 — declarations.** `remote-code.md`, `store/listing.md` (Chrome justification, Firefox notes,
the data table row at `:56`), `legal/privacy.md` § 5.11 and § 13 with its archive copy and manifest entry,
as O11 signs off (refreshing `remote-code.md`'s drifted citations, such as `offscreen/index.ts:109`);
`ARCHITECTURE.md`'s artifact paragraph. Gate: G; `bun run check:plans`; `store-listing.test.ts` green.

**Arc 5 — screens (only as O12 picks).** Each picked surface of (h) with its component test on a
wire-shaped fixture and a screenshot in the PR. If O12 picks no change, Arc 5 does not exist.

## The bump afterwards (not an arc)

Once `@aztec-labs/aztec.js` 6.2.0 is published, with Arcs 1–2 on `dev`, beyond today's runbook: Phase 0 compares every held or listed artifact's oracle major with the new PXE's (a different major holds
the bump) and probes the Testnet read-only (is `0x2d8fff…69d3` deployed and funded?); the package's release
for the new line is taken (D19) with every pin green unedited, aztec-standards stays at `6.0.0`, Presto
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
- **Layout, the owner's stated intent (O8).** One release per Aztec line, each able to carry one folder per
  compiled contract version (`version/6.0.0/`, `version/6.1.0/`). The wallet takes exactly one, the 6.0.0
  file above; a move of that file changes `PRIVATE_FPC_FILES` in `packages/aztec-runtime/src/pxe/held-artifacts.ts`
  and nothing else. A second compiled version is a second address and a second anonymity set: users split
  between them share neither, so the wallet, unleashed and every dApp must name the same one.
- `canonical-deployment.json`'s `$comment` says to "regenerate via `PRIVATE_FPC_SALT=<salt> bun run compute`
  after any Aztec version bump and update this file in the same commit". Proposed: "The artifact under
  `target/` is frozen: every release ships these bytes (sha256 bc1e27b0…), so the address never moves with
  the Aztec line; only the TypeScript and its peers move. A recompiled contract is a new contract at a new
  address and ships under a new name, never as a release of this package."
- Its `build` runs `aztec compile` first; a frozen release builds without recompiling. Its `verify:package`
  should test: `target/` sha256 equals the pin, the address at salt 1 and deployer zero equals
  `expectedAddress`, `dist/target` equals `target` without `file_map`. unleashed pins the same raw digest
  (`packages/sdk/src/protocol/private-fpc-canonical.json`) and needs the same refusal.

## Security & Adversarial Considerations

- **Threat model.** A malicious dApp, a hostile backup, a compromised npm publish, list key or host;
  targets: the code the wallet runs, the metadata it builds calls from, the PrivateFPC address, what
  fetching reveals.
- **R1 — PrivateFPC drift (demonstrated mechanism).** A release recompiled for the new line → new bytes →
  a new address; credit and the bridge's deposits sit under the old one. The raw digest reds on any byte,
  the address test on a moved address, both before release. **R8 — unleashed divergence** (plausible): the
  same release would make the bridge credit an address the wallet never spends; the handoff addresses it.
- **R2 — metadata substitution within a class (demonstrated gap; harm plausible).** A file with the right
  class id and altered flags passes every class check. Bundled and listed classes: only the wallet's copy is
  written at registration (D18), a listed file only at its signed digest, and a store already holding
  another copy leaves the class unsupported there. Unlisted classes: today's dApp trust (Known limit 2).
- **R3 — list key or host compromise (the authority B adds; § e).** With the key and the host: every
  wallet downloads and runs, without a click, private and utility code of the attacker's choosing in the VM, with
  metadata, balances and incoming history of its choosing; bounded as § e says; O9's second key removes the
  online key's ability to add a class. With the host alone: nothing runs; a file whose digest differs is
  refused, a withheld file leaves that class's tokens skipped, and an older signed list reaches only a
  wallet holding none newer. Another file for a known class is refused by the persistent index (c).
- **R4 — resource exhaustion (plausible, bounded).** A huge file: refused past the entry's `bytes` and the
  16 MiB ceiling, read as bytes, never decoded first; the cache holds at most 8 files. A stalled body ends at
  its deadline; downloads run one at a time, off the host's start path. A malformed file with the signed
  digest: refused at parse, never cached. A listed class's size reaches a backup only through a PXE store,
  and is shed first.
- **R5 — multi-class gate admission (plausible).** A set check alone admits a contract upgraded between two
  admitted classes; Phase 4.2 keeps both equality rules and tests them. **R6 — fetch privacy** (on-need
  names the class; O11). **R7 — store rejection** (unknown; the owner accepted it, O7).
- **Least privilege, crypto, supply chain.** Arcs 1–2 add no credential, request or cryptography; Arc 4
  adds requests to a host already contacted, WebCrypto SHA-256, Ed25519 for O9's key, upstream class ids.

## Assumptions

**Facts** (verified; `recon.md` and `lessons/phase-0.md` hold the evidence):
- Every fact the revision brief listed held at dev `9e0609210` but the runbook's linker claim (above); the
  public nodes' versions were not re-read (no run here touches a public network). `aztec.js` latest is 6.1.0
  (2026-11-24), only `6.2.0-nightly` beyond; `aztec-standards` latest 6.0.0; the fee package peers exactly
  on 6.0.0 and names `alejoamiras/ecosystem-tooling`; `pay_fee` runs only proverless in CI today.

**Inferences** (the audits attack these):
- I1. A 6.2.0 PXE keeps oracle major 33, so 33.0 files still run; only the canaries prove it.
- I3. Listed classes grow by about one per Aztec line. I4. Nobody holds value in a sample-contract class on a
  public network.
- I6. A later stdlib derives the same class id and address from the same bytes (else the pins red).
- I7. The PXE host can fetch from `tokens.nulo.sh` on both browsers (CSP `connect-src` admits HTTPS).
- I8. The descriptors match a later standards Token; Arc 3's repository test refuses a class they do not.

**Asks:** `OWNER-ASKS.md`. Arcs 1–2 depend on none of them. Arcs 3–4 wait for O9–O11; Arc 5 for O12; O2
and O3 stay open. O7 and O8 are answered (§ Status).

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
| D16 | Arc 2 takes the Token JSON by deep path and the event from `outputs` | this revision | keep `Token.js` | no 6.0.0-generated code on a later `aztec.js` |
| D17 | Persistent `classId → sha256` index in the cache; the cache keeps only named files | review (Codex F3, F4; Gemini Q2-1) | first digest from the kept list; a never-shrinking cache | survives delisting and restart; bounded |
| D19 | The owner releases `private-fee-juice` once per Aztec line; a release may carry one folder per compiled contract version; every user takes the same one, since the address is the anonymity set. The wallet pins exactly one, today's 6.0.0 file, wherever a release puts it: one path record (`pxe/held-artifacts.ts`) feeds the build alias and every pin | owner (O8 quote, § Status) | holding 6.0.0 through the bump (O8's C) | a moved file changes one path and no digest, class id or address |
| D18 | A listed class's signed copy is the only one written at registration and restore; a store holding another copy leaves the class unsupported there | review (Codex F2; Gemini Q2-2) | trust registry precedence alone | upstream keeps the first copy |

Recommendations awaiting the owner, not decisions: c (O10), e (O9), f and g (O11), h (O12).

## Audit verdicts

**Revision 1 (given on the earlier, vendoring design; kept for the record).** Contradiction check, triple
audit and final passes: Codex, Fable and Gemini conditional approve (Gemini once unavailable), every finding
applied, then Codex and Gemini `approve` after two verification rounds. Details in `lessons/phase-0.md`.

**Revision 2** (this design; one Codex pass, `gpt-6.1-sol` high, and one Gemini run, neon high, one prompt
file; every finding opened at its cited lines first).
- Codex: conditional approve. Blocking, all applied: F1 seeding simulates private metadata getters before
  any check (§ e, the drafts, O9); F2 upstream keeps the first copy of a class (D18); F3 the first-digest
  rule had no durable home (D17); F4 the cache had no lifetime bound (D17). Should-fix, applied: download
  deadlines and isolation (f, R4); the mutation gate (Phase 1.1); the store-policy framing (§ The store
  policies, the Chrome draft, O7's "silence is not an answer").
- Gemini: conditional approve. Blocking, applied: Q1-1 (= F1), Q2-1 (= F3), Q2-2 (= F2), Q3-1 bytes before
  decoding, deadline, one download at a time (f), Q4-1 the raw digest read from every declaring workspace,
  not one (Phase 1.1). Should-fix, applied: fake balances and history in § e; the sequence-floor bound;
  listed classes shed first and restore through the `listed` source; classes pushed at host start; the e2e
  host's per-path headers and artifact route; per-entry tolerance; citations. Q4-2 (the wrapper's artifact
  unpinned): first refused on a claimed run-time guard that Codex showed does not exist; now the fixture
  asserts the canonical address before funding (Phase 1.2), the playground's drift reds `selfpay-phase`,
  and no unit test imports the package's JavaScript (`fixtures/aztec.ts:631-633` explains why).
- Verification round (both resumed once): Gemini `approve`, every blocking finding fixed. Codex: F1–F4
  fixed; one new blocking finding, the Q4-2 disposition above, applied as stated.

**Arc 1, post-implementation** (one prompt file to Codex, `gpt-6.1-sol` high, and Gemini, neon high;
details in `lessons/phase-1.md`).
- Round 1: both conditional approve, no blocking finding. Applied: the canary asserts the fee spender
  its transaction row records (the form's payer alone could differ from the build's); the pin test
  reads all four dependency maps and the root; "re-pin" and "other bytes are another address" wording
  corrected; `CLAUDE.md` and both skills name the third canary. Not taken: per-consumer `dist/target`
  parity (no wallet code loads it).
- Round 2: Codex `approve`, Gemini `approve`, no new finding.

**Arc 2, post-implementation** (same reviewers, a new session each; details in `lessons/phase-2.md`).
- Round 1: both conditional approve, no blocking finding. Applied: the npm-alias advice also names
  the residue check's allowance for the alias's one lockfile key (the check refuses any other
  aztec-standards version, and `HELD_ROOTS` would drop the 6.0.0 line); a test ties the scanner's
  literal import to `STANDARDS_TOKEN_FILES`; doc placement, README and comment fixes. Not taken:
  requiring `packages/aztec-runtime` as a consumer, and a per-consumer realpath assertion the
  residue check already makes.
- Round 2: Codex `approve` (nit: the first "not taken" reason holds on a clean install with no
  ancestor `node_modules` holding the package), Gemini `approve`, no finding.

## Known limits

Each becomes a closed `known-limit` issue at close-out:
1. **Oracle-major move.** A PXE with another major refuses every artifact compiled for the old one,
   bundled or listed. Reopen: a PXE release with a new major.
2. **First copy wins in a PXE store** (`contract_store.js:85-100,133-147`): an unlisted class added by
   address only after a dApp registered it, with that dApp's metadata; a listed class meeting another copy
   stays unsupported there. Reopen: a user report. 3. **Sample contracts on public networks** lose bundled
   support at each bump. Reopen: value held in one.
4. **One Transfer ABI and sentinel across classes**; a class that differs is not listed. Reopen: a standards
   release that changes either. 5. **A delisted class shed from a backup** cannot come back from the list.
6. **Linker leniency**: unmet exact peers bind to the workspace's copy by undocumented behaviour; moot
   under D19, whose releases peer on their own line. Reopen: a release that peers off the wallet's line.

## Delivery

One `gh stack` on `dev`: `artifact-lines-1` (Arc 1) → `artifact-lines-1-token` (Arc 2), serial (they share
`held-artifacts.test.ts` and the runbook), about two working days. Arcs 3–5 become a second stack
(`-list` → `-wallet` → `-screens`) only after their asks are answered, on this plan re-confirmed then.

## Post-implementation

This plan plus `implementations-plan/README.md` § Post-implementation standard at `d43142b30`. Per arc:
Codex (`run-codex.sh <prompt> <worktree> high read-only gpt-6.1-sol`) and Gemini (`run-agy.sh … high open
neon`) on one prompt file, resumed per round, at most three. `gh stack submit --auto`; titles ≤ 92
characters; Arc 1's body gives the canary wall-clock per browser. Teardown: `agent-worktree done artifact-lines-1 --merged`.

## Seeds

```
/goal Arcs 1 and 2 of implementations-plan/artifact-lines-1/plan.md are marked ✓, each phase backed by its gate reported passing in the transcript; LESSONS_FILE=implementations-plan/artifact-lines-1/lessons/phase-N.md printed per phase; the Codex and Gemini loop converged per arc; the gh stack exists; bun run test:all and bun run lint exit 0. Arcs 3–5 untouched until their owner asks are answered.
```

```
/loop 15m Drive Arcs 1–2 of implementations-plan/artifact-lines-1 per its plan.md and implementations-plan/README.md § Post-implementation standard at d43142b30. Never idle; decide with Codex; stop at every owner ask in OWNER-ASKS.md; never start Arc 3 without the owner's answers to O9–O11.
```
