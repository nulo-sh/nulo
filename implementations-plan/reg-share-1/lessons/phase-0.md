# Phase 0: planning and pictures

## Consults

- Codex plan audit (`gpt-6.1-sol`, high, read-only), session `01a289cc-4cab-7252-badf-2352826e56ff`: approve with changes, 8 findings. Resumed once for verification: approve with changes, 4 findings. Every adopted and rejected finding is in plan.md § Audit verdicts.
- Gemini plan audit: `GEMINI: answered (neon high rev=7f5d8a9-dirty in=299334 out=43720 cached=3030022 tools=78 5m59s tree=changed)`. Approve with changes, 7 findings.
- Gemini verification (resume): `GEMINI: answered (neon high rev=7f5d8a9-dirty in=32558 out=13216 cached=1270290 tools=9 1m51s)`. Approve, 3 nits.
- `-dirty` is this plan's own untracked files. The audit's `tree=changed` is the frame capture: its kit was copied into an untracked `apps/extension/capture/` for the run and removed after it, and that copy existed at the call's closing fingerprint. `git status` and `git diff` afterwards showed only this plan's files; the git config, `info/exclude` and hooks listing showed no change.

## Attempts

- Frames: a Vite dev server over the app's own config, with the page's four service clients, the app store and the glossary swapped for fakes, rendered by Puppeteer at 400 px, 2x, light and dark. The page's real components render; only the Registrations section is scratch. Transient `ERR_NETWORK_CHANGED` loads on the loaded host were absorbed by the capture's per-frame retry.
- A string splice into the scratch page matched an earlier `</ItemsContainer>` and produced an empty match, so the replace inserted text between every character. Regenerating the page from the real one with a generator script that asserts each anchor occurs once fixed it; every frame was re-captured from the regenerated page.
