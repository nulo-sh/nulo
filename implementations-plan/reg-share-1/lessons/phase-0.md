# Phase 0: planning and pictures

## Consults

- Codex plan audit (`gpt-6.1-sol`, high, read-only), session `01a289cc-4cab-7252-badf-2352826e56ff`: approve with changes, 8 findings. Resumed once for verification: approve with changes, 4 findings. Every adopted and rejected finding is in plan.md § Audit verdicts.
- Gemini plan audit: `GEMINI: answered (neon high rev=7f5d8a9-dirty in=299334 out=43720 cached=3030022 tools=78 5m59s tree=changed)`. Approve with changes, 7 findings.
- Gemini verification (resume): `GEMINI: answered (neon high rev=7f5d8a9-dirty in=32558 out=13216 cached=1270290 tools=9 1m51s)`. Approve, 3 nits.
- `-dirty` is this plan's own untracked files. The audit's `tree=changed` is the frame capture: its kit was copied into an untracked `apps/extension/capture/` for the run and removed after it, and that copy existed at the call's closing fingerprint. `git status` and `git diff` afterwards showed only this plan's files; the git config, `info/exclude` and hooks listing showed no change.

## Attempts

- Frames: a Vite dev server over the app's own config, with the page's four service clients, the app store and the glossary swapped for fakes, rendered by Puppeteer at 400 px, 2x, light and dark. The page's real components render; only the Registrations section is scratch. Transient `ERR_NETWORK_CHANGED` loads on the loaded host were absorbed by the capture's per-frame retry.
- A string splice into the scratch page matched an earlier `</ItemsContainer>` and produced an empty match, so the replace inserted text between every character. Regenerating the page from the real one with a generator script that asserts each anchor occurs once fixed it; every frame was re-captured from the regenerated page.

## Round 2: copy and indicator pictures

- Gemini ideas consult (`run-gemini.sh`, `gemini-4-neon`, high): `OK: gemini-4-neon in=3850 cached=0 thought=? out=16292 total=20142`. Five indicator ideas with weaknesses and traps; weighed in plan.md § Audit verdicts.
- Codex review (`gpt-6.1-sol`, high, read-only), session `01a28a13-dc85-7f83-93ec-0d8eef82fbe8`: approve with changes, 6 findings. Resumed once: approve with changes, 3 findings, all adopted.
- Gemini review: `GEMINI: answered (neon high rev=a609a16 in=374127 out=36781 cached=1660934 tools=65 5m2s)`. Approve with changes, 11 findings.
- Gemini verification (resume): `GEMINI: answered (neon high rev=a609a16 in=33093 out=7927 cached=852643 tools=21 1m11s)`. Approve with changes, 3 findings, all adopted.
- Neither Gemini call changed the tree; `git status` stayed clean.
- A Vue text node that starts with a comma after a component on the line above renders " ," (whitespace condensing keeps one space); keep the punctuation on the component's line. The fixes of the verification round changed no pixel: every recaptured frame was byte-identical to its verified copy.
