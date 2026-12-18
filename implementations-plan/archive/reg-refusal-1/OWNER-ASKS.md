# Owner asks: reg-refusal-1

## OA-1: a sender the wallet holds for another reason

**Surface:** what a dApp may do (no screen). Item 2 of decision page 218 says "registering a sender the wallet already holds spends nothing". This lane builds it as "a sender this app already registered spends nothing" (plan D1). The two readings differ only for an address the wallet holds because the person added it, another app registered it, or a backup restored it.

| Option | What an app sees | What it costs |
|---|---|---|
| **A. This app's own repeats only (built)** | Its second and later registrations of an address are free. A first registration of an address someone else added spends one. | Nothing new. Whether a registration is admitted still never depends on what the wallet holds, so no app learns anything about other apps or the person's senders. |
| B. Any sender the wallet holds | Also free: an address the person or another app added. | An app that used up its share learns, free and as often as it likes, whether any address it guesses is a sender in this wallet on this network (for instance another app's counterparty). Admission now reads the wallet's private state, which can fail or be slow. |
| C. This app's own repeats, plus the person's contacts | Also free: a contact's address. | The app can already read the contacts with the same address-book permission, so nothing new leaks; one more rule to keep, for a case no report has raised. |

**Recommendation:** A. It answers the reported case (an app registering its own counterparties on every load), and the alternatives either reveal other apps' activity (B) or add a rule nobody asked for (C).

Whichever option: an app that registered a sender before this build has no record of it. Under A its next registration of that address spends once more, or is refused if the app is already used up, and removing it returns nothing (the same as known limit #2061 for keyed registrations). Under B it would be free.
