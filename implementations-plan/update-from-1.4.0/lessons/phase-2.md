# Phase 2: the runs, 2026-12-15

Every run at retry 0, through `e2e:agent` (live) or `test:e2e` (replay), with no rerun. Chrome 155.0.8059.79 (Puppeteer's pin). Each started with load1 under 150 and `git status --porcelain -- apps/extension` empty, but the untracked recording before its commit. URLs in excerpts were replaced before copying.

## At `bc41e06bb` (candidates `1.4.0.1` naming it)

| Run (UTC) | Outcome | Wall-clock |
|---|---|---|
| Live, Chrome, `NULO_E2E_UPDATE_RECORD=1`, 17:15:23-17:20:41 | 2 passed: 141.2 s, 78.7 s | vitest 302.3 s |

The recording: written 17:19:03 UTC, SHA-256 `45cc7253feae5b8495e391caf16b3e9c04dff852c79982942488f46f8f042f52`, 40 keys, tag `v1.4.0`, browser `chrome`, 5 dials all loopback, no `nulo:e2e:` key, the only plaintext URLs those dials, no `0x` plaintext. Against `v1.3.0.storage.json` (#2066): the same key families and counts; `nulo:ui:whatsNewSeen` is `"1.4"`. Its dApp session was made between 17:15:23 and 17:19:03, so it expires on 2026-12-22 between those times, and the replay refuses it from about 2026-12-22 17:05 UTC.
