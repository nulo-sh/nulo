# extra-scopes-1: owner asks

Issue #2055. An app can give the wallet a contract together with that contract's own secret key (`registerContract` with a key). An auction app does this with one escrow per bid. To spend the escrow's funds in your transaction, the app names the escrow's address in the send's `additionalScopes`. Nulo refuses every address there that is not one of the accounts you approved for that app. So this kind of app cannot work on Nulo. Aztec's own wallets let any address through.

Under A and B, two things stay refused: your other accounts, and keys that another app registered. The red test in the plan pins both. C lets the second one through.

## Q1. Which addresses may an app name in a send's `additionalScopes`?

**Answered 2026-12-11: B.** The owner: "B: own keys, listed (Recommended)".

Surface: what an app may reach. Option B adds a line to the window where you approve an app's permissions.

- **A. Contracts whose key the same app gave the wallet.**
  - The app observes: a send that names its own escrows reaches the approval window as usual. Naming anything else, your other accounts included, gets the same refusal as today. The permission the app gets back cannot say this rule in Aztec's format. Whatever it says, it misstates what the wallet allows.
  - You observe: nothing new.
  - Stored: for each app, the list of addresses it registered with a key (32 at most per network), sealed with the registration count the wallet already keeps. It is never in a backup and never in a log.
- **B. As A, and only for the calls whose permission lists them (recommended).**
  - The app observes: when it asks for permissions, it adds the escrows to the call's permission, or "all of mine" (`'*'`). A send that names its own escrow reaches the approval window when every call in it has that permission. An app whose permission covers every call (`'*'`) must ask again with the escrows listed. The permission it gets back says exactly what the wallet allows. An app with one escrow per bid asks for "all of mine" once.
  - You observe: one new line under that call's permission. A wording to approve or change: "Can also use the funds of contracts this app registered with their own keys." That is a screen change, so it needs your sign-off. (Q5 settled the wording: B.)
  - Stored: A's list, plus that field on the stored permission.
  - Why recommended: Aztec's standard puts this permission on the call's permission. B is that standard, with your other accounts and other apps' keys always kept out.
- **C. Any address whose key the wallet holds, except your own accounts.**
  - The app observes: as A, with no record kept.
  - You observe: nothing new.
  - Why not: an app could name another app's escrow and read or spend it through your transaction. That crosses the line: no app uses keys that another app registered.
- **Keep refusing.** Nothing changes. The auction pattern stays impossible on Nulo, and #2055 is closed as a known limit.

What the app's key gives it, under every option: it can already read the escrow's funds without the wallet. To move them it still needs the escrow's own rule, which for this escrow is a call from the auction contract. The wallet adds only your call, which you approve per send, as today.

## Q2. Does registering the same contract again use up one of the app's 32 registrations?

**Answered 2026-12-11: a repeat is free.** Asked with Q3 and Q4 as one question, the three recommendations spelled out; the owner: "Yes, all three (Recommended)".

Today every keyed registration, a repeat included, uses one of the app's 32 per network, for good. An app that registers its escrows again on each page load runs out after a few visits. Then it cannot register a new escrow.

- **Keep as is.** The app must remember what it registered.
- **A repeat of an address already in the app's own list is free (recommended).** Only a new address uses one of the 32.

## Q3. When you disconnect an app, does its list of escrows end?

**Answered 2026-12-11: keep it.** Using it again still needs the person's approval. The owner: "Yes, all three (Recommended)".

- **Keep it (recommended).** The app holds the keys anyway. The list ends when the network is reset or the profile is deleted. A network you delete and add back keeps it, as it keeps the app's sessions and counts today.
- **End it.** After reconnecting, the app registers its escrows again. Each one then uses another of its 32, unless Q2 makes repeats free.

## Q4. An app that already used its 32 before this change has no list. Accept that as a known limit?

**Answered 2026-12-11: accept.** It stays stuck until a network reset; known limit #2061. The owner: "Yes, all three (Recommended)".

Its old registrations left no record of which addresses they were, so it cannot name them and cannot register more.

- **Accept (recommended).** Whether any app is in this state is unknown; a network reset clears it.
- **Give such apps a fresh allowance once.** That needs a migration of the stored counts, a plan of its own.

## Q5. The line in the permission window

**Answered 2026-12-11: B.** Shown the rendered captures of the three wordings in both themes, the owner: "B (Recommended)". The window now reads "Can also use funds held in contracts this app added with their own keys."

Surface: the window where you approve an app's permissions, the "Always asks you first" group. When the app asks for a transaction permission that may use its own escrows (`additionalScopes` on a call's pattern), the "Every transaction, on …" row gets one sentence under its title. Before this change the row has none. Nothing else on the window changes, and no other screen shows it: Settings → Connected Apps does not draw this row.

The build shipped wording A, as the plan proposed, until you chose. Rendered captures of the row, before and with each wording, in both themes, and of the whole window with A, are with the orchestrator (`row-before-*.png`, `row-after-{A,B,C}-*.png`, `capabilities-keyed-scope*.png`).

- **A. "Can also use the funds of contracts this app registered with their own keys."** The plan's wording. Exact, but "registered" is a word the window uses nowhere else.
- **B. "Can also use funds held in contracts this app added with their own keys." (recommended)** The same meaning, with the verb the window's contracts row already uses ("Add contracts to your wallet").
- **C. "Can also use funds held in this app's own contracts, never your other accounts."** Plainer, and it states the boundary. It leaves out that only contracts with keys of their own count, so it says slightly more than the wallet allows.

Under each, the row keeps its title and adds the sentence in the row's smaller, grey secondary text below it. At the window's width every one of the three wraps to two lines, so the row grows by two lines of text; nothing else moves but the rows beneath it. A simulation permission with the same field gets no line: the app holds those keys, so the simulation shows it nothing it could not read itself. Say if you want the line there too.

The full analysis is in `plan.md` (§ Options, § Security & Adversarial Considerations).
