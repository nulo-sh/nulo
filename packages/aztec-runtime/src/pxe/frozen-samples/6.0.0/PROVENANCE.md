# frozen-samples/6.0.0 — provenance

Raw compilation artifacts copied from `@aztec-labs/noir-contracts.js@6.0.0` for contracts whose
deployed instance the wallet uses. An instance's address commits to its class id, and the class id
to the bytecode, which `noir-contracts.js` recompiles on every release; a copy here keeps the wallet
on the bytes the instance was deployed from. Loaded by `../../frozen-samples.ts`.

## sponsored_fpc_contract-SponsoredFPC.json

- **Source package**: `@aztec-labs/noir-contracts.js@6.0.0` (npm), file
  `artifacts/sponsored_fpc_contract-SponsoredFPC.json`.
- **Lockfile tarball integrity** (`bun.lock` entry at copy time):
  `sha512-GpwQs3Cv7BgSXNc2RMmJqvJeHKjG6HeVhiSfelrWVAhERDE5pEMsEPb+LMmq/oMaNg9pPxxJUl/kr9VYYxqiTw==`.
  The file inside the registry tarball with that integrity equals the installed file byte for byte.
- **Trust basis**: no provenance attestation; trusted on the lockfile integrity above and its
  publisher, `charlielye`, with maintainers `charlielye` and `nchamo`.
- **Extraction**: byte-for-byte copy of the installed package's file:
  `cp packages/aztec-runtime/node_modules/@aztec-labs/noir-contracts.js/artifacts/sponsored_fpc_contract-SponsoredFPC.json packages/aztec-runtime/src/pxe/frozen-samples/6.0.0/`
- **sha256**: `a7b23361aab52628615efdf519ddf9a38a8090aac274a05738e0dbaa83bf5536` (1,038,629 bytes).
- **Contract class id of the loaded artifact**:
  `0x233391319da4f9877f724afd66d93a2d0dbb4a288f41e99093dbb30f41ee3335`.
- **Instance**: salt 0, deployer 0, no initializer arguments:
  `0x2d8fff82a3b0c15d0a89169e7d8d043e079ab94d52031f1de1e4972ebad169d3`, the SponsoredFPC deployed on
  Testnet and the wallet's default fee sponsor.
- **Compiled with**: `aztec_version` 6.0.0, noir `1.0.0-rc.3+5a7ee9bf…`; its private functions call
  the PXE's oracle interface at major 33.
- **Licence**: Apache-2.0, as the package and the `aztec-packages` repository at `v6.0.0`.
- **`file_map`** holds the absolute source paths of the upstream build; the local-paths guard
  allowlists this directory's JSON for that reason.

These files are **not** bumped with the `@aztec-labs/*` line: a newer `noir-contracts.js` derives a
different class id and so a different address, with no instance deployed there. Pinned by
`../../frozen-samples.test.ts` (file digest, loaded class id, and the oracle major the installed PXE
accepts) and by `apps/extension/src/wallet/services/fpc/protocol-fpcs.test.ts` (the derived address).
Excluded from Biome so the bytes stay digest-exact.
