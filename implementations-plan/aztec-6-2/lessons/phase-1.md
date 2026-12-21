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

# Phases 3 and 4 — lessons

- Phase 3: lint and `check:plans` green.
- Phase 4, on `aztec-6-2-staged`: lint and the notices package's tests green. Seen red as expected:
  `setup-aztec-pins.test.ts` (2 of 22: the installer and its manifest), `build:chrome` (the notices
  policy refuses every override "reviewed at 6.2.0"), and the extension typecheck (TS2353 on the
  fixture's `randomness`), the one red revision 2 did not list.
- Re-checked for the notices at the 6.2.0 tarballs and tags: the four `@aztec-foundation` packages keep
  their licence fields and ship no licence file; l1-artifacts carries `@aztec/l1-contracts` 0.1.0
  (Apache-2.0) with `network-defaults.json` byte-equal to the v6.2.0 tag; the sqlite3mc MIT text, the
  sha2 and Argon2 headers, the AEGIS file set, and the Emscripten and musl texts are unchanged at
  v2.6.1 / Emscripten 6.0.3. Of the four includes new in 2.6.1, `hwcheck.c` and `sqlite3mc_vle.c` are
  sqlite3mc's MIT, `csprng_entropy.c` is sqleet's public-domain code, and `chacha20/` is libsodium (ISC).

# Review loop

- Codex only: Gemini stopped at its cap during the plan's final pass, and the brief allows no call
  after a cap. Three rounds, the last two resumed in one session: `approve` throughout; round 2's three
  comment findings were applied in one commit and verified by round 3. A prompt without the standard's
  two verbatim rules is not a round of that standard; resume with them instead of counting it.
