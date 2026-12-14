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
