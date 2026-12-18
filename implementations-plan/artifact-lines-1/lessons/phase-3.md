# Arc 3 — class entries on the signed list

Branch `worktree-artifact-lines-1`, from dev at `cba81edb1` (revision 3 of the plan).

## Phase 3.1 — format and parser (`1ff10432e`)

- `classes` joins `PAYLOAD_KEYS`; strict mode requires `release` and `metadataSlots`, wallet mode keeps
  only what the wallet acts on (class id, sha256, bytes, oracle major). Class coverage (each token's class
  bundled or listed, each listed class named by a token) moved out of the per-entry check, since an entry
  cannot see the class list.
- Until Arc 4, `toSnapshot` keeps only bundled-class entries and their feeds, so a list naming a class
  changes nothing a released wallet does; a composition test pins it.
- Gate G green; smoke `token-list.test.ts` 2/2 on Chrome (`shipped-token-list.test.ts` runs only on a
  release artifact and skips here). The smoke runner loads `dist/chrome` as built: build it armed first
  (`_extension-smoke-e2e.yml`'s flags), or every spec fails at launch.

## Phase 3.2 — host and publisher (`716c7b478`)

- The class id cannot be computed in `infra/token-list` (no Aztec stdlib there): `add-artifact` takes
  `--class-id`, and the extension's repository test (`listed-artifacts.test.ts`) recomputes it from each
  served file. Its `test.each` holds zero files today; its controls run on the bundled Token (passes) and
  the 6.0.0 Dripper (refused: descriptor `transferPrivate`, `Transfer` event, sentinel).
- `PXE_ORACLE_MAJOR` (33) is compiled into `aztec-runtime` and pinned to the installed PXE's by
  `held-artifacts.test.ts`.
- `_headers`: Cloudflare merges every matching rule and appends a repeated header name, so
  `/v1/artifacts/*` names only `Cache-Control`; the e2e host's `workerHeaders` merges per path the same way.
- Infra has no `@types/bun`, so the tar reader is `node:zlib` plus a hand-written ustar/pax/GNU walker.
  GNU tar 1.35 defaults to the GNU format (`L` long names); a path named twice on one command line is
  stored the second time as a hard link.
- Mutation run (scratch copy, test key): a `classes` entry edited after `prepare` makes `sign` refuse
  ("the tokens, flags, price feeds and classes differ from the ones the approver was shown"); the
  unedited source signs.
- Gate G green but `test:ci-gating`: `scripts/ci-cd/publish-packages.test.ts`'s fake-registry wait tests
  fail by timing at load 250–490, standalone too; no file of this arc touches them (`git diff origin/dev`
  empty there). CI is the gate of record. Smoke `token-list.test.ts` green on Chrome (30.9 s).

## Review round 1 (one prompt file over `origin/dev..716c7b478`, implementation plans excluded)

- Codex (`gpt-6.1-sol`, high, read-only): `reject`. 1 (blocking): nothing keeps a delisted class's file
  and row, or a served class's mapping, against the history. 2: pax records parsed as lines, not by
  length. 3: the summary hid metadata slots and release. 4: a row and an entry that agree on a wrong
  oracle major pass. 5: a malformed twin of a class let the valid one through in wallet mode. 6: a list
  over the strict per-chain cap could fill it with listed-class tokens before `toSnapshot` drops them.
- Gemini: `GEMINI: answered (neon high rev=716c7b4 in=219773 out=48037 cached=3427595 tools=51 6m31s)`,
  `conditional approve`, no `tree=` or `conf=` mark. F1, F2, F3, F4 as Codex 1, 2, 4, 3; F5: the tarball
  check matched rows by digest only; F6: missing tests (oracle mutation, row regex scope, tar formats,
  oversize, tarball-check cases); F7: `#` lines in `_headers`; F8: comments.
- Applied (`1ff784ca4`): every class the served list names keeps its row, file and fields, listed or not;
  the tar reader walks pax by length, reads GNU long names, refuses links, duplicates, a cut-short archive
  and a pax `size`; the summary compares and shows every signed field; rows and entries are checked
  against the file's own oracle major and slots; raw duplicates counted before judging; the tarball check
  matches class, file and release. Tests for each. The new duplicate test found GNU tar's hard-link
  duplicate, which the reader then refused.
- Not taken: a git-history append-only check (once no served list names a class, its row and file stand
  on review, as R3 records; a wallet's record pins class id to digest once seen). Codex 6: needs a list
  over the strict limit, i.e. the signing key, which can drop the token outright; Arc 4 replaces the
  filter. Known limit, filed at close-out.
- Gate G at `1ff784ca4`: lint, typecheck:all, test:all, lint:actions green; test:ci-gating red only in the
  publish-packages timing tests above (3 at load 250). Smoke `token-list.test.ts` green on Chrome (28 s)
  and Firefox (55 s), since the e2e fixture changed.

## Review round 2 (both resumed on one follow-up file, the fix diff `716c7b478..1ff784ca4`)

- Codex: `conditional approve`. Two spellings of one path (`package/./a.json`) pass the duplicate check;
  a GNU long name followed by a timestamp-only pax header loses the name; `GNU.sparse.*` records accepted;
  header checksums never validated; the budget comments tied archive size to the file ceiling. On the
  rationale: a wallet holding an older signed list may still request a retired file, so retiring one can
  fail that wallet's download; the record prevents replacement, not a missing file. Both deferrals accepted.
- Gemini: `GEMINI: answered (neon high rev=1ff784c in=53114 out=11067 cached=461836 tools=5 1m21s tree=changed)`,
  `conditional approve`. `tree=changed` was this lead's own `STATUS.md` and `lessons/phase-3.md`, written
  while it ran; nothing else changed. F1: the round-1 move put untar before the integrity check; F2: as
  Codex's chained headers; F3: a delisted class's row could change its release.
- Applied (`16ff4cdf4`): integrity before unpacking, header checksums, chains of extension headers and
  sparse records refused, canonical paths only, archive-budget comments, the delisted row keeps its
  release. A hand-written tar helper in the test writes the layouts system `tar` never does.

## Review round 3 (resumed on the fix diff `1ff784ca4..16ff4cdf4`)

- Codex: `approve`, no finding; each regression assertion fails without its fix.
- Gemini: `GEMINI: answered (neon high rev=16ff4cd-dirty in=22049 out=2659 cached=549257 tools=3 0m26s)`,
  `approve`, no finding. `-dirty` is the uncommitted plan files above.
- Gate G at `16ff4cdf4`: lint, typecheck:all, test:all, test:ci-gating (green this time at load ~230)
  all exit 0.

## Phase 4.1's first measurement (run here, before any Arc 4 code)

A stripped artifact made of function bytecode, through the background ↔ PXE host transport as the
wallet sends it (JSON-sanitized params out by one-shot `runtime.sendMessage`, the echo back the same
way), on the armed smoke builds, three runs each, host load 200–280. Scratch harness, not committed.

| browser | wire bytes | round trip (ms) | host serialize (ms) | bytes echoed intact |
|---|---|---|---|---|
| Chrome | 7,515,578 | 311–360 | 12–16 | yes |
| Chrome | 16,782,778 | 657–699 | 20–29 | yes |
| Firefox | 7,515,578 | 182–290 | 18–22 | yes |
| Firefox | 16,782,778 | 337–339 | 39–49 | yes |

Green against the 90 s call timeout by two orders of magnitude; the ceiling stands. The schema parse of
the artifact on each side and the host's verification are measured once that code exists.
