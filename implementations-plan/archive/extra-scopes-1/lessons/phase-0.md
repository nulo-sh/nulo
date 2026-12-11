# extra-scopes-1, phase 0: reproduction and plan

- The keyed `registerContract` path derives keys (bb), so the reproduction is a `.real.test.ts` in the node environment, not a composition test (COMPOSITION-TESTS D6).
- A control that refuses an address the grant does not list proves nothing about a rule that also reads the grant: list every refused address in the grant (Codex r1).

## Consults

- Codex r1 (gpt-6.1-sol, high, read-only) over the plan, OWNER-ASKS and the red test: approve with changes; recommends B over the lead's A. Every finding verified in the tree and accepted (plan § Audit verdicts).
- Gemini r1: `GEMINI: unavailable (limit in=431531 out=62151 cached=4192159 conf=changed)`. Out of this loop; not resumed. `conf=changed` attributed: the shared `.git/config` changed at 14:19:20 UTC when another lane's worktree was created with its branch tracking `origin/dev` (its `HEAD` ctime is 14:19:20). The call's own commands were read-only searches (`rg`, `grep`, `find`, `ls`), and the worktree's `git status` was clean.
- Codex r2 (resume, verification): approve with changes. Two gaps in B, both accepted and applied without a further round (the lane's budget is one resume): a non-session entry must be listed by every call's pattern, since the PXE gets one scope set per send; an outer `scope: '*'` must never cover a requested `additionalScopes`.
