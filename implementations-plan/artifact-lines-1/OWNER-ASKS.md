# Owner asks — artifact-lines-1

Each ask lists the options in plain words and a recommendation. The plan proceeds on the
recommendation where an ask does not block it; nothing here changes a screen until you answer.

## O1. How the wallet supports tokens from more than one Aztec release

The question: when aztec-standards ships a Token built for a later Aztec release, how does the wallet
get that contract's code?

- **D (recommended): bundle each admitted release's Token, plus today's dApp path for the rest.** The
  wallet ships the 6.0.0 Token now and adds a later one by a reviewed release. Nothing new is fetched;
  the store declarations and the privacy policy stay true. Each added release makes the download about
  1.2 MB larger.
- **B: download a token's code from tokens.nulo.sh, beside the signed list.** No release is needed for a
  new class, and the extension stays smaller. But the list signing key could then choose code the
  wallet runs, the store declarations ("the list cannot supply bytecode") and `legal/privacy.md` § 13's
  basis must be rewritten, and new download and offline states appear on screen.
- **C: only what dApps register (today).** No work, but a 6.2.0 token can never be listed, and can be
  added by address only after a dApp registers it in that profile.

## O2. What a person sees when adding a token whose contract version the wallet lacks

Today Holdings → Add token answers "Something went wrong. Try again." for a token whose code the
wallet does not have, the same text as a network failure.

- **Keep it (no change).**
- **Say what happened (recommended, as its own small change after this plan):** for example "Nulo
  doesn't support this token's contract version yet." The wording is yours.
- **Say what happened and what to do:** the same, plus "Open the token's app once to add it."

## O3. The three sample contracts in the bundle

The wallet carries Aztec's sample Token, NFT and FPC contracts (about 4.9 MB uncompressed). Nothing in
the wallet uses the sample FPC; the samples' Token and NFT give the developer notes viewer its
"Aztec Token" and "Aztec NFT" labels, and let a dApp skip sending their code.

- **Keep them, following each Aztec release (recommended, no change).** At each bump a sample deployed
  on a public network under the old release loses bundled support.
- **Freeze today's three, and keep each later release's beside them.** A sample deployed under 6.0.0
  keeps bundled support after a bump; the download grows by the samples of every release kept.
- **Drop them.** The download shrinks; those labels disappear; a dApp using a sample must send its code.
- **Drop only the sample FPC.**

## O4. When a new token release enters the bundle

- **Only on your word, per release (recommended):** when a token you want listed, or a user report,
  needs it. Each entry records why it was admitted. Admitting a release also removes the Send screen's
  "Nulo can't check this token's contract" note for tokens of that release, which is a visible change.
- **Every aztec-standards release, automatically.**

## O5. Your `private-fee-juice` package, outside this repository

The package's `canonical-deployment.json` says to recompile and move the PrivateFPC address after every
Aztec bump. After Arc 1 the wallet no longer reads the package, so the wallet is safe either way; the
risk is to anyone who still takes the package, unleashed's SDK included: a recompiled release would
send Fee Juice to an address the wallet never spends, which cannot be recovered.

- **Ship the frozen 6.0.0 artifact in every later release (recommended),** and change that sentence to
  say the address never moves with the line. Hand unleashed the data in `plan.md` (§ The bump
  afterwards).
- **Keep recompiling,** and tell every consumer, unleashed first, never to take a release whose address
  differs from `0x0516…6915`.

## O6. Where the playground gets the PrivateFPC artifact

Today the playground imports it from your `private-fee-juice` package, which Arc 1 removes. Your rule
in `CLAUDE.md` says the playground reaches the wallet only through wallet-sdk, so a generic dApp's
green test proves the wallet and not the pair.

- **Read the wallet's frozen file (recommended).** The playground declares `@nulo/aztec-runtime` and
  may import only its `.json` files; a lint rule refuses any other import. One copy of the file. The
  rule in `CLAUDE.md` gains one clause: the playground may read the frozen artifact data, which any
  dApp could hold. The playground and the wallet then register the same bytes by construction; the
  address pin and unleashed's digest still catch a wrong file.
- **Keep its own copy.** A 2.5 MB byte-exact copy under `apps/playground`, and one repository test that
  it equals the wallet's file. The rule stays as written.

## At the bump, not now

- **The Testnet sponsor.** If the Testnet still funds the 6.0.0 SponsoredFPC when the wallet moves to
  6.2.0, choose between a frozen Testnet sponsor beside the line's for the Local Network, or no
  sponsor offered on Testnet. The plan asks for a read-only Testnet probe first.
