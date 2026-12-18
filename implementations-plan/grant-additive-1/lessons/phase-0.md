# Phase 0: planning log

## Consults

- Codex audit 1 (planning, gpt-6.1-sol, high, read-only): `reject` (blocking: concurrent windows create unshown
  combined sends; accounts coverage ignores the dApp-sent signer list; J3/J4 overpromised). Session
  `01a289d7-5dbf-76b2-965e-cdb03f989424`.
- Gemini audit 1 (planning): `GEMINI: answered (neon high rev=7f5d8a9-dirty in=182250 out=45535 cached=1617509 tools=36 6m36s conf=changed)`.
  Verdict `reject` (blocking: consent escalation across concurrent windows; S6 behind a collapsed
  disclosure; J1 false across types; J3/J4 normalisation gaps).
  - `-dirty`: the plan files were untracked when the call started.
  - `conf=changed`, accounted for: the shared clone's `config` changed at 15:49:48 UTC, during the call.
    Its last section is the tracking entry of branch `worktree-al-loading-1`, whose worktree the
    orchestrator created at 15:49:45 (the branch's first reflog entry and its `worktrees/` dir). The
    hooks dir (`core.hooksPath` is the tracked `.githooks`) and `info/exclude` are unchanged (ctime
    2026-11-24). Nothing of this lane changed; nothing left out of a commit.
- Opus lens (Plan agent, opus): `conditional approve` (C1-C6: snapshot `broad`, J1/J2 per type, the
  normal form written out, membership-only joins nothing, coverage inside one record, UTF-8 bytes with
  rejection strings). Each finding's disposition: plan.md § Audit verdicts.
- Revision 2 settled the one disputed call, D3, on Codex's demonstrated concurrent path (two windows
  open at once, a simulation mixing both). Opus and Gemini had kept one merged record for the
  sequential case, where it is sound; neither answered the concurrent one.
- A figure corrected while rewriting: 128 escrows named in every place do not fit 64 KiB (67,350 bytes
  measured); about 100 do.

- Codex final pass on revision 2 (gpt-6.1-sol, high, read-only): `reject` (blocking: a concurrent
  account share extends silent signing; concurrent declines pass the ceiling; pairwise dropping is no
  semantic normal form; `accounts: []` dropped; membership-only by flags; keyed simulation scopes shown
  nowhere). Session `01a289e7-c2ca-76d2-882c-38e89b5246af`.
- Gemini final pass on revision 2: `GEMINI: answered (neon high rev=7f5d8a9-dirty in=225447 out=69191 cached=2632151 tools=40 9m1s tree=changed)`.
  Verdict `approve-with-fixes` (blocking: an undefined consent answer and Settings extend silent signing;
  the O3 row hidden beside `accounts {canGet}`; declines and stored-mark size pass the ceiling;
  membership-only by flags deadlocks Allow; empty lists and flags; simulation coupling).
  - `tree=changed`, accounted for: this lane wrote `STATUS.md`, the index line and the lessons entry and
    staged the plan folder during the call; `git status` after it shows only those, all staged. The
    shared `config` is unchanged since 15:58:50, before the call (no `conf=` mark).
- Revision 3 answers round 2 (plan.md § Audit verdicts, round 2).
- Round 3, both legs resumed on revision 3: Codex `reject` (an explicit Off ignored; a shared account and
  a simulation scope from concurrent windows combine, rejected as D14, known limit K2); Gemini
  `GEMINI: answered (neon high rev=7f5d8a9-dirty in=36934 out=20696 cached=686864 tools=3 2m27s tree=changed)`,
  `approve-with-fixes` (an On answer skips the fingerprint; a signer list bleeds from a `canGet` record).
  `tree=changed`, accounted for: this lane edited the consent paragraph of `plan.md` during the call.
- Round 4, both legs resumed on the fixes: Codex `approve`; Gemini
  `GEMINI: answered (neon high rev=7f5d8a9-dirty in=28497 out=2047 cached=515024 tools=2 0m22s)`, `approve`.
- After round 4, while opening the PR: the plan had no section on the stored shape the brief requires.
  Added § Stored shape from CLAUDE.md's rule and the baseline generator (`propose` in
  `stored-shapes/baseline.ts`: an unchanged decode is a no-op, so the mark needs a golden holding the new
  records). It changes no design, and the review loop's three rounds were spent, so no leg reviewed it;
  Arc 1's review loop is its first review.
- The plan runs past the 350-line target (about 413): eighteen attack sequences and fourteen decisions
  survived four rounds, each one line, and the brief asks for every sequence written out.

## Measured

- Scratch bench of one session row's read cost against its size: recon.md § Measured. The bench lives
  outside the repository and ran with `bun --no-install` against the worktree's install.

## Frames

- A scratch Vite kit copied into `apps/extension/capture/ga1` for the run and removed after it renders
  today's window and scratch copies of it. Nothing under `apps/extension/src` was changed.

## Round 5: § Stored shape (after decision page 221)

- Codex resumed (gpt-6.1-sol; the resume ran at the session's recorded effort, `xhigh`, not `high`),
  session `01a289e7-c2ca-76d2-882c-38e89b5246af`: `approve-with-fixes`, every fix inside the section.
- Gemini resumed: `GEMINI: answered (neon high rev=dffde03 in=336196 out=8401 cached=1236167 tools=14 1m17s)`,
  `approve-with-fixes`, every fix inside the section. No `tree=` or `conf=` mark.
- Neither reading forced another mechanism: no migration (a sealed, authenticated shape takes none), no
  unlock conversion, no new field. Fixed: "structured" was wrong (the row is json-encoded, recon F6
  too); old rows are valid inputs, not normal form; the fingerprint reads the in-memory normal form;
  the golden's content; an older build fails open on S3, filed as known limit K3.
