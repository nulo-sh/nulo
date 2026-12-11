# extra-scopes-1: owner asks

Issue #2055. An app can give the wallet a contract together with that contract's own secret key (`registerContract` with a key). An auction app does this with one escrow per bid. To spend the escrow's funds in your transaction, the app names the escrow's address in the send's `additionalScopes`. Nulo refuses every address there that is not one of the accounts you approved for that app. So this kind of app cannot work on Nulo. Aztec's own wallets let any address through.

Whatever you pick, two things stay refused: your other accounts, and keys that another app registered. The red test in the plan pins both.

## Q1. Which addresses may an app name in a send's `additionalScopes`?

Surface: what an app may reach. Option B adds a line to the screen that asks you to approve an app's permissions.

- **A. Only contracts whose key the same app gave the wallet (recommended).**
  - The app observes: a send that names its own escrows reaches the approval window as usual. Naming anything else, your other accounts included, gets the same refusal as today. When the app asks for permissions, the answer repeats its `additionalScopes` request.
  - You observe: nothing new. The approval window shows the calls as today.
  - Stored: for each app, the list of addresses it registered with a key (32 at most per network), sealed with the registration count the wallet already keeps. It is never in a backup and never in a log.
  - Why: the app already holds those keys and could spend that state without the wallet. So the wallet grants it nothing new, and nothing of yours is reachable.
- **B. As A, and you approve the addresses in the permissions window.**
  - The app observes: as A, but it must ask for the escrow addresses (or for "all mine") when it asks for permissions. A new escrow needs a new approval, unless you approved "all mine".
  - You observe: a new line under the transaction permission, for example "May also use the private funds of 0x12ab…9f3c, 0x77de…01aa" or "May also use contracts this app registers with their own keys". That is a screen change, so it needs your sign-off on the wording.
  - Stored: A's list, plus the approved addresses on the permission.
  - Why not: you cannot judge an escrow address, and the approval protects nothing of yours, because the app holds the key anyway.
- **C. Any address whose key the wallet holds, except your own accounts.**
  - The app observes: as A, with no record kept.
  - You observe: nothing new.
  - Why not: an app could name another app's escrow and read or spend it through your transaction. This crosses the line the program set: no app uses keys that another app registered.
- **Keep refusing.** Nothing changes. The auction pattern stays impossible on Nulo, and #2055 is closed as a known limit.

## Q2. Does registering the same contract again use up one of the app's 32 registrations?

Today every keyed registration, a repeat included, uses one of the app's 32 per network, for good. An app that registers its escrows again on each page load runs out after a few visits. Then its sends fail, because it cannot register a new escrow.

- **Keep as is.** The app must remember what it registered.
- **A repeat of an address already in the app's own list (option A) is free (recommended if A).** Only a new address uses one of the 32.

## Q3. When you disconnect an app, does its list of escrows end?

- **Keep it (recommended).** The app holds the keys anyway. The list ends with the network or the profile.
- **End it.** After reconnecting, the app registers its escrows again. Each one then uses another of its 32, unless Q2 makes repeats free.

The full analysis is in `plan.md` (§ Options, § Security & Adversarial Considerations).
