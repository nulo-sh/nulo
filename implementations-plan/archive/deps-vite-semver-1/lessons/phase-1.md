# deps-vite-semver-1 — phase 1: the lockfile move and the same-engine bar

## Attempts

- **`bun update vite --lockfile-only`** (rehearsal, scratch copy of every manifest, `bun.lock`, `bunfig.toml` and `patches/`): resolves vite 8.4.3 and 23 more packages. Rejected (D4). `--dry-run` on `bun update` still wrote `bun.lock` (Bun 1.4.2), so the rehearsal ran on a throwaway copy.
- **Pin then restore** (rehearsal, then the worktree): root `overrides.vite` `"8.2.6"`, `bun install --lockfile-only --ignore-scripts`, back to `"^8.2.4"`, the same install. The worktree's `bun.lock` was byte-identical to the rehearsal's. `bun update semver --lockfile-only --ignore-scripts` moved one line.
- **Inventory, first pair** (no seed variables): the compare failed on exactly two ids, the skipped long-mode titles of `fee-race.composition.test.ts` and `profile-chaos.composition.test.ts`, which embed a `Math.random()` draw when `NULO_FEE_RACE_SEED` / `NULO_PROFILE_CHAOS_SEED` are unset. A normalised compare passed; Codex r1 held that the bar asks for identical ids, so both sides were recollected.
- **Inventory, second pair** (both seeds `1`, `_RUNS` unset): unnormalised PASS over 23,307 tests. The base side ran in this worktree detached at `7cb3adeb3` after removing every `node_modules` and a frozen install; the worktree then returned to `74680fbab` with another fresh install.

## Gotchas worth keeping

- Any inventory compare across two commits needs both seed variables fixed. Not promoted to `lessons.md` (8,148 of 8,192 bytes, nothing there superseded by it).
- `bun pm diff` flags rolldown's renamed hashed chunks as "now imports" and "+N process.env": compare the removed lines before reading a flag as new code. Here the env names were the same set on both sides, and the one new import was `node:crypto`.

## Consults

- **Codex r1** (`gpt-6.1-sol`, high, read-only, fresh session): `approve with fixes`. Should-fix: the seed normalisation is weaker than the bar's identical-inventory rule (accepted, recollected). Nit: F7 overstated unchanged chunk assignment (accepted, narrowed).
- `GEMINI: answered (neon high rev=74680fb in=237228 out=32018 cached=2486320 tools=74 4m59s)` — `approve with fixes`. Should-fix: the security text overclaimed that the flaw is reachable only off loopback (accepted: the plan states the advisory's scope and that loopback reachability is not established); record provenance for the moved packages and say the wasm transitives were not diffed (accepted: F1, F4). Nits: the dispatch's report-mode audit and job list; A1's keep-the-lockfile caveat; repetition (accepted).
- **Codex r2** (resumed, verify): `findings`: every r1 fix resolved; new: unverified provenance cannot authenticate the workflow it names (accepted, wording in F1 and Security).
- `GEMINI: answered (neon high rev=74680fb in=15303 out=2145 cached=721585 tools=2 0m32s)` — r2 (resumed, verify): `approve`, no remaining or new material issue.
- Same-family read: one Opus subagent read the four `bun pm diff` outputs (supply chain, where the fix lands, build and module-runner behaviour). Its findings are F7; its one speculative prediction, a new rolldown chunk-group warning, did not appear in the builds.
