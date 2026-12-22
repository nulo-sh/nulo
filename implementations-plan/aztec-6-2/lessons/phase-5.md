# Phase 5 — lessons (the line)

- `presto-server` downloads `bb` from `AztecProtocol/barretenberg`, whose `v6.2.0` was out on 2026-12-10, and
  not from `aztec-packages`, which has the tag and no release. This run took the second for the source and
  predicted two red canary jobs; CI proved it wrong with 14 native proofs of 14 on each browser. Read the
  downloader's constant before calling a release missing. Nothing in A1 needs the `aztec-packages` release.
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
- Local proving here was in-browser (bb.js 6.2.0's WASM); CI's canary jobs prove natively through Presto. Both
  paths are green on both browsers.
- `fee-sponsor-funding`'s "Nulo verified" case cannot derive Nulo's sponsor from the line's package any
  more; the playground takes the address instead (D13).
- Freezing the sponsor froze the class the wallet bundles too. A dApp that registers a line's SponsoredFPC
  without its artifact is refused, as for any custom contract. The spec's salt-1 sponsor did that and went red
  on both browsers; it now derives from the frozen class. The same fact closes the by-hand way around O1.

# Phase 7 — lessons (the cross-line update)

- v1.4.0, on Aztec 6.0.0, populates a 6.2.0 sandbox through its own UI, and the candidate opens its stores.
- `waitForFreshBalanceRow` refreshes through Home's tokens menu. Called on the token page it dies on the menu
  before it reads a balance (Gemini, review round 1), so the update reads it on Home.
- The new check was shown red with a throwaway candidate that opens the store with a wrong key: the row still
  held the right balances (public 9, private 25) beside `syncFailure` "file is not a database". The rendered
  values alone would have passed. A first try went red earlier, in v1.4.0's own population, on a 5-second
  toast missed at load average ~190 on 188 cores; the rerun reached the check.
- The check does not tell a store that opened from one that was emptied and synced again;
  `chain-coordinates.test.ts` and `opfs-store.test.ts` pin the directory and the refusal to wipe.
- The replay first went red on both browsers before it updated anything: v1.4.0 read 0 of its 1 dApp session.
  The recording was committed 2026-12-15T17:23Z and its session lives 7 days, so it had lapsed about two hours
  earlier. A fresh recording, made by the live scenario against the 6.2.0 sandbox, replays 4 of 4 on Chrome and
  Firefox. It is not committed: it would lapse again before this merges, and the e2e README asks for one
  from the release's own line.
