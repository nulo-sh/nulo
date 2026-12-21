# Phase 1 — lessons

- This host had no Aztec 6.0.0 toolchain (`~/.aztec/versions` held only 6.0.0-rc.3), so the first
  network e2e run stopped at `requirePinnedToolchainOrWarn`. `aztec-up install` repoints the shared
  `~/.aztec/current`, which other sessions fall back to; instead the repo's pinned CI installer
  (`.github/actions/setup-aztec/install.sh`, every download hash-checked) installed 6.0.0 into a private
  `AZTEC_HOME` under the session's cache, and `global-setup.ts` honours `AZTEC_HOME`. 41 s.
- `test:release` is red on this host only because `zip` is not installed (7 zip tests);
  `publish-packages.test.ts`'s two registry-wait tests time out at load average ~157. Neither reads a
  file this arc changes; CI's `quality-status` is the gate of record for both.

# Phase 2 — lessons

- Node 26.15.0's linux-x64 archive hash equals nodejs.org's `SHASUMS256.txt` (re-fetched 2026-12-21).
  With that archive first on `PATH`, the pinned installer put 6.0.0 into a second private home in
  56 s (`bcrypto`'s node-gyp rebuild included), and `tx-sendTx-sponsoredFpc.test.ts` passed
  prover-ON against that sandbox in 167 s: 26.15.0 serves today's line before CI shows it.
- The docker-equals-setup-aztec Node check was shown red once on a one-patch mismatch.
