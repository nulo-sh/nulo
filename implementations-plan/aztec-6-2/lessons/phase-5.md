# Phase 5 — lessons (the line)

- npm had the whole 6.2.0 line a week before upstream had a GitHub release for the tag. Only
  `presto-server`'s `bb` download reads that release. The hash-pinned installer put 6.2.0 into a private
  `AZTEC_HOME` and its sandbox booted without it.
- `bun patch` re-created the pxe patch six lines lower; each of the three patched files differs from its
  `npm pack` tarball by the patch only. A fresh `node_modules` was needed to see it: the old store entries
  (`pxe@6.0.0`, `presto-core@1.2.1`) stay beside the new ones after an in-place install.
- presto 6.2.0 depends on `presto-core` 1.3.0 while the extension pinned 1.2.1, which put two copies in the
  lockfile. The skill now names that pin.
- The CLI lockfile fell from 1,095 to 815 packages. 6.0.0's `@aztec-labs/epoch-cache` listed `jest` and
  `jest-mock-extended` as runtime dependencies; 6.2.0's does not. `test-exclude` left with them, so the
  `minimatch` override locks the same tree with or without it, and it is gone.
- `bun audit` names one advisory `dev` has too: koa 1253813, no fixed release.
- `ensureContractSynced` has the callers it had at 6.0.0, `simulateAndProveTx` included, which nothing calls.

# Phase 6 — lessons (the e2e sponsor)

- `PREFUND_ADDRESSES` in the node's environment funds the frozen sponsor at genesis: the sponsored specs pass
  prover-ON on 6.2.0, so the 6.0.0 bytes prove and pay there (I3).
- Local proving here was in-browser (bb.js 6.2.0's WASM), because native proving needs the missing release.
