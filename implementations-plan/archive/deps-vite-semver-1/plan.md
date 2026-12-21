---
plan: deps-vite-semver-1
tier: mid (bounded work: one Codex and one Gemini pass over the plan, the diff and the bar evidence)
status: completed
issues: none (the two advisories fail `quality-status` on every dependency PR; no issue tracks them)
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
base: origin/dev at 7cb3adeb3
candidate: 74680fbab
trunk: dev
post_implementation_hardening: not scheduled
---

## Outcome

- **Date:** 2026-12-21. Planned and delivered as one arc.
- **Status:** completed. The lockfile move and this close-out ship in one PR into `dev`; its merge archives this plan.
- **Shipped:** `bun.lock` only: vite 8.2.4 → 8.2.6, semver 7.8.5 → 7.8.6, and what vite drags along (rolldown 1.2.4 → 1.2.19 with its bindings, `@oxc-project/types` 0.144.0 → 0.156.0 under rolldown, two new optional bindings). The audit gate reads 40 acknowledged, 0 unacknowledged, 0 stale, 0 unreadable in enforce mode.
- **Review:** Codex r1 `approve with fixes`, r2 one wording finding (fixed); Gemini r1 `approve with fixes`, r2 `approve`.
- **Gates:** the same-engine bar green at `74680fbab` (inventory identical over 23,307 tests, `test:all` ×3, dispatch 50818305007); both extension builds, the playground and the landing; `lint` and `typecheck:all` again after the `origin/dev` merge (#2094, no dependency file). The PR's required lanes run the e2e suites on both browsers.
- **Dispositions:** A1 (raise the vite floors and the override to `^8.2.6`) goes to the owner through the lane report; until then the audit gate refuses any dependency change that re-locks a vulnerable vite.
- **Known limits:** none.
- **Open items:** none.
- **Lessons:** none promoted: `lessons.md` holds 8,148 of its 8,192 bytes and nothing there is superseded. The fixed-seed rule for inventory compares is in [lessons/phase-1.md](lessons/phase-1.md).
- **Seeds retired:** the `/goal` and `/loop` below are a record, not an instruction.

# deps-vite-semver-1: vite and semver to their fixed releases

`bun audit` on `dev` at `7cb3adeb3` reports two advisories that `scripts/ci-cd/audit-acks.json` does not cover, so the audit gate fails `quality-status` on every pull request whose dependency diff is more than version lines (#2088 and #2089 so far). The gate at the base, in enforce mode: `40 acknowledged, 2 unacknowledged, 0 stale, 0 unreadable`.

- **vite 8.2.4** (critical, `>=8.2.0 <8.2.5`): a client that reaches a dev server exposed to the network (`--host` or `server.host`) can make it run code on the host. The advisory: the resolver's `__vite-browser-external:` and `__vite-optional-peer-dep:` virtual modules embedded a URL-derived id unescaped; on Vite 8 that code lives in the rolldown binary, and 8.2.5 relies on rolldown 1.2.17's fix.
- **semver 7.8.5** (moderate, `>=7.0.0 <7.8.6`): parsing a crafted range is slow. One copy in the tree, reached through storybook, commitlint, sharp, editorconfig and the OpenTelemetry SDK.

Policy (SECURITY.md § Dependency policy): fix before acknowledging. The lane makes in-range moves only; an acknowledgement, an override or a manifest range change waits for the owner. UI impact: none.

## Assumptions

- **Facts**
  - F1 Registry (2026-12-21): vite 8.2.5 was never published; 8.2.6 was published 2026-11-09T11:00Z and is the lowest fixed release on the 8.2 line. semver 7.8.6 (2026-11-02T17:05Z) is the only fix and the latest. Both are past the 7-day gate. Each lock integrity equals the registry's `dist.integrity`. npm's provenance attestations, fetched but with their Sigstore signatures not verified here, name vite 8.2.6's `publish.yml` at tag `v8.2.6`, rolldown 1.2.19's and its `linux-x64-{gnu,musl}` and `darwin-arm64` bindings' `publish-to-npm.yml` on branch `v1.2`, and the release workflows of `@oxc-project/types` 0.156.0 and semver 7.8.6; each attested subject digest equals the lock integrity.
  - F2 Every manifest asks `vite: ^8.2.4`, and root `overrides.vite` is `^8.2.4`. semver is no workspace's direct dependency.
  - F3 `bun update vite --lockfile-only` resolves 8.4.3 (23 more packages), so it is not used. Bun's `--dry-run` on `update` still wrote `bun.lock` (1.4.2).
  - F4 vite 8.2.6 requires `rolldown ~1.2.18` (8.2.4 asked `~1.2.4`). Bun resolves rolldown 1.2.19 under the gate (published 2026-11-11), its fourteen platform bindings 1.2.4 → 1.2.19, rolldown's exact `@oxc-project/types` 0.144.0 → 0.156.0, and two new optional bindings, `@rolldown/binding-android-arm-eabi` and `@rolldown/binding-wasm32-wasi`, the latter with nested `@emnapi/core` and `@emnapi/runtime` 2.0.0-beta.2, `@napi-rs/wasm-runtime` 1.2.6 and `@emnapi/wasi-threads` 2.2.0. On linux-x64 a fresh install links only `@rolldown/binding-linux-x64-{gnu,musl}`; the wasm binding is `cpu: "none"`, so it and its four nested packages enter no store on a supported platform, and they were not diffed.
  - F5 The move is lockfile-only: `bun.lock` 30 added and 18 removed lines; no `package.json` changes. A fresh frozen install (every `node_modules` removed) exits 0 and the store holds one `vite@8.2.6`, one `rolldown@1.2.19` and one `semver@7.8.6`.
  - F6 The gate at the candidate, enforce mode: `40 acknowledged, 0 unacknowledged, 0 stale, 0 unreadable`.
  - F7 `bun pm diff`, both versions explicit, read for vite (16 files, +828 −1359), rolldown (73 files), `@oxc-project/types` (types only) and semver (one new pure-JS file). No install script, bin, `eval`, `new Function`, `vm`, telemetry or obfuscated code is added; every `child_process`, `http`, `net` and `WebSocket` line in vite and rolldown is moved code (the same lines removed elsewhere). rolldown's one new import is `node:crypto`, for random temporary names in its own config loader, which vite does not use. vite's own JavaScript carries no dev-server change; the fix is in rolldown's native binary, which no diff can show. rolldown's codegen changes (the CommonJS wrapper's `this`, minifier rewrites, chunk-group batching) change shipped bytes; `apps/extension/scripts/vendor-chunks.ts`'s grouping rules are pure functions of the module id and do not change, though the chunks' contents can.
- **Asks** (for the owner, through the report; none blocks this PR)
  - A1 Raise the vite floors and the root override from `^8.2.4` to `^8.2.6`, as `deps-audit-1` did with 8.2.4 (its D3), so no resolve can return to a vulnerable release; edit the four ranges and run a plain `bun install`, which keeps the locked 8.2.6 (never `bun update vite`, which lands 8.4.x). Working assumption: not in this lane; the lockfile alone fixes the tree.

## Change

1. `bun update semver --lockfile-only --ignore-scripts`: one `bun.lock` line.
2. vite, pinned then restored (the `deps-audit-1` recipe, without its floor raise): root `overrides.vite` to `"8.2.6"`, `bun install --lockfile-only --ignore-scripts`; back to `"^8.2.4"`, the same install. The lock keeps 8.2.6, which satisfies `^8.2.4`. Rehearsed first in a scratch copy of the manifests; the worktree's result is byte-identical to it.
3. Remove every `node_modules`, `bun install --frozen-lockfile`, the gate (F6). Commit `74680fbab`.

## Validation (the same-engine bar, CLAUDE.md § Working in this repo)

At ONE clean commit, `74680fbab`, after the fresh frozen install:

- **Inventory.** Base: at `7cb3adeb3`, clean, after a frozen install, one `cli.ts soak --runtime script --runs 1` summary per vitest workspace (14) and one `bun test` JUnit report per `bun test` workspace (`apps/playground`, `infra/passkey-rp`, `infra/rpc-proxy`, `infra/subscribe`), live-test variables unset, and `NULO_FEE_RACE_SEED` and `NULO_PROFILE_CHAOS_SEED` fixed at `1` with their `_RUNS` unset (two skipped long-mode titles otherwise embed a random draw). Candidate: the same at `74680fbab`. A scratch compare requires DONE collections on clean trees at the expected SHAs and lock hashes, every run green, the engine each script names (Bun 1.4.2; Node for `packages/resolve-asset`), vitest 4.1.12 on both sides, and identical id sets, per-id entries and totals. The change adds or renames no test.
- **`bun run test:all` three times**, each green at retry 0 (no unit config sets `retry`).
- **`pr-quick.yml` by `workflow_dispatch`** at `74680fbab`: run 50818305007. A dispatch runs the audit gate in report mode and skips commitlint; the PR's own run enforces both.
- **Builds:** `build:chrome` and `build:firefox` (each runs the third-party notices gate), the playground and the landing. The Chrome and Firefox `dist` trees are compared with a base build from a `git archive 7cb3adeb3` export, to record which shipped files the rolldown move changes.
- **Static gates:** `bun run lint`, `bun run typecheck:all`, `bun run check:plans` after staging the plan.
- **E2E:** the lockfile trips every e2e lane's path filter, so the PR's required CI lanes run both suites on both browsers; no local e2e (no spec changes).

Every red run is filed and diagnosed, never retried; one that reproduces at the base is pre-existing and does not block.

## Security & Adversarial Considerations

- **The fix.** The advisory scopes the vite flaw to dev servers exposed to the network. No repository dev server is by default: no `dev` script passes `--host`, Vite binds loopback, the playground pins `127.0.0.1`, and Storybook 10.6.2 falls back to `127.0.0.1` (`getListenHost`). Whether a page in the developer's browser can reach a loopback server with the same request is not established here; the fixed tree closes it either way. No production `vite build` contains the dev server. The fix needs rolldown ≥ 1.2.17, which vite 8.2.6's `~1.2.18` guarantees and the `^8.2.4` floors do not (A1). The semver advisory is a cost to a process that parses a range an attacker supplies; nothing here parses a range from outside the repository.
- **Supply chain.** The attacker who matters controls a moved package's publication. Controls: the 7-day gate (every moved release is 40+ days old), lock integrities equal to the registry's and to the attested subjects (F1), the `bun pm diff` read of vite, rolldown, `@oxc-project/types` and semver (both versions explicit), and no install scripts added (Bun runs no dependency lifecycle script unless trusted). The native bindings run on every build and test and cannot be read; the unverified provenance names rolldown's release workflow, which proves neither origin nor benign code.
- **Shipped bytes.** rolldown builds the extension zips, so its 15 patch releases can change shipped code. The dist compare names every changed file, and CI's network and smoke lanes, on both browsers, exercise the built extension.
- **Least privilege, input validation, cryptography:** no change.

## Decision ledger

| # | Question | Decision | Why |
|---|---|---|---|
| D1 | vite 8.2.6 or the newest in range (8.4.x) | 8.2.6 | the lowest fixed release; 8.3/8.4 change more of the runtime the suites run on, for no fix the tree needs |
| D2 | rolldown 1.2.19 (Bun's pick) or 1.2.18 (vite's floor) | 1.2.19 | either is fifteen-odd patches from 1.2.4; holding 1.2.18 needs a second pin cycle on a transitive for no named reason |
| D3 | Raise the floors to `^8.2.6` | no, proposed to the owner (A1) | the lane brief: a manifest range change waits for the owner |
| D4 | How to land exactly 8.2.6 | pin the override, install, restore | `bun update vite` lands 8.4.3 (F3); a hand-edited lock entry is lockfile surgery |

## Implementation record

- `74680fbab`: steps 1 to 3 as written; `bun.lock` only, byte-identical to the rehearsal; fresh frozen install exits 0; the gate reads 40/0/0/0 in enforce.
- **Inventory**: collected with fixed seeds, both sides DONE on clean trees at their SHAs, each after removing every `node_modules` and a frozen install (the worktree detached to `7cb3adeb3` for the base, then back with a fresh install). The compare, unnormalised, PASS over 23,307 tests (14 vitest workspaces, 23,141; 4 `bun test` workspaces, 166 cases). A first pair collected without the seeds differed only in those two skipped titles' random numbers (Codex r1). Seeded faults (a dropped id, a renamed case) fail the compare.
- **`test:all` ×3** at `74680fbab`: exit 0 each (165, 163, 196 s), every workspace's counts equal to the inventory's (extension 19,514: 19,499 passed, 1 expected fail, 7 skipped, 7 todo).
- **`pr-quick.yml` dispatch** at `74680fbab`: run 50818305007, all ten jobs that ran green (change detection, lint and typecheck, three unit shards, both extension builds, landing, Storybook, `quality-status`).
- **Builds**: `build:chrome`, `build:firefox`, playground and landing exit 0, no new warning. Against a base build from a `git archive 7cb3adeb3` export: 683 files per browser on both sides, 292 byte-identical, the rest content-hashed chunks with new bytes (−3,859 bytes in total per browser); `THIRD-PARTY-NOTICES.txt` and `manifest.json` identical on both browsers.
- **Static**: `bun run lint`, `bun run typecheck:all` exit 0.

## Audit verdicts

Bounded work: one Codex and one Gemini pass on one prompt file (this plan as drafted, the lockfile diff, the evidence summary), then one resumed verification turn each. Detail: [lessons/phase-1.md](lessons/phase-1.md).

- **Codex r1** (`gpt-6.1-sol`, high, read-only): `approve with fixes`. Should-fix: normalising the two random seed titles is weaker than the bar's identical inventory; accepted, both sides recollected with fixed seeds and compared unnormalised. Nit: F7 overstated unchanged chunk assignment; accepted. Found fine: the exact lockfile delta (parsed both lockfiles), the method, A1 as the follow-up, the loopback defaults.
- **Gemini r1** (`neon`, high): `approve with fixes`. Should-fix: the security text claimed the flaw reachable only off loopback; accepted, the plan now states the advisory's scope and leaves loopback reachability open. Should-fix: record provenance and say the wasm transitives were not diffed; accepted (F1, F4). Nits: the dispatch's report-mode audit and skipped commitlint, the job list, A1's keep-the-lockfile caveat, repetition; accepted.
- **Codex r2** (resumed, verify): every r1 fix resolved; one new wording finding: unverified provenance cannot authenticate the workflow it names; accepted (F1, Security).
- **Gemini r2** (resumed, verify): `approve`, no remaining or new material issue.

## Delivery

One arc, one PR: `worktree-deps-vite-semver-1` → `dev`, ready, `gh pr create`. Title (51 characters): `chore(deps): move vite to 8.2.6 and semver to 7.8.6`. No label: `bun.lock` trips every lane.

## Post-implementation

The execution contract is this plan plus [`implementations-plan/README.md` § Post-implementation standard](../../README.md#post-implementation-standard) at `7cb3adeb3`. Bounded work: one Codex (`gpt-6.1-sol`, high, read-only) and one Gemini (`neon`, high) pass on one prompt file over this plan, the diff and the bar evidence, then targeted verification of material fixes. Close-out as the PR's final commits.

## Seeds

```
/goal implementations-plan/deps-vite-semver-1/plan.md's bar reported green at 74680fbab (inventory compare PASS, test:all x3 green, pr-quick dispatch green); the PR to dev open, ready; the close-out archive commit shown by `git show --stat`.
```

```
/loop 15m Drive implementations-plan/deps-vite-semver-1 forward per its plan.md. Never merge; stop once the PR's checks are green and the close-out is committed.
```
