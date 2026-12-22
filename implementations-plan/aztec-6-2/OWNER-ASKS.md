# aztec-6-2 — owner asks

O1 is open and must be answered before A1 merges. O2 is answered: A0 merged as #2104 on 2026-12-21.

## O1 — the default sponsor on a stock 6.2.0 sandbox (before A1)

**Surface.** The fee choice in Send and in a dApp's approval window, on the Local Network (a developer's
own sandbox, `aztec start --local-network`).

**What changes.** Q1 froze the sponsor at `0x2d8fff…69d3`. A 6.2.0 sandbox funds, at genesis, only the
sponsor its own package derives, which is another address (`@aztec-labs/aztec` 6.2.0,
`local-network.js:139-147`). The wallet keeps offering its sponsor on the sandbox
(`sponsored-fpc-chains.ts:6`) and picks it unasked when the account's private Fee Juice cannot pay
(`useFeeSelection.ts`). So on a stock 6.2.0 sandbox the default sponsored fee fails; the funding probe
shows the sponsor as not funded. Your Q1 option covered the e2e ("E2E setup funds that address on the
6.2.0 sandbox"), which A1 does with `PREFUND_ADDRESSES`; it did not say what a developer's own sandbox
shows.

**Related, for the same decision.** If Testnet keeps both sponsors funded (it did across 5.0.1 → 5.2.0,
UPDATE.md), a transaction paid by `0x2d8fff…69d3` is one sent from Nulo, and one paid by 6.2.0's sponsor is
one sent through a dApp on the new line: the fee payer tells them apart. The wallet does not control
whether `0x2d8fff…69d3` stays funded.

**No way around it by hand.** The wallet bundles the artifact of the frozen 6.0.0 class only, so adding a stock
6.2.0 sandbox's own sponsor in Settings fails ("Contract instance not found", or "Contract artifact not found"
where the instance is known) until an app has registered that sponsor with its artifact.

**Options.**
- **(a) Keep offering it, document the fix (recommended).** No UI change. The repository's developer docs
  say: start the sandbox with `PREFUND_ADDRESSES=0x2d8fff82a3b0c15d0a89169e7d8d043e079ab94d52031f1de1e4972ebad169d3`.
  A closed `known-limit` issue records that a stock sandbox leaves the sponsor unfunded, and the Testnet
  fee-payer point. A developer who skips the docs sees the sponsor fail and the not-funded verdict.
- **(b) Stop offering the sponsor on the Local Network.** A UI change: the sandbox's fee list loses
  "Sponsored", and the default becomes the account's own Fee Juice. The e2e then sets the sponsor up as a
  custom fee payer where a spec needs it.
- **(c) Offer it on the sandbox only when funded.** A new behaviour: the fee list reads the sponsor's
  balance before listing it. More code and a network read at list time.

## O2 — when A0 merges (answered: merged)

A0 is behaviour-neutral on 6.0.0 (the same sponsor bytes and address, one notices record, CI on Node
26.15.0), and your rule of 2026-12-11 says the freezing work "should go in either way". The lane brief
keeps A0's PR a draft until A1 can start.

**Options.**
- **(a) Merge A0 once its PR is green (recommended).** The freeze and the Node move land now; A1 rebases
  onto `dev` later. Less drift while waiting for the releases.
- **(b) Hold A0 until A1 can start**, as the brief says today.
