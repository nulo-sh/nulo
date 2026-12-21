---
plan: deps-parse5-1
tier: mid (bounded work: one Codex and one Gemini pass over the plan, the diff and the evidence)
status: completed
issues: none (the advisory fails `quality-status` on every dependency PR; no issue tracks it)
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
base: origin/dev at eb91fd473
candidate: 3b05666e0
trunk: dev
post_implementation_hardening: not scheduled
---

## Outcome

- **Date:** 2026-12-21. Planned and delivered as one arc.
- **Status:** completed. The lockfile move and this close-out ship in one PR into `dev`; its merge archives this plan.
- **Shipped:** `bun.lock` only: parse5 8.0.1 → 8.1.1 and its nested entities 8.0.0 → 9.0.0. The audit gate reads 39 acknowledged, 0 unacknowledged, 0 stale, 0 unreadable in enforce mode.
- **Review:** Codex and Gemini each `approve with fixes` on the plan's text, then `approve`.
- **Gates:** at `3b05666e0`, `test:all` green twice in four passes, both reds host-load timeouts that reproduce at the base; `test:ci-gating`, `lint`, `typecheck:all` and both extension builds green. The PR's required lanes run the e2e suites on both browsers.
- **Known limits:** none.
- **Open items:** #2110 (two whole-tree scans past the 5 s default under host load); #1279 gained a record of the third.
- **Lessons:** none promoted; the two worth keeping are in [lessons/phase-1.md](lessons/phase-1.md).
- **Seeds retired:** none written; the orchestrator drove the lane.

# deps-parse5-1: parse5 to its fixed release

`bun audit` on `dev` at `eb91fd473` reports one advisory `scripts/ci-cd/audit-acks.json` does not cover, so the audit gate fails `quality-status` on every pull request whose dependency diff is more than version lines (#2088 and #2089 so far). In enforce mode the base reads `39 acknowledged, 1 unacknowledged, 0 stale, 0 unreadable`.

- **parse5 8.0.1** (high, GHSA-wp8c-jm64-5g84, `>=7.0.0 <8.1.1`): two consecutive low surrogates are decoded as a pair, and `String.fromCodePoint` throws a `RangeError` out of every parser entry point. The same release fixes several quadratic-time inputs, which carry no advisory.

Policy (SECURITY.md § Dependency policy): fix before acknowledging. In-range move only. UI impact: none.

## Assumptions

- F1 Registry (2026-12-21): parse5 8.1.1 (2026-11-07T21:41Z) is the lowest fixed release and the latest. It asks `entities ^9.0.0` (8.0.1 asked `^8.0.0`); entities 9.0.0 (2026-10-29T00:08Z) is the only 9.x. Both are past the 7-day gate, and both lock integrities equal the registry's `dist.integrity`. entities 9.0.0 has an npm provenance attestation naming `publish.yml` at tag `v9.0.0`, its subject digest equal to the lock integrity; its Sigstore signature was not verified here, so it authenticates nothing. **parse5 8.1.1 has none**, as no parse5 7.3 or 8.x release has; it was published by a listed maintainer (`fb55`, who also maintains entities), where 8.0.x and 8.1.0 were published by another (`43081j`), and the GitHub release `v8.1.1` by the same `fb55` describes it.
- F2 parse5's only dependent is jsdom 29.1.1 (`^8.0.1`), a dev dependency of five workspaces: the extension, design, extension-messaging, wallet-core and wallet-crypto. No manifest or source file names parse5. The extension's `THIRD-PARTY-NOTICES.txt`, from fresh Chrome and Firefox builds, lists neither parse5 nor jsdom.
- F3 `bun update parse5 --lockfile-only --ignore-scripts` changes two `bun.lock` lines and no manifest: parse5 8.0.1 → 8.1.1 and its nested `parse5/entities` 8.0.0 → 9.0.0. The other two copies of entities (4.5.0, 7.0.1) stay.
- F4 `bun pm diff`, both versions explicit: parse5 18 files, +1533 −532; entities 37 files, +3623 −1724. The JavaScript of both was read: parsing and decoding code only. No install script, bin, network, file, process or `eval` use is added, and no new dependency. The rewritten entity decoder answers as 8.0.0 does for all 2,231 HTML names, in text, attribute and strict modes.
- F5 jsdom 29.1.1 uses parse5's public `parse`, `parseFragment`, `serialize` and `serializeOuter` with its own tree adapter. 8.1.1's parser newly calls the adapter's `getChildNodes` while parsing, which jsdom's adapter has; the new `onElementCreated` hook is optional.
- F6 One visible change in jsdom: `outerHTML` and `innerHTML` now escape `<` and `>` in attribute values, as the HTML standard does. No test depends on the old form.
- Asks: none. No manifest here names parse5, so there is no floor to raise.

## Change

1. Rehearsed in a scratch copy of the manifests; the worktree's `bun.lock` is byte-identical to it.
2. Every `node_modules` removed, then `bun install --frozen-lockfile`: exit 0, one `parse5@8.1.1` in the store. Commit `3b05666e0`.

## Validation, at `3b05666e0`

- **The fix**: `parse("\uDC00\uDC00")` throws `RangeError` on 8.0.1 and parses on 8.1.1; the same string through jsdom's `innerHTML` parses.
- **Audit gate**, enforce mode: `39 acknowledged, 0 unacknowledged, 0 stale, 0 unreadable`.
- **`bun run test:all`** at retry 0. Base (`eb91fd473`): green. Candidate: four passes, two green and two red, each red filed and reproduced at the base (below). In both green passes every workspace's totals equal the base's (extension 19,691: 19,676 passed, 1 expected fail, 7 skipped, 7 todo).
- **`bun run test:ci-gating`** (788 pass), `bun run lint`, `bun run typecheck:all`, `build:chrome`, `build:firefox` (with the third-party notices gate): exit 0.
- **E2E**: `bun.lock` trips every e2e lane's path filter, so the PR's required lanes run both suites on both browsers. No local e2e: no zip contains the package.

### The runs

| Run | How | Load (1 min) | Result |
|---|---|---|---|
| 1 | `bun run test:all`, beside `test:ci-gating`, lint and typecheck | about 240 at the start | green, 260 s |
| 2 | the same workspaces, the extension split in four `--shard` runs of 40 workers | 263 at the end | red: `service.fence-entry.test.ts` › "no production caller relies on that capture" |
| 3 | `bun run test:all` | 317 to 339 | red: `log-payload-ban.test.ts` › "no sensitive identifier is flattened into a log message"; `switch-name.scan.test.ts` › "every Toggle in the wallet carries a name" |
| 4 | `bun run test:all` with `VITEST_MAX_WORKERS=64`, to load the shared 192-core host less | 182 to 283 | green, 268 s |

Every red is `Test timed out in 5000ms`; every other test passed.

- **Cause**: each of the three tests reads and parses the extension's whole source tree (`log-payload-ban` the packages' too) in one synchronous body, 1.5 to 2.2 s alone, under vitest's 5 s default. The timed bodies call TypeScript's parser and Vue's compiler, never parse5 or the DOM (jsdom loads at worker start, outside the timer).
- **Pre-existing**: at the base commit, with parse5 8.0.1, each file alone on one core shared with three busy loops times out: 7415, 8994 and 6789 ms.
- **Disposition**: the first and third are filed as #2110 (`flake`); the second is recorded on #1279, which already owns it. Not fixed here: the lane is lockfile-only. Run 4 is a new pass after the diagnosis, not a retry that clears runs 2 and 3.

## Security & Adversarial Considerations

- **The fix.** The crash needs a caller that parses an attacker's string with parse5. Here only unit tests do, on strings this repository writes; the move clears the gate for every other dependency PR.
- **Supply chain.** The attacker who matters controls a publication, and would reach the test processes of developers' machines and of CI, not a user: no zip contains the package. Both releases rest on one maintainer's accounts. Controls: the 7-day gate (both releases are 40+ days old), lock integrities equal to the registry's, the read of both diffs, and no lifecycle script. parse5 has no provenance (F1), so nothing ties its tarball to a commit, and the GitHub release is no evidence for it: reading the published JavaScript is the control.
- **Least privilege, input validation, cryptography:** no change.

## Decision ledger

| # | Question | Decision | Why |
|---|---|---|---|
| D1 | parse5 8.1.1 or a jsdom bump | 8.1.1 | jsdom 29.1.1's range already admits the fix; a jsdom bump changes the runtime of every component test |
| D2 | The full same-engine bar (three runs, inventory compare, dispatch) or the brief's two runs | the brief's | that bar names vite, vitest and their plugins; the per-workspace totals are compared with the base's instead |
| D3 | Fix the red tests here | no, #2110 and #1279 | they reproduce at the base; the lane is lockfile-only |

## Audit verdicts

Bounded work: one Codex and one Gemini pass on one prompt file (this plan as drafted, the diff, the evidence), then one resumed verification turn each. Detail: [lessons/phase-1.md](lessons/phase-1.md).

- **Codex r1** (`gpt-6.1-sol`, high, read-only): `approve with fixes`. Nit: F2 omitted wallet-crypto; accepted. Found fine: the diff, jsdom's adapter against the new parser, the isolation of entities 9, the red run's diagnosis.
- **Gemini r1** (`neon`, high): `approve with fixes`. The same F2 gap; the running pass had to be recorded with its result; the security text had to name developer and CI processes as the surface; "never parse5 or the DOM" held only for the timed body. All accepted.
- **Codex r2** and **Gemini r2** (resumed, verify, over the final text with all four runs): `approve` twice. Gemini's last nits (a stray space; `log-payload-ban` scans the packages too) taken.

## Delivery

One arc, one PR into `dev`, ready, `chore(deps): move parse5 to 8.1.1`. No label: `bun.lock` trips every lane. The execution contract is this plan plus `implementations-plan/README.md` § Post-implementation standard at `eb91fd473`.
