---
plan: artifact-lines-1
tier: deep
status: Revision 3 is the plan of record (owner's signature, 2026-12-18). Arcs 1-2 on dev (#2067, #2070). Arcs 3-5 built as one stack, Arc 4 merging with Arc 5. O14 and O15 answered on page 220 (2026-12-18 16:41Z): Phase 5b builds direction B (D31); Arc 6 does not run (D32)
base: dev @ d43142b30 (facts re-read at dev 9e0609210; Arcs 1-2 built on dev 0b37c28e8; revision 3 at dev e18514c70; the answers of 2026-12-18 recorded at dev 7f5d8a937)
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

**Revisions 1–2.** The owner's answers of 2026-12-11 (O1, O5–O8), quoted in full in `OWNER-ASKS.md`
§ Answered, reversed D1 (tokens: artifacts beside the signed list) and D3 (the PrivateFPC package keeps its
bytes), chose "Freeze, then build download" (O7, the store risk accepted) and gave D19 (O8). Arcs 1–2
shipped: #2067 (the frozen PrivateFPC artifact pinned, a prover-ON canary) as `7f1fd7bef`, #2070 (the
aztec-standards 6.0.0 Token held, its class read from the pinned file) as `e18514c70`. v1.4.0 was published
on 2026-12-15 without the download path.

**Revision 3.** Asked O9–O11 on 2026-12-14, the owner answered:

- O9 (limiting the list key): "None of all of that? Just sign with the same key we always sign? I dont understand"
- O10 (where files are kept): "One shared copy (Recommended)"
- O11 (when the wallet downloads): "Only when added"

O9 was put again on 2026-12-15 in plain words, as one package: either tokens of a new contract version
appear on their own in every wallet, signed by the usual list key with no second key, with the risk that a
stolen list key or a compromised publish can make every wallet download and run contract code; or one of
the limits. He answered "Auto, same key", and later that day, told that this means every wallet downloads
every listed contract and that it replaces "Only when added": "token downloads: yes, key signs code too."

Recorded as D21–D23: **O9** no second key and no hold-until-added; the routine key signs contract
entries; listed tokens of a new contract version appear on their own; the stated risk accepted
(2026-12-15). **O10** A, one shared copy outside every profile (2026-12-14). **O11** A, every wallet
downloads every listed contract it can run (2026-12-15); the first answer, "Only when added"
(2026-12-14), is superseded by his own later words.

**The answers of 2026-12-18** (three in chat, the rest on decision page 217, signed at 14:40Z; quotes in
`OWNER-ASKS.md` § Answered):
- **O13** A, 8 classes of at most 16 MiB each, against the recommended B (D25).
- **The public texts.** Chrome's declaration stays "No" with full disclosure; the fifteen sentences of § g
  are approved as shown on page 218; the Privacy Policy goes 1.3.2 → 1.4, material (D26).
- **The screens (O12, O2).** No refusal for a token whose contract is still downloading: the screen waits
  with a loading state. Picked texts for a failed download, a contract this version cannot run and one
  neither compiled in nor listed; Send's note dropped for listed classes; a new class's rows shown at once
  with the balance loading, against the recommendation; nothing for tokens this version cannot show
  (D27). The loading state, and what a row shown at once does when its file fails, are **O14**: Phase 5b
  draws options and nothing of it ships before he has seen them.
- **O3** B, the three sample contracts frozen at 6.0.0 with each later line's beside them, against the
  recommendation (D28; Arc 6). His note gives as the reason a fee payer "deployed @ 6.0.0", which the
  sample fee payer is not (the PrivateFPC is, frozen by #2067, and the Testnet sponsor, the question at the
  bump); **O15** asks him to confirm the pick before Arc 6 starts, since its copies enter the history
  for good.
- **O14 and O15, the owner** (page 220, signed 2026-12-18 16:41Z, no notes): the loading design is
  direction B, a pending row at once, kept in the journal (D31); the samples follow each Aztec release
  after all, so Arc 6 does not run (D32).
- **Revision 3 is the plan of record** (D30): Arcs 3 to 5 build as written here.

## Summary

The wallet takes every contract artifact from npm packages on the Aztec line, so a line bump replaces
all of them. That is right for code that must agree with the network, and wrong for bytecode an address
or a deployed instance commits to. Six arcs; Arc 6 is independent of Arcs 3–5:

1. **Arc 1 — PrivateFPC pins and native canary.** ✓ #2067.
2. **Arc 2 — the 6.0.0 Token freeze.** ✓ #2070.
3. **Arc 3 — class entries on the signed list.** An additive `nulo-token-list/1` revision: one entry per
   token class, signed by the list's routine key, naming the sha256 and size of a file under
   `tokens.nulo.sh/v1/artifacts/`; the publisher binds the owner's approval to it.
4. **Arc 4 — the download path.** Every wallet fetches, verifies and keeps every listed class it can run,
   one copy per device; listed tokens of it seed on their own; store declarations and the Privacy Policy
   change in the same release.
5. **Arc 5 — screens** (D27): the signed texts and Send's note (5a); the loading design, O14 B (5b, D31).
6. **Arc 6 — withdrawn** (D32; it was O3 B, the sample contracts frozen): today's three vendored
   byte-exact and pinned; each later line's beside them.

Size: about 860 lines against the deep target of 600. The excess is § g's signed sentences, § Security R3
and Arc 6, which the owner signed, accepted or chose in full and which are not cut to fit.

## Outcome & Quality Bar

- **For whom.** A person holding a 6.0.0 account, Private Fee Juice credit or a listed token when the
  wallet moves to a later line; the list's publisher; the next `aztec-update`'s maintainer.
- **Excellent looks like:** after a JavaScript-only bump no artifact byte, class id or address the wallet
  depends on moves (pins green unedited; prover-ON canaries on both browsers); a package release with other
  bytes reds a test first; a later class arrives by a signed list entry with no release while older wallets
  keep working; what the list key can now do is stated without softening, bounded and declared where it ships.
- **Good enough.** No answer to an oracle-major move (§ Known limits); no contract upgrades.

## Inventory

"Bump" means a move of the Aztec line with no network reset. Class ids in `recon.md`.

| Artifact (source) | Identity it fixes | Who depends on it | A bump today | Caught by | Disposition |
|---|---|---|---|---|---|
| SchnorrAccount (vendored) | every account address | accounts, funds, files, backups | nothing moves | `artifact-freeze.test.ts`, KAT, canaries | frozen already |
| PrivateFPC (`private-fee-juice` `target/`) | address `0x0516…6915` (class `0x2288…`, salt 1, deployer zero) | Private Fee Juice credit, unleashed's bridge, stored PrivateFpc rows, the fee window | the package keeps the bytes (D19) | `held-artifacts.test.ts`, `protocol-fpcs.test.ts`, canary | **package-held, pinned** ✓ |
| aztec-standards Token (`artifacts/target/token_contract-Token.json`) | class `0x2ff0…ea9f`; Transfer event | all seven listed tokens, user-added tokens, public-transfer scanning, the Send check | held at 6.0.0 | `held-artifacts.test.ts`, `token-list-pins.test.ts` | **compiled in, held** ✓ |
| Later token classes | their class ids | tokens deployed from later standards releases | not supported unless a dApp registers the artifact | none | **list-delivered** (Arcs 3–4) |
| SponsoredFPC (`noir-contracts.js`, salt 0) | `0x2d8fff…69d3` on Testnet | sponsored fees, stored sponsor rows | nothing moves | `protocol-fpcs.test.ts`, `frozen-samples.test.ts` | frozen at 6.0.0 on `dev` (#2104, plan `aztec-6-2`) |
| Protocol and standard contracts | protocol and preloaded classes | the network, authwits, entrypoint | unchanged 6.0.0 → 6.1.0 | rollupVersion probe, `pxe-provided.test.ts`, canaries | follow the line |
| Sample Token, NFT, FPC (`noir-contracts.js`) | sample classes | dApps that skip registration; note labels | every class moves at 6.1.0 | Arc 6's pins | **frozen at 6.0.0, each later line's beside them** (O3 B, Arc 6 after O15) |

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

### PrivateFPC and the 6.0.0 Token (Arcs 1–2, shipped)

The package keeps the PrivateFPC bytes on every release (D19) and the wallet pins them (raw sha256, class
id, oracle major, from every declaring workspace, through one path record, `pxe/held-artifacts.ts`), with a
prover-ON canary; aztec-standards is held at `6.0.0` under the same pins, so the 6.0.0 Token stays compiled
in (all seven listed tokens use it; about 3 % of the release zip) and `public-events.ts` reads its JSON, not
its generated JavaScript. Evidence and gates: `lessons/phase-0.md` (revision 2), `phase-1.md`, `phase-2.md`.

### Later token classes: artifacts beside the signed list

**d. The list format** (the owner's shape: one artifact per class, never code per token). An additive
revision of `nulo-token-list/1`, not `/v2/`: today's reader ignores an unknown payload key
(`parse.ts:90-96`) and skips an entry whose class it does not bundle before the 16-per-chain cap
(`parse.ts:304-307`), while an unknown `format` refuses the whole list (`parse.ts:244`). A wallet that
predates the revision reads a newer list exactly as today and downloads nothing. The payload gains
`classes`, an optional array of at most 8 (O13 A):

```json
{ "classId": "0x…", "release": "@aztec-foundation/aztec-standards@6.2.0", "sha256": "…64 hex…",
  "bytes": 5098645, "oracleMajor": 33, "metadataSlots": { "symbol": 3, "decimals": 5 } }
```

- **Signed like everything else (O9).** The envelope's signature, by the routine key `nulo-ci-1` or the
  recovery key, covers the class entries; no entry carries a signature of its own.
- The file is served at `https://tokens.nulo.sh/v1/artifacts/<sha256>.json`; the wallet derives the path
  from the digest, so the list names no URL and no host. Each class appears once; a token entry's `classId`
  is bundled or named in `classes`; a `classes` entry names no bundled class and is named by at least one
  token; `bytes` is at most 16 MiB, a compiled-in ceiling (O13 A; the largest artifact measured is
  7.51 MB raw, the standards Token 5.10 MB), so eight entries name at most 128 MiB.
- The file is the upstream artifact **byte for byte**, as its npm tarball ships it: its sha256 equals the
  tarball file's, which anyone can check with `npm pack`, and the wallet reads the oracle major and the
  private-address sentinel from its own `file_map` rather than trusting a field. The cost is 0.8 MB on the
  wire per class (2.00 MB gzip raw against 1.20 MB stripped), once per device; the wallet strips debug
  info in memory before registering, which keeps the class id (`pxe/artifact-debug-info.ts`).
- `oracleMajor` lets a wallet skip a file its PXE cannot run before downloading it; the wallet checks it
  against `file_map` after. `metadataSlots` serve the publisher's live check (`live-check.ts:100-117`); the
  wallet ignores them and derives the balance-note slot from the verified artifact's `storageLayout`.
- **Immutability.** A published `classId` keeps its `sha256`, `bytes` and `release` forever; its file is
  never deleted from `public/`; a class entry leaves the list only with its last token, which raises the
  floor as any delisting does (`infra/token-list/README.md` § Invariants); the wallet's record enforces its
  half (c).
- **Host.** Workers static assets allow 25 MiB a file. `check.ts`'s `SERVED` admits
  `v1/artifacts/<sha256>.json` when the file's digest is its name and a `README.md` § Artifacts row records
  it (release, npm tarball integrity, upstream path, sha256, class id, oracle, date), append-only like
  § Pictures. `_headers` gains `/v1/artifacts/*` with `Cache-Control: public, max-age=31536000, immutable`.
  The source PR adds the file and its row, so Workers Builds serves the file before any signed list names it.
- **The approval binds the classes.** `sign` holds to the digest of what `prepare` summarized
  (`summary.ts:189` `listSha256({ tokens, flagged, priceFeeds })`, `--expect-tokens-sha256`); it gains
  `classes`, so a run the owner approves can sign no class entry the summary did not show. The summary
  names each new class with "every wallet will download this file and run its code". `prepare` also
  refetches each new class's npm tarball and refuses to hand `sign` a list whose file differs from the
  tarball's (blocking, unlike the advisory live check), and `SIGNING_PATHS` (`summary.ts:22-30`) gains
  `infra/token-list/public/v1/artifacts` and `infra/token-list/README.md`, so the summary lists a changed
  file or row since the last publish. These checks bind an honest run to what the owner reviewed; a
  compromised `sign` run holds the secret and bypasses them (§ Security R3).

**c. Where a fetched artifact lives** (O10 A, decided 2026-12-14). One copy per device, outside every
profile, in two parts (D20):
- **The record**: a device-wide `chrome.storage.local` key family, `nulo:core:listed-classes`, owned by the
  token-list service in the service worker, which already keeps the list's sequence there
  (`nulo:core:token-list`, `stored-shapes.ts:244`): `{ classes: { [classId]: { sha256, bytes, keyId } } }`,
  append-only, at most 256 entries. A pair enters it only after the PXE host verified that file (size,
  digest, parse, oracle major, class id), with the `keyId` of the list that named it, so a list cannot pin
  a class to a digest no real file of it has. A list entry whose digest differs from the record is dropped
  and its tokens skipped, after a delisting and a restart too. At service start an entry whose `keyId` is
  no longer pinned is removed, so a release that rotates a leaked key out also clears the pairs that key
  introduced. At 256 entries a new class is not admitted (its tokens skipped, a `warn` log): the record
  never evicts.
- **The files**: the origin-private file system, `listed-artifacts/<sha256>.json` beside `pxe/`, written and
  read by the PXE host (the offscreen document has no `chrome.storage`, `offscreen/index.ts:94`). A file is
  kept only while the current list names its class, so at most 8 files and 128 MiB; each read rehashes it.
- **Stored-shape consequences.** The record is a new key family: an entry in `stored-shapes.ts` (described,
  JSON), built through `stores.ts`; plaintext, on `root-census.test.ts`'s reviewed list ("public class
  digests the signed list named"), since a device-wide root has no profile key to seal it under; `full` and
  `minimal` goldens; `bun run baseline:storage -- --additive "a new key family; no stored row changes"` and
  the pin it prints. The files sit outside the registry, which covers `chrome.storage.local` only
  (`stored-shapes.scan.test.ts:13-14`); content addressing is their schema, and a format change is a new path.
- **Backups and resets.** A full backup carries neither part (the slice registry names no device-wide root,
  `backup-migration-registry.ts:204-224`, as for the list itself). A listed class a profile registered in
  its PXE store travels in that profile's `account-state` like other contract code, so the device's copy is
  outside every backup but a profile's registered copy is not. `removalOrder` (`normalize.ts:320-327`) has
  two tiers today, app classes then the wallet's own (`walletClassIds`, `account-state/service.ts:56-59`);
  it gains a first tier, listed classes, kept out of `walletClassIds`, since the list supplies them again.
  A restore of a listed class takes the signed copy (D18). Profile deletion and a network reset keep both parts: they purge profile-scoped keys and
  `pxe/<profile>[/<chain>]` only (`opfs-store.ts:295-316`, `pxe/service.ts:261-297,770-805,857-870`); PXE
  stores re-register from the cache. Uninstalling removes both.
- **Delivery to the host.** The service pushes the accepted class entries to the PXE host from its snapshot
  when the host starts and on every list change (an internal message, not a dApp RPC), so a list kept
  before an upgrade is acted on too (`token-list/service.ts:127-132` loads it without an event); the host
  reports each verified pair back for the record.
- **Resolution.** The `ArtifactRegistry` gains a `listed` source between `known` and `pxe-local`
  (`artifact-registry.ts:15`): it reads the file, rechecks its digest, parses it and recomputes the class id
  once per object. For registration and restore a named class with no file first joins the running
  prefetch (f), with a deadline; adding a token by address asks without joining and gets the typed
  pending error at once (Phase 4.1), so how long a person waits is the screen's (O14).
  `registerContract` and `registerContractClass` (`pxe/service.ts:416-420,449-455`) and a restore's class
  lookup (`account-state/service.ts:557,583-593`) go through it. Today `registerContract` writes
  `own ?? artifact`; for a class the current list names it writes the signed copy or refuses, never the
  supplied one, including while the file is missing, failed or past its deadline. A class only the record
  knows (delisted, its file gone) is treated as any unlisted class: a supplied copy whose class id matches
  is written, so a restore after a chain reset still works (Known limit 2 applies to it).
- **The runtime message bound.** A listed artifact crosses the service worker ↔ host messaging exactly as a
  bundled one does today: `parseTokenInterface` reads it and registers it back (`token/service.ts:808,813`,
  `pxe/client.ts:373`), and an `account-state` export and restore round-trip it
  (`account-state/service.ts:299,562`). The 16 MiB file ceiling (O13 A) bounds it (stripped in memory,
  smaller); Phase 4.1 measures a file at that ceiling over the real transport on both browsers.
- **A PXE store that already holds the class.** Upstream keeps the first copy registered
  (`contract_store.js:85-100,133-147`), so on first use of a listed class in a store the wallet compares
  the store's copy with the signed one; if they differ, the class stays unsupported in that store (its
  tokens are not seeded, the Send note stays). Known limit 2.

**f. The download** (O11 A, decided 2026-12-15). The PXE host downloads every listed class whose oracle
major it supports, at its next start after a list naming an uncached class, so every wallet of one version
requests the same files and `legal/privacy.md` § 5.11's "every wallet requests the same file" stays true
per version. About 2 MB per new class per device, once. Each request uses `privateFetchInit`
(`packages/wallet-core/src/utils/private-fetch.ts:8-16`: no credentials, referrer, redirect or HTTP cache),
one at a time, with a deadline and the list service's failure backoff, never on the host's start path. The
body is read as bytes, capped at the entry's `bytes`; length and SHA-256 are checked before any decoding
(a bytes reader beside `readBodyCapped`, `read-capped.ts:15-39`, which returns decoded text). Parsing and
the class-id recomputation run once per file, off the start path but on the host's thread, which answers
the service worker's health check within 3 s or is torn down (`wallet/utils/offscreen.ts:15`). Phase 4.1
gates on it: the longest blocking stretch of verifying a 16 MiB file stays under 1 s on both browsers, or
the verification moves into a worker the host starts.

**e. What the list key gains** is § Security R3, stated for the decision as taken.

**g. The store declarations and the Privacy Policy** (signed by the owner on 2026-12-18, D26: the
fifteen sentences below approved as shown on page 218, item 6; Phase 4.3 ships them word for word). Every public
text that says the list cannot carry code changes together, so none contradicts another: `remote-code.md`
(§ The token list, `:93-94` and its end), `store/listing.md` (Chrome `:150-153`, `unlimitedStorage`
`:73-76`, the data table `:56`, Firefox `:264-268`) and `legal/privacy.md` (§ 2 `:43`, § 3's table `:77`,
§ 5.11, § 13, the appendix `:491`).
- **The Chrome declaration** stays "No, I am not using remote code", with the justification below, which
  states what the list delivers (the owner: "No, with full disclosure (Recommended)"). Both stores define
  remote code as script or WebAssembly the browser executes, which the list never supplies, while Chrome's
  Manifest V3 policy names "an interpreter to run complex commands fetched from a remote source, even if
  those commands are fetched as data" as a violation; "Yes" would ask Manifest V3, which admits no
  remotely hosted code, to refuse. The rejection risk is O7's, accepted.
- `remote-code.md`: § The token list's "Of its entries it keeps only those whose class is one the package
  bundles an artifact for" becomes "Of its entries it keeps those whose class the package bundles, or whose
  class the list names with a file the wallet verified"; its last sentence becomes "So a list can name
  which token contract to track at which address, which tokens to warn about, and which contract versions
  every wallet downloads and runs. The same key that signs the rest of the list signs those entries; no
  second key is involved. A contract file is data of the kind an application registers (§ What arrives):
  the wallet fetches it only from `https://tokens.nulo.sh/v1/artifacts/<sha256>.json`, keeps it only when
  its size and SHA-256 equal the signed entry's and the class id it computes equals the entry's, and the
  bundled virtual machine above interprets it, with the reach § What the bytecode can reach describes. A
  list cannot supply JavaScript, WebAssembly, or a host to call." § When it runs without a click gains:
  "The token list adds the tokens it names to every profile, so reading their name, symbol, decimals and
  balance runs their contract's private and utility functions under the person's account with no window,
  whether the package ships that contract or the list named it." Drifted citations are refreshed
  (`offscreen/index.ts:109` is `:24`).
- Chrome justification: "The package bundles all of its JavaScript and WebAssembly; none is fetched.
  Contract bytecode (ACIR and Brillig) arrives as data, from applications the user connects and from the
  signed token list, which names each contract file by SHA-256 under the list's own signature. A bundled
  WASM virtual machine interprets it under a `script-src 'self' 'wasm-unsafe-eval'` policy, with no `eval`
  and no script injection. Bytecode the list names runs without a user action when the wallet reads a
  listed token. Details: `store/remote-code.md` in the repository."
- `unlimitedStorage`: "Private execution state (notes, proving state, synced chain data) and the contract
  files the token list names live in the browser's origin private file system; the first grows with use,
  and the default quota would evict both."
- Firefox notes: "Remote code: the package loads no code from the network." becomes "Remote code: the
  package loads no JavaScript or WebAssembly from the network."; "The token list from tokens.nulo.sh is
  signed data, verified before use." gains: "Under the same signature it may name contract files by SHA-256;
  the wallet downloads each from tokens.nulo.sh, keeps it only if its size, digest and class id match, and
  the same bundled virtual machine interprets it, also without a user action when the wallet reads a listed
  token's balance."
- The data table, a row after the token list's: "Contract files the token list names | The browser's
  origin-private file system, shared by every profile; the device's copy is in no backup, a copy a profile
  registered travels in its full backup like other contract code | Downloaded, never uploaded; every wallet
  of one version requests the same files | `tokens.nulo.sh`, each file the wallet does not hold, after a
  list naming it arrives (§ 5.11)".
- `privacy.md` § 2: "`tokens.nulo.sh`, which serves the same signed file to every wallet" becomes "which
  serves the same signed list, and the contract files it names, to every wallet of a version". § 3's table
  gains: "Contract files the token list names, and a record of which file each contract version had |
  Browser Origin Private File System (the files) and extension local storage (the record), shared by every
  profile; the device's copy is in no backup, a copy a profile registered travels in its backup with the
  private execution database | Public data, checked against the list's signature; stored without
  application-level encryption".
- `privacy.md` § 5.11, after the first paragraph of "What it is": "The list can also name contract files:
  the code of token contracts the extension does not ship, signed with the same key. Soon after a list
  naming a new one arrives, the extension downloads each such file it can run and does not already hold
  from `tokens.nulo.sh`, keeps it on your device for every profile, and uses it only if its size and
  fingerprint match the list. Reading the tokens the list names runs that code in the wallet's contract
  sandbox, without a prompt (§ 13)." In "What it reveals", "every wallet requests the same file" becomes
  "every wallet of the same version requests the same files: the list, and each contract file it names that
  this version can run"; "this file" becomes "these files"; the legal basis reads "delivering a verified
  list of default tokens and the contract code they need, and keeping its host available and secure".
- `privacy.md` § 13, replacing "The extension loads no remote code. The token list it downloads is data,
  used only after its signature is checked (§ 5.11).": "The extension loads no remote code: no JavaScript
  or WebAssembly comes from the network. Contract code does arrive, from applications you connect and from
  the token list (§ 5.11), whose files are used only when they match its signature. The wallet's bundled
  contract sandbox runs that code, for a listed token without a prompt. It cannot reach the extension's
  storage, web pages or any host but your Aztec node, but it can read what any contract can read about
  your account in it and carry that in the queries it makes to that node." The appendix row "Token list"
  becomes "Token list and the contract files it names | Downloaded from `tokens.nulo.sh` (§ 5.11); the
  requests carry no wallet data".
- **Minor** (the owner: "Minor, 1.3.2 to 1.4 (Recommended)"): 1.3.2 → 1.4, `material: true`. A new download is "what leaves the device"
  (`legal/README.md` § Changing these documents). Status derives from the Terms alone (CLAUDE.md § Terms
  acceptance), so it blocks nobody and shows the non-blocking notice in Settings → About. § 14 promises
  notice "before the new processing begins": publish the version at `nulo.sh/privacy` before the release
  that downloads reaches users. The Terms (§ 7, `terms.md:252`, names the token list) need no change.

**The store policies (read 2026-12-11; quoted in revision 2).** Chrome's Manifest V3 requirements: "the
full functionality of an extension must be easily discernible from its submitted code", external resources
"must not contain any logic", and a common violation is "Building an interpreter to run complex commands
fetched from a remote source, even if those commands are fetched as data"; its migration page defines
remotely hosted code as what the browser executes, "JavaScript and WASM", not "data or things like JSON".
Firefox: "Add-ons must be self-contained and not load remote code for execution", and external resources
must not obscure "the functionality of the code". A list artifact runs in every wallet with nobody
connecting an application, the case those clauses describe most directly; the signed texts state it plainly. A
rejected update blocks every later one until withdrawn. O7: the owner accepts that risk.

**h. UI impact** (the owner's picks of 2026-12-18, D27). Arcs 3, 4.1 and 6 change no screen. Phase 4.2
shows listed tokens of a listed class on Home and Holdings with no action, as listed tokens of the bundled
class appear today (O9). Phase 4.3 adds a privacy version, whose notice in Settings → About already
exists. Arc 5 changes, in Holdings and the New token popup where today every case shows "Something went
wrong. Try again." (`useTokenImport.ts:59`), each for its own case only:
1. Adding a token of a listed class whose file is still downloading: no refusal; the screen waits with a
   loading state. How it looks and reads, what it does when the download fails or the popup closes, and
   how long it waits are O14 (5b).
2. The download failed or the device is offline: "Couldn't download this token's contract. Check your
   connection and try again."
3. A contract this version cannot run (another oracle major, a refused file): "This token needs a newer
   version of Nulo."
4. (O2) A contract neither compiled in nor listed: "Nulo doesn't support this token's contract version yet."
5. Send's note `TOKEN_CAVEAT` (`utils/fee/publish-facts.ts:65`, `send.vue:451,956`) is dropped for a
   verified listed class, as for the compiled-in one.
6. Home and Holdings: a new class's listed tokens show at once, the balance loading, against the
   recommendation; what the row shows if its file fails is O14 (5b).
7. The list names tokens this version cannot show: nothing, as today.

### Trade-offs and alternatives not taken

Vendoring the token or PrivateFPC files, every class from the list, a `/v2/` list and stripped files:
rejected in revision 2 (b, d); the sample contracts are copied (Arc 6, D29) because their package cannot
be held.
Files in each PXE store (O10's B) or a sealed entry per profile (O10's C): declined by the owner. A second
offline key, holding listed classes until a person adds a token, or a compiled-in allowlist (O9's limits):
declined by the owner. The record in the file system beside the files (revision 2): it would be persisted
state the stored-shape registry and the migration rule never see (D20). The PXE in a sandboxed page, for
Chrome's exemption: no extension APIs there; a rewrite for one feature.

## Arcs, phases and validation gates

- **Gate G** (every phase), from the root, each alone, each exit 0 at retry 0: `bun run lint`,
  `bun run typecheck:all`, `bun run test`, `bun run test:all`, `bun run test:ci-gating`. G fails if any
  pin, vector, golden or literal was edited to make it green.
- **Gate B** (build): `bun run build:chrome`, `bun run build:firefox`, `bun run --cwd apps/playground build`,
  exit 0 with the notices, parse and chunk-cycle guards green; `build-storybook` when an import moves under
  `apps/extension/src/{utils,components,composables,stores}`.

### Arcs 1–2 ✓ (#2067, #2070)

Their phases, gates and measurements: `lessons/phase-1.md`, `lessons/phase-2.md`.

### Order

Revision 3 is the plan of record (D30). **Start now:** Arc 3 and Arc 4. **After Arc 4:** Phase 5a.
**Picked by the owner:** Phase 5b, the loading design, direction B (O14, D31); Arc 6 withdrawn (O15,
D32). Arc 4 merges together with Arc 5
(Delivery), so no released wallet downloads a class without the screens he picked: no person meets the
refusal he declined for a downloading contract, or rows that appear late.

### Arc 3 — class entries on the signed list

Starts now, with O13's ceilings (A: 8 classes, 16 MiB each).

**Phase 3.1 — format and parser.** `FORMAT.md` § Revisions gains "Contract classes" (d), signed by the
envelope's key like every other field. `packages/token-list/src/parse.ts`: `classes` in `PAYLOAD_KEYS`;
strict rules per (d), O13's ceilings compiled in; wallet mode returns the class entries and keeps tokens of
bundled or listed classes; a `classes` value that is not an array, or over the count ceiling, makes the
list unreadable, as `priceFeeds` does; wallet mode ignores unknown keys in a class entry and drops a
malformed one (its tokens skipped). Tests: one per refused class (bad digest, over each ceiling, duplicate
class, a bundled class listed, an unused class, a token naming an unlisted class); today's lenient tests,
what an older wallet runs, stay unchanged, and one more feeds today's reader a list carrying `classes` and
asserts it keeps every bundled-class token and skips the rest.
- UI impact: none.
- Gate: G; from `apps/extension`, `bun run test:e2e -- tests/e2e/shipped-token-list.test.ts tests/e2e/token-list.test.ts --retry=0`.

**Phase 3.2 — host and publisher.** `infra/token-list`: `scripts/add-artifact.ts <tarball> <path-in-tarball>`
copies the file byte-exact to `public/v1/artifacts/<sha256>.json` and prints its row and source entry (the
operator packs the tarball after `npm audit signatures` and the SLSA check, recorded in the row); `check.ts`
admits the files per (d); the `_headers` rule, and the e2e host's `workerHeaders()`
(`tests/e2e/fixtures/token-list.ts:145-150`) parsed per path; `summary.ts` and `sign.ts`: the class diff and
its sentence, `listSha256` over `classes` too, the two new `SIGNING_PATHS` (d); `prepare`'s blocking
tarball comparison; `live-check.ts`
reads a listed class's slots from its entry; the immutability rule checked against the served list; README
§ Artifacts. A repository test in `apps/extension` (where the descriptors live) checks each committed file's
class id, oracle major, descriptors, Transfer ABI and sentinel. No class is listed in this arc.
- UI impact: none.
- Gate: G; `bun run --cwd infra/token-list test`; `bun run lint:actions` (the workflow changes); a
  mutation run on a scratch copy: a `classes` entry edited after `prepare` makes `sign` refuse.

### Arc 4 — the wallet's download path

No standards release after 6.0.0 exists (latest 6.0.0, read 2026-12-11), so the path is proven on real
files it can run: aztec-standards 6.0.0's `Dripper` (a real artifact the bundle lacks), 5.2.0's Token (oracle
30, the refusal), and the 6.0.0 Token served as a listed class to an e2e build whose compiled-in set omits
it. The first real listing waits for a standards release whose oracle major the shipped PXE runs.

**Phase 4.1 — record, cache and resolution.** The record (c) with its stored-shape entry, census line,
writer case (`stored-shapes.writers.test.ts`), goldens, stamp and pin; `packages/aztec-runtime/src/pxe/listed-artifacts.ts`:
the file cache, the download (f) with a bytes reader in `wallet-core`, the ceilings; the push of class
entries at host start and on list change, and the report of verified pairs; the `listed` source;
`registerContract`, `registerContractClass` and restore through it, failing closed (c); the store-copy
comparison; note-schema rows from `storageLayout`; the three-tier `removalOrder`. Adding a token whose
artifact is missing refuses with one typed error per case the signed screens tell apart (h: file pending,
download failed, class this version cannot run, class neither compiled in nor listed), in place of
today's plain `Error("contract artifact not found")` (`token/service.ts`); the add path does not join the
prefetch (c), so how long a person's add waits on a pending file is the caller's, set by O14.
Tests: `Dripper` downloads, verifies and resolves; a dApp's and a backup's altered copy of a listed class is
never written, with the file cached and with it missing or failed (refused, nothing written); a delisted
class whose file is gone restores from a backup's copy after a chain reset; a store
already holding an altered copy leaves the class unsupported there; refused, one test each: wrong length,
wrong digest, over a ceiling, class id mismatch, oracle major mismatch, malformed JSON with a matching
digest (never recorded), a second digest for a recorded class after delisting and restart; a release that
unpins a key drops that key's pairs, and the genuine file of the same class is then accepted; at 256
entries a new class is refused and nothing is evicted; a stalled body ends at its deadline and the host
keeps serving; adding a token raises the typed error of each of the four cases, one test each; a backup with listed, app and own classes sheds them in that order and a restore takes the
listed one from the list (`normalize.test.ts`); the record survives a profile deletion and a network reset
(composition).
- UI impact: none.
- Gate: G, B; `stored-shapes/snapshot.test.ts` R1–R5, `root-census.test.ts` and `stored-shapes.scan.test.ts`
  green with the one additive stamp and no edited pin or golden. Two measurements, recorded in
  `lessons/` on both browsers with the largest real artifact (the noir-contracts Token, 7.51 MB, the most
  functions measured) and a synthetic 16 MiB one (O13 A's ceiling) made of function bytecode, each signed
  by a test key (scratch, not committed): the longest blocking stretch of verification in the PXE host
  stays under 1 s, or the verification moves into a worker the host starts before the phase is ✓; and the
  stripped artifact's round trip through `parseTokenInterface` completes within its 90 s call timeout
  (`extension-messaging/src/offscreen/client.ts:22`). If the 16 MiB round trip fails, the phase stops and
  the measured figures go to the owner: lowering the ceiling would undo his O13 pick, so the plan does
  not do it on its own.

**Phase 4.2 — consumers (O9: automatic).** The supported class set becomes compiled-in ∪ verified listed:
the seeder seeds a listed-class token into every profile once its file is verified, skipping it until then
and retrying after, as it seeds a bundled-class token today; `public-events.ts` answers `unresolved`, never
the cacheable `non-standard` (`public-events.ts:113-117`), for a listed class whose file is pending, admits
the set, keeps
original == current at each anchor, requires the same class at both anchors, and admits a listed class only
if its Transfer ABI equals the compiled-in one; `isValidatedTokenClass` changes in Phase 5a, not here.
Four `public-events.test.ts` cases over an injected two-class set (a second class accepted; original ≠
current refused; different classes at the two anchors refused; a pending listed class not cached as
non-standard). The seeding rule stands: no token of a listed class is stored, and no code of its class
runs, before its file verified. `getSeeds()` (`seedsFromList`, `default-tokens.ts:31`), which Home's
pending rows read through the seed status (`seeder.ts:683`, `home-slots.ts:87-91`), admits a listed-class
token only once its class verified, so a class this version cannot run never shows (h 7) and a pending
one shows nothing before Phase 5b.
- UI impact: listed tokens of a listed class appear on Home and Holdings with no action (O9); shown at
  once, the balance loading, only with Phase 5b (h 6).
- Gate: G, B; proverless `NULO_E2E_PROVERLESS=1 bun run e2e:agent tests/e2e/network/public-events-capability.test.ts
  tests/e2e/network/receive-unregistered.test.ts tests/e2e/network/incoming-public-transfers.test.ts` and
  prover-ON `tests/e2e/network/transfers.test.ts`; a new network scenario, `tests/e2e/network/listed-class.test.ts`: the
  loopback list host (`tests/e2e/fixtures/token-list.ts:152`, given an artifact route) serves a list signed
  with the test key and the 6.0.0 Token's file as a listed class, to an e2e build whose compiled-in set
  omits it (an e2e-only define, kept out of release builds by `_build-extension.yml`'s negative bundle
  grep); with no click the token is seeded, its balance shows, and a send confirms. Failure mode: a
  downloaded class does not seed or run in the real PXE; composition tests cannot simulate or prove.
  Estimate 4–6 min per browser; Chrome and Firefox (a fetch in the PXE host).

**Phase 4.3 — declarations.** The sentences the owner signed on 2026-12-18 (g), word for word:
`remote-code.md`, `store/listing.md` (the Chrome declaration kept "No" and its justification,
`unlimitedStorage`, the Firefox notes, the data table), `legal/privacy.md` §§ 2, 3, 5.11, 13 and the
appendix with version 1.4 (`material: true`), its history row, archive copy and `@nulo/legal` manifest
entry, `ARCHITECTURE.md`'s artifact paragraph. Ships in the release with 4.1–4.2, never after it; 1.4 is
live at `nulo.sh/privacy` before that release reaches users (g).
- UI impact: Settings → About's existing privacy notice shows the new version.
- Gate: G; `bun run check:plans`; `scripts/store-listing.test.ts` and `packages/legal` tests green.

### Arc 5 — screens (D27)

**Phase 5a — the signed picks**, after Arc 4. (h) 2, 3 and 4: each text on its typed error from 4.1, in
Holdings and the New token popup; (h) 5: Send's note drops for a listed class only where it runs from the
signed file, that is verified on the device and not held in another copy by the active PXE store (§ c:
there the class stays unsupported and the note stays), so `isValidatedTokenClass` (`utils/token-class.ts`,
today a pure check of the compiled-in set) takes that per-store set; (h) 7 builds nothing.
- UI impact: (h) 2–5, each with its component test on a wire-shaped fixture and a screenshot in the PR;
  one test keeps the note where the active store holds another copy.
- Gate: G, B; the smoke specs that reach the add-token and Send surfaces (`git grep` their testids under
  `apps/extension/tests/e2e`).

**Phase 5b — the loading design (O14 B, D31).** Adding a token whose contract file is still downloading
(h 1) and a new class's row shown at once (h 6). The phase builds options in the real screens, light and
dark, and returns pictures; the owner picks; nothing of it merges before. Home already draws a pending row
from the list's entry for every default not yet seeded (`home-slots.ts:87-91`); Holdings reads no seed
status today; 5b extends the pending feed to runnable classes whose file is in flight, never to one this
version cannot run. What the design settles: how
the state looks and reads; what it does when the download fails, the file is refused, or the popup
closes; how long it waits; what a row shown at once becomes in each of those cases. What is fixed already:
(h) 2's and 3's texts for the cases they name; (h) 7's silence for a class this version cannot run; a
listed token's row shown at once is drawn from the signed list's entry (name, symbol, decimals), and
4.2's seeding rule stands; no code of a class runs before its file verified; any stored state the design
needs for a person's pending add (h 1) goes to the owner with the pictures; the design adds no request
beyond those § g's signed sentences describe; focus and keyboard follow CLAUDE.md § Keyboard & focus
order (the accessibility delegation).
- UI impact: (h) 1 and 6, as the owner picked from the pictures (page 220, D31): a person's add whose
  file is in flight shows at once as a pending row with the address entered and "Downloading its
  contract…", balance loading, first in Holdings, at the top of Home and in Settings → Tokens; a failed
  download says the picked text with RETRY and ×; a contract this version cannot run says so with
  REMOVE; the toast "Token added. Its contract is still downloading."; a listed token whose download
  failed says the picked text with RETRY; Home's total waits for a listed row's file (06 A).
- Built: the add is kept as a journal row of a new stage, `awaiting_contract` (sealed, in no backup,
  removed by a network reset or deletion and a profile deletion; one additive stamp), finished by the
  token service once its class verifies, claimed by stage so a removal and a finish cannot both win.
- Gate: as 5a, plus the smoke specs of Home and Holdings and the network `listed-class` spec.

### Arc 6 — the sample contracts frozen (O3 B, D28–D29): withdrawn (D32)

Not run: the owner picked page 220's item 7 B, the samples follow each release. Kept as the record of
what O3 B would have built. Independent of Arcs 3–5; one PR off `dev`; would have started once O15 confirmed O3. The catalog reads `noir-contracts.js`'s Token, NFT
and FPC today (`pxe/artifact-catalog.ts`), so a bump replaces all three classes (6.0.0 → 6.1.0 moves each,
`recon.md`). The SponsoredFPC is not one of the three: it stays the decision at the bump.
- **Where they live (D29).** Byte-exact copies of the 6.0.0 package's `artifacts/token_contract-Token.json`,
  `nft_contract-NFT.json` and `fpc_contract-FPC.json` under `packages/aztec-runtime/src/pxe/frozen-samples/6.0.0/`,
  with a `PROVENANCE.md` (the `bun.lock` tarball integrity, the publisher, the copy command, each file's
  sha256 and class id): the account artifact's pattern (`account/artifacts/`). Holding the package, Arc 2's
  way, is not available: `noir-contracts.js@6.0.0` depends on `@aztec-labs/aztec.js` `6.0.0` exactly, so
  holding it, or installing it again under an alias, puts a second Aztec generation in the lockfile,
  which the single-generation gate refuses for the prover path's sake (`scripts/aztec-hold-residue-check.ts`,
  `HELD_ROOTS` empty), and one package name cannot carry the line's release beside it.
- **Pinned.** A test pins each file's raw sha256, loaded class id (6.0.0: Token `0x067df4dd…`, NFT
  `0x16d2…`, FPC `0x1edc…`, full values from the files) and oracle major against the installed PXE's, and,
  while the line is 6.0.0, equality with the installed package's file. The catalog's `token`, `nft` and
  `fpc` read the copies, so no line bump moves those bytes; the note schemas stay keyed by those class ids.
- **Beside them.** At each bump the line's three enter the catalog under new keys from the package, as
  today, with note-schema rows whose slots are read from their `storageLayout`; at the bump after, that
  line's three are copied into `frozen-samples/<version>/` the same way, before the package moves (an
  `aztec-update` skill step). Class ids keep the copies apart in the registry, in `walletClassIds` and in
  backups (the wallet's own tier).
- **What it weighs (measured 2026-12-18).** v1.4.0's Chrome zip is 37,164,329 B, of which the three take
  3,562,287 B compressed and 7,773,805 B unpacked (the build strips the Token's debug info, not the NFT's
  or the FPC's). The copies add nothing while the line is 6.0.0, since they replace the package's files in
  the bundle. Each later line adds its three: about 3.56 MB to the zip (9.6 % of today's) and 7.77 MB
  unpacked as shipped today, or 2.81 MB and 4.87 MB if the build stripped all three. The repository grows
  by the raw files, 12,072,546 B per frozen line.
- **Build and guards.** `debugStrippedArtifacts` names the copied Token in place of the package's (the
  strip plugin fails the build on a listed file it never transformed, `strip-artifact-debug-info.ts:47-51`);
  at the bump the line's Token joins it. `vendor-chunks.ts`'s artifact
  rule matches only paths under `node_modules/` (`:20`), so it is extended to `frozen-samples/`, each copy
  a chunk named by its version and file. The parse-limit guard (4.5 MiB a file) holds (in v1.4.0 the
  three ship as 3.94, 2.27 and 1.56 MB). Biome excludes the JSON there, as it does `account/artifacts`,
  with any `.ts` loader kept outside the directory; `scripts/check-no-local-paths.sh` allowlists
  `frozen-samples/*/*.json` (the files carry 132, 128 and 102 runner home paths in `file_map`);
  `apps/extension/store/SOURCE-BUILD.md`'s list of vendored inputs names them beside `SchnorrAccount.json`.
  The registration-size test in `content-script-validator.test.ts` reads installed package
  directories only (`:297`), so it adds every `frozen-samples/<version>/`, or after a bump it stops
  checking the frozen files.
- **Third-party notices.** A copied file is first-party to the module walk (`packages/third-party-notices/README.md`
  § Known limits), so one `DERIVED` record names the three: Apache-2.0, the aztec-node `LICENSE` at the
  `v6.0.0` tag, the existing `aztec-node.Apache-2.0.txt`, a note with the package version and tarball
  integrity. Its name is not the package's (the generator adds `DERIVED` records without deduplicating
  against bundled packages, `generate.ts:290-291`, and the package stays bundled for the SponsoredFPC),
  and its source URL names the tag literally, not through `AZTEC_NODE_TAG`, which moves with the line.
  Each later frozen line adds a record at its own tag; the package's `OVERRIDES` entry stays for the
  line's copy.
- **Tests that read the package.** `known-artifacts-order.test.ts` (whose identity check, `toBe`, then
  compares loaded copies as it does the two held artifacts), `note-schemas.test.ts` (the slots) and
  `note-owner-scope.sources.test.ts` (the noir-contracts Token's sources) read the copies, so they pin
  what ships.
- **No canary.** The pins prove the bytes and the oracle major, not that a later PXE runs them (I1). A
  sample class runs when a dApp calls it or a person adds a token of it by address (`useTokenImport.ts`,
  `parseTokenInterface` through the `known` source); if a later PXE could not run a frozen sample, its
  tokens would be as unusable as following the line leaves them today, so a canary is the bump's call,
  weighed against the owner's O3 note, not this arc's.
- UI impact: none (the same note labels).
- Gate: G, B; `bun run --cwd packages/third-party-notices test`; the build's notices pass with the new
  record and no other policy change.

## The bump afterwards (not an arc)

Once `@aztec-labs/aztec.js` 6.2.0 is published, beyond today's runbook: Phase 0 compares every held or
listed artifact's oracle major with the new PXE's (a different major holds the bump) and probes the Testnet
read-only (is `0x2d8fff…69d3` deployed and funded?); the package's release for the new line is taken (D19)
with every pin green unedited, aztec-standards stays at `6.0.0`, Presto moves; the frozen 6.0.0 samples
stay and the line's three join them (Arc 6); the SponsoredFPC is an owner decision then; the four canaries run prover-ON on both browsers and a red one holds the bump; a later
standards class is listed by Arc 3's procedure once its oracle major runs on the shipped PXE, never
replacing the 6.0.0 class.

## Handoff to the package's repository (data, not work here)

No session of this program opens or edits the fee package's repository. What its releases must keep:
- `target/private_contract-PrivateFPC.json`: raw sha256
  `bc1e27b0cfb48c8c1483071453288a27e302283c5da5fa40869a179a41079bde`; normalized digest (key-sorted, no
  `file_map`) `e527c5dd4b59a4c62dfbba2bc4f6abf24380a83befa8ef38d6ae65909cfd0369`; class id
  `0x2288f65803e51d4b0be2242b33fd2ce79a73560128a2902b0a3be25f6d380c90`; address
  `0x0516ebb4f9c7988eb3cf6dd9459a47556f7a92db06b17cfa47ffb37fd35c6915` at salt `0x…01`, deployer zero;
  oracle 33.0. `dist/target/` may differ only in `file_map` (today raw `446a94b5…`).
- **Layout, the owner's stated intent (O8).** One release per Aztec line, each able to carry one folder per
  compiled contract version (`version/6.0.0/`, `version/6.1.0/`). The wallet takes exactly one, the 6.0.0
  file above; a move of that file changes `PRIVATE_FPC_FILES` in `held-artifacts.ts` and nothing else. A
  second compiled version is a second address and a second anonymity set.
- `canonical-deployment.json`'s `$comment` ("regenerate … after any Aztec version bump") becomes: "The
  artifact under `target/` is frozen: every release ships these bytes (sha256 bc1e27b0…), so the address
  never moves with the Aztec line; a recompiled contract is a new contract at a new address, never a
  release of this package." A frozen release builds without `aztec compile`; `verify:package` tests the
  pin, the address at salt 1 and deployer zero, and `dist/target` equal to `target` without `file_map`.
  unleashed pins the same raw digest and needs the same refusal.

## Security & Adversarial Considerations

- **Threat model.** A malicious dApp, a hostile backup, a compromised npm publish, the list's routine key,
  its publish run or its host; targets: the code the wallet runs, the metadata it builds calls from, the
  PrivateFPC address, what fetching reveals.
- **R1 — PrivateFPC drift (demonstrated mechanism), closed by Arc 1.** A recompiled release moves the
  address; the raw digest and the address test red first. **R8 — unleashed divergence** (plausible): the
  handoff names the same bytes.
- **R2 — metadata substitution within a class (demonstrated gap; harm plausible).** A file with the right
  class id and altered flags passes every class check. Bundled and listed classes: only the wallet's copy
  is written at registration (D18), a listed file only at its signed digest, and a store holding another
  copy leaves the class unsupported there. Unlisted classes: today's dApp trust (Known limit 2).

### R3 — the routine list key signs code (the owner's decision, O9, 2026-12-15)

**Who holds that power today** (`infra/token-list/README.md` § Keys, `publish-token-list.yml:13-16,69-104`).
The routine key `nulo-ci-1` is an Ed25519 seed in the owner's 1Password vault and the
`TOKEN_LIST_SIGNING_KEY` secret of the `token-list` GitHub environment, read in one step of the `sign` job,
which runs from `dev` only after the owner approves the run. The recovery key `nulo-recovery-1` stays
offline and signs only through the owner's keyed run. `tokens.nulo.sh` is the `nulo-tokens` Worker, which
Workers Builds deploys from `dev`'s `infra/token-list/public/`. So the power below sits with the owner, and
with anyone who can make an approved `sign` run execute their code (a commit on `dev`, the pinned setup
action, the Bun binary), read the secret from GitHub or the vault, or, for the serving half, change what
`tokens.nulo.sh` serves (a commit on `dev`, the Cloudflare account, the domain's DNS).

**What it can do in every wallet, with no click.** A list signed by either pinned key that names a class
entry and a token of that class, with `tokens.nulo.sh` serving a file of that digest whose class id is that
class, makes every wallet of a version that runs its oracle major download the file (O11 A), keep it (O10
A), seed the token into every profile on that chain (`default-tokens.ts:35`, `seeder.ts:655-676`) and then,
with no window:
- run the class's metadata getters, which may be private functions (`descriptors.ts:150-169`), under each
  account to seed the token (`token/service.ts:859-907`, `batched-view-simulation.ts`), and its balance
  functions on every balance refresh. The symbol and decimals are checked only after that code ran.
- reach, inside those runs, what `store/remote-code.md` § What the bytecode can reach lists: through the
  utility and private oracles, the account's address, its notes and nullifiers in that contract, keys and
  tagging secrets siloed to that contract, nested utility calls, block headers, contract instances, and
  node queries of its choosing (public storage reads, membership witnesses) sent to the configured node,
  which on Alpha and Testnet is Nulo's relay while the primary endpoint fails (`legal/privacy.md` § 5.12).
  Those queries are a channel that can carry what the code read to whoever reads that node's requests.
- decide what the wallet shows for that token: any balance, the public Transfer logs that become incoming
  history (`public-events.ts`), and what Send's standard transfer publishes. The function flags, names and
  error types the wallet builds calls and shows from are the signed file's.

It cannot, by code: load JavaScript or WebAssembly; reach extension APIs, a page, the popup, storage outside
the PXE database, or a host other than the configured node (`remote-code.md` § What the bytecode can
reach); broadcast without the approval window and the Terms guard (`ExecutionCoordinator.sendTxTask`); spend
the account's notes in another contract without an authorization the person approves; change an existing
token's code, since the wallet refuses an instance whose class is not the entry's (`token/service.ts:799-806`);
replace a compiled-in class, which a class entry may not name.

What is new against today: the key can already put an attacker-deployed token of the bundled 6.0.0 class
into every wallet, with any balance its minter grants and the Transfer logs it emits, but the code that runs
is the shipped 6.0.0 Token. After Arc 4 the code is the key holder's choice.

**With less than the whole chain.** The key alone, with the host intact: only files the owner added run,
because the list can name only files the host serves and only a commit on `dev` adds one; since no file is
ever deleted, that includes a class the owner delisted. The host alone: nothing
runs; a file whose size or digest differs from the signed entry is refused, a withheld file leaves its
class's tokens out, and an older list is refused by sequence and floor. A compromised `sign` run: it holds
the secret, so it can sign any payload and leak the key; what it signs still needs its file served.

**After a leak, only a release stops the key.** A leaked key verifies until a release drops it from
`keys.ts` ("Removing a key here is the rotation"), and the recovery key cannot out-sequence lists the
leaked key keeps signing; that release discards a kept list the leaked key signed
(`token-list/service.ts:184-196`) and, at its next start, the record's pairs that key introduced (c).
Until it reaches users, every wallet runs whatever class the attacker lists and serves. Today that window
costs names, flags and prices; after Arc 4 it costs code execution. One effect outlives the release: a PXE
store that registered the attacker's file for a class keeps it (upstream keeps the first copy), so if the
owner later lists that class with the genuine file, it stays unsupported in that store until the chain's
store is reset (Known limit 7).

**Bounds that remain.**

| Bound | Enforced by |
|---|---|
| Ed25519 signature by a pinned key; sequence above the kept one and at or above the compiled floor | wallet code (`packages/token-list/src/index.ts`, `token-list/service.ts`) |
| The owner approves every `sign` run in the `token-list` environment; it approves a run, not its code | process (GitHub environment protection, which the owner configures) |
| On an honest run, `sign` refuses a payload whose tokens, flags, feeds and classes differ from the summary the owner reviewed; a compromised run bypasses it | publisher code, trusted as far as `dev` and the run are (Phase 3.2) |
| A class file equals the npm tarball file its README row names; `prepare` refuses a mismatch on an honest run | publisher code, as above; the release's own provenance is process |
| File sha256 and size under the signature; read as bytes, capped, hashed before any decoding | wallet code |
| The class id recomputed from the file equals the entry's; the token's on-chain class equals the entry's | wallet code |
| The oracle major is one the PXE runs, read from the file | wallet code |
| The `classId → sha256` record: once a file verified on a device, no other file for that class is accepted there, after delisting, restart and resets, while the key that named it stays pinned | wallet code (D17, D20) |
| A supplied artifact is never written for a class the current list names; registration refuses while the signed file is unavailable | wallet code (D18) |
| A class entry may not name a compiled-in class; bundled classes run only shipped bytes | wallet code |
| At most 8 classes of at most 16 MiB (O13 A), 16 tokens a chain, a 64 KiB envelope | wallet code |
| Fetched only from `tokens.nulo.sh/v1/artifacts/<sha256>.json`, with no credentials, referrer or redirect | wallet code |
| A store already holding another copy of a listed class leaves it unsupported there | wallet code (D18) |
| Every send needs the approval window; no JavaScript or WebAssembly is fetched | wallet code |
| Every list and file is committed and public; README § Artifacts is append-only; nightly checks the served list | process |
| Rotation after a leak | process, then a release |

**O13 — the ceiling, the owner's pick (D25, 2026-12-18): A**, revision 2's 8 classes of at most 16 MiB
each, so a bad list can make every device fetch and keep up to 128 MiB, and one artifact puts up to
16 MiB on the runtime messaging (Phase 4.1 measures it). Declined: B, 4 classes of at most 8 MiB (the
recommendation), and C, B plus a 7-day wait before a device runs a newly listed class. No 7-day wait
applies: a stolen key's listed code runs as soon as the files are served, until a release drops the key.

- **R4 — resource exhaustion (plausible, bounded by code).** A huge file: refused past the entry's `bytes`
  and the ceilings, read as bytes, never decoded first. A stalled body ends at its deadline; downloads run
  one at a time, off the host's start path, and a registration waiting on one ends at the prefetch deadline.
  A malformed file with the signed digest: refused at parse, never kept, never recorded. Parsing and the
  class-id recomputation run once per file but on the host's thread, which a 3 s health check tears down
  when it blocks (`wallet/utils/offscreen.ts:15`): Phase 4.1's 1 s gate, or a worker (I9). The artifact
  crosses the runtime messaging as a bundled one does, bounded by the 16 MiB ceiling and measured in
  Phase 4.1. A backup: the files and record
  are never in one, and a listed class in a PXE store is shed first under the 40 MiB slice
  (`normalize.ts:43-60`). An unlock touches neither part.
- **R5 — replay and swap (bounded by code).** An older list: sequence and floor. Another file for a verified
  class: the record. Another class at a listed address: the on-chain class check. A dApp's or a backup's
  copy of a listed class: never written (c). A pair enters the record only after its file verified, so a
  list cannot block a future class by pinning it to a digest no real file has; a leaked key's pairs leave
  with its rotation. Multi-class event admission: Phase 4.2 keeps both equality rules and tests them.
- **R6 — older wallets.** A wallet that predates the revision ignores `classes`, keeps every bundled-class
  token, skips the rest before the per-chain cap and downloads nothing (`parse.ts:90-96,304-307`).
- **R7 — store rejection** (unknown; the owner accepted it, O7). **R9 — fetch privacy**: decided by O11 A;
  the set of files a wallet requests reveals only its version's oracle major.
- **Least privilege, crypto, supply chain.** Arcs 3–4 add requests to a host already contacted, WebCrypto
  SHA-256 and upstream class ids; no key, credential or permission.

## Assumptions

**Facts** (verified; `recon.md` and `lessons/` hold the evidence): every fact the revision briefs listed held
at dev `9e0609210` but the runbook's linker claim; the public nodes' versions were not re-read. `aztec.js`
latest 6.1.0 (2026-11-24); `aztec-standards` latest 6.0.0; revision 3's code facts re-read at `e18514c70`
(`lessons/phase-0.md` § Revision 3).

**Inferences** (the audits attack these):
- I1. A 6.2.0 PXE keeps oracle major 33, so 33.0 files still run; only the canaries prove it.
- I3. Listed classes grow by about one per Aztec line. I4. Nobody holds value in a sample-contract class on a
  public network (the owner's O3 note leans the other way; O3 B makes it moot for the samples).
- I6. A later stdlib derives the same class id and address from the same bytes (else the pins red).
- I7. The PXE host can fetch from `tokens.nulo.sh` on both browsers (CSP `connect-src` admits HTTPS).
- I8. The descriptors match a later standards Token; Arc 3's repository test refuses a class they do not.
- I9. Verifying a 16 MiB file blocks the PXE host under 1 s at a stretch; Phase 4.1 gates on it.

**Asks:** `OWNER-ASKS.md`: O1–O3, O5, O7–O15 and the sentences (g) answered; O4, O6 withdrawn.

## Decision ledger

| # | Decision | Source | Rejected | Why |
|---|---|---|---|---|
| D1 | **Reversed by the owner** (O1, 2026-12-11): B, artifacts beside the signed list, one entry per class, with the 6.0.0 class compiled in | owner | revision 1's bundled catalog | the owner's call; store risk carried as O7 |
| D3 | **Reversed by the owner** (O6, 2026-12-11): the PrivateFPC package stays and keeps the bytes; the wallet pins them | owner | revision 1's removal | the owner owns the package |
| D4–D7, D10, D11 | The class set becomes dynamic only in Arc 4; samples follow the line until O3 (now D28); SponsoredFPC at the bump; aztec-standards held at 6.0.0 under pins; a native PrivateFPC canary; raw digest and class id beside both PrivateFPC digests | revisions 1–2 | a static record now; vendoring | built once where needed; same guarantee, less cost |
| D2, D8, D9, D12 | Withdrawn with vendoring | — | — | no token or PrivateFPC file is vendored; Arc 6 vendors the samples, bringing back a chunk rule and a `DERIVED` record for them (D29) |
| D13 | Serve the upstream file byte-exact; path derived from the digest | revision 2 | stripped files; a URL in the entry | npm-checkable digest; the list names no host |
| D14 | Additive `nulo-token-list/1` revision | revision 2 | `/v2/` | older wallets keep reading |
| D16 | Arc 2 takes the Token JSON by deep path and the event from `outputs` | revision 2 | keep `Token.js` | no 6.0.0-generated code on a later `aztec.js` |
| D17 | A permanent `classId → sha256` record; the cache keeps only named files | review (rev. 2) | first digest from the kept list; a never-shrinking cache | survives delisting and restart; bounded |
| D18 | A listed class's signed copy is the only one written at registration and restore; a store holding another copy leaves the class unsupported there | review (rev. 2) | registry precedence alone | upstream keeps the first copy |
| D19 | The owner releases `private-fee-juice` once per line, frozen artifact per release; the wallet pins today's 6.0.0 file through one path record | owner (O8, 2026-12-11) | holding 6.0.0 through the bump | a moved file changes one path and no pin |
| D20 | The record is a device-wide `chrome.storage.local` key family owned by the token-list service, entered only after the host verified the file, each pair with the `keyId` that named it and dropped when that key is unpinned; the files live in the file system beside `pxe/`; registration fails closed for a class the current list names | revision 3 and its review | the record beside the files (rev. 2) | the stored-shape registry and migration rule cover `chrome.storage.local` only; the list's trust state already lives in that service |
| D21 | **O9, the owner** (2026-12-15): no second key, no hold-until-added; the routine key signs class entries; listed tokens of a listed class seed on their own; the risk in R3 accepted | owner | a second offline key (rev. 2's recommendation); hold until added; a compiled-in allowlist | "Auto, same key"; "token downloads: yes, key signs code too." |
| D22 | **O10 A, the owner** (2026-12-14): one shared copy outside every profile | owner | per PXE store; a sealed entry per profile | "One shared copy (Recommended)" |
| D23 | **O11 A, the owner** (2026-12-15): every wallet downloads every listed class it can run, superseding "Only when added" (2026-12-14) | owner | on add; per network used | his later words, quoted in § Status |
| D24 | The owner's approval binds the class entries (`listSha256` covers them) and `prepare` compares each new file with its npm tarball | revision 3 | approval of the run alone | with no second key, the approval is the process bound; this makes it bind what is signed |
| D25 | **O13 A, the owner** (chat, 2026-12-18): at most 8 classes of at most 16 MiB each, compiled in | owner | B, 4 × 8 MiB (the recommendation); C, B plus a 7-day wait | "A: 8 versions, 16 MiB each" |
| D26 | **The public texts, the owner** (2026-12-18): Chrome's declaration stays "No" with the justification of § g; the fifteen sentences of § g as shown on page 218; the Privacy Policy 1.3.2 → 1.4, material | owner (chat; page 218, item 6, signed, after page 217's item 8 did not draw them) | "Yes"; a patch, 1.3.3 | "No, with full disclosure (Recommended)"; "Minor, 1.3.2 to 1.4 (Recommended)"; the sentences approved by his signature |
| D27 | **The screens, the owner** (page 217, items 1–7, 2026-12-18): (h) 1 waits with a loading state, its design open (O14); (h) 2 A; (h) 3 A; (h) 4, O2, B; (h) 5 A, the note dropped; (h) 6 B, rows at once; (h) 7 A, nothing | owner | the three refusal texts for (h) 1; (h) 6's A (the recommendation) and C; the other options shown | his note on item 1: "Why not put a loading while it downloads? I feel the UX can be much better here, we can take care of the user in a much better way." |
| D28 | **Reversed by the owner** (page 220, item 7 B, D32). **O3 B, the owner** (page 217, item 9, 2026-12-18): freeze today's three sample contracts and keep each later release's beside them | owner | A, follow each release (the recommendation); C, drop them | "This has a reason: The fee payer contract was deployed @ 6.0.0 and has not been updated, tokens for now I think will be mostly 6.0.0, etc." |
| D29 | The frozen samples are byte-exact copies in `packages/aztec-runtime/src/pxe/frozen-samples/<version>/`, pinned like the account artifact | this record of the answers | holding `noir-contracts.js` at 6.0.0, or a second install under an alias; stripped copies | the package depends on `aztec.js` exactly, so holding it brings a second Aztec generation the single-generation gate refuses; byte-exact keeps the digest checkable against npm (D13's reason) |
| D30 | **Revision 3 is the plan of record, the owner** (page 217, item 10, signed 2026-12-18 14:40Z): Arcs 3 to 5 build as written, with D25–D28 | owner | — | his signature |
| D31 | **O14, the owner** (page 220, items 1–6, signed 2026-12-18 16:41Z, no notes): 01 B, a pending row at once; 02 A, kept as a sealed journal row; 03 A and 04 A, the texts; 05 A, moot under B; 06 A, Home's total waits | owner | 01 A (the add waits in place) and C (a failed row disappears); 02's other stores; 06 B (the total leaves the row out) | the owner's signature on page 220 |
| D32 | **O15, the owner** (page 220, item 7 B, same signature): the three sample contracts follow each Aztec release; Arc 6 and D29 withdrawn, D28 reversed | owner | 07 A (keep the freeze); C (freeze and keep the 6.0.0 Testnet sponsor) | "Let the samples follow each Aztec release after all. Nothing enters the repository's history." |

One ask awaits the owner: O16, the pending row's states page 220 did not draw (`OWNER-ASKS.md`).

## Audit verdicts

**Revision 1** (the earlier vendoring design): Codex, Fable and Gemini conditional approve, every finding
applied, then Codex and Gemini `approve`. Details in `lessons/phase-0.md`.

**Revision 2** (one Codex pass, `gpt-6.1-sol` high, one Gemini run, neon high): both conditional approve;
blocking findings F1–F4 and Q1-1–Q4-1 applied (seeding runs private getters before any check, first copy
wins, the record's home and bound, bytes before decoding, pins from every workspace); verification round
Gemini `approve`, Codex one more finding applied. Details in `lessons/phase-0.md`.

**Arcs 1 and 2, post-implementation**: two rounds each, both legs `approve` at round 2
(`lessons/phase-1.md`, `lessons/phase-2.md`).

**Revision 3** (one prompt file over the revised sections to Codex, `gpt-6.1-sol` high, and Gemini, neon
high, asked as defenders of the wallet; each resumed once; every finding opened at its cited lines).
- Round 1, both conditional approve. Blocking, applied: an artifact does cross the service worker ↔ host
  messaging (the plan had conflated it with the dApp message bound of #355), so the file ceiling became
  8 MiB with a measured round-trip gate; verification blocks the host's thread under a 3 s health check, so
  a 1 s gate or a worker; the record outlived a key rotation, so each pair carries its `keyId` and leaves
  with it, the cap fails closed, and the PXE-store residual is Known limit 7; `registerContract`'s
  `own ?? artifact` would write a dApp's copy while a listed file is missing, so it fails closed; the public
  texts contradicted each other, so § g changes all of them and puts Chrome's yes/no to the owner.
  Should-fix, applied: backup wording, three-tier shedding, the approval row qualified to an honest run,
  `SIGNING_PATHS`, a writer test, `unresolved` for a pending listed class, O12-4's reasoning, O13 C's wording.
- Round 2: Gemini `approve` (editorial carryovers, applied). Codex conditional approve: a delisted class
  whose file is gone could not be restored after a chain reset under the fail-closed rule; the rule now
  covers only classes the current list names, with a test; editorial carryovers applied. Not re-verified
  by a third call (one resume per leg).

**The answers of 2026-12-18** (one prompt file over the record to Codex, `gpt-6.1-sol` high, and Gemini,
neon high; `lessons/phase-0.md` § The answers of 2026-12-18). Round 1, both conditional approve; every
finding opened at its cited lines and applied but one (the page's option labels stay quoted): the release
order (Arc 4 merges with Arc 5), D30's scope, O15 before Arc 6, Send's note per store, `getSeeds()` gated
on verification, the add path's wait, and Arc 6's build, guards, tests and notices. Round 2 (each resumed once):
Gemini `approve`; Codex conditional approve, the index line and O15's claim about sample NFTs, both
applied.

## Known limits

Each becomes a closed `known-limit` issue at close-out:
1. **Oracle-major move.** A PXE with another major refuses every artifact compiled for the old one,
   bundled or listed. Reopen: a PXE release with a new major.
2. **First copy wins in a PXE store** (`contract_store.js:85-100,133-147`): an unlisted class added by
   address only after a dApp registered it, with that dApp's metadata; a listed class meeting another copy
   stays unsupported there. Reopen: a user report.
3. Retired by O3 B (D28), once Arc 6 ships: the sample contracts keep their bundled artifacts across a bump (Arc 6);
   whether a later PXE runs them is I1's, and an oracle-major move (1) ends it.
4. **One Transfer ABI and sentinel across classes**; a class that differs is not listed. Reopen: a standards
   release that changes either.
5. **A delisted class shed from a backup** cannot come back from the list.
6. **Linker leniency**: unmet exact peers bind to the workspace's copy by undocumented behaviour; moot
   under D19. Reopen: a release that peers off the wallet's line.
7. **A leaked key's file outlives its rotation in PXE stores.** A store that registered it keeps it, so the
   genuine file of that class stays unsupported there until the chain's store is reset. Reopen: a leaked
   list key, or an upstream way to replace a registered class's artifact.

## Delivery

Arcs 1–2 shipped as one stack (#2067, #2070). Arcs 3–5 become a second stack (`-list` → `-wallet` →
`-screens` → `-loading`, the last Phase 5b); Arc 6 is withdrawn (D32). The first release that can download a listed class
carries Phase 4.3 and Arc 5, both phases: the `-wallet`, `-screens` and `-loading` layers merge together,
so no released wallet downloads a class without the screens he picked.

## Post-implementation

This plan plus `implementations-plan/README.md` § Post-implementation standard at `d43142b30`. Per arc:
Codex (`run-codex.sh <prompt> <worktree> high read-only gpt-6.1-sol`) and Gemini (`run-agy.sh … high open
neon`) on one prompt file, resumed per round, at most three. `gh stack submit --auto`; titles ≤ 92
characters. Teardown: `agent-worktree done artifact-lines-1 --merged`.

## Seeds

```
/goal Arcs 3 and 4 and Phases 5a and 5b of implementations-plan/artifact-lines-1/plan.md (revision 3, the plan of record) are marked ✓, each phase backed by its gate reported passing in the transcript; LESSONS_FILE=implementations-plan/artifact-lines-1/lessons/phase-N.md printed per phase; Phase 4.3 carries the sentences the owner signed, word for word; Phase 5b is built from the owner's page 220 picks (D31) and matches the picked frames; the Codex and Gemini loop converged per arc; the gh stack exists; bun run test:all and bun run lint exit 0.
```

```
/loop 15m Drive Arcs 3 and 4 and Phases 5a and 5b of implementations-plan/artifact-lines-1 per its plan.md (revision 3, the plan of record) and implementations-plan/README.md § Post-implementation standard at d43142b30. Never idle; decide with Codex; stop at every owner ask in OWNER-ASKS.md; build Phase 5b from the owner's page 220 picks (D31), matching the picked frames; never change a store or policy sentence the owner has not signed; if Phase 4.1's 16 MiB round trip fails, stop and report the figures.
```
