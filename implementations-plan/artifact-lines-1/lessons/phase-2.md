# Arc 2 — the 6.0.0 Token freeze

Stacked on Arc 1 (`worktree-artifact-lines-1` at e9c4029d8, dev 7bab9c89e merged).

## Phase 2.1 — pins

- The plan's literals held: `artifacts/target/token_contract-Token.json` raw sha256 `f18cccf8…43e0`
  from every declaring workspace, class id `0x2ff09399…ea9f` (the value `token-list-pins.test.ts`
  pins), oracle major equal to the installed PXE's.
- The Token's path lives beside PrivateFPC's in `held-artifacts.ts` (`STANDARDS_TOKEN_FILES`), read by
  the `@wonderland-token-artifact` alias, `held-artifacts.test.ts` (now one `describe.each` table over
  both artifacts), `layout-identity.test.ts` and `note-owner-scope.sources.test.ts`.
- Restructuring the test dropped its `Manifest` type; `typecheck:all` caught it (TS2304) before the
  commit.
- The first commit hung in `ssh-keygen -Y sign` on the agent socket; stopped by its process group,
  committed again with `SSH_AUTH_SOCK` unset (signed `G`).
- Gate G: lint, typecheck:all, test:all, test:ci-gating (787) green; residue check passed.

## Phase 2.2 — the wrapper leaves production

- `public-events.ts` imports the raw JSON by package path `with { type: "json" }` (the alias does not
  resolve in `aztec-runtime`'s plain vitest), loads it once, takes the one `Token::Transfer` struct
  from `outputs.structs.events`, and derives the selector inside a memo with
  `decodeFunctionSignature("Transfer", fields)` + `EventSelector.fromSignature`, the rule aztec's
  TypeScript codegen uses. `aztec-runtime`'s typecheck with the 5 MB JSON: 6 s.
- Tests: the class id and the selector `0x70a1894e` with field order `from, to, amount` pinned to
  literals. Mutation: signing `Transfr` instead gives `0x5b0284df` and reds the selector test.
- Gate B: `build:chrome` and `build:firefox` exit 0; each `dist` holds exactly one file with a
  bytecode marker of the Token artifact and one of the PrivateFPC's, no chunk from
  `artifacts/src/artifacts/Token.js`, and no `0x70a1894e` literal; the playground builds.
- Proverless (Chrome, one run): `public-events-capability`, `receive-unregistered`,
  `incoming-public-transfers` 6/6, 209 s, no test retried.
- Prover-ON (Chrome, `--retry=0`, local presto-server 1.1.3, build stamp present):
  `transfers.test.ts` 1/1, 113 s, four `Proving succeeded`. Presto stopped by its process group.

## Phase 2.3 — docs

- `aztec-update`: aztec-standards held at 6.0.0 (`STANDARDS_LINE`), why holding runs no 6.0.0 code
  (no Aztec dependency, no production import of its JavaScript), later classes only by the list,
  fixtures by npm alias; the oracle check covers `STANDARDS_TOKEN_FILES`; the min-age excludes no
  longer list it. The old "list it in `HELD_ROOTS`" advice was wrong for a package with no Aztec
  dependency: the residue check holds it by its own line.
- `UPDATE.md`: the current-line note, a coupling bullet, and a Types-coupled entry for the
  `outputs.structs.events` read.

## Review round 1 (one prompt file over `e9c4029d8..c6d2e5373`, implementation plans excluded)

- Codex (`gpt-6.1-sol`, high, read-only): `conditional approve`. Should-fix: the documented npm alias
  fails the residue check (its lockfile entry resolves aztec-standards off `STANDARDS_LINE`). Nit: a
  comment restating `TRANSFER_EVENT_TYPE`. It compared the old wrapper's `abiType` with the raw
  struct (equal) and found no green-test drift path.
- Gemini: `GEMINI: answered (neon high rev=c6d2e53 in=225797 out=47829 cached=2358013 tools=72 6m4s)`,
  `conditional approve`, no `tree=` or `conf=` mark (git config digest unchanged). F1 = Codex's
  alias finding. F2: `public-events.ts` imports the Token file by a literal the record does not
  check. F3: the `UPDATE.md` bullet sat under the rc.3 section; the package README named only
  PrivateFPC. F4: comment wording; "runs no 6.0.0 code" needed "in the shipped wallet".
- Applied: both docs say the alias PR allows its one lockfile key in the residue check and that
  `HELD_ROOTS` would drop the 6.0.0 line; a test ties the scanner's import specifier to
  `STANDARDS_TOKEN_FILES` (red when the specifier changes, mutation shown); the bullet moved to the
  6.0.0 section; README, comments and the skill's scope fixed.
- Not taken: F2's "`packages/aztec-runtime` must be a consumer" (a workspace that stops declaring the
  package cannot resolve the import, so the build fails) and a per-consumer realpath assertion (the
  residue check already compares physical identity across consumers).

## Review round 2 (both resumed on one follow-up file, the fix diff c6d2e5373..7edeef10e)

- Codex: `approve`. Nit on the review's reasoning, not the code: a workspace that stops declaring
  the package fails to resolve the import only on a clean install with no ancestor `node_modules`
  holding it; Vite searches upward. Today the root holds no `@aztec-foundation/` directory, and a
  root declaration would put `.` in `declaringWorkspaces`, which pins its bytes.
- Gemini: `GEMINI: answered (neon high rev=7edeef1 in=28847 out=4183 cached=466131 tools=6 0m35s)`,
  `approve`, no finding, both "not taken" reasons checked. No `tree=` or `conf=` mark.
