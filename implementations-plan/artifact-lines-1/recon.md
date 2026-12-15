# Recon: contract artifacts across Aztec version lines

Base: `dev` at `d43142b30`. Two Sonnet explorers mapped the reuse surface and the runtime paths; the
driver verified the load-bearing claims by hand and measured upstream packages read-only
(`npm pack` into a scratch directory, class ids computed with the worktree's installed
`@aztec-labs/stdlib@6.0.0`, nothing in a tarball executed).

## Reuse map

| Capability the plan needs | Existing code | Verdict |
|---|---|---|
| Vendor a raw artifact byte-exact, with provenance and pins | `packages/aztec-runtime/src/account/` (`artifacts/SchnorrAccount.json`, `artifacts/PROVENANCE.md`, `frozen-artifact.ts`, `artifact-freeze.test.ts`) | reuse the pattern as-is: relative JSON import, raw-bytes sha256, loaded class id, oracle-major tripwire |
| Tell an artifact by class id at runtime | `pxe/artifact-catalog.ts` (12 keys, lazy, memoized), `pxe/known-artifacts.ts`, `pxe/artifact-registry.ts` (`known` then `pxe-local`) | adapt: the token entry becomes a list of vendored entries; the map is already class-keyed |
| Recompute and bind a class id at a trust boundary | `pxe/artifact-class-id.ts` (`verifyArtifactClassId`, `assertWireArtifactClassId`) | reuse as-is for any artifact that arrives from outside |
| Derive the protocol FPCs | `apps/extension/src/wallet/services/fpc/protocol-fpcs.ts` + `.test.ts` (address, normalized digest, `canonical-deployment.json`, `dist/target` == `target`) | adapt: read the vendored copy; the package-file checks retire with the package |
| Tie list classes to bundled classes | `packages/token-list/src/class-ids.ts` (`TOKEN_METADATA_SLOTS`, `BUNDLED_TOKEN_CLASS_IDS`), `parse.ts:190` (publish refuses an unbundled class), `parse.ts:296` (wallet skips one), `token-list-pins.test.ts`, `default-tokens.test.ts` | adapt: already a record keyed by class id; the two tests assume one entry |
| Gate public-transfer scanning on the token class | `pxe/public-events.ts:183` `getBundledTokenClassId()` (one memoized class), `resolveTokenClassStatus` `:441` | adapt: a set of bundled classes |
| Mark sends of unchecked token classes | `apps/extension/src/utils/token-class.ts` `isValidatedTokenClass` (reads `BUNDLED_TOKEN_CLASS_IDS`) | reuse as-is: follows the set |
| Match token functions by ABI shape | `wallet/services/token/functions/descriptors.ts` + `descriptors-real-artifact.test.ts` | reuse; the real-artifact test runs per vendored entry |
| Note schemas per class | `pxe/note-schemas.ts` (keys `token`, `nft`, `wonderlandToken`, `privateFpc`) | adapt: one schema row per vendored token entry, slot read from its `storageLayout` |
| Strip debug info from shipped artifacts | `apps/extension/scripts/strip-artifact-debug-info.ts`, `vite.shared.ts:69` `debugStrippedArtifacts` | adapt: list vendored paths instead of the two aliases |
| Parse-limit guard (Firefox linter, 4.5 MiB a file) | `apps/extension/scripts/parse-limit-guard.ts` | reuse as-is |
| Backup carriage of artifacts | `account-state/normalize.ts` (format 2), `account-state/service.ts:56` `loadWalletClassIds` (catalog + frozen account) | reuse; vendored classes enter through the catalog keys |
| Execution proof on a new PXE | `tests/e2e/network/frozen-account-canary.test.ts`, `passkey-execution-canary.test.ts`, `scripts/ci-cd/canary-expectations.json`, prover-ON canary job | adapt: add the existing PrivateFPC and token scenarios to the canary set |
| Licence records for bundled work | `packages/third-party-notices/src/policy.ts` (`OVERRIDES`, `VENDORED`, `DERIVED`) | adapt: a JSON file is not a `codeAsset`; a vendored copy of a package that leaves the bundle needs a `DERIVED` record |
| One-generation lockfile gate | `scripts/aztec-hold-residue-check.ts` (`SINGLE_GENERATION_ROOTS`, `HELD_ROOTS`) | adapt: a package that leaves the lockfile leaves the roots |
| A fetched artifact source | none — the HTTP artifact registry was removed (comment in `artifact-registry.ts`); searched `fetch(` + `artifact`, `tokens.nulo.sh` paths, `token-list/service.ts` | build new only if candidate B wins |

## Facts the brief stated, checked

Every fact in the lane brief held at `d43142b30`, with three refinements:

- The bundle imports aztec-standards twice, from two files of one package: the alias
  `@wonderland-token-artifact` (`artifacts/target/token_contract-Token.json`) for the catalog and
  `@aztec-foundation/aztec-standards/artifacts/src/artifacts/Token.js` for `public-events.ts:36`
  (`TokenContract`, `TokenContractArtifact`). `token-list-pins.test.ts` ties the two classes.
- `apps/playground` pins `@alejoamiras/private-fee-juice` and `@aztec-foundation/aztec-standards` too
  (`apps/playground/package.json:15-16`); the "6 pins" of the runbook are 3 + 3. The e2e fixtures load
  `@alejoamiras/private-fee-juice/artifacts/private` (`dist/target`) and deploy tokens through the
  aztec-standards `TokenContract` (`tests/e2e/fixtures/aztec.ts:33,182`).
- The live node versions (6.1.0 on both public networks) were not re-read here: no run touched a
  public network (Ask A1 in `plan.md`).

## Upstream measured on 2026-12-11

Class ids below are 6.0.0 → 6.1.0, computed from the published artifacts.

| Artifact (package) | 6.0.0 class | 6.1.0 class | Oracle 6.0.0 → 6.1.0 |
|---|---|---|---|
| ContractClassRegistry, ContractInstanceRegistry, FeeJuice (`protocol-contracts`) | `0x010f…`, `0x250b…`, `0x1fa4…` | unchanged | — |
| AuthRegistry, MultiCallEntrypoint, PublicChecks, HandshakeRegistry (`standard-contracts`) | `0x2807…`, `0x1f65…`, `0x0bcf…`, `0x2169…` | unchanged | 33.0 → 33.0 |
| Token (`noir-contracts.js`) | `0x067df4dd…` | `0x2ebf8762…` | 33.0 → 33.2 |
| SponsoredFPC (`noir-contracts.js`) | `0x23339131…` | `0x19f25ceb…` | 33.0 → 33.2 |
| FPC, NFT (`noir-contracts.js`) | `0x1edc…`, `0x16d2…` | `0x09c9…`, `0x23ad…` | 33.0 → 33.2 |
| Token (`aztec-standards@6.0.0`, the only release) | `0x2ff0939914ff64bd…ea9f` | no 6.1.0 release | 33.0 |
| PrivateFPC (`private-fee-juice@6.0.0`, the only release) | `0x2288f65803e51d4b…0c90` | no 6.1.0 release | 33.0 |
| SchnorrAccount (vendored) | `0x2f7d07db…9d15` | frozen | 33.0 |

- Every artifact's JSON bytes changed 6.0.0 → 6.1.0, at least in `aztec_version`; the noir compiler
  is the same (`1.0.0-rc.3+5a7ee9bf…`). So the four sample contracts moved because their Aztec.nr code
  moved, not because of the compiler: the owner's "any change on aztecnr will change the address" is
  **demonstrated** for contracts that import changed Aztec.nr modules, and not universal (AuthRegistry
  kept its class).
- The SponsoredFPC at salt 0 moves from `0x2d8fff82…69d3` (pinned, "deployed and funded on the
  testnet") to `0x2d6d5de4…c761` under 6.1.0.
- PXE 6.0.0 is oracle 33.0; PXE 6.1.0 is 33.2. The check
  (`@aztec-labs/pxe` `dest/contract_function_simulator/oracle/utility_execution_oracle.js:104-116`)
  throws on a different major and only records a contract minor above the PXE's. It runs when the
  contract executes, never at registration (`pxe.js:673-680`: registration validates nothing).
- `private-fee-juice`'s own `canonical-deployment.json` says to "regenerate … after any Aztec version
  bump": the package itself moves the address with the line. It peers exactly on `aztec.js`, `stdlib`
  and `protocol-contracts` 6.0.0, so it cannot be held across a bump (the runbook's one-generation rule).
- `aztec-standards@6.0.0` declares no dependency at all; its TypeScript wrappers resolve `aztec.js`
  through Bun's store fallback.
- Licences: both packages are MIT and ship a `LICENSE` file.
- Sizes, debug info stripped as the build strips it (raw / stripped / gzip): standards Token
  5.10 / 2.09 / 1.20 MB; PrivateFPC 2.48 / 0.70 / 0.41 MB; SponsoredFPC 1.04 / 0.10 / 0.05 MB;
  noir-contracts Token 7.51 / 3.98 / 2.37 MB; SchnorrAccount 1.73 MB shipped unstripped.
- unleashed carries its own PrivateFPC copy through its SDK (`packages/sdk/src/protocol/private-fpc-artifact.ts`
  re-exports the npm package) and pins its raw sha256 `bc1e27b0cfb4…` in
  `packages/sdk/src/protocol/private-fpc-canonical.json`; that digest equals the raw bytes of the
  package's `target/` file the wallet derives from.

## Runtime paths (summary)

- Every artifact read goes through `PxeService.getContractArtifact` (`pxe/service.ts:353`), which calls
  `ArtifactRegistry.resolve`; `registerContract` (`service.ts:453`) prefers the wallet's own copy of a
  class over a dApp's.
- A dApp's `aztec_registerContract` artifact is class-bound by `assertInstanceArtifactClassId`
  (`execution/registration-executor.ts:201`) and stored only in the per-profile, per-chain PXE store.
- Adding a token by address (`token/service.ts:770-815`): instance from the node, pinned class check for
  a seeded row (`PinMismatchError`), then the artifact; none found throws a plain
  `Error("contract artifact not found")`, which `useTokenImport.ts` shows as "Something went wrong. Try
  again." No screen names an unknown class today.
- The PrivateFPC and SponsoredFPC enter the PXE on the first fee-payer read (`fpc/service.ts:183`,
  `discoverProtocolFpcs`). The SponsoredFPC is offered on Testnet and the Local Network only
  (`fpc/sponsored-fpc-chains.ts`); the Local Network's sponsor is the one the sandbox of the installed
  line funds at genesis (the e2e fixtures derive it from `noir-contracts.js`, `fixtures/aztec.ts:204`).
- Execution already exercised on the network lanes: the PrivateFPC's `pay_fee` (`network/fee-methods.test.ts`,
  `network/selfpay-phase.test.ts`, both prover-agnostic) and the standards Token (`network/transfers.test.ts`,
  in the prover-ON canary set).

## Collisions and open work

- Open issues touching the area: none owns this work. #2055 (another lane, `sendTx` scope with a
  runtime-registered contract) and #1871 (fee juice links) are adjacent, not overlapping.
- Closed known limits nearby: #2003 (a full backup leaves out app contract code past ~22 large
  classes), #2004 (a restore registers at most 32 contracts per network), #355 (large artifact
  registrations pass the message bound and hang). Each bounds what a design that grows the number of
  artifacts can lean on.
- `apps/extension/store/remote-code.md` states that the token list "cannot supply bytecode"; both store
  declarations and `legal/privacy.md` § 13 rest on it.
