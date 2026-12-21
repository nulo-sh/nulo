# aztec-6-2 recon

Read at `dev` 7cb3adeb3 (2026-12-21). The lane's earlier read-only recon (2026-12-15, the orchestrator's
report, not committed) found the pin surface and the upstream changes; this file keeps what the plan rests
on and what was checked again today. 6.2.0 was read from npm tarballs and GitHub, never installed.

## Reuse map

| Capability needed | Existing code | Verdict |
|---|---|---|
| A vendored raw artifact with pins | `packages/aztec-runtime/src/account/frozen-artifact.ts` (loader), `artifact-freeze.test.ts` (raw sha256, class id, oracle major via `pxe/oracle-major.testing.ts`), `account/artifacts/PROVENANCE.md`, Biome exclude `biome.json:19`, `scripts/check-no-local-paths.sh:15` | adapt: same shape for the SponsoredFPC |
| Where frozen noir-contracts copies live | `implementations-plan/artifact-lines-1/plan.md` Arc 6 (D29): `packages/aztec-runtime/src/pxe/frozen-samples/6.0.0/`, a chunk rule, a `DERIVED` notices record, the local-paths allowlist, `SOURCE-BUILD.md`, the registration-size test. Designed, not built (waits on its O15) | reuse the design; build its shared parts once, here, for one file |
| The catalog and the wallet's sponsor | `pxe/artifact-catalog.ts:12,43` (`sponsoredFpc` key), `pxe/known-artifacts.ts:33-37` (salt-0 instance), `apps/extension/src/wallet/services/fpc/protocol-fpcs.ts:3,19-22`, `sponsored-fpc-address.ts:4` | adapt: read the vendored copy |
| Its address pin | `apps/extension/src/wallet/services/fpc/protocol-fpcs.test.ts:25-29,66-84` (address `0x2d8fff…69d3`, salt 0, deployer 0) | reuse as-is: it proves the copy derives the same address |
| Artifact chunks | `apps/extension/scripts/vendor-chunks.ts:6,31-35` names a chunk only for JSON under `node_modules/` of a heavy scope; a workspace JSON joins its importer's chunk | adapt: extend the artifact rule to `frozen-samples/` |
| Registration-size check | `apps/extension/src/wallet/services/wallet-sdk/content-script-validator.test.ts:292-306` reads installed package directories only | adapt: add `frozen-samples/` |
| Licence attribution of a copied file | `packages/third-party-notices/src/policy.ts:323` `DERIVED`; `expected-minimum.txt`; a workspace file is first-party to the module walk (README § Known limits). `SchnorrAccount.json` has no record | build one `DERIVED` record (Arc 6's design) |
| CI Node | `.github/actions/setup-aztec/action.yml:28-32` (`node-version: 24`), `install.sh:62-73` refuses Node below the manifest's `node:`; `docker-ci-like.sh:54-55` + `docker-ci-like.pins.sha256:9` (`v24.16.0`), checked by `docker-ci-like-pins.test.ts:77-86` (exactly one node pin, no fixed version) | adapt |
| Installer pins | `.github/actions/setup-aztec/installer-pins.sha256`; `scripts/ci-cd/setup-aztec-pins.test.ts:117-133` wants the extension pin's installer and manifest and exactly one noir and one Foundry tarball | adapt at the version move only |
| Notices for the line | `policy.ts:81-84` (tags, `NOIR_COMMIT`, `SQLITE3MC_TAG`), seven `reviewedVersion: "6.0.0"` overrides, one `VENDORED` trigger, `texts/` | adapt at the version move only |
| Event seam schema | `packages/aztec-runtime/src/pxe/schemas.ts:28-34`, parsed at `pxe/client.ts:467`; fixture in `apps/extension/src/wallet/services/execution/view-executor.test.ts` | adapt at the version move only |

Absences, with their search: no check that every JSON under `src` is claimed (searched `readdirSync`,
`git ls-files`, `globSync` under `scripts/` and `packages/*/src`); no log call passes a `NoteDao` or a packed
event (`rg 'randomness'` under `apps/extension/src/wallet/logger`, and every `log*` call in `note/service.ts`).

## SponsoredFPC consumers

Wallet's sponsor (W): the catalog, `known-artifacts.ts`, `protocol-fpcs.ts`, `SPONSORED_FPC_ADDRESS`
(`contract-level.ts`, `fee-choice.ts`, `known-contracts.ts`), `sponsored-fpc-chains.ts` (Testnet and sandbox).
Pinned literal also in `apps/extension/tests/e2e/helpers/protocol-fpc-pins.ts:4,8`.

Line-following (S, from `@aztec-labs/noir-contracts.js`): `tests/e2e/fixtures/aztec.ts:32,215-229`
(`getSponsoredFpcAddress`, `createSponsoredFeeOptions`, written to `.test-config.json` as `sponsoredFpcAddress`
by `global-setup.ts:724`), read by `network/tx-sendTx-sponsoredFpc.test.ts:74` (looks up the wallet's row by
that address: W and S mixed) and `tx-sendTx-feePayer.test.ts:44`; `fee-sponsor-funding.test.ts:178` (a salt-1
sponsor nobody funds); `apps/playground/src/sections/transactions.ts:143-146,249-252` (a dApp's own sponsor).
`known-artifacts-order.test.ts:57,75` checks object identity with the package export.

At 6.2.0 the S sites derive another address, and the sandbox funds only that one at genesis. So the wallet's
frozen sponsor needs funding on a 6.2.0 sandbox, and the S sites that mean the wallet's sponsor move to the
copy. Both need a 6.2.0 sandbox to prove: A1.

## Facts checked today

- The SponsoredFPC file in `@aztec-labs/noir-contracts.js@6.0.0` (`artifacts/sponsored_fpc_contract-SponsoredFPC.json`,
  1,038,629 B, sha256 `a7b23361aab52628615efdf519ddf9a38a8090aac274a05738e0dbaa83bf5536`) loads to class `0x233391319da4f9877f724afd66d93a2d0dbb4a288f41e99093dbb30f41ee3335`
  and, at salt 0, to `0x2d8fff82…69d3`, the address `protocol-fpcs.test.ts` pins. Its `file_map` carries
  absolute build paths from upstream CI, as the account artifact's does. Lockfile integrity
  `sha512-GpwQs3Cv7BgSXNc2RMmJqvJeHKjG6HeVhiSfelrWVAhERDE5pEMsEPb+LMmq/oMaNg9pPxxJUl/kr9VYYxqiTw==`.
- `PackedPrivateEvent` at 6.2.0 (`@aztec-labs/pxe` `dest/pxe.d.ts:18-23`) adds `randomness: Fr`. The 6.0.0
  PXE returns no such field (`dest/storage/private_event_store/private_event_store.js:113-123`), so a required
  field fails every 6.0.0 read. aztec.js 6.2.0's `PrivateEventSchema` metadata is still `inTxSchema()`, so the
  dApp-facing result (`app-facing-results.ts:56`) needs no change.
- The 6.2.0 installer differs from the pinned 6.0.0 one only in `VERSION=` (the 6.0.0 files' sha256 equal the
  repository pins, the control). 6.2.0: `install` `e069a9fde73aa14ed67b71df8e950d2d7c9882c5d4f8a4c24d970c4816910f04`, `versions`
  `2b02c13daf5e3f72e04b92393abee08d18eae190cd6816b00343ea38f9cb8212`, which names noir 1.0.0, foundry
  1.8.5, node 26.12.0. The noir 1.0.0 tarball's release digest is
  `a62f5b44a6db8ca8f0c20f841aa788ea56776e5aaf2ebd672c02dcf397901264`.
- Node: 26.15.0 (2026-12-07, a security release) is the newest 26.x at least 7 days old; 26.15.1 is from
  2026-12-17. `node-v26.15.0-linux-x64.tar.xz` sha256
  `8cca2e7a67e8e7d21ba7929638b18c5ad1c77a3229c1105b687dd1522b7c3fc6`, equal to `SHASUMS256.txt` and to the
  downloaded file. `actions/setup-node` with `node-version: 26` takes a runner's cached 26.x first, which may be
  below 26.12.0.
- Licences at the v6.2.0 tags: aztec-node `LICENSE`, aztec-packages `LICENSE` and `barretenberg/LICENSE` are
  byte-equal to v6.0.0's. The noir submodule moves `5a7ee9bf5ed8973076df7bb0d2b723024db09ae7` → `275d3ab1a5c916c6ea73e8d6b943f685f574500c`;
  its `LICENSE-APACHE` is equal, its `LICENSE-MIT` changes the copyright line to "2021-2026 Aztec Foundation".
- sqlite3mc in `@aztec-labs/sqlite3mc-wasm@6.2.0`: 2.6.1 over SQLite 3.54.0, Emscripten SDK 6.0.3. The release
  zip `sqlite3mc-2.6.1-sqlite-3.54.0-wasm.zip` has sha256
  `aba121490fd6123bcbef8404ee26df9b26c0301063781e2aa31f05aed6f48384` (the package README's pin), and its
  `sqlite3.wasm` and `sqlite3-opfs-async-proxy.js` are byte-equal to the package's. The zip is the
  baseline build, not `-wasm-simd128`; its `sqlite3.wasm` declares no v128 type, global or local in any of
  its 3,034 functions (a section parse, 2026-12-21), and the accelerated ChaCha20 path needs
  `__wasm_simd128__`.
- New in the sqlite3mc amalgamation since 2.3.5: `src/sqlite3mc.c:218` includes `chacha20/libchacha20.c`
  unconditionally, which compiles libsodium's ChaCha20 reference stream and Poly1305 donna code (ISC, Frank
  Denis, `src/chacha20/src/LICENSE`). On the WASM target the scalar paths stay sqlite3mc's own
  (`chacha20poly1305.c:336-345,420`), but the code is compiled in, which is the standard the existing note
  applies to sha2, libaegis and Argon2.
- None of the three canaries pays through the sponsor (`rg -i sponsor` over the three files: no hit), so
  only a sponsored spec run prover-ON proves the copy's fee path.
- `packages/aztec-runtime/src/pxe/opfs-store.test.ts` pins the schema stamp against a fake store; no unit
  test opens a real encrypted OPFS store. After the update, `update-in-place.test.ts:393-411` reads the
  release's private balance through the candidate.
- Oracle majors: the copy's `version.nr` says 33; `@aztec-labs/pxe` `dest/oracle_version.js` says major 33,
  minor 0 at 6.0.0 and major 33, minor 2 at 6.2.0.
- The copy equals the file in the `@aztec-labs/noir-contracts.js@6.0.0` tarball whose sha512 is the one
  `bun.lock` records (fetched with `npm pack`, 2026-12-21); publisher `charlielye`, maintainers `charlielye`
  and `nchamo`.
- Sandbox genesis: `@aztec-labs/aztec` `dest/local-network/local-network.js:139-147` (6.0.0 and 6.2.0) funds
  the test accounts, the sponsor its own package derives and every `PREFUND_ADDRESSES` entry
  (`@aztec-labs/node-lib@6.2.0` `dest/config/index.js:13-18`, "local network only"). A stock 6.2.0 sandbox
  therefore funds 6.2.0's sponsor, not `0x2d8fff…69d3`.
- `engines.node` of `@aztec-labs/{aztec.js,pxe,stdlib}@6.2.0` is `>=24`. noir 1.0.0 was released 2026-10-29.
- Open collisions: PR #2088 adds a line to `packages/aztec-runtime/package.json` `exports` and a test at the
  end of `held-artifacts.test.ts`; none of #2089, #2092, #2094, #2095 touches a file this plan edits in A0.
- Closed known limits searched (`sponsored`, `aztec bump`, `artifact`): none applies; #997 (Node 24 refuses the
  `@aztec` JSON imports in the network forks) is the one to re-read under Node 26.
