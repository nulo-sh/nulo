# Arc 1 — PrivateFPC pins and native canary

Built on `dev` 0b37c28e8 (merged into the plan branch before the first commit).

## Phase 1.1 — pins

- The plan's literals held: `target/private_contract-PrivateFPC.json` raw sha256 `bc1e27b0…9bde` from
  all three declaring workspaces (`apps/extension`, `apps/playground`, `packages/aztec-runtime`, one
  store entry today), class id `0x2288f658…0c90`, oracle major 33 equal to the installed PXE's.
- Mutation gate (scratch script under the lane's cache dir, `bun --no-install`, stdlib imported by
  path; nothing committed): adding `abi_view` to `mint`'s `custom_attributes` moved the raw digest
  (`a92308ad…`) and kept the class id; flipping one bit of `mint`'s bytecode moved both (class
  `0x18e7b078…`). So the raw digest catches the metadata the class id leaves out.
- D19 (the owner's O8): the package paths the wallet reads live in one record,
  `packages/aztec-runtime/src/pxe/held-artifacts.ts` (`./held-artifacts` export, no imports), read by
  the build's `@private-fpc-artifact` alias, `held-artifacts.test.ts`, `protocol-fpcs.test.ts`,
  `layout-identity.test.ts` and `note-owner-scope.sources.test.ts`. `packages/resolve-asset`'s own
  test keeps its literal: it sits below `aztec-runtime` and only needs some unexported file.
- The oracle parse moved to `pxe/oracle-major.testing.ts` (the package's `*.testing.ts` convention);
  `artifact-freeze.test.ts` and the new test both import it.
- `NoirCompiledContract` is exported from `@aztec-labs/stdlib/noir`, not `/abi` (typecheck caught it).

## Phase 1.2 — canary

- The "transfer with private Fee Juice" test moved to `private-fpc-canary.test.ts`. Beyond the move:
  it asserts the payer in effect at submit is `private_fpc` (`send-fee-line[data-payer]`), reads the
  awaiting card's prover backend (`provingBackendsForThisRun`, the selection `tx-sendTx-default`
  carried inline, now one helper in `fixtures/journal.ts`), refuses the proverless build, waits 300 s
  for the toast and then for confirmation.
- The fixture check (plan step 2) is one helper, `canonicalPrivateFpcInstance` in `fixtures/aztec.ts`,
  used by both funding fixtures (`feeJuiceImportedExtension`'s and `selfpay-phase.ts`'s
  `privateFpcInstance`): both funded whatever the wrapper derived.
- CI wiring: the lane's canary job and pool exclusion, nightly's in-browser leg (pinned equal to the
  canary job), `canary-expectations.json`, `behavior-gating.test.ts`'s canary inventory; CI.md, the
  e2e README and the e2e skill name the new file.

## Gate G (head 2958da7b4)

`lint`, `typecheck:all`, `test`, `test:all`, `test:ci-gating`, `lint:actions`: exit 0.
`test:release`: 7 failures, every one `Executable not found in $PATH: "zip"` in
`scripts/release/zip-read.test.ts` and `zip-reproducible.test.ts`: this host has no `zip`; the
change touches no release script. CI's runners have it.

## E2E (proverless, head 2958da7b4)

`NULO_E2E_PROVERLESS=1 bun run e2e:agent tests/e2e/network/fee-methods.test.ts tests/e2e/network/selfpay-phase.test.ts --retry=0`
(`selfpay-phase` because its fixture changed): Chrome 8/8 (fee-methods 186 s, selfpay-phase 200 s),
Firefox 8/8 (273 s, 246 s).

## Review round 1 (one prompt file, the Arc 1 diff from 0b37c28e8)

- Codex (`gpt-6.1-sol`, high, read-only), session `01a274b4-f519-…`: conditional approve.
- Gemini: `GEMINI: answered (neon high rev=9bff65f in=322031 out=40629 cached=4022981 tools=93 5m55s conf=changed)`.
  Conditional approve. `conf=changed` attributed: the clone's shared `.git/config` changed at
  13:24:43.052Z, when another session created worktree `release-notes-1-4-0` (its dir 13:24:43.117Z)
  and wrote its `[branch "worktree-release-notes-1-4-0"]` section; `[core]` (`hooksPath = .githooks`)
  and `.githooks/` (2026-12-11) unchanged, `info/exclude` untouched since 2026-11-24.
- Both, should-fix (verified): the canary read the payer the form showed, not the one the build paid
  through (`private-fpc-canary.test.ts`; `transfer-executor.ts:154-158,467` records `feeSpender` from
  the FPC the build used). Fixed: after confirmation the file's one transaction row must name
  `PRIVATE_FPC_ADDRESS` as its `feeSpender`. Codex's alternative (the credit read before and after)
  was not taken: the private balance's display rounds a fee this small.
- Both, should-fix (verified): `declaringWorkspaces` read only `dependencies` and `devDependencies`
  and skipped the root. Fixed: all four maps, the root as `.`.
- Both, nit/should-fix (verified): `protocol-fpcs.test.ts` still said "then re-pin"; "other bytes are
  another address" overstated (a flag change keeps the address). Fixed in the test, `held-artifacts.test.ts`
  and `UPDATE.md`.
- Gemini F4 (verified): `CLAUDE.md`'s bump rule named two canaries; the e2e skill said "The two
  execution canaries"; the aztec-update skill's standards bullet still said "Holding either". Fixed.
- Gemini F6 (verified, nit): "and nothing else" overstated, since `packages/resolve-asset`'s own test
  names the path. Fixed in the skill's wording; that test keeps its literal (it sits below
  `aztec-runtime`, and a moved file reds it loudly).
- Gemini F7, Codex 4 (nits): a docstring restating its function's name removed; the README calls the
  package's files frozen, not the package held; the canary's header cut to its invariant.
- Gemini F5 (nit, not taken): `dist/target` parity read from `apps/extension` only. No wallet code
  loads `dist/target`; the e2e fixtures refuse a non-canonical derived address before funding.

## Canary, prover-ON (round-1 fixes in the tree)

Local Presto: `presto-server` 1.1.3 (sha256 `9e183fa9…`, CI's pin) under a private `PRESTO_HOME`
seeded with the cached bb 6.0.0 whose marker matches it (no GitHub lookup), `PRESTO_ALLOW_ALL=1`, the
wallet built with `VITE_NULO_PRESTO_REQUIRED=1` (agent.sh confirmed the stamp). Stopped by its process
group afterwards.
- Chrome: 2/2 at retry 0, the canary 93.2 s (file 93.9 s); Presto logged `Received /prove request`
  then `Proving succeeded` (2.9 s).
- Firefox: 2/2 at retry 0, the canary 119.4 s (file 122.5 s); a second `Proving succeeded` (3.8 s).
- Estimate was 3–6 min per browser; measured 1.6 and 2.0 min locally.

## Review round 2 (both resumed on one follow-up file, the fix diff 9bff65f2d..10e80f4fc)

- Codex: `approve`, no new finding (checked the recorded `feeSpender` against the FPC the build takes,
  `transfer-executor.ts:512,693`, and the reused-estimate identity check, `transfer-estimate-reuse.ts:161`).
- Gemini: `GEMINI: answered (neon high rev=10e80f4 in=34031 out=2485 cached=1017573 tools=7 0m35s)`, `approve`,
  no finding. No `tree=` or `conf=` mark.
- The loop converged after two rounds. A scratch-name slip: this session's first two Gemini outputs
  reused `gemini-1.out` and `gemini-2.out` under the lane's cache dir, overwriting the planning
  lead's copies; their record lines were already in `phase-0.md`. Later calls take unused numbers.
