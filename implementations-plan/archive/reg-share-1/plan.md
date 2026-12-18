---
plan: reg-share-1
tier: light
status: delivered (one draft PR against dev, #2094, merge pending)
base: dev @ 7f5d8a937
trunk: dev
driver: claude-code
claude_model: opus
codex_model: sol
gemini_model: neon
code_review: off
explainer: off
eli5_mode: skipped (orchestrator-owned)
post_implementation_standard: implementations-plan/README.md § Post-implementation standard, at 7f5d8a937
---

## Outcome

- **Date:** 2026-12-18.
- **Status:** delivered as the single draft PR #2094 against `dev`, with this close-out as its final commits; it merges on the orchestrator's word. It closes #2083; #2076 stays the owner's to close, with a comment.
- **Shipped:** item 1 of decision page 218, with the picks of pages 219 and 223. A person raises one app's limit on a network to 64, 96 or 128 from its Connected apps page, after the confirm with the page 223 text, and sets it back to 32 at once; the 128 stay shared by every app. The limit lives in an optional `shares` map of the sealed counts row (additive stamp 9), written only by `DappSessionService.setRegistrationShare`, which takes the app, the chain and the profile from the stored session. The page shows the U2 sentence and the D1 meters, on a new `Meter` part in `@nulo/design`; the glossary gains "Registration". The legacy seal pass judges the text it seals.
- **Review:** as § Audit verdicts records: Codex and Gemini on the plan and on both rounds of pictures; on the build, Codex over six rounds to approve, and a fresh Opus session in place of the Gemini leg, which was out of quota.
- **Gates:** `lint`, `typecheck:all`, `test:all` and `check:plans` green locally at the implementation head; red proofs in `lessons/phase-1.md`. Network e2e on Chrome: `connect-verify-mismatch` at that head, four specs (407 s) before the review fixes. Smoke on Chrome: two specs (128 s). No e2e scenario added.
- **Deviations:** B1 to B7 in § Build record.
- **Dispositions:** O1 to O5, O1a, O1b and O2r as `OWNER-ASKS.md` records. The session lock around the setter stays rejected (§ Audit verdicts); the reset race it would also have closed is closed by B6.
- **Known limits:** #2091 (an open page shows the counts read at its last open or press), closed as not planned. #1052 (a sealed row's rollback) applies to this row.
- **Open items:** none.
- **Lessons:** the private Aztec install went to the `e2e-testing` skill; none promoted to `lessons.md`, which stands at 8,148 of 8,192 bytes.
- **Seeds retired:** never run the `/goal` and `/loop` lines in § Post-implementation and delivery.

# A person gives one app more of the network's registrations

## Decision

Decision page 218, item 1, signed 2026-12-18 (issues #2076, #2083): "Keep the 128 total, and let a person give one app more of it from that app's page in Connected apps. The slowdown is the one they chose, still bounded at 128." The owner also asked whether a dApp can unregister, to free a count: no (Fact F6).

Decision page 219, signed 2026-12-18, answered the asks (quoted in `OWNER-ASKS.md` § Answers): O1 design B, with the usage text as one paragraph and a shorter confirm text, both to be picked from pictures; O2 sent back for "something more visual than a red text", to be picked from pictures; O3 A; O4 A; O5 B; item 6 approved this plan as the plan of record. Decision page 223, signed 2026-12-18 19:44Z, picked them (`OWNER-ASKS.md` § Answers, page 223): item 1 U2, item 2 K2 without its test conditions, item 3 D1.

**UI impact**: Settings, Connected apps, one app's page gains a "Registrations" section: the one-paragraph usage text with "registrations" dotted (O4 A), "Raise limit by 32" and "Set back to 32" (O1 B), the two meters "This app" and "All your apps" with their status words (O2r D1), and with the network's 128 used the raise off under "No limit can be raised while this network's 128 are used." (O5 B). The raise opens the existing confirm dialog with the picked text. Before: the page shows no registrations. After: as drawn in frames r2-u2, r2-m-room, r2-m-full, r2-m-net and r2-k2, the confirm with the page 223 text. Settings, Glossary gains the entry "Registration" (O4 A). No other screen changes; no dApp-visible change.

## Outcome & Quality Bar

- **For whom**: a person whose app (an escrow per deal, for one) is refused at its 33rd registration and who chooses to let it go on; and every other person, who must see no change.
- **Excellent**: before the press, the person reads how far the app's limit rises, that other apps share what is left of the 128, what it costs in measured terms, and what lowering and removing do. No dApp call, capability, message or window can change any app's limit. Every refusal the wallet makes today still happens.
- **Good enough**: no per-app reservation of the 128, no new dApp-visible signal, no figure other than the owner's.

## Assumptions

**Facts**
- F1. The counts live in one sealed row per profile, root `nulo:core:dappRegistrations`: per chain `total`, `apps[origin]` and the optional `keyed[origin]` (`apps/extension/src/wallet/services/dapp-session/registration-allowance.ts:20-28`; `wallet/storage/stores.ts:193`; `wallet/storage/stored-shapes.ts:246`). `keyed` arrived as an additive stamp, the last in `stored-shapes/snapshot.json`.
- F2. `admit` refuses when `apps[origin] >= 32` or `total >= 128`, under one `Lock`, before anything is written; a keyed address already on the app's list spends nothing and is never refused (`registration-allowance.ts:88-105`). Its only caller is the registration executor, for a dApp's keyed `registerContract` and its `registerSender` (`execution/registration-executor.ts:160-170, 216-222`).
- F3. A session is per `(origin, chainId, profileId)` (`dapp-session/spec.ts:66-73`), origin = `dappMetadata.url` (`service.ts:253`), the counts' keys too. The schema types `url` optional and `chainId` any string (`spec.ts:98-105`), so the setter validates both.
- F4. Disconnect, refusal and expiry delete session rows only; the counts stay (`service.ts:456-568`). A network reset calls `clearChain` (`service.ts:585`, from `network-reset/service.ts:547`); it runs only for a stale non-Mainnet network, never on demand (`network-reset/service.ts:88, 386-394, 460`). Removing a network clears its PXE state but keeps the counts, by design (`network/service.ts:680, 1309`; `dapp-session/service.ts:570-574`). A profile deletion calls `purgeProfile` (`service.ts:612`).
- F5. Neither the counts nor sessions are in a full backup: no slice carries them (`services/backup/backup-migration-registry.ts:204-227`), and `DappSessionService` inherits the `null` backup.
- F6. No dApp can unregister. `Wallet` in aztec.js 6.0.0 and 6.2.0 has `registerSender`, `registerContract` and `registerContractClass` and no removal (`src/wallet/wallet.ts`; 6.2.0 read from its published tarball). PXE 6.0.0 and 6.2.0 remove only tagging-secret sources, a sender among them (`removeTaggingSecretSource`, `pxe.ts:996-1000`), never an account. So a keyed registration's cost, and its count, cannot come back today: an upstream dependency, recorded here; nothing is drafted for upstream.
- F7. A service method is reachable only from the extension's own contexts: the port must pass `isTrustedInternalSender` (`packages/extension-messaging/src/core/sender-auth.ts:17-23`) and the method must be in `rpcMethods` (`core/base-service.ts:101-108`). The manifest has no `externally_connectable` and no web-accessible page. A dApp reaches the wallet only through the content script's five envelope types (`wallet-sdk/content-script-validator.ts`) and the dispatcher's twenty methods (`packages/wallet-bridge/src/method-descriptors.ts`).
- F8. Measured on #2076 (Chrome, local network, one account and one token, a loaded shared host; medians): a balance update after a block took 1.4–1.8 s with no registrations, 2.4–3.8 s at 32 and 8.9–9.4 s at 128, so 1.6–2.1 times and 4.9–6.5 times the empty wallet's. Keyed and sender registrations cost alike; keyless ones add nothing.

**Inferences**
- I1. Lane reg-refusal-1 lands first: running out answers `-32005`, `REGISTRATIONS_USED_UP`, "This app has no registrations left on this network.", and a repeat sender stops counting. If it adds a field to the counts row, this plan's post-seal guard covers that field too, and its stamp follows theirs.
- I2. A limit that only bounds (a ceiling) is what the owner signed: his option read "up to the network's remaining total, only where the person allowed it".

**Asks** (pages 219 and 223, all closed): O1 B; O1a U2, the usage text "This app has used 30 of its 32 registrations on this network, and all your apps have used 41 of the 128 they share."; O1b the confirm text "Balances take about twice as long to update at 32 registrations as with none, and 5 to 7 times as long at 128. Lowering the limit later removes no registrations." (page 223, item 2: K2 with "In our tests…" dropped on the owner's note, approved without a redraw); O2r D1, the two meters; O3 A (a disconnect keeps the limit); O4 A (dotted term, glossary "Registration"); O5 B (the raise off while the network's 128 are used, lowering available). Not drawn, built by the same rules: an app over its limit keeps the true figures ("45 of its 32") and its meter reads used up, capped at full; with less room on the network than in the app, the meter hatches what the app cannot reach and its status counts only what it can use.

## Architecture & Implementation

**Storage.** One optional field in the counts row, per chain: `shares?: Record<origin, number>`, the most that app may use there; absent means 32. It sits beside `apps` and `keyed` because the check reads all three under one lock, and it lives exactly as long as the counts (F4): `clearChain` and `purgeProfile` remove it with no new code. Rejected: a field on the session row (a disconnect deletes the row while the count stays, and the check would need a second store and lock); a new key family (a fourth lifecycle for one number).
- `ChainCountsSchema` gains `shares: z.record(z.string(), count).optional()`: an additive stamp, as `keyed` had (CLAUDE.md § Persisted-storage shape changes), its printed pin, and a sealed `dappRegistrations.shares` golden.
- The effective limit: with `shares = chain.shares ?? {}` and `v = shares[origin]`, it is `Object.hasOwn(shares, origin) && Number.isInteger(v) ? min(max(v, 32), 128) : 32`, so a row without the field reads 32, no stored value lowers an app below 32 or lifts it past the total, and an inherited key reads as absent.
- `shares` postdates the seal, like `keyed`: `read()` drops both from a plaintext row, and the legacy seal skips a plaintext row holding either. The skip judges the candidate text being sealed, not an earlier read: `SealedEntityStorage.sealLegacy`'s `skip` receives `(naturalId, text)`, which closes the same gap for `keyed` today.

**Check.** `admit` refuses when `apps[origin] >= limit(origin)` or `total >= 128`. The total stays first come, first served: limits may sum past 128 and reserve nothing (I2). The refusal is reg-refusal-1's, unchanged.

**Writer.** `RegistrationAllowance.setShare(profileId, chainId, origin, share, assertLive)` under the same lock; it validates `share` itself, and 32 deletes the key (and an empty `shares`). `DappSessionService.setRegistrationShare(sessionId, share)`, in `rpcMethods` and the client, mirrors `setEverySite` (`service.ts:173-183`):
- validates `sessionId` and `share` (an absolute value, one of 32, 64, 96 and 128 under design B, never a step, so two presses cannot add twice);
- `ensureInitialized`, then `captureExecutionFence` (refuses a locked wallet), reads the session through the MAC-checked store, refuses an expired one, refuses `session.profileId !== fence.profileId` (`SessionEndedError`), and refuses a session without a non-empty `url` or a canonical integer `chainId`;
- passes `() => deletion.assertCurrent(fence.profileId, fence.epoch)` as `assertLive`, so a write a profile deletion overtook writes nothing;
- takes origin, chain and profile from the session row, never from an argument.
It returns `{ used, limit, networkUsed, networkTotal }`, which `getRegistrationUse(sessionId)` also returns after the same checks. A session deleted between its read and the write leaves a limit for a disconnected app: the end state O3 A keeps anyway.

**Page.** `popup/pages/settings/connected-apps/[id].vue` gains design B's section: "Raise limit by 32" sets the next of 64, 96 and 128 through `useConfirm` without `irreversible` (a raise can be lowered; the dialog reads "Action required", as drawn); "Set back to 32" shows once raised and applies at once; at 128 the raise goes and "This app's limit is 128, the most a network allows." shows; with the network's 128 used the raise is disabled with O5 B's line and lowering stays. Copy is the owner's pick, verbatim; "registrations" is a dotted term (O4 A).

**Files**: `registration-allowance.ts` (+test), `storage/sealed-entity-storage.ts` (+test, the `skip` text), `dapp-session/{service.ts,client.ts,spec.ts}` (+`service.test.ts`), `execution/register-counts.composition.test.ts`, `stored-shapes/{snapshot.json,goldens.json,pins.ts}`, `[id].vue` (+test), `utils/glossary.ts`, `utils/glossary.test.ts` and `popup/pages/settings/glossary.test.ts` (O4 A), the O2 pick's files (a new `@nulo/design` primitive with its tests if the pick needs one), `src/manifest.test.ts` (one line), `packages/wallet-bridge/README.md` (one sentence on the limit).

**Alternative not taken**: reservations (limits summing to at most 128). It guarantees an app its limit, but needs a rule for what other apps' earlier use does to a reservation; the owner's text promises no guarantee.

## Security & Adversarial Considerations

**Threat**: a dApp (a connected origin, or a page that never connected) wants a higher limit for itself or another origin. Its capabilities: every dispatcher method with any arguments, `requestCapabilities` with any capability object, any content-script envelope, any window the wallet opens for it, scripting its own page, and asking the person.

| Path the app tries | Why it fails | Test |
|---|---|---|
| A dispatcher method (`registerContract`, `registerSender`, `batch`, …) | `assertKnownMethod` admits the twenty; `admit` is the only writer they reach, and it never writes `shares` | T3, T9 |
| `requestCapabilities` naming a registrations capability | Capabilities persist into the session row only (`applyCapabilityDecision`); nothing in the check reads them | T9 |
| A message to `DappSessionService`'s port | The content script fails `isTrustedInternalSender` (F7) | `sender-auth.test.ts` |
| A window the wallet opens for it | Routes are the wallet's; no window calls `setRegistrationShare`; a scan pins its one caller | T10 |
| Loading or framing Settings; a cross-extension message | No web-accessible page, no `externally_connectable` | T11 |
| Asking the person to press | Allowed by design: the person decides, after the confirm states the cost | none |
| Another app's limit | Origin, chain and profile come from the session row, never an argument | T8 |

**Storage writer** (anything that can write `chrome.storage.local`): a sealed row's AAD binds root, key and profile (`sealed-entity-storage.ts:481-484`), so a limit cannot move between profiles; a planted plaintext `shares` or `keyed` never reads and is never sealed (T6); a forged value is clamped (T7). Existing limits, unchanged and not mitigated here: replaying an older sealed row at the same key restores older counts and limits (AES-GCM proves origin, not freshness), and deleting the row reads as no counts (`registration-allowance.ts:125-131`). Both need a writer the wallet does not defend against; a freshness store would be a new lifecycle out of proportion.
**Leak to dApps**: the wire shape does not change. An app learns its own limit by counting successes, and a higher limit gives it more room to probe the shared total; that inference exists today, since reg-refusal-1 answers both limits alike. Nothing new is logged at `warn` or above; no origin is logged.
**Concurrency**: `admit` and `setShare` read, merge and write under one lock, so neither loses the other's write (T12). The lock's five-minute force-release (`packages/wallet-core/src/utils/lock.ts:5, 85-89`) is an existing bound, unchanged.

## Phases

**Phase 1, storage and service** (after reg-refusal-1 merges). Tests, in `registration-allowance.test.ts` unless named:
- T1. A raised limit (64): admits pass up to it and the next refuses; control: a row without `shares`, the 33rd refuses.
- T2. Two apps at limit 128: the total still refuses at 128.
- T3. `admit` leaves `shares` byte-equal.
- T4. `setShare` refuses each class (below 32, above 128, not an integer, not one of 32, 64, 96 and 128) and writes nothing; 32 deletes the key; lowering below `used` refuses the next admit.
- T5. `clearChain` and `purgeProfile` remove the limits.
- T6. A plaintext row's `shares` and `keyed` read as absent; a plaintext row that gains `shares` after the seal pass first read it is still skipped (`sealed-entity-storage` test); control: a sealed row's read.
- T7. Stored 500 acts as 128, stored 1 as 32, an origin named `toString` as 32.
- T8 (`service.test.ts`). The write lands on the session's own origin and chain only; an unknown id, an expired session, a locked wallet, another profile's session, a missing `url` and a non-integer `chainId` each refuse; a deletion that overtakes the write leaves no row.
- T9 (`execution/register-counts.composition.test.ts`, real dispatcher, execution and session services, recording PXE). At 32 used, every dApp method and a crafted capability leave the limit unchanged and the 33rd keyed call refused; after the person raises it to 64, it passes.
- T10 (scan). `setRegistrationShare` has one production caller, `connected-apps/[id].vue`.
- T11 (`src/manifest.test.ts`). `externally_connectable` is undefined.
- T12. `admit` and `setShare` racing, in both orders, keep both writes.

Validation gate: `bun run lint`, `bun run typecheck:all`, `bun run test`, `bun run test:all`, the storage snapshot test green with the new stamp. Pass: exit 0; each new test red without its change, proved once on the base, except T11, which pins a property already true.

**Phase 2, the control** (after the O1a, O1b and O2r picks). Design B, the picked copy verbatim, the picked indicator with what round 2's review fixed (D1: a `Meter` in `@nulo/design` with `aria-valuenow` clamped to the limit, generated label ids and a polite status; D3: the Banner glyph hidden and the status region kept mounted, empty-hidden as `PublishLine.vue` does), the drawn `data-testid`s, the confirm, `[id].test.ts` cases (render, raise through the confirm, lower, the O2 and O5 states, a refused write in `txt-danger` text), the glossary entry. Validation gate: Phase 1's commands; `bun run --cwd apps/extension build-storybook` if an import moved; the network spec that opens the page, `tests/e2e/network/connect-verify-mismatch.test.ts`, and the smoke specs that open the Connected apps list, `apps/extension/tests/e2e/{type-roles,update-replay}.test.ts`, on Chrome; on Firefox too if the O2 pick adds a focusable element (focus). Screenshots in the PR. No e2e scenario is added: T9 proves the path at the composition layer.

## Build record (2026-12-18, on dev @ 2db1fd376, after #2085)

Deviations from the text above, each decided on the stronger argument:
- B1. The two limits and `REGISTRATION_LIMITS` live in `dapp-session/spec.ts` (re-exported by `registration-allowance.ts`), so the page reads them without the service module.
- B2. A refused write shows the page's existing failure toast, "Couldn't save this setting", which its other setter already uses; no copy was drawn for a `txt-danger` line, and a new line would be new copy.
- B3. The legacy-seal fix is as planned: `sealLegacy`'s `skip` receives `(naturalId, text)`, the text the commit seals. Demonstrated on the #2085 base: a `keyed` list planted after the pass's first read was sealed; with the fix it stays plaintext and unread (a temporary test, run against both).
- B4. T9 sends every `WalletSchema` method (the patched schema, so the four Nulo methods too) twice with a crafted argument, plus `requestCapabilities` and a `batch`; the limit stays absent and the 33rd call refused until the person raises it.
- B5. `Meter` derives its glyph and danger tone from `value`, `max` and `blocked`; the status word and the screen reader's reading come from the page's pure `registrationMeters`, which also builds the two undrawn states (an app over its limit; a network with less room than the app).
- Accessibility calls under the owner's 2026-10-19 delegation: the raise and the set-back are native buttons; a disabled raise leaves the Tab order and its caption says why; each bar is `role="meter"` named by its label's generated id, `aria-valuenow` clamped to the limit, with `aria-valuetext`; each status word is a polite `role="status"` region kept mounted; glyphs are `aria-hidden`; the confirm keeps its button as the only keyboard path.
- B6. The setter also refuses, under the counts' lock, a write whose session no longer exists: a network reset deletes the chain's sessions before it clears the counts, and a write that read its session first could otherwise land after the clear (`service.test.ts`, "a write a network reset overtook").
- B7. Focus never falls to the body after a limit write: the buttons stay enabled during a write (the handlers refuse a second press), and counts that take away or disable the control the person pressed move focus to the other control, else the title, unless the person has since moved it within the page. The raise records its control before it asks, since the confirm hands focus back on a timer the write can beat.
- Storage: stamp 9, additive, golden `dappRegistrations.shares`, on dev @ 2db1fd376.

## Post-implementation and delivery

Per `implementations-plan/README.md` § Post-implementation standard at 7f5d8a937, bounded work: one Codex and one Gemini pass over this plan and the diff, then targeted verification. One arc, one PR to `dev`; `Closes #2083` only if reg-refusal-1 did not; #2076 is the owner's to close. Rebasing on reg-refusal-1 re-stamps storage after its stamp (lessons.md, "Two branches append storage stamp N").

`/goal`: Build reg-share-1 as plan.md and the owner's answers in OWNER-ASKS.md say, Phase 1 then Phase 2, each gate green.
`/loop`: Check the PR's five required checks; on red, diagnose at the cause; on green, stop.

## Audit verdicts

Plan audit, 2026-12-18: Codex (`gpt-6.1-sol`, high) **approve with changes**; Gemini (`neon`, high) **approve with changes**. Both found no dApp path to the setter. Adopted, each checked against the tree:
- Lowering copy was false below the lower limit; "Allow 32 more" promised room the total may lack; the reset is never on demand and never on Mainnet; the cost ratios lacked their baseline (both). OWNER-ASKS copy rewritten; network use added to the confirm; O5 added.
- The legacy seal's skip judged an earlier read, so a planted plaintext row could be sealed (both; needs a storage writer racing unlock). The skip now judges the candidate text (T6).
- The setter lacked the execution fence, profile binding and `ensureInitialized` (both, demonstrated by trace). Now mirrors `setEverySite` (T8).
- `shares[origin]` without `Object.hasOwn` reads an inherited key; session `url` and `chainId` are loosely typed (Gemini). Guarded (T7, T8).
- The build must wait for every ask; `UI impact` line; T9's file; the e2e specs; glossary tests; `externally_connectable` unpinned; F2, F4, F5, F6 corrected; network deletion recorded (both).
- Absolute value, not a step (Gemini); a two-order race test (Codex). Adopted (T12).

Rejected or limited: Codex's measured seconds in the copy (the measurement report calls absolute times host-dependent; ratios with their baseline stay); Codex's serialising the session read through the write with the session lock (under O3 A the race ends where a disconnect ends anyway); a freshness store against row replay (recorded as an existing limit).

Verification round (each leg resumed once): Codex **approve with changes**; Gemini **approve**. Adopted: the limit's read guards a row without `shares` (Codex: `Object.hasOwn(undefined, …)` throws); T1, T4 and T9 follow the picked design's values, and T11 is exempt from red-on-base (Codex); "Each one adds work" became "Registrations can add work", since two apps registering one keyed address count twice and add one account (Codex, `pxe.ts:923-927`); the reset is offered for any stale non-Mainnet network, so the copy's reset note and its "That work stays until" sentence were rewritten (Codex); the e2e specs, the setter's return, the confirm without `irreversible` and the lock path (Gemini); "Deleting this network", the settings label (Gemini).

Round 2 (the open copy and the indicator), 2026-12-18. Gemini consult (`neon`, high) for indicator ideas: five ideas; taken: meters with a status word, a header badge, the trap that an app bar can show room while the network has none (hatched unreachable rest), and status priority; not taken: an effective-room card and a 128-slot pool bar (new layout for one fact; the pool bar needs a legend). Review: Codex (`gpt-6.1-sol`, high) and Gemini (`neon`, high) **approve with changes**. Adopted: K1 rebuilt to keep what lowering does (both); "removes none of them" became "removes no registrations" (both); K2 regained the test conditions (Codex); U2 regained its verb (Gemini); D3's sentence in `txt-danger` (Codex, CLAUDE.md § UI changes); the meter border on `--nulo-track` and `label-section` labels (Gemini, `theme-contrast.test.ts`, the design README); the meter value clamped and the unreachable rest hatched whenever the network has less room than the app (both); the badge shows the network first (Gemini); the live regions stay mounted (both); word counts corrected (Codex). Not taken: more frames (the page holds 14 scenes); "its 32" as a reservation (it names the limit; the over-limit wording goes to the owner); U3's gapped verb (kept as the shortest option). Verification (each leg resumed once): both **approve with changes**; adopted: the hatch pinned to the bar's end, the hidden badge prefix names the network when its 128 are used, the banner's status region carries a testid and hides when empty. The final frames are byte-identical to the verified ones.

Diff review, 2026-12-18 (bounded work: one pass, then targeted verification; details in `lessons/phase-1.md`). Codex (`gpt-6.1-sol`, high): **approve with changes**; the page read the counts once, so the raise stayed on while the network filled, and T9 never reached capability negotiation; both adopted with tests. Its verification found a regression (an older re-read replaced a set-back), adopted; then **approve**. Gemini (`neon`, high): unavailable for the diff (usage limit). A fresh Opus session read the plan and the diff in its place: **approve with changes**, three findings adopted with tests (focus fell to the body after a write; a failed re-read let the raise ask on old figures; a write could outlive a network reset's clear; B6, B7). Codex verified them over three resumed rounds, adopting a timing gap and then a regression of that fix, and closed on **approve**.
