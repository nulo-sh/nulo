# Phase 0: planning

- 2026-12-15, recon by hand, no Explore agent: `git diff --stat v1.4.0 7f1fd7bef` outside tests, docs, CI and plans holds only #2067's PrivateFPC path record, so v1.4.0 is `dev`'s product source and every candidate-side helper drives it. The release-side code paths a v1.3.0-to-v1.4.0 change could reach were read against the tag one by one (recon.md § What moved), from the tag's `CHANGELOG.md`.
- 2026-12-15, v1.4.0's zips: checked four ways (recon.md). The hosts were read from `assets/seeds-uIQKtDb6.js` with every URL cut to its host; `network-endpoints.ts` compared by blob id only.
- 2026-12-15, review proportion: bounded work (the lane brief), so one Codex pass and one Gemini run on one prompt file over the plan and the completed diff, no Opus leg and no separate plan audit.
