# Phase 3: e2e and review

- `keyed-scope.test.ts`, prover on: Chrome 51.8 s, Firefox 105.6 s (test time, retry 0). The first Chrome run failed on the spec's own read of the window line (`ElementHandle.evaluate` on a granted row returned nothing); `$eval` on the ungranted row fixed it.
- The Firefox twin needs the pinned Firefox under the Puppeteer cache: `bun scripts/e2e/install-firefox.ts` from `apps/extension` (a fresh host has none; the run fails at launch in under a second).

## Build review

- Codex (gpt-6.1-sol, high, read-only) over the completed diff: request changes. P1, accepted: dApp registration rows keep the sealed roots' dual read, so an offline storage writer (SECURITY.md T3) could plant a plaintext row whose keyed list the bridge would take as proof of a key; the list is now read only from a sealed row and a plaintext one is never sealed (D10). P3, declined: an outer `'*'` covering `additionalScopes: []` (D9). Four comments fixed.
- `GEMINI: answered (neon high rev=0d9fbd3 in=233519 out=66403 cached=3447826 tools=33 8m43s)`: approve with changes. F1, accepted: row keys survive a lock, so only a profile deletion mid-build made the scope's account-row read answer absent and skip the fence check `resolveAccount` ran before; the fence is now checked after the read. F2, accepted: the registrar classifies every scope and refuses an unheld one before registering any account. F3, declined: a non-string call name never passes the wire schema.
- Each new regression test failed with its fix reverted and passes with it.
- Codex resume (verification): approve, no material problem.
- `GEMINI: answered (neon high rev=dfbe139 in=49656 out=11014 cached=1242610 tools=6 1m36s tree=changed)`: approve. `tree=changed` accounted: the lead wrote `lessons/phase-{1,2,3}.md` at 16:04:59 UTC, inside the call's window; the call ran two `git grep`s and file reads; `.git/config` last changed at 15:57:59, before the call, and `.githooks` at 14:02.
