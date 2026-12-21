# Phase 0: planning log

## Consults

- Codex audit 1 (planning, gpt-6.1-sol, high, read-only): `reject` (blocking: O5-A keeps an instruction to
  retry a payment that may have gone through). Session `01a29a9e-099f-79e1-8e04-c64f512f67a2`.
- Gemini audit 1 (planning): `GEMINI: answered (neon high rev=c5fdf9e-dirty in=346635 out=53018 cached=4009645 tools=82 6m38s conf=changed)`.
  Verdict `conditional approve` (type the setter's way through the service; write the error classes'
  constructor; check that `detach` clears the window's timer; the README's locked-wallet lines and three
  test wordings).
  - `-dirty`: the plan files were untracked when the call started.
  - `conf=changed`, accounted for: the shared clone's `config` changed at 22:05:52 UTC, in the same second
    as `packed-refs` and the `worktrees/` dir, 21 seconds after `dev` moved: another lane's merge and
    worktree teardown, which deletes the branch's section. Its keys outside `branch.*` are the seven a
    clone here holds, `core.hooksPath` is the tracked `.githooks`, and `info/exclude` is unchanged.
- Opus lens (Plan agent, opus): `conditional approve` (O3-B, the clean refusal and O5 corrected before the
  owner answers; the lost-answer test moved to the browser-free sandbox file or justified; wording).
- Dispositions: plan.md § Audit verdicts. The one disputed point, where the lost-answer test lives, stays in
  the browser file: the sandbox case Opus proposed passes without this change, and Codex judged the browser
  step justified.

- Codex final pass on revision 2 (fresh, gpt-6.1-sol, high, read-only): `reject` (blocking: one node's
  `dropped` past the expiry read as proof). Session `01a29aa8-62f9-7002-872f-e524051259d1`.
- Gemini final pass on revision 2 (fresh): `GEMINI: answered (neon high rev=c5fdf9e-dirty in=358800 out=50058 cached=4027993 tools=101 7m3s)`.
  Verdict `conditional approve` (what History does with a refusal; the setter's signatures and place; the
  classes' `details`; three test wordings).
- Both resumed on revision 3: Codex `conditional approve` (day bounds; `NOTHING_SENT` offered in O6-B);
  Gemini `GEMINI: answered (neon high rev=c5fdf9e-dirty in=41112 out=6849 cached=740725 tools=3 0m55s)`, `approve`.
- Both resumed on the last edits: Codex `approve`; Gemini
  `GEMINI: answered (neon high rev=c5fdf9e-dirty in=10864 out=2193 cached=802483 tools=2 0m25s)`, `approve`.
  Codex's one nit (which transactions have no expiry) is applied to O3-B.
- No `tree=` or `conf=` mark on these three calls; `config` and `info/exclude` compared equal around each.

## Learned

- It took two review rounds to get the look-up advice right. The first version trusted time,
  the second trusted one node's `dropped`. The wallet's own rule (`transaction/inclusion.ts:47-60`: finalized
  chain time and an absent nullifier) was in the code all along; advice to an app cannot promise more.
