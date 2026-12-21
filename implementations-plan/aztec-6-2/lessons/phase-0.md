# Phase 0 — planning (2026-12-21)

## Consults

- Recon sweep: one Explore agent (Sonnet), reuse map in `recon.md`.
- Audit round 1, one prompt file to all three legs (plan, recon, outline B, the four asks).
  - Codex (gpt-6.1-sol, high, read-only): `conditional approve`. Conditions: make Q4's cross-line live run
    executable; list A0s's expected pin-test failures; resolve `fee-sponsor-funding.test.ts`'s sponsor;
    keep the skill's bump-class gate.
  - Gemini: `GEMINI: answered (neon high rev=7cb3ade-dirty in=288907 out=45774 cached=4177449 tools=102 6m37s conf=changed)`.
    `conditional approve`. H1–H4, M1–M3, L1–L2 (dispositions in plan.md § Audit verdicts).
  - `conf=changed` accounted for before anything else: the only change since the prompt file was written
    was the shared clone's `.git/config` at 14:07:27Z; its last sections are new `[branch]` tracking
    entries for two worktrees another session created at 14:07–14:09Z. Gemini's log holds only read
    commands (`git grep`, `git ls-files`, `rg`, `ls`, read-only `node -e`). `core.hooksPath` is still
    `.githooks`; `info/exclude` unchanged since 2026-11-24; `git status` shows only this plan's new
    directory. Attributed to the other session; nothing reverted, nothing kept from Gemini.

- Final fresh pass, Codex (new session, gpt-6.1-sol high): `conditional approve`, one medium (Q4 reads the
  cached balance row). Resumed once on the fix: two more conditions, written into A1.8.
- Final fresh pass, Gemini: `GEMINI: unavailable (limit in=598005 out=44463 cached=4018670 conf=changed)`.
  A cap: no further Gemini call in this run. `conf=changed` accounted for: the shared clone's `.git/config`
  was rewritten at 14:21:41Z with the same branch sections as before, while other leads were moving refs
  (dev fetched 14:21:25Z, artifact-lines-1 branches 14:25–14:26Z); Gemini's log holds only `git grep`,
  `git ls-files`, `git status`, `rg`, `ls`, `grep` and `sha256sum`. `core.hooksPath` still `.githooks`,
  `info/exclude` unchanged. Gemini answered 1 of 2 calls.

## Attempts and findings

- The SponsoredFPC copy's class id and address were computed with a scratch script that imports the
  worktree's installed `@aztec-labs/stdlib` by path (`bun --no-install`), so nothing was installed.
- `npm pack` of the 6.2.0 tarballs (aztec.js, pxe, stdlib, sqlite3mc-wasm) went to a scratch directory,
  never the worktree.
- zsh does not split `$var` into words: `set -- $spec` inside a zsh loop failed silently; run such loops
  under `bash -c`.
