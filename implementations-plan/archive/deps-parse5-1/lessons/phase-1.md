# deps-parse5-1 — phase 1: the lockfile move

## Attempts

- **`bun update parse5 --lockfile-only --ignore-scripts`**, rehearsed in a scratch copy of the manifests: two lines change, no manifest does. The worktree's `bun.lock` is byte-identical to the rehearsal's.
- **`test:all` run 2, split** (the extension in four shards of 40 workers beside the other workspaces): red on one 5 s timeout. Splitting bought no reliability on a host already past its core count.
- **`test:all` run 3, unsplit** (load 317 to 339): red on two other 5 s timeouts of the same kind.
- **Diagnosis**: the base commit exported to a scratch directory with its own frozen install; each red file run alone, pinned with `taskset` to one core shared with three busy loops. All three time out there with parse5 8.0.1.
- **`test:all` run 4** with `VITEST_MAX_WORKERS=64`: green, in about the time the default took (268 s against 260 s).

## Gotchas worth keeping

- On a shared host past its core count, vitest's default of about one worker per core starves the whole-tree scan tests past 5 s. `VITEST_MAX_WORKERS=64` cost no wall-clock there. Not promoted: `lessons.md` holds 8,148 of its 8,192 bytes and nothing in it is superseded.
- One core shared with busy loops reproduces a load timeout in under 30 s, at any commit, without loading the host.

## Consults

- **Codex r1** (`gpt-6.1-sol`, high, read-only, fresh session): `approve with fixes`, one nit (F2, wallet-crypto).
- `GEMINI: answered (neon high rev=3b05666 in=141117 out=19788 cached=1693232 tools=37 3m16s)` — `approve with fixes`, three should-fix and one nit, all on the plan's text.
- **Codex r2** (resumed, verify): `approve`.
- `GEMINI: answered (neon high rev=3b05666 in=30194 out=3250 cached=411406 tools=5 0m43s)` — r2 (resumed, verify): `approve`, two optional nits.
