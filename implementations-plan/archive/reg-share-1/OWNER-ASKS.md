# reg-share-1: owner asks

Context: decision page 218, item 1 (signed 2026-12-18) keeps the 128 total per profile and network and lets a person raise one app's limit from that app's page in Connected apps. Every frame is drawn from the wallet's real components at 400 px, light and dark, on sample data; the frames are kept outside the repository with the picture page. The figures in the copy are the ones measured on #2076 (Chrome, local network, one account and one token, medians); the copy promises no speed.

## Answers (decision page 219, signed 2026-12-18)

| Ask | Page 219 | Answer | State |
|---|---|---|---|
| O1 | item 1 | No option pressed; note: "(B) but: Below "Registrations" title, change the copy so it's one paragraph, not two. Also reduce the copy on the pop-up for raising it, it's too verbose." | Design B; its usage text (O1a) and confirm text (O1b) picked on page 223 |
| O2 | item 2 | No option pressed; note: "I think you can do something better than (B). Something more visual than a red text. Ask Gemini help if needed." | Redrawn in § Round 2 (O2r), picked on page 223 |
| O3 | item 3 | A | Closed: a disconnect keeps the raised limit |
| O4 | item 4 | A | Closed: "registrations" is a dotted term; glossary entry "Registration": "An address an app asks Nulo to watch, which adds work Nulo does after every new block." |
| O5 | item 5 | B | Closed: with the network's 128 used, the raise is off with "No limit can be raised while this network's 128 are used."; lowering stays available |
| Plan | item 6 | Approved | plan.md is the plan of record with these answers |

## Answers (decision page 223, signed 2026-12-18 19:44Z)

| Ask | Page 223 | Answer | State |
|---|---|---|---|
| O1a | item 1 | B, which is U2 here: "This app has used 30 of its 32 registrations on this network, and all your apps have used 41 of the 128 they share." | Closed: U2, "registrations" the one dotted term |
| O1b | item 2 | No option pressed; note: "(B) but don't mention "on our tests" why would a user care about that? Just tell them the result (it will slow down). Don't send me again the fixed copy, I trust you, take it as approved." | Closed: K2 without its test conditions, as the orchestrator fixed it on that note and the owner approved in advance: "Balances take about twice as long to update at 32 registrations as with none, and 5 to 7 times as long at 128. Lowering the limit later removes no registrations." Title "Raise this app's limit to 64?" and the buttons "Cancel" and "Raise to 64" stay |
| O2r | item 3 | A, which is D1 here: the two meters ("This app", "All your apps", status words, the red full bar with its glyph and "Used up", the hatched rest with a lock and "0 left" when the network's 128 are used) | Closed: D1, with a new `Meter` part in `@nulo/design` |

Two states the pictures did not draw follow the same rules: an app over its limit after "Set back to 32" keeps the true figures in the sentence ("This app has used 45 of its 32 registrations …") and its meter reads used up, capped at full; when the network has less room than the app, the meter hatches the part the app cannot reach and its status counts only what it can use.

The usage and confirm texts below are the first round's; the picked one-paragraph text and confirm text replace them.

Sample data: an app at `app.example`, on Testnet, that has used 30 of its 32; all apps have used 41 of the network's 128.

Text shared by the designs:

- **Usage**, on the page: "This app has used 30 of its 32 registrations on this network." and "All your apps have used 41 of this network's 128."
- **Confirm text**, in the existing confirm dialog, before Cancel and the raise button: "Your apps have used 41 of this network's 128 registrations and share the rest. Registrations can add work after every new block. In our tests with one account and one token, balances took about twice as long to update at 32 as with none, and 5 to 7 times as long at 128. Deleting this network or this profile clears that work. Lowering the limit later stops new registrations once the app reaches it, and removes none."

What the copy rests on: an update after a block took 1.6 to 2.1 times as long at 32 as with none, and 4.9 to 6.5 times at 128. A raise gives a higher limit, not room: other apps may already use what is left of the 128. A network reset clears the work too, but Nulo offers it only for a stale network other than Mainnet, never on demand, so the copy does not offer it. Deleting a network clears its work and keeps its counts. Two apps that register the same address count twice and add the work once, hence "can add".

## O1. The control on an app's page (answered: B; its copy open)

Where: Settings, Connected apps, one app's page, a new section "Registrations" below "Confirmation policy". Today the page shows no registrations.

- **A. Choose a limit.** Three choices under "This app's limit on this network": "32", "64" and "128", with the caption "32 is the standard." Picking a higher one opens the confirm: title "Raise this app's limit to 64?", the Confirm text, button "Raise to 64". Picking a lower one applies at once.
- **B. One step at a time.** A button "Raise limit by 32". It opens the confirm: title "Raise this app's limit to 64?", the Confirm text, button "Raise to 64". Once raised, a text button "Set back to 32" appears and applies at once. At 128 the button goes and a line reads "This app's limit is 128, the most a network allows."
- **C. One switch.** A row "Raise this app's limit to 128" with the description "When off, its limit is 32. All your apps share the network's 128." and a switch. Turning it on opens the confirm: title "Raise this app's limit to 128?", the Confirm text, button "Raise to 128". Turning it off applies at once.

**Recommendation: B.** It is the smallest step that can unblock the app, and each step shows the cost again beside the network's current use.

**Strongest case against B:** an app that needs 128 makes the person confirm three times, and the same dialog each time trains them to press through it. A shows the whole scale once; C is one decision.

## O2. Whether a person learns an app ran out (open: B sent back for something more visual)

Where: the same page. Today nothing in the wallet says so; the app gets "This app has no registrations left on this network."

- **A. Nothing**, as today.
- **B. A line on the app's page**, in error colour under the Usage lines, while the app's limit or the network's 128 is used up: "This app has no registrations left on this network." It reads the counts the page already shows, so it stores nothing.
- **C. A notice when the refused call arrives**: "Example App has no registrations left on this network." as a message in the open wallet (drawn) and, if the wallet is closed, as a line on Home until the person opens that app's page (not drawn). This needs a new stored marker and the rule that clears it.

**Recommendation: B.** It shows the fact where the person can act on it and stores nothing new.

**Strongest case against B:** the person sees it only if they open the page; the app has to send them there, which C does not need.

## O3. What a disconnect does to the limit (closed: A)

Where: no screen changes; a person notices it when they connect the app again.

- **A. Keep it**, as a disconnect keeps the app's used registrations today.
- **B. Set it back to 32** on disconnect (and on the emoji-check refusal and on expiry, which also end a session).

**Recommendation: A.** The count and the limit mean something only together. With B, a person who disconnects and reconnects an app to fix a problem, a common first step, finds it refused again with nothing on screen to say why.

**Strongest case against A:** a disconnected app keeps a raised limit that no page shows until it connects again, and the connect window does not mention it.

## O4. The word "registrations" (closed: A)

Where: the Usage lines of every design.

- **A. A dotted term** with the glossary entry "Registration": "An address an app asks Nulo to watch, which adds work Nulo does after every new block." (Glossary section Apps. The page then holds its two-term maximum, with "authorization".)
- **B. No dotted term.**

**Recommendation: A.** The word is new to a person, and the definition states the cost in one line.

**Strongest case against A:** it is developer language a definition only half fixes, and it spends the page's last dotted term.

## O5. The control once the network's 128 are used (closed: B)

Where: the same page, when all apps together have used 128 on this network. A raise then lets the app do nothing more.

- **A. Leave the control as it is**; a raise is saved and helps only if some of the 128 come back, which a registration with a key never does (deleting a network keeps the counts; a network reset clears the limit too).
- **B. Disable the raise** and show under it: "No limit can be raised while this network's 128 are used." Lowering stays available.

**Recommendation: B.** A press that cannot help should not be offered, and the line says why.

**Strongest case against B:** once a removed sender returns its count (decision page 218, item 2), some of the 128 can come back, and the person must return to raise the limit they could have set earlier.

## Round 2: the open copy and the indicator (pictures, 2026-12-18)

Fourteen scenes, light and dark, drawn like round 1 with design B and the sample app (30 of its 32; all apps 41 of 128). Gemini was asked for indicator ideas first, as the owner suggested; its answers were weighed, not followed (plan.md § Audit verdicts).

### O1a. The usage text as one paragraph

- **U1.** "This app has used 30 of its 32 registrations on this network. All your apps have used 41 of the network's 128."
- **U2.** "This app has used 30 of its 32 registrations on this network, and all your apps have used 41 of the 128 they share."
- **U3.** "On this network, this app has used 30 of its 32 registrations, and all your apps 41 of 128."

**Recommendation: U2.** One sentence, and the only wording that says the apps share the 128, which the shorter confirm texts leave to the page. **Against:** it wraps to three lines at 400 px; U3 is a line shorter. After "Set back to 32" an app can hold more than its limit, and each wording then reads "This app has used 45 of its 32 registrations"; the figures are true, and that state alone could read "has used 45 registrations on this network, over its limit of 32".

### O1b. A shorter confirm text

Title "Raise this app's limit to 64?" and the buttons stay. Round 1's text had 80 words and four facts: the network's current use, the measured slowdown, what clears the work, what lowering does.

- **K1** (one sentence, 26 words; drops the network's use, the figure at 32, the test conditions and what clears the work): "Lowering the limit later removes no registrations, and in our tests balances took 5 to 7 times as long to update at 128 as with none."
- **K2** (two sentences, 39 words; drops the network's use and what clears the work): "In our tests with one account and one token, balances took about twice as long to update at 32 registrations as with none, and 5 to 7 times as long at 128. Lowering the limit later removes no registrations."
- **K3** (three sentences, 55 words; drops the network's use): "Registrations can add work after every new block. In our tests with one account and one token, balances took about twice as long to update at 32 as with none, and 5 to 7 times as long at 128. Lowering the limit later removes no registrations; deleting this network or this profile clears their work."

**Recommendation: K2.** It keeps the measured cost with its test conditions and that lowering does not take it back; the network's use sits on the page above the button. **Against:** a person who regrets a raise is not told what clears the work; K3 says it.

### O2r. How the page shows that an app ran out

Each drawn in three states: room (30 of 32, 41 of 128), used up (32 of 32, 43 of 128), and the network's 128 used (30 of 32, 128 of 128, the raise off with O5's line). Error words are in `txt-danger`; red paints only glyphs, fills and borders; every state has a word or glyph besides colour.

- **D1. Two meters** under the paragraph: "This app" and "All your apps", each a flat bar with a status: "2 left" / "87 left"; a full bar red with a crossed square and "Used up"; with the network's 128 used, the app's unreachable rest hatched with a lock and "0 left". The figures stay in the paragraph; the meters add shape and status. Screen readers get each bar as a meter ("30 of 32 used, 2 left"). Needs a new Meter part in `@nulo/design` with its tests.
- **D2. A badge** beside "Registrations": "2 left"; "Used up" with a crossed square; "All 128 used" with a lock (the network first, since it is why the raise is off). Existing Badge; a screen reader hears "This app's registrations: used up".
- **D3. A banner** only when none is left: the error Banner with the app's own refusal sentence, "This app has no registrations left on this network.", in `txt-danger`; nothing with room. Existing Banner; its glyph must be hidden from screen readers.

**Recommendation: D1.** It shows how full both limits are before the app runs out, and its network row explains a disabled raise. **Against:** the costliest (a new design part, about 70 px on every app page even at low use), and two bars of different scales can read as two budgets; D2 says every state in one badge at no height.
