# Owner asks — artifact-lines-1

Revision 2 of the plan, after your answers of 2026-12-11. Answered and withdrawn asks come first, with
your words; then the open ones, O7 first, each in plain words with options and a recommendation. The
plan proceeds on a recommendation only where the ask blocks nothing; Arcs 1–2 (the freeze work) depend
on none of the open asks.

## Answered

- **O1, how the wallet gets a later release's token code — answered.** "Download beside the list, but we
  should have one pointer per version, bc if not it will be huge." The plan now uses B: the signed list
  gets one entry per token contract version (class), naming one file; no code or pointer per token.
- **O5, your `private-fee-juice` package — answered.** "Read my previous answer", that is O6's: "I need to
  freeze the artifact on private-fee-juice, and just update it's javascript part." The plan's § Handoff
  lists, as data for your repository, the exact bytes every release must keep, the sentence in
  `canonical-deployment.json` to replace, and the test the package should carry. No session of this
  program touches that repository.
- **Approval — answered with a request to adjust.** "Read my previous messages, and adjust the plan if
  needed?" The plan is adjusted (revision 2) and asks for approval again.
- On timing, earlier the same day: "yeah, no bump until 6.2.0 aztec.js exists, but all the other work we've
  talked about (freezing artifacts) should go in either way. I had been postponing it." Arcs 1–2 ship now,
  on 6.0.0; the bump is not an arc.

## Withdrawn

- **O6, where the playground gets the PrivateFPC artifact — withdrawn.** "Do we then need to do this? If
  I'm the owner of private-fee-juice, maybe there is a better way? And actually I need to freeze the
  artifact on private-fee-juice, and just update it's javascript part. Thoughts? " The package stays, so
  the playground keeps importing it and the rule in `CLAUDE.md` stays as written. My thoughts are the plan's
  § PrivateFPC: your model works, the wallet adds pins that catch any byte change, and O8 is the one thing
  left to decide about the package.
- **O4, when a new token release enters the bundle — withdrawn.** Under B a new release enters the list,
  and every list publish already waits for your approval. Its Send-screen part moved to O12.

## Decided in the plan, yours to overrule

- **The 6.0.0 Token stays built into the extension.** All seven listed tokens use it, so a new install
  shows them with no download and offline. It costs about 3 % of the download, already paid.
- **It is frozen by holding `@aztec-foundation/aztec-standards` at 6.0.0, not by copying the file in.** The
  package has no dependencies and an npm version never changes; the same pins catch any change. This is
  your PrivateFPC reasoning applied to the Token.

## O7. The store-policy risk of downloading contract code, and when to build it (first)

Chrome's policy for current extensions says the full behaviour must be readable from the submitted
code, that fetched resources "must not contain any logic", and lists as a violation "Building an
interpreter to run complex commands fetched from a remote source, even if those commands are fetched as
data". Chrome's own help page says remote code means JavaScript or WebAssembly and "does not include data
or things like JSON". Firefox says add-ons must "not load remote code for execution". Nulo already runs
contract code that apps send, and declares it as data. A file from Nulo's own server, run in every wallet
without anyone connecting an app, is the case those sentences describe most directly. Nobody knows what
the reviewers will say until asked, and a rejected update blocks every later update until it is fixed.

- **A (recommended): freeze now, ask first, build when it is needed.** Ship Arcs 1–2 now. Put the question,
  with the drafted store text, to Mozilla's reviewers and to Chrome's developer support. Build the download
  (Arcs 3–5) only when the first later token release exists and both stores have answered yes; silence is
  not a yes, and without one you choose again between B and C. Today no later token release exists, so
  nothing is lost by waiting.
- **B: build it right after the freeze.** Test it with the 6.0.0 Token served as if it came from the list,
  in a test-only build. Declare it at the next store submission and accept the rejection risk.
- **C: freeze now, and build later releases' Tokens into the extension instead** (the plan's first
  design) if a store objects. The list format from Arc 3 would then go unused.

## O8. What your fee package declares when the Aztec line moves

A test install showed that Bun, at the version this repository uses, does not create a second copy of
Aztec when a package asks for exactly 6.0.0 but the wallet is on 6.1.0: it warns and uses the wallet's
copy. So a held package works today, but only by that leniency, and its 6.0.0-built code then runs on a
newer Aztec.

- **A (recommended): one release per Aztec line,** each asking for exactly that line, each with the same
  frozen contract file. Installs are clean, and the wallet's pins prove the file did not change. You
  publish once per line, before the wallet's bump.
- **B: one release for a whole range** (for example any 6.x). Fewer releases, but any 6.x combination is
  allowed and an incompatibility shows only when the tests run.
- **C: no change.** The wallet keeps 6.0.0 of your package through the bump, with a warning on every
  install, relying on the leniency above.

## O9. Limiting what the token list's key can do once it can name contract code

Today the list's signing key can only point at token contracts whose code ships inside Nulo. Under B, the
key, with the server, can make every wallet download a contract of its choosing and run it with no click,
because listed tokens are added to every profile automatically: reading the token's name, symbol, decimals
and balance runs the contract's code under the person's account, and the symbol check happens only after.
That code stays inside the contract sandbox, but it reads what any contract can read and can leak it
through the node queries it makes. It also decides what the wallet shows for that token: any balance, any
incoming transfers, and what Send's ordinary-looking transfer really does. A send still needs approval in
its window.

- **A (recommended): a second key, kept offline, must also sign every contract entry.** The online key
  that signs routine list updates can then no longer add code. You sign once per new token release (about
  once per Aztec line), the same way as the recovery key.
- **B: downloaded contracts run nothing until the person adds that token themselves.** Listed tokens of a
  new release stop appearing automatically; they would be offered instead, which changes Holdings.
- **C: each Nulo release lists the exact files it accepts.** The list can only choose among them, so the
  download only saves size and a new token release needs a Nulo release.

## O10. Where downloaded contract files are kept

- **A (recommended): one shared copy on the device,** outside every profile, reused by all of them: at most
  the 8 files the current list names, plus a small permanent record of which file each contract version
  had, so a later list can never swap one. The files are public and, with O11's A, every wallet holds the
  same ones, so this reveals nothing beyond the public list. Profile and network resets keep it. A full
  backup carries a listed contract a profile uses, and leaves it out first when the backup is too large,
  since the list can supply it again. If an app registered a different copy of that contract in a profile
  before the list named it, that profile does not use the listed token (Nulo keeps the first copy it was
  given there).
- **B: inside each profile's encrypted per-network store.** Downloaded again per profile and network, and a
  copy an app registered earlier would win over the signed one.
- **C: a new encrypted storage entry per profile.** One more stored format to version and migrate,
  downloaded again per profile.

## O11. What the download reveals, and the new public wording

- **A (recommended): every wallet downloads every listed contract it can run,** soon after a list naming a
  new one arrives. Every wallet then asks for the same files, so the server learns nothing about what a
  person holds. About 2 MB per new token release per device, once.
- **B: download only when a person adds such a token.** Smaller, but the request tells the server which
  kind of token that person adds.
- **C: download only for the networks a person uses.** In between: the request tells the server which
  networks are in use.

With it, please sign off the drafted sentences in the plan's § g for `store/remote-code.md`, the Chrome
justification, the Firefox reviewer notes and the Privacy Policy (§ 5.11 and § 13). I recommend a minor
(material) Privacy Policy version: a new download is "what leaves the device". It blocks nobody and shows
the usual notice in Settings → About. A patch would only fix wording.

## O12. What a person sees (Arc 5; nothing is built until you pick)

Today every case below shows "Something went wrong. Try again." when adding a token by address.

1. **Adding a token whose contract file is still downloading.**
   - "Getting this token's contract. Try again in a minute." (recommended)
   - "Nulo is still downloading support for this token. Try again shortly."
   - "This token needs a file Nulo is still downloading."
2. **The download failed or the device is offline.**
   - "Couldn't download this token's contract. Check your connection and try again." (recommended)
   - "Nulo couldn't get support for this token. Try again when you're online."
   - "This token's contract file didn't download. Try again later."
3. **The list names a contract this version of Nulo cannot run** (a newer Aztec version, or a file that
   failed its check).
   - "This token needs a newer version of Nulo." (recommended)
   - "Nulo can't run this token's contract version."
   - "Nulo doesn't support this token's contract version yet."
4. **Send's note "Nulo can't check this token's contract. What a send publishes depends on its code."**
   for tokens of a listed contract.
   - Drop it, as for the built-in Token (recommended with O9's A, since you would have signed the
     contract yourself).
   - Keep it as it is.
   - Reword it: "This token's contract comes from Nulo's token list."
5. **Listed tokens of a new release appear a few minutes after the others** (once their file is in).
   - No change: they appear when ready (recommended).
   - Show the row at once with its balance loading.
   - A one-time note "New tokens were added to your list."
6. **The list names tokens this version cannot show.**
   - Nothing, as today (recommended).
   - A line in Settings → Tokens: "Some listed tokens need a newer version of Nulo."
   - The same line under the token list in Holdings.

## Still open from revision 1

- **O2, the refusal for a token whose contract Nulo has neither built in nor listed.** Unchanged: keep
  "Something went wrong. Try again."; say what happened (recommended, for example "Nulo doesn't support
  this token's contract version yet."); or add what to do ("Open the token's app once to add it.").
- **O3, the three sample contracts in the bundle.** Unchanged: keep them following each Aztec release
  (recommended); freeze today's three and keep each later release's beside them; drop them; or drop only
  the sample FPC.

## At the bump, not now

- **The Testnet sponsor.** If the Testnet still funds the 6.0.0 SponsoredFPC when the wallet moves to
  6.2.0: a frozen Testnet sponsor beside the line's for the Local Network, or no sponsor on Testnet. A
  read-only Testnet probe comes first.
