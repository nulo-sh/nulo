# Arc 4 — the wallet's download path

Branch `artifact-lines-1-wallet`, stacked on `artifact-lines-1-list` (Arc 3).

## Phase 4.1 — record, cache and resolution (`857fd463b`, `9c784e6c4`, `68b32345f`, `bb63b00b4`)

- **Host** (`packages/aztec-runtime/src/pxe/listed-artifacts.ts`): files in OPFS at
  `listed-artifacts/<sha256>.json`, one download at a time with `privateFetchInit`, a deadline and the
  list service's backoff, the body read as bytes capped at the entry's `bytes` (`readBodyBytesCapped`
  in `wallet-core`). Checks in order: length, SHA-256, UTF-8 JSON, oracle major from `file_map`,
  `loadContractArtifact`, class id. A class for another oracle major is never requested.
- **The class id is computed a function at a time** (`listedClassId`), yielding to the host between
  the per-function hashes: upstream's `getContractClassFromArtifact` runs them as one microtask burst,
  about 1 s on a 16 MiB file in Bun. Two tests pin it to upstream's id for the 6.0.0 Dripper and Token.
- **PXE surface**: `setListedClasses` and `getListedClassState` join the descriptors (29 → 31),
  internal only (`ipxe: false`); no dApp RPC. The registry resolves `known`, then `listed`, then the
  store; a listed class is its verified file or nothing, and nothing when the store holds other
  executed code. `registerContract` / `registerContractClass` write the signed copy or refuse with
  the typed error of the class's state, outside the chain lock, waiting at most 45 s on a pending file.
- **Record** (`nulo:core:listed-classes`): owned by the token-list service; the host reports each
  verified pair, accepted only when the admitted list names that file under its own key. One additive
  stamp, its pin and two goldens; no pin or golden edited. The stamp pushed `snapshot.json` past
  Biome's 1 MiB default file size, so the generator's format step failed: `biome.json` `files.maxSize`
  is now 4 MiB.
- **Delivery**: the service pushes the admitted set to the host on every list change through one
  lazily connected PXE client, which starts the offscreen document; the host pulls the set as it
  starts. § g's "soon after a list naming a new one arrives" describes exactly that.
- **Consumers**: adding a token with no artifact refuses with `ListedClassPendingError`,
  `ListedClassDownloadError`, `ListedClassUnrunnableError` or `UnsupportedContractClassError` from the
  host's state, without waiting. A backup sheds listed code first, then app code, then the wallet's
  own; a restore of a code-less entry of a listed class registers without code, so the host writes
  the signed copy or refuses. A verified listed token gets its balance-note row from its
  `storageLayout` (`private_balances` in the standards Token, `balances` in noir-contracts').
- **Not the plan's wording, kept deliberately**: the host also downloads a listed class it compiles
  in (resolution takes the compiled-in copy first). `BUNDLED_TOKEN_CLASS_IDS`'s comment ("the wallet
  never fetches an artifact") goes stale in Phase 4.2, when the supported set widens.

### Traps

- **The smoke runner never rebuilds.** A probe against `dist/` built before the change answered
  neither new RPC and fetched nothing; rebuild armed (`_extension-smoke-e2e.yml`'s flags) after every
  code change, and again after Gate B, which overwrites `dist/` with release builds.
- The extension's runner also collects `packages/aztec-runtime/src/**`; a test that computes a real
  class id faults there (`BBApiException: std::bad_cast`) and goes on its exclude list.
- `useLogFilters.scan.test.ts` resolves `services.add(x)` only when `x` is bound by `const x = new X(`.
- `inline-guard-ban.test.ts` refuses a `0x…{64}` regex; the class-id checks use the list's own
  `isFieldHex`, which also bounds the id below the field modulus.

### Measurement: the longest blocking stretch of verification in the host

The armed smoke build, a profile created with the Terms accepted, the loopback list host serving a list
signed with the run's test key and one class file; a 10 ms timer in the host realm (the offscreen
document on Chrome, the background page whose same-origin iframe is the host on Firefox) records every
gap from the refresh until the record holds the pair. Two launches per browser, host load 300–360.
Scratch harness, not committed; the egress guard refused every outside host.

| browser | file | bytes | refresh → recorded (ms) | longest stretch (ms) |
|---|---|---|---|---|
| Chrome | noir-contracts Token | 7,513,407 | 1,013–1,053 | 203–240 |
| Chrome | synthetic (Token's functions repeated) | 16,674,006 | 1,018–1,546 | 347–390 |
| Firefox | noir-contracts Token | 7,513,407 | 1,575–1,618 | 296–305 |
| Firefox | synthetic | 16,674,006 | 1,588–1,710 | 346–352 |

Under 1 s on both browsers at the ceiling, so verification stays on the host's thread and no worker
is added. The stripped artifact's round trip is bounded by the transport measurement in
`phase-3.md` (16 MiB: 657–699 ms Chrome, 337–339 ms Firefox, against the 90 s call timeout).

### Gates at `bb63b00b4`

- G: `lint`, `typecheck:all`, `test`, `test:all`, `test:ci-gating` and `lint:actions` exit 0 (ci-gating's
  publish timing tests failed once at load ~320 and passed on the rerun).
- B: `build:chrome`, `build:firefox`, the playground build exit 0. No import moved under the folders
  that need Storybook.
- Smoke `token-list.test.ts` and `rows.test.ts` (the specs the list fixture reaches): 12/12 on Chrome
  (118 s) and Firefox (183 s). `network/register-token.test.ts` also signs through the fixture; a list
  with no `classes` signs the same source text as before, so it was not rerun.

## Phase 4.2 — consumers and the listed-class network e2e (`cc6d7fc0d`)

- The token-list snapshot keeps bundled-class entries and entries of admitted classes the device's record
  holds, so the seeder sees a listed class's tokens only once this device verified its file; a report
  that records a new class re-adopts the list and fires `onListChanged`, which reseeds.
- The public-transfer class gate follows the plan literally: bundled → standard; a listed class still
  `pending` → `unresolved` (retried when the tips move); `verified` with a `Token::Transfer` whose fields
  equal the bundled token's → standard; anything else, `failed` included, → non-standard until the tips
  move. Covered by four unit tests in `public-events.test.ts`.
- **Deviation from the plan's e2e design.** The plan sketched an e2e-only define plus a bundle grep to make
  a class the build does not bundle. Upstream's artifact metadata hash covers `name` and `outputs`, so the
  6.0.0 Token file with one extra `outputs.globals` tag is a distinct, runnable class with the same
  functions, storage layout and Transfer event. `tests/e2e/fixtures/listed-token.ts` deploys it, serves it
  through the loopback list host, and `network/listed-class.test.ts` waits for the seeded row's balance
  and sends a public transfer. No production seam, no define, nothing for the bundle grep to catch.
- **The first fixture renamed the contract, and its first CI run failed on both lanes** (180 s wait for
  the row). `loadContractArtifact` finds each public function's ABI at `<contract name>::<fn>_abi` and the
  storage layout by `contract_name`, so the renamed file's `name`/`symbol`/`decimals` had no return types:
  no read descriptor matched, the preview read `<name>`/`<symbol>`/0, and the seeder refused the seed as
  `metadata-bounds` (logged at warn). Diagnosed from the worker's log trail with developer mode on, then
  reproduced in Bun on the file alone. The wallet was right to refuse; the fixture was wrong.
- **Running it locally on a host without the pinned toolchain.** `e2e:agent` exits 86 when aztec 6.0.0 is
  missing under `$AZTEC_HOME`. `AZTEC_HOME=<private dir> AZTEC_VERSION=6.0.0 bash
  .github/actions/setup-aztec/install.sh` installs the pinned toolchain there and writes nothing else (the
  pinned installer's `main` touches only `$AZTEC_HOME/versions/<v>`); the runner then takes `AZTEC_HOME`
  from the environment, and the shared `~/.aztec/current` is never moved. With the fixed fixture the spec
  passes locally: test time 53 s on Chrome, 114 s on Firefox. The CI lanes also run the plan's proverless
  set (`public-events-capability`, `receive-unregistered`, `incoming-public-transfers`) and prover-ON
  `transfers.test.ts`.

## Phase 4.3 — declarations

- The fifteen sentences of plan § g ship word for word in `remote-code.md`, `store/listing.md` and
  `legal/privacy.md` (1.4, material, archive copy `legal/archive/privacy-1.3.2.md`, history row, manifest
  entry). The manifest's `changes` reuse § 5.11's signed sentences, so the About notice says nothing the
  owner did not sign.
- **The plan missed AMO's cap.** The signed Firefox sentences take the reviewer notes from 2,975 to 3,286
  code points; AMO takes 3,000 (`store-listing.test.ts`). The linter-warnings paragraph moved, verbatim,
  to `SOURCE-BUILD.md` § Linter warnings (inside the source archive the reviewer rebuilds), and the notes
  keep a one-line pointer naming the three warnings: 2,880. Which text gives way is the owner's call
  before the next AMO submission; nothing was submitted.
- Two texts the plan did not list also said the list carries no code and were corrected so none
  contradicts another: `SECURITY.md` § Token list signing (the bounds bullet, and the approver's digest,
  which covers the class entries since Arc 3) and `remote-code.md` § What this bears on (the § 13 quote).
  `ARCHITECTURE.md` had no listed-class paragraph; one now sits beside the token-list bullet.
- `remote-code.md`'s drifted citations were refreshed against the code, not only the ones the plan named.
- Checking § 5.11's "no request is made until you accept the Terms" against the code found a gap in
  Phase 4.1: the host pulled the held list's classes at start whatever the Terms status, so a profile
  whose acceptance went stale (a material Terms bump) could still download a file. The service worker
  now hands the host only the classes this device already verified while the Terms are not current
  (so held tokens still read; view is never gated), and pushes the full set on acceptance. The new
  composition test fails without the change.
- Gate G at the 4.3 tree: `lint`, `typecheck:all`, `test:all`, `lint:actions` exit 0; `test:ci-gating`
  red only in `publish-packages.test.ts`'s registry-wait timing tests (one per run, a different one each
  time, at load 180–300), code this branch does not touch. `check:plans` 0 findings;
  `store-listing.test.ts` and `packages/legal` tests green.

## Arc 4 review round 1 (one prompt file over `artifact-lines-1-list..03c7f7161`, plans and the generated snapshot excluded)

- Codex (`gpt-6.1-sol`, high, read-only): `reject`. 1: `sameExecutedCode` ignored flags and types,
  which upstream reads from the first copy. 2: a failed record read let the next report overwrite the
  stored record's pins. 3: a refresh adopted admission computed before its storage writes. 4: the stale
  Terms gate filtered by record, so a recorded but missing file still downloaded. 5: a set arriving
  mid-pass was never acted on. 6: a failed report was terminal. 7: a stale registry comment.
- Gemini: `GEMINI: answered (neon high rev=03c7f71 in=303850 out=41539 cached=4122290 tools=67 6m0s)`,
  `reject`, no `tree=` or `conf=` mark. F1, F3, F5, F6 as Codex 5, 4, 1, 6; F2: an attempt replaced
  mid-verification still wrote and reported its file; F4: a class listed while a registration waited
  for the write lock took the supplied copy; F7: debug info was never stripped (plan § d); F8: drifted
  `remote-code.md` citations (mine, computed before the Terms fix moved lines); F9: `reportListedClass`
  unvalidated, `baseUrl` loose; F10: tests; F11: comments.
- Applied (`6ae229f72`), each with a test that fails without it: canonical comparison but for debug
  info; the host strips debug info; a `download` flag the host enforces at the fetch, so stale Terms
  read held files and request none; a dirty-set loop; slot identity rechecked after every await; report
  retry with backoff and a re-report under a new key; the in-lock recheck on both registration paths;
  no record write before a successful read; admission recomputed at adoption; `reportListedClass`
  ignores a non-object. Citations recomputed; comments fixed.
- Not taken: tightening `ListedClassSetSchema.baseUrl` (the service worker builds it from the pinned
  source URL; the host trusts the worker for the entries too). Any extension page can call
  `reportListedClass` with a real pair; a page is already trusted with storage, and the host still
  runs only a file it verified.

## Arc 4 review round 2 (both resumed on the fix diff `03c7f7161..6ae229f72`)

- Codex: `reject`. 1: an unread record still admitted classes, so a list moving a pinned class could
  run before the record was read. 2: the in-lock recheck ran only when nothing was captured before the
  lock, so a list moving a verified class mid-wait still got the old copy written. 3: with downloads
  off a failed slot retried in a zero-delay loop. 4: a waiter that arrived mid-pass with downloads off
  waited the full 45 s. Both not-taken items accepted.
- Gemini: `GEMINI: unavailable (limit in=78261 out=21736 cached=2399532)`: the subscription's quota
  stopped the resumed turn; round 2 rests on Codex.
- Applied (`668d54a99`), each with a test that fails without it: no admission and no recording
  until the record reads, retried at refresh, pull and report; the in-lock recheck is unconditional;
  failed slots wait while downloads are off; pending waiters are released when the passes end.

## Arc 4 review round 3, the last (resumed on `6ae229f72..668d54a99`)

- Codex: `reject`. 1: recovery reads of the record were not single-flight, so a slow read ending after
  another read and a report could put back a record without the new pin. 2: with downloads off, a
  waiter arriving between the last release and `running` clearing waited its full deadline.
- Gemini: `GEMINI: unavailable (limit in=36735 out=11029 cached=2377978)`, the quota again.
- Applied (`1ff0d6272`), each with a test that fails on `668d54a99`: one recovery read at a time, and a
  read ending after another succeeded installs nothing; the release moved into the pass finalizer
  after `running` clears (a sweep over every microtask turn of the pass's end fails at turn 6 without
  it). No fourth round is allowed: these two fixes carry no reviewer's sign-off, and the PR says so.
- Gate G at `1ff0d6272`: `lint`, `typecheck:all`, `test:all`, `lint:actions` exit 0; `test:ci-gating`
  red only in `publish-packages.test.ts`'s registry-wait timing tests (load 90–300 here; CI's leg 3
  ran them green on #2088), code this branch does not touch.

## Sync onto dev at `201abe898` (2026-12-21)

- **#2085 appended stamp 8 too** (the dApp registration counts' `senders`). The rebase took dev's
  `snapshot.json`, `pins.ts` and `goldens.json` whole, put this arc's two `listedClasses` goldens back
  verbatim as stamp 9, and re-ran `bun run baseline:storage -- --additive` with the original reason;
  the generator appended stamp 9 and printed its pin, added as `PINNED_STAMPS[9]`. Dev's stamp and pin
  are untouched; this arc's earlier pin was never on `dev`. Both sides had set Biome's `maxSize` to the
  same 4 MiB.
- **Gates on the synced tip**: G (lint, `typecheck:all`, `test:all`); stored-shape tests 73 of 73;
  network `listed-class`, `contracts-register`, `data-registerSender` on Chrome, where #2085's
  registration path meets this arc's PXE registration: 3 of 3.

## The Gemini pass over the whole arc (2026-12-21; `e5b072901`, `0a7bfd46a`, `2b773784c`)

Rounds 2 and 3 had converged on Codex alone (Gemini out of quota), so Gemini read the whole arc once,
and Codex verified each fix by resuming its arc 4 session.

- **Round 1**: Gemini reject. A cold host read every class as unlisted until its first class set
  arrived, so in that window a supplied artifact for a listed class could be stored, and a stored copy
  read back; a failed download got the cacheable `non-standard` verdict; with no list held a verified
  report was dropped. Fixed in `e5b072901`: reads and registrations wait for the first set outside the
  locks and refuse without one, a failed download is `unresolved`, the report is thrown back to retry.
  `GEMINI: answered (neon high in=240802 out=45942)`. Codex on the fix: reject, the worker still
  answered an unread list or record as "no class listed".
- **Round 2**: Gemini conditional (two 45 s waits that did not share a budget). Fixed in `0a7bfd46a`:
  the worker refuses while the list or the record is unread and retries the read; one 10 s budget
  covers the set and the file. Codex: reject, `storedRead` was set before the stored list was verified.
- **Round 3**: Gemini conditional, the same window. Fixed in `2b773784c`: read means verified and
  adopted, at boot, in the retried read and in a refresh.
- **Round 4**: Gemini approve; Codex approve.

## Sync onto dev at `9cacfc207` (2026-12-21, after #2094 and #2103)

- **#2094 appended stamp 9** (connected apps' registration limit). As at the last sync, each
  conflicted commit took the base's `snapshot.json`, `pins.ts` and `goldens.json` whole, put this
  stack's goldens back verbatim under the new numbers, and re-ran `bun run baseline:storage --
  --additive` with the original reasons: the listed-class record is now stamp 10 (in `-wallet`),
  the journal's `awaiting_contract` stage stamp 11 (in `-loading`), each with the pin the generator
  printed. Dev's stamps and pins are untouched; this stack's earlier pins were never on `dev`.
- A golden file rewritten by a script needs `biome format` after it, or the whole file's arrays
  reflow and the diff hides the two entries that changed.
- `remote-code.md`'s citations held on `-wallet` and `-screens` (no cited file moved on `dev`); on
  `-loading` the review fixes had moved two, recomputed in their own commit.
