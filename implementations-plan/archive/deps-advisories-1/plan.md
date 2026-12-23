---
plan: deps-advisories-1
tier: mid (bounded work: one reviewer pass over the diff and the evidence)
status: completed
issues: none (the entries fail `quality-status` on every dependency PR; no issue tracks them)
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
base: origin/dev at 5f1726338
candidate: 4b01a33d7
trunk: dev
post_implementation_hardening: not scheduled
---

## Outcome

- **Date:** 2026-12-23. Planned and delivered as one arc.
- **Status:** completed. The change and this close-out ship in one PR into `dev`; its merge archives this plan.
- **Shipped:** axios 1.22.0 and es-toolkit 1.54.0 in `bun.lock`; the exact root override `domutils: 4.1.2` with its four dependencies; one koa acknowledgement; `SECURITY.md`'s table and a paragraph on the override. The audit gate reads 40 acknowledged, 0 unacknowledged, 0 stale, 0 unreadable in enforce mode.
- **Review:** Codex and Gemini each `approve with fixes`, all on wording, then `approve`.
- **Gates:** green at `4b01a33d7`; the commits after it change Markdown only, and the audit gate, `lint` and `test:ci-gating` ran again on them. The PR's required lanes run the e2e suites on both browsers.
- **Known limits:** none.
- **Open items:** none.
- **Lessons:** none promoted; the two worth keeping are in [lessons/phase-1.md](lessons/phase-1.md).
- **Seeds retired:** none written; the orchestrator drove the lane.

# deps-advisories-1: the nine npm entries the audit gate lists on dev

In enforce mode the audit gate at `5f1726338` reads `39 acknowledged, 9 unacknowledged, 0 stale, 0 unreadable`, so `quality-status` fails on every pull request that changes a dependency file (#2112 and #2089 today).

| Package | npm ids | From → to | How |
|---|---|---|---|
| axios | 1254470 (high) | 1.20.0 → 1.22.0 | in-range lockfile move |
| es-toolkit | 1254465 (high) | 1.51.0 → 1.54.0 | in-range lockfile move |
| domutils | 1254456, 1254538 (high), 1254457 to 1254460 (moderate) | 3.2.2 → 4.1.2 | exact root override, a major past css-select 5.2.2's `^3.0.1` |
| koa | 1253813 (low) | stays 2.16.4 | acknowledged |

**Owner decisions** (2026-12-22/23). koa: "Acknowledge it now (Recommended)". domutils: "Override to domutils 4.x", described as "Force css-select onto 4.1.2 outside its range. Needs the build and both browsers' smoke e2e to prove crxjs still works." axios and es-toolkit: told that both "have in-range fixes older than 7 days, so I'd just update them", the owner did not object. Nothing else is authorized. UI impact: none.

## Facts

- F1 **Registry.** Every moved release is past the 7-day gate: axios 1.22.0 (2026-12-02), es-toolkit 1.54.0 (2026-12-11), domutils 4.1.2 (2026-12-04), dom-serializer 3.2.0 (2026-12-03), domhandler 6.0.1 and domelementtype 3.0.0 (2026-03-17), entities 9.0.0 (2026-10-29). Each was published through npm's trusted publishing with an attestation (signatures not verified here), has no install script, and its lock integrity equals the registry's.
- F2 **What moves along.** axios 1.22.0 drops `proxy-from-env` (it carries an adapted copy) and the lock drops that package. domutils 4 brings dom-serializer 3.2.0, domhandler 6.0.1, domelementtype 3.0.0 and a nested entities 9.0.0; css-select keeps domhandler 5.0.3 and domelementtype 2.3.0. Nothing else in `bun.lock` changes.
- F3 **Who uses them.** axios: only `@aztec-labs/stdlib`'s HTTP file store imports it. es-toolkit: only commitlint, seven functions of `es-toolkit/compat`. domutils: only css-select ← node-html-parser 7.1.0 ← `@crxjs/vite-plugin` 2.7.1. None of them, nor koa, is in either extension zip (`THIRD-PARTY-NOTICES.txt`).
- F4 **`bun pm diff`**, both versions explicit. axios (40 files, +6657 −1653): the proxy helpers and the Node HTTP adapter were read, the rest scanned; the one new `process.env` read is the adapted proxy lookup, the one new import is `url`. es-toolkit (2818 files, +16397 −11351, mostly typings and builds): scanned, not read whole; the one new import is `node:crypto`, in a new `util/hash` entry nothing here loads. The four DOM packages: no process, file, network or `eval` use.
- F5 **koa.** foundation and pxe 6.0.0 both declare `^2.16.1`; only foundation's `dest/json-rpc/server/safe_json_rpc_server.js` imports it. Its importers are foundation's own index and test helper and `@aztec-labs/telemetry-client`'s wrapper, and nothing in this repository imports any of them. The e2e sandbox runs from its own npm install (`.github/actions/setup-aztec/cli`), outside `bun.lock`.

## The override: does css-select 5.2.2 work on domutils 4.1.2?

**Not on its own.** css-select uses domutils only as its default adapter. Of the thirteen functions it calls there, one is gone:

| Function | In 4.1.2 | Against 3.2.2 |
|---|---|---|
| `isTag` | **no** | a deprecated re-export of domhandler's, removed in 4.0.0; the default adapter throws `adapter.isTag is not a function` (reproduced on Node and Bun) |
| `getAttributeValue` | yes | reads own properties only |
| `existsOne` | yes | now `findOne(…) !== null`, same answer |
| `findOne`, `findAll`, `removeSubsets`, `getSiblings`, `getText` | yes | rewritten without recursion or quadratic work, same results |
| `getChildren`, `getParent`, `getName`, `hasAttrib`, `prevElementSibling` | yes | same |

css-select also reads an optional `equals`, which neither version exports.

**In this tree it does**, because no domutils function runs. node-html-parser 7.1.0 is css-select's only dependent, and each of its four calls (`querySelectorAll`, `querySelector`, `matches`, `closest`) passes its own complete adapter. node-html-parser and crxjs name domutils nowhere. Only the module load is reached: 4.x is ESM-only and css-select `require`s it, which works unflagged on Node `^20.19.0 || >=22.12.0`, the range Vite 8 already asks for, and on Bun. Loaded here on Node 24 and Bun 1.4.2; the PR's CI builds load it on the runners' Node 22.

A later package that calls css-select 5 with no adapter would throw on an ordinary query, but not on every one: an empty element list or `relativeSelector: false` with a simple selector never reaches `isTag`. `SECURITY.md` records that, the check to make before adding such a package, and when to drop the override.

## Validation, at `4b01a33d7`

After removing every `node_modules`, `bun install --frozen-lockfile`, then `bun install --frozen-lockfile --force`: both exit 0, one copy of each moved package.

- **Audit gate**, enforce mode: `40 acknowledged, 0 unacknowledged, 0 stale, 0 unreadable`.
- **Builds.** `build:chrome` and `build:firefox` from clean, at the base and at the candidate in the same directory: 683 files per browser on both sides, **every file byte-identical**, no new warning.
- **crxjs's HTML parsing.** The builds load node-html-parser but never call it: crxjs parses HTML only in its dev server (`apply: "serve"`), and only when another plugin's `transformIndexHtml` returns an inline script tag, which none here does. So both trees also ran Vite's dev server in middleware mode over the four extension pages, for both browser configs, once as they are and once with a probe plugin that returns such a tag: 16 pages, output identical. The parser ran on none of the first 8 and on all of the second 8.
- **commitlint** on es-toolkit 1.51.0 and 1.54.0: the same verdict and rule names on 868 messages (69 invalid), and the same output from the seven functions it imports.
- **`bun run test:all`** (one run, `VITEST_MAX_WORKERS=64` on a shared host), **`test:ci-gating`** (789 pass), **`lint`**, **`typecheck:all`**: exit 0, no red.
- **E2E.** `bun.lock` trips the extension-build path filter, so the PR's required lanes run smoke and network on both browsers. No local e2e.

## Security & Adversarial Considerations

- **What an attacker needs.** Each entry needs hostile input to reach the package: a response or URL for axios, a message for es-toolkit, a document for domutils, a request for koa. Here the only callers are commitlint, over this repository's commit messages, and crxjs's dev server, over this repository's HTML. No user runs any of them.
- **Supply chain.** The one who matters controls a publication and would reach developers' machines and CI. Controls: the 7-day gate, integrities equal to the registry's, trusted publishing, the diffs above, no lifecycle script. es-toolkit was scanned rather than read, so its unread part rests on the other four.
- **The override's own risk** is the missing `isTag` above: it can reach development tooling only, and `SECURITY.md` records it. An exact pin also takes no later 4.x fix by itself; the audit gate reports the next advisory.
- **Least privilege, input validation, cryptography:** no change.

## Decision ledger

| # | Question | Decision | Why |
|---|---|---|---|
| D1 | Keep the override although css-select's default adapter breaks on it | keep, record it in `SECURITY.md` | the owner chose it on the condition that crxjs still works, and it does; the broken path has no caller |
| D2 | A test that pins css-select's one dependent | no | the owner asked for the override alone; the check before adding a css-select 5 dependent is written in `SECURITY.md` |
| D3 | axios 1.23.0 | no | published 2026-12-22, inside the age gate |

## Audit verdicts

One Codex and one Gemini pass on one prompt file (this plan as drafted, the diff, the evidence), then one resumed verification turn each.

- **Codex r1** (`gpt-6.1-sol`, high, read-only): `approve with fixes`. Low: css-select with no adapter does not throw on every call; accepted, reproduced. Low: "build-time only" was wrong, since the parser runs in the dev server; accepted. It also replaced domutils' functions with throwing ones in memory: node-html-parser's queries called none.
- **Gemini r1** (`neon`, high): `approve with fixes`. Medium: the dev-server probe has to say that a plugin returned the inline script tag, since none here does; accepted. Low: the same overstated throw, and a Node floor that admitted 22.0 to 22.11; accepted. Residual: an exact pin takes no later 4.x fix by itself; recorded.
- **Codex r2** and **Gemini r2** (resumed, verify): `approve` twice, nothing new.
