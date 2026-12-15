---
plan: update-from-1.4.0
tier: light
status: completed
issues: "#2080 (arc 1)"
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
budget: no recon agent (the planner read the tag by hand); one Codex pass and one Gemini run (gpt-6.1-sol high; neon high) over the plan and the completed diff, then targeted verification of material fixes (bounded work)
post_implementation_hardening: not scheduled
base: origin/dev at 7f1fd7bef (tested at T = 026eb96dc, dev at 26a3eaac6; every run redone at T2 = 36c74c3d8, dev at e18514c70)
trunk: dev
---

## Outcome

- Date: 2026-12-15.
- Status: completed, delivered as one PR against `dev`, awaiting the merge.
- Shipped: `RELEASE_DIGESTS` and `RELEASE_TRAITS` pin v1.4.0 (zips checked four ways, F1; traits equal to v1.3.0's, F2); `fixtures/update/v1.4.0.storage.json` is its Chrome recording. No new trait, no driver change, no doc edit (D1, D4). At `T2` = `36c74c3d8` the live scenario and all four replay cases pass from v1.4.0 on both browsers, at retry 0, as they did at `T` = `026eb96dc`. Closes #2080.
- Did not hold: the planner's reason for dismissing the app window's new first payer (Gemini's P2: the sandbox meets #1915's no-sponsor branch, not #1891's); the conclusion stood, and the live runs confirm it.
- Lessons: none promoted; `lessons.md` holds 8148 of its 8192 bytes, and nothing here generalizes beyond the run record.
- Known limits: none.
- Open items: none.
- Deadline: the v1.4.0 recording's dApp session expires on 2026-12-22 between 17:15 and 17:19 UTC; the replay refuses it from about 17:05 that day. Re-record before a promote after that (the v1.3.0 recording expires about 2026-12-21 13:14 UTC, #2066).
- Seeds retired: the `/goal` and `/loop` seeds below. Do not run them.

# update-from-1.4.0: the update scenarios run from v1.4.0

v1.4.0 shipped on 2026-12-15, so the next promote updates from it (`.claude/skills/release/SKILL.md` § Stable release, step 1). One arc, one PR against `dev`, test files only, closing #2080, in the shape #1903 set for v1.3.0 ([archive](../archive/update-from-1.3.0/plan.md)). Evidence: [recon.md](recon.md).

## Outcome & Quality Bar

- **For whom:** whoever runs the next promote's step 1, and the PR's reviewer: both must trust the pins and the traits without redoing the work.
- **Excellent:** every pin traces to a check the PR body shows (F1); each trait to the tag's files with file and line; every run at retry 0, on candidates built from a named commit, with its window, wall-clock and outcome; a red run reported with its cause, never patched or retried to green.
- **Good enough:** the older releases' entries and recordings stay; no control run from an older release, since nothing on their path changes (D3).

## Assumptions

**Facts** (verified 2026-12-15):
- F1. Our download of v1.4.0 (tag commit `e5c550207`, on `main`): Chrome `4635135a…312e`, Firefox `c782a837…a630`. `sha256sum -c` OK; equal to GitHub's asset digests; `gh attestation verify` with #1903's flags and `--source-digest e5c55020736bfeaa76fa413a44959656e2dfc66a` exit 0 for both; `isImmutable: true`, `gh release verify` and `verify-asset` exit 0. Both manifests read `1.4.0.0`.
- F2. v1.4.0's six traits equal v1.3.0's: `storage: sealed`, `connect: own-window`, `passkey: unlocks`, `testnetHost: aztec-testnet.drpc.org`, `sponsor: listed-chains`, `send: person-first`, each from the tag's files ([recon.md § Traits](recon.md#traits-from-the-tags-files)).
- F3. v1.4.0's product source is `dev`'s at `7f1fd7bef` but for #2067's path record (recon § The candidate), so every candidate-side helper the populate uses drives v1.4.0 as it drives the candidate.
- F4. **No new trait** (D1). The three candidates the brief names need no branch, each by code trace (recon § What moved): the app window saves any payer press, its selected row's included, so its new first payer on the sandbox (public Fee Juice where a chain offers no sponsor, #1915's branch) changes no saved pick; no scenario exports a backup from the release; the contact-name rule refuses only address-shaped names, and the scenarios' are `Alice` and `Bob`.
- F5. **The candidate rises.** `dev` reads `1.4.0` (#2078), so its candidate is `1.4.0.1`, above `1.4.0.0` (`fixtures/update/in-place.ts:42`).
- F6. **The egress guard needs no edit.** `DECLARED_REFUSALS` builds each release's Testnet refusal from `RELEASE_TRAITS` (`tests/e2e/fixtures/egress-guard.ts:89-98`), so v1.4.0 joins `aztec-testnet.drpc.org`'s entry beside v1.2.0 and v1.3.0. Its Mainnet and relay hosts are the candidate's (one blob each, recon), which `MAINNET_NODE_HOST` and `RELAY_NODE_HOSTS` declare; `moveEndpointsToLoopback` moves every outside endpoint, the relay's included.
- F7. `scripts/e2e/update-recording.test.ts:44-46` requires the same tags in both maps and `:78-89` a recording for every sealing tag, so the pins commit reds that one case until the recording lands. The candidate check excludes `apps/extension/tests` and `implementations-plan` only from the uncommitted-change check (`fixtures/update/source.ts:7`); a candidate names its exact commit, so every commit needs a rebuild.
- F8. **No doc names the release the scenarios start from.** README § In-place update and the release skill list the traits and date the newer ones ("from v1.2.0", "from v1.3.0"); the `e2e-testing` skill names no release. With no new trait no sentence goes stale, so the arc edits no doc (D4).

**Asks:** none. The v1.3.0 recording's dApp session expires about 2026-12-21 13:04 UTC (#2066); out of scope, noted for the next promote.

## Architecture & Implementation (arc 1)

Files, under `apps/extension/tests/e2e/fixtures/update/`: `release.ts` (pins and traits), `v1.4.0.storage.json` (new, written by the scenario). No product file, no doc, none of the colliding leads' files (`tests/e2e/port-registry.ts` and its test).

### Phase 1: pins and traits ✓ (`bc41e06bb`; the pass: approve from both legs, Gemini's two plan fixes applied)
1. `RELEASE_DIGESTS["v1.4.0"]` from F1; `RELEASE_TRAITS["v1.4.0"]` from F2.
2. Commit: `test(e2e): pin v1.4.0 and its traits`, with the plan files.
- **Gate:** `bun run lint`; `bun run typecheck:all`; `cd apps/extension && bun --bun vitest run scripts/e2e`. Pass: exit 0 except exactly one failure, `the committed v1.4.0 recording …` (F7).
3. The Codex and Gemini pass (§ Post-implementation) over the plan and this diff, started before the build; its fixes land before the runs at `T`.

### Phase 2: record and run, retry 0, one e2e run at a time ✓ (the recording `9519b46dc`; all five runs green, the four at `T` = `026eb96dc`: [lessons/phase-2.md](lessons/phase-2.md))
Never set `NULO_E2E_BACKUP_RECORD`; never touch another tag's recording or the pinned backups. Each run through `e2e:agent` (live) or `test:e2e` (replay) with `NULO_E2E_UPDATE_FROM=v1.4.0`, `NULO_E2E_UPDATE_TO`, `NULO_E2E_RETRY=0` / `--retry=0`, its log polled in a bounded loop inside one tool call. Before each: load1 under 150 and `git status --porcelain -- apps/extension` empty (but the untracked recording before its commit).
1. Build both candidates at the Phase 1 commit (`scripts/e2e/build-update-candidate.sh chrome|firefox`): manifests `1.4.0.1`. Note the browser versions.
2. Live, Chrome, `NULO_E2E_UPDATE_RECORD=1`. The UTC window: the recording's dApp session expires 7 days after it was made.
3. Check the recording as #1903 did (tag, browser, loopback dials, no `nulo:e2e:` key, every plaintext URL loopback, no `0x` plaintext, `recordingProblems` clean, its families against v1.3.0's), then commit it: `test(e2e): record v1.4.0's storage for the update replay`, its measured runtime in the commit message, the lessons and the PR body (no source comment changes). Phase 1's gate now passes in full.
4. Merge `origin/dev` if it moved; that head is `T`. Rebuild both candidates at `T`, then at retry 0: live Chrome, live Firefox, replay Chrome, replay Firefox.
- **Gate:** steps 2 and 4 pass, all four replay cases on both browsers (a skipped case is not a pass). A red a pin, a trait or a driver answers returns to Phase 1 (fix, commit, rebuild, restart at step 2). A red the candidate causes is reported, not patched: `ARC_FAILED`. The scenario writes the recording inside `populate`, before the update and its checks (`network/update-in-place.test.ts:625-629`): after any recording run that did not pass, delete `v1.4.0.storage.json` and check it is gone before the next run.

### Phase 3: delivery ✓ (`dev` merged twice, the runs redone at `T2`; `lint`, `typecheck:all`, `test:all` green at `T` and `T2`; the close-out above)
1. Targeted verification of any material fix since the pass; a fix outside `implementations-plan/` moves `T`: rebuild, rerun Phase 2 step 4.
2. `lint`, `typecheck:all`, `test:all`, `check:plans` at `T`. Close-out commits (plan files only); `git diff --stat T HEAD -- . ':(exclude)implementations-plan'` empty.
3. Push; open the PR ready, no label (`apps/extension/**` trips both e2e filters); `gh pr checks <n> --watch`.

## Security & Adversarial Considerations

- **A tampered zip** enters the pins: refused by our download checked four ways (F1); the build and immutable-release attestations come from GitHub's signing, not the release's storage; the pin then refuses other bytes on every run (`release.ts` `releaseProblem`).
- **A provider key in a committed artifact:** `testnetHost` is a bare hostname (a unit test refuses more), read with URLs cut to their hosts; `network-endpoints.ts` opened at no revision; log excerpts have URLs replaced before copying; the recording is audited (Phase 2 step 3).
- **Egress:** the guard refuses the release's Testnet, Mainnet and relay hosts (F6); Fee Juice is bridged on the run's own anvil and sandbox; no Testnet, no Mainnet, no funded account.
- **Supply chain:** no dependency change. N/A: cryptography, permissions, product code.

## UI impact

None. Test files only; no screen changes.

## Decision ledger

| # | Decision | Alternatives | Why |
|---|---|---|---|
| D1 | No new trait for v1.4.0 | a trait for the app window's first payer, the backup format or the contact-name rule | a trait exists for a behaviour a scenario must branch on; none of the three meets one on the scenarios' path (F4) |
| D2 | Keep every older release's pins, traits and recording | drop v0.31.0 through v1.3.0 | the brief keeps them unless one must go; none breaks a gate, and an older start stays runnable for a promote that needs it |
| D3 | No control run from an older release | a v1.3.0 live run at `T`, as #1903 ran v1.2.0's | #1903's control proved a driver change every release takes; this arc changes no driver, and #2066 ran v1.3.0 on a candidate with this product source on 2026-12-14 |
| D4 | No doc edit | name v1.4.0 in README § In-place update | no doc names a start release (F8); a sentence naming the latest release would go stale at every release |
| D5 | Commit the pins before building, the recording after step 2, rerun everything at `T` | build first | F7: any commit moves HEAD off the candidate |

## Review verdicts

- **Codex pass** (gpt-6.1-sol, high, read-only, session `01a27ab2`, over the plan and `bc41e06bb`): **approve**, high confidence, no findings. Verified every trait at the tag, the app window's re-press saving its pick, F4's other two dismissals, F6, Phase 2's order and gates, and the pins against the recon's evidence (the external checks not repeated).
- **Gemini run** (neon, high, same prompt): **approve**, medium-high confidence. P2, accepted: F4 and recon credited the sandbox's new first payer to #1891 and dismissed #1915 as Mainnet-only, but #1915's branch keys on a chain that offers no sponsor, so on the sandbox the window opens on public Fee Juice (`useFeeSelection.ts:189-208` at the tag); the conclusion stands, the rationale is rewritten. P3, accepted: Phase 2 step 3 said "with the measured runtime" while the file map lists no test-file edit; the runtime goes in the commit message, the lessons and the PR body. Its record line was `tree=changed conf=changed`: the tree change is this session's builds and recording; the config change matches another session's worktree teardown, at a moment no Gemini command was running ([lessons/phase-1.md](lessons/phase-1.md)).
- **Targeted verification** (each leg resumed once, over `bc41e06bb..9519b46dc` and the merge `026eb96dc`): Gemini **verified**, high confidence. Codex **not verified** on one P2, accepted: the lessons entry overstated the Gemini command audit (13 of its 23 commands are truncated in the log); rewritten with the timing evidence. Everything else verified by both: F4, the runtime's placement, the recording's digest, families, dials and the absence of plaintext secrets or outside endpoints.

## Delivery

- **Arc 1** = Phases 1-3 on `worktree-update-from-1.4.0`; one PR against `dev`, no stack. Title: `test(e2e): the update scenarios run from v1.4.0` (47 characters). `Closes #2080`, `Refs #1903`.
- **Body:** the digests and the four checks; the traits table with each deciding file and line; F4's three traces; every run with its commit, browser version, window, outcome and duration; these opt-in specs run in no CI lane, so no suite's wall-clock changes; the recording's SHA-256, time and expiry.

## Post-implementation

Execution contract: this plan plus `implementations-plan/README.md` § Post-implementation standard at `7f1fd7bef`, its bounded-work rule. Plan-specific values:
- **Diff review:** `code_review: off`; absent.
- **The pass** (Phase 1 step 3): one prompt file, with the plan and `git diff origin/dev...HEAD`, to `~/.claude/skills/codex/scripts/run-codex.sh <prompt-file> <worktree> high read-only gpt-6.1-sol` and to `~/.claude/skills/gemini/scripts/run-agy.sh <prompt-file> <worktree> high open neon`; material fixes verified by a resumed session of each leg that answered; logged in `lessons/phase-1.md` and under Review verdicts.
- **Close-out:** the Outcome block (`Known limits:`, `Open items:`, the seeds retired); lessons within 8 KiB; `STATUS.md` deleted; `git mv` into `archive/` in its own commit, the index line to `archive/index.md`; `check:plans` green after staging.
- **Teardown after the merge** (standing authorization): once `git fetch -q origin dev && git cat-file -e FETCH_HEAD:implementations-plan/archive/update-from-1.4.0/plan.md` succeeds, `agent-worktree done update-from-1.4.0 --merged`; relay a refusal.

## Seeds (draft)

```
/goal Arc 1 of implementations-plan/update-from-1.4.0/plan.md delivered: Phases 1-3 marked ✓ with their gates in the transcript; the Codex and Gemini pass quoted and its material fixes verified; the PR open against dev, ready, Closes #2080, its head differing from the tested commit only in implementations-plan/.
```

```
/loop 15m Drive arc 1 of implementations-plan/update-from-1.4.0 per its plan.md (plan.md is the state). Next unchecked step, fast gates after each edit, signed commits, one e2e run at a time polled in a bounded loop. Open the PR ready once the pass is verified, watch checks, report and stop. Never merge.
```
