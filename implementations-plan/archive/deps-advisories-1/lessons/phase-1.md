# deps-advisories-1 — phase 1: the moves, the override, the acknowledgement

## Attempts

- **`bun update axios` and `bun update es-toolkit`, each `--lockfile-only --ignore-scripts`**, then the override line and `bun install --lockfile-only --ignore-scripts`, rehearsed in a scratch copy of the manifests. The worktree's `bun.lock` is byte-identical to the rehearsal's.
- **The builds as proof that crxjs still works**: not enough alone. They load node-html-parser and never call it, so the dev server was driven in middleware mode on both trees.
- **The first dev-server probe** reused one plugin object across servers. crxjs wraps each plugin's `transformIndexHtml` in place, so the second server's pages missed the parser (4 of 8). A fresh plugin object per server reached it on all 8.
- **The first commitlint comparison** compared two empty files, because both runs had failed to resolve a package, and `cmp` called them equal. It now refuses an empty output.

## Gotchas worth keeping

- Before forcing a major past a dependent's range, list the names the dependent reads from it and check each against the new version's exports. A changelog's "removed deprecated functions" hid the one name css-select needs.
- A byte-identical build says nothing about a package only the dev server runs.

Not promoted: `lessons.md` holds 8,148 of its 8,192 bytes and nothing in it is superseded.

## Consults

- **Codex r1** (`gpt-6.1-sol`, high, read-only, fresh session): `approve with fixes`, two low.
- `GEMINI: answered (neon high rev=1141cfe in=197284 out=30474 cached=3684066 tools=93 5m49s)` — `approve with fixes`, one medium and two low.
- **Codex r2** (resumed, verify): `approve`.
- `GEMINI: answered (neon high rev=196cd75 in=17139 out=1095 cached=367643 tools=3 0m15s)` — r2 (resumed, verify): `approve`.
