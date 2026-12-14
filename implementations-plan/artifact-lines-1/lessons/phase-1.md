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
