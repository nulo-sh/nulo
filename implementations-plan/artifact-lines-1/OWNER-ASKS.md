# Owner asks — artifact-lines-1

Revision 3 of the plan, after your answers of 2026-12-14 and 2026-12-15. The freeze work (Arcs 1–2) is
on `dev`: #2067 pinned the frozen PrivateFPC file and proved it pays a fee with real proofs; #2070 held
the 6.0.0 token contract and read its class from the pinned file. The download work (Arcs 3–4) is
re-cut for your answers and starts once you re-confirm this revision and answer O13. Open asks, in the
order they block: **O13** (a size ceiling), **the public sentences** (the second half of O11), **O12**
(six screen texts, with pictures), then **O2** and **O3**.

## Answered

- **O1, how the wallet gets a later release's token code.** "Download beside the list, but we should have
  one pointer per version, bc if not it will be huge." One list entry per contract version, naming one file.
- **O5 and O6, your fee package.** "Read my previous answer"; "Do we then need to do this? If I'm the owner
  of private-fee-juice, maybe there is a better way? And actually I need to freeze the artifact on
  private-fee-juice, and just update it's javascript part. Thoughts? " The package keeps its frozen file;
  the wallet pins it (shipped in #2067). O6 was withdrawn.
- **Approval and timing.** "Read my previous messages, and adjust the plan if needed?" and "yeah, no bump
  until 6.2.0 aztec.js exists, but all the other work we've talked about (freezing artifacts) should go in
  either way. I had been postponing it."
- **O7.** "Freeze, then build download": the download is declared at the next store submission, with the
  rejection risk accepted.
- **O8.** "I did not understand this. But my idea is to release private-fee-juice for example on 6.1.0 or
  6.2.0 aztecjs, but keeping a frozen artifact per/release, so maybe a release has a folder that has
  version/6.0.0 version/6.1.0 bc its very important that all users of the package use the same version so
  they share the anonimity set", and "I'll do it myself". The wallet pins one file, wherever a release puts it.
- **O9, limiting the list key (2026-12-14, then 2026-12-15).** First: "None of all of that? Just sign with
  the same key we always sign? I dont understand". Put again in plain words as one package, then: "Auto,
  same key", and, told that every wallet would then download every listed contract and that this replaces
  "Only when added": "token downloads: yes, key signs code too." Recorded as: no second key, no waiting
  for a person to add the token; the usual list key signs contract entries; listed tokens of a new contract
  version appear on their own; you accepted the stated risk. The plan's § Security R3 now states that risk
  in full, who holds the key today, and every limit that still applies.
- **O10, where files are kept (2026-12-14).** "One shared copy (Recommended)": one copy per device,
  outside every profile.
- **O11, when the wallet downloads.** First (2026-12-14): "Only when added". Superseded by your later
  words of 2026-12-15 above: every wallet downloads every listed contract it can run, soon after a list
  naming a new one arrives.

## Withdrawn

- **O4, when a new token release enters the bundle.** Under your O1 answer it enters the list, and every
  list publish already waits for your approval.
- **O6**, above.

## Decided in the plan, yours to overrule

- The 6.0.0 token contract stays built into the extension, frozen by holding its package at 6.0.0.
- **Your approval now covers the contract entries.** With no second key, your approval of each list
  publish is the main check. The plan makes the signing step refuse any contract entry the review summary
  you approved did not show, and makes the summary say, for each new one, "every wallet will download this
  file and run its code". It also refuses a file that differs from the one the token's npm release ships.
- The permanent record of which file each contract version had lives in the wallet's own storage, outside
  every profile, beside the list it came from; the files themselves live in the browser's file storage.
  Neither goes into a backup; resets keep both. The record remembers which key named each file, so a
  release that retires a stolen key also forgets what that key named.
- **What a retired key leaves behind.** If a stolen key ever named a doctored file for a contract version,
  the profiles that loaded it keep that copy (Aztec's private store keeps the first copy it is given), so
  the genuine file of that version stays unusable there until that network's data is reset. The plan
  records this as a known limit rather than build a repair path for an event that has not happened.

## O13. A ceiling on what one list can make every wallet download (new)

With the usual key signing code, nothing but the list's own limits caps how much a bad list (a stolen key,
or a publish gone wrong) makes every device download and keep. Revision 2 allowed up to 8 contract
versions of up to 16 MiB each: 128 MiB per device. One contract version is about 5 MB, and about one new
version arrives per Aztec release.

- **A: keep revision 2's ceilings.** 8 versions, 16 MiB each.
- **B (recommended): at most 4 versions of at most 8 MiB each.** The largest contract file measured is
  7.5 MB. A quarter of A's worst case, and half the size one file can put through the wallet's internal
  messaging; nothing a person sees changes, and four versions leave room for several Aztec releases at once.
- **C: B, plus a 7-day wait.** A device runs a newly listed contract only after its list has named it for
  7 days on that device, the same gate you set on npm packages. A stolen key's code then waits a week,
  which gives a chance to ship a Nulo release that drops the key first (store review usually takes days,
  never guaranteed). The cost: tokens of a new contract version
  appear a week late, and on a new device a week after install, which includes the default tokens on a
  network whose tokens all use a listed contract.

B is recommended because it costs nothing a person sees and matches your "Auto" answer; C is the only
option that changes what a stolen key achieves, and it does so by delaying what you chose to be automatic.

## The public sentences (the second half of O11)

Your answers change what Nulo tells both stores and its users: the token list can now name contract code,
signed with the usual key, which runs when the wallet reads a listed token, with no prompt. Every public
text that says otherwise changes together, so none contradicts another. The plan's § g holds the exact
drafts, for your sign-off sentence by sentence; no file changes before it:

- **First, Chrome's yes-or-no "Are you using remote code?".** Both stores define remote code as script or
  WebAssembly the browser runs, which the list never sends; Chrome's rules also forbid "an interpreter to
  run complex commands fetched from a remote source, even if those commands are fetched as data", which
  is the case a reviewer may read the list as. Recommended: keep "No", with the justification below saying
  plainly what the list delivers. "Yes" asks Chrome, whose current rules admit no remotely hosted code, to
  refuse the update. Either way you accepted the rejection risk in O7.

- **`store/remote-code.md`** (the repository note both store declarations point to): a list can name which
  contract versions every wallet downloads and runs; the same key signs them; the wallet keeps a file only
  if its size, fingerprint and contract id match the list, and runs it in the bundled sandbox. A new line
  says listed tokens run their contract's code under the person's account with no window.
- **Chrome's remote-code justification** (if you keep "No"): adds
  that the signed token list names contract files, and that the bytecode it names runs without a user action
  when the wallet reads a listed token.
- **Firefox's reviewer notes**: the same, in their words, and "loads no code from the network" becomes
  "loads no JavaScript or WebAssembly from the network".
- **`store/listing.md`**: a data-table row for the contract files (where they live, that the device's
  copy is in no backup while a profile's registered copy travels in its backup like other contract code,
  downloaded from `tokens.nulo.sh`, never uploaded), and the storage permission's reason names them.
- **Privacy Policy § 5.11**: the list can name contract files; the wallet downloads each one it can run
  and does not already hold, keeps it for every profile, uses it only if it matches; reading listed tokens runs that code without
  a prompt. "Every wallet requests the same file" becomes "every wallet of the same version requests the
  same files". §§ 2 and 3, the legal basis and the appendix say the same in their places.
- **Privacy Policy § 13**: "loads no remote code" stays, made precise (no JavaScript or WebAssembly comes
  from the network); contract code arrives from connected apps and from the list, runs in the sandbox, for
  a listed token without a prompt; it cannot reach storage, pages or any host but your node, but can carry
  what it reads about your account in that contract in the queries it makes to that node.
- **Minor or patch: minor (recommended), 1.3.2 → 1.4.** A new download is "what leaves the device", which
  the legal README calls material. It blocks nobody (acceptance follows the Terms alone) and shows the
  usual notice in Settings → About. The policy promises notice before new processing begins, so 1.4 goes
  live at `nulo.sh/privacy` before the release that downloads reaches users. A patch would claim the change
  is only wording.

## O12. What a person sees (Arc 5; nothing is built until you pick)

Pictures of each option, drawn with the real screens, are on the picture page. Today every case 1–3 below
shows "Something went wrong. Try again." when adding a token by address, in Holdings and in the New token
popup.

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
   - "This token needs a newer version of Nulo." (recommended: the common case is a newer Aztec version)
   - "Nulo can't run this token's contract version."
   - "Nulo doesn't support this token's contract version yet."
4. **Send's note "Nulo can't check this token's contract. What a send publishes depends on its code."**
   for tokens of a listed contract.
   - **Drop it, as for the built-in token (recommended, for a new reason).** Revision 2 recommended
     dropping it because you would sign each contract with a second key. With no second key, dropping it
     means trusting a contract your approved list names the way a release's built-in contract is trusted:
     what a send publishes still depends on that contract's code, which your approval chose. The note
     cannot tell a contract you approved from one a stolen key listed; it would read the same on both, and
     on every default token of a new release, teaching people to skip the one line that matters for
     tokens nobody vouched for.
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

- **O2, the refusal for a token whose contract Nulo has neither built in nor listed.** Keep "Something
  went wrong. Try again."; say what happened, "Nulo doesn't support this token's contract version yet."
  (recommended); or add what to do, "Nulo doesn't support this token's contract version yet. Open the
  token's app once to add it." If you pick the same words for O12-3, the two cases read alike, which is
  true from the person's side: neither can be added from Nulo alone.
- **O3, the three sample contracts in the bundle** (a sample token, NFT and fee payer that ship with each
  Aztec release, which apps can use without sending their code). Keep them following each Aztec release
  (recommended: nobody is known to hold value in them on a public network); freeze today's three and keep
  each later release's beside them; or drop them (all three, or only the sample fee payer).

## At the bump, not now

- **The Testnet sponsor.** If the Testnet still funds the 6.0.0 SponsoredFPC when the wallet moves to
  6.2.0: a frozen Testnet sponsor beside the line's for the Local Network, or no sponsor on Testnet. A
  read-only Testnet probe comes first.
