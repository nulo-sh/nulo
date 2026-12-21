# Owner asks — artifact-lines-1

Revision 3 of the plan, after your answers of 2026-12-14, 2026-12-15 and 2026-12-18. The freeze work
(Arcs 1–2) is on `dev`: #2067 pinned the frozen PrivateFPC file and proved it pays a fee with real proofs;
#2070 held the 6.0.0 token contract and read its class from the pinned file. On 2026-12-18 you answered
every open ask (three in chat, the rest on decision page 217, signed at 14:40Z) and made revision 3 the
plan of record. On decision page 220, signed 2026-12-18 at 16:41Z with no notes, you answered the last
two: **O14**, the loading state, direction B (the token shows at once as a pending row); **O15**, item 7
B, the sample contracts follow each Aztec release, so the plan's Arc 6 does not run. One ask is open:
**O16**, the pending row's states page 220 did not draw.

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
- **O13, the ceiling on what one list can make every wallet download (2026-12-18, chat).** "A: 8
  versions, 16 MiB each". At most 8 contract versions of at most 16 MiB each, 128 MiB per device; the
  recommended B (4 × 8 MiB) and C (B plus a 7-day wait) declined.
- **Chrome's "remote code" question (2026-12-18, chat).** "No, with full disclosure (Recommended)". The
  declaration stays "No", with the justification that states what the list delivers.
- **The Privacy Policy version (2026-12-18, chat).** "Minor, 1.3.2 to 1.4 (Recommended)". 1.4 is live at
  `nulo.sh/privacy` before the release that downloads reaches users.
- **The fifteen public sentences (page 218, item 6, 2026-12-18).** Approved by your signature there. Page
  217's item 8 asked first, and that page did not draw them, so its signature is not counted for them;
  they ship word for word.
- **Adding a token whose contract is still downloading (page 217, item 1, 2026-12-18).** No option picked;
  your note: "Why not put a loading while it downloads? I feel the UX can be much better here, we can take
  care of the user in a much better way." None of the three refusal texts ships; the screen waits with a
  loading state instead. Its design is O14, below.
- **The download failed or the device is offline (item 2).** A: "Couldn't download this token's contract.
  Check your connection and try again."
- **A contract this Nulo cannot run (item 3).** A: "This token needs a newer version of Nulo."
- **O2, a contract Nulo neither ships nor gets from its list (item 4).** B: "Nulo doesn't support this
  token's contract version yet."
- **Send's note for tokens whose contract comes from the list (item 5).** A: "Drop the note for these
  tokens, as for tokens whose contract is built in."
- **Listed tokens of a new contract version (item 6).** B: "Show the row at once, with its balance
  loading." (the recommendation was no change). What the row shows if its download fails is part of O14.
- **Tokens the list names that this Nulo cannot show (item 7).** A: "Nothing, as today."
- **O3, the three sample contracts (item 9).** B: "Freeze today's three and keep each later release's
  beside them." Your note: "This has a reason: The fee payer contract was deployed @ 6.0.0 and has not
  been updated, tokens for now I think will be mostly 6.0.0, etc." (the recommendation was to follow each
  release). The plan's Arc 6 does it, once O15 confirms it.
- **The AMO reviewer notes' 3,000-character cap (dialog, 2026-12-21).** "Keep the move (Recommended)". The
  linter-warnings paragraph stays in `SOURCE-BUILD.md`, inside the source archive the reviewer rebuilds;
  the notes keep the one-line pointer that names the three warnings.
- **Revision 3 as the plan of record (item 10).** Approved by your signature: Arcs 3 to 5 build as the plan
  writes them, with the answers above.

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
- **Where the frozen sample contracts live** (if O15 keeps the freeze). Copies of today's three files,
  byte for byte, in the repository beside the account contract's, pinned so no Aztec update can change
  them; each later release's three are copied the same way when the release after it arrives. Keeping
  the npm package at 6.0.0 instead would install a second copy of the whole Aztec toolkit, which the
  repository's one-version gate refuses (two copies in one bundle silently break proving). Measured on
  v1.4.0: the three take 3.56 MB of its 37.16 MB Chrome download, so each later release adds about that
  much (2.81 MB if all three were stripped of debug data, as the token already is), and the repository
  about 12 MB per frozen release.
- **If 16 MiB proves too big for the wallet's internal messaging.** The plan measures a 16 MiB file early in
  the download work; if it fails, the work stops and the numbers come back to you, rather than the plan
  lowering your ceiling.
- **The download work and the screens you picked ship together.** The first release that can download a
  contract version also carries the screens you picked, the loading state included, so nobody meets the
  old refusal or rows that appear late.

## O14. The loading state (answered on page 220: B, with 02 A, 03 A, 04 A, 05 A, 06 A; plan D31)

You asked for a loading state instead of a refusal when a person adds a token whose contract is still
downloading, and picked rows that show at once, their balance loading, for a new contract version's
listed tokens. The plan's Phase 5b builds options in the real screens, light and dark, and brings you
pictures. What they must answer:

- **How the wait looks and reads**, in Holdings and in the New token popup.
- **What it does when the download fails, the file fails its check, or the popup closes.**
- **How long it waits.**
- **What a row shown at once becomes** if its file fails or can never run here.

Already fixed by your answers and the plan: the failed-download and "needs a newer version" texts for
those cases; nothing shown for tokens this version cannot show; a listed token's row shown at once takes
its name and symbol from the signed list; no code of a contract runs before its file is verified; no
download beyond what the signed Privacy Policy sentences describe.

The three directions Phase 5b will draw (nothing is picked until you have seen them):
- **A. The add waits in place.** The Add button turns into a spinner until the file arrives (the token is
  then added) or the download fails (the failed-download text). Closing the popup drops the add; the
  download goes on. A row shown at once whose file fails shows an empty balance.
- **B. The token is added at once as a pending row (recommended)**, the kind of row your item 6 pick
  shows for listed tokens, balance loading, but showing the address entered until the contract can give
  its name and symbol; a normal row once the file is verified. A failed download says so on the row with
  the picked text and a way to retry; a file this Nulo can never run removes the row with the "needs a
  newer version" text. Closing the popup loses nothing. One pending state for both cases, and a person's
  add is never lost; the cost is a small stored record of the pending add, which is your call too.
- **C. As B, but a failed row disappears quietly** and the picked text shows only on the add screen while
  it is open.

## O15. Confirm O3 before the sample contracts are frozen (answered on page 220: item 7 B; plan D32)

You picked O3's B, freezing the three sample contracts (a sample token, a sample NFT and a sample fee
payer that ship with each Aztec release), with this reason: "This has a reason: The fee payer contract
was deployed @ 6.0.0 and has not been updated, tokens for now I think will be mostly 6.0.0, etc." The
contracts that reason most likely means are not the samples. The fee payer deployed at 6.0.0 is your
PrivateFPC, whose file the wallet already freezes and pins (#2067), or the Testnet sponsor, a separate
contract whose question comes at the bump (below); the token contract most tokens use is the 6.0.0
standards token, already held (#2070). The sample fee payer is a template apps deploy themselves; no Nulo
feature uses it. Freezing the samples puts about 12 MB into the repository's history for good, and adds
about 3.56 MB to every download at each later Aztec release.

- **A. Keep the freeze, as you picked.** The plan's Arc 6 copies the three, pins them and keeps each later
  release's beside them. What it buys: Nulo keeps the 6.0.0 samples' code across the bump, so a sample
  token deployed at 6.0.0 on Testnet stays addable by address, and apps that lean on Nulo's copy of any
  of the three keep working, as long as the later Aztec release still runs 6.0.0 code.
- **B. Let the samples follow each release after all (recommended).** Everything your note names is
  frozen already or decided at the bump, and nobody is known to hold value in a sample contract; nothing
  enters the history.
- **C. Keep the freeze, and answer the Testnet sponsor now too:** at the bump, keep the 6.0.0 sponsor
  beside the new line's.

You picked B: Arc 6 does not run.

## O16. The pending row's states page 220 did not draw (open)

Built from your picks and pictured in #2105's frame table; a decision page brings them to you, and #2105
stays a draft until you answer:
- a pending token of a contract Nulo does not support (the list no longer names it, or its file refuses
  the token): the "doesn't support" text with REMOVE alone, and the row stays until it is removed;
- Settings → Tokens: a failed download with RETRY and ×, a contract that needs a newer Nulo with REMOVE;
- the narrow (240 px) row, its controls wrapping under a whole address;
- pending rows outside Home's count and total.

## At the bump, not now

- **The Testnet sponsor.** If the Testnet still funds the 6.0.0 SponsoredFPC when the wallet moves to
  6.2.0: a frozen Testnet sponsor beside the line's for the Local Network, or no sponsor on Testnet. A
  read-only Testnet probe comes first. O3 does not answer it: the Testnet sponsor is not one of the three
  sample contracts (O15's C answers it now, if you prefer). Settled since in plan `aztec-6-2`: #2104 froze
  the 6.0.0 sponsor in the wallet.
