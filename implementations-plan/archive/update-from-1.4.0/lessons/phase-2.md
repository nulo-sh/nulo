# Phase 2: the runs, 2026-12-15

Every run at retry 0, through `e2e:agent` (live) or `test:e2e` (replay), with no rerun. Chrome 155.0.8059.79 (Puppeteer's pin), Firefox 158.0 (the suite's pin). Each started with `git status --porcelain -- apps/extension` empty, but the untracked recording before its commit, and with load1 under 150 but the Firefox replay: its bounded wait for the load ran out at load1 285 (other leads' runs) and the run started anyway. It passed; a run under that load is a harder condition, not a weaker proof. No URL was copied from a log.

## At `bc41e06bb` (candidates `1.4.0.1` naming it)

| Run (UTC) | Outcome | Wall-clock |
|---|---|---|
| Live, Chrome, `NULO_E2E_UPDATE_RECORD=1`, 17:15:23-17:20:41 | 2 passed: 141.2 s, 78.7 s | vitest 302.3 s |

The recording: written 17:19:03 UTC, SHA-256 `45cc7253feae5b8495e391caf16b3e9c04dff852c79982942488f46f8f042f52`, 40 keys, tag `v1.4.0`, browser `chrome`, 5 dials all loopback, no `nulo:e2e:` key, the only plaintext URLs those dials, no `0x` plaintext. Against `v1.3.0.storage.json` (#2066): the same key families and counts; `nulo:ui:whatsNewSeen` is `"1.4"`. Its dApp session was made between 17:15:23 and 17:19:03, so it expires on 2026-12-22 between those times, and the replay refuses it from about 2026-12-22 17:05 UTC.

## At `T` = `026eb96dc` (the recording `9519b46dc` merged with `dev` at `26a3eaac6`; candidates `1.4.0.1` naming it)

| Run (UTC) | Outcome | Wall-clock |
|---|---|---|
| Live, Chrome, 17:24:00-17:29:02 | 2 passed: 139.6 s, 80.8 s | vitest 285.8 s |
| Live, Firefox, 17:29:15-17:36:24 | 2 passed: 193.5 s, 155.6 s | vitest 413.9 s |
| Replay, Chrome, 17:45:39-17:47:09 | 4 passed: 36.7, 17.8, 15.1, 15.8 s | vitest 88.6 s |
| Replay, Firefox, 17:56:27-17:59:05 | 4 passed: 59.1, 31.9, 19.8, 20.8 s | vitest 147.6 s |

- The replay's first case took its no-takeover branch: the recording's Testnet chain is this build's seed (`seeds.ts` one blob at the tag and `dev`).
- Like for like on Chrome, the populate-and-update test took 141.2 s and 139.6 s from v1.4.0, against 142.0 s from v1.3.0 on the 1.4.0 candidate (#2066). These specs are opt-in and run in no CI lane, so no suite's wall-clock changes.

## At `T2` = `36c74c3d8` (`origin/dev` at `e18514c70` merged: #2070 changed `packages/aztec-runtime/src/pxe/`, so the candidate changed; rebuilt, every run redone)

| Run (UTC) | Outcome | Wall-clock |
|---|---|---|
| Live, Chrome, 18:08:02-18:14:01 | 2 passed: 148.3 s, 98.3 s | vitest 342.4 s |
| Live, Firefox, 18:14:31-18:21:35 | 2 passed: 198.7 s, 130.6 s | vitest 407.9 s |
| Replay, Chrome, 18:21:35-18:22:39 | 4 passed: 25.8, 13.3, 8.8, 11.0 s | vitest 63.1 s |
| Replay, Firefox, 18:22:39-18:24:04 | 4 passed: 35.3, 19.0, 11.5, 13.8 s | vitest 84.5 s |

Each started with load1 under 150. `lint`, `typecheck:all` and `test:all` (18 workspaces; the extension 1072 files, 19,482 tests) green at `T2`.
