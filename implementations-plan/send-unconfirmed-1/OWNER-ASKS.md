# Owner asks: send-unconfirmed-1

Your decision (dialog, 2026-12-21): "1 now, 2 as a plan (Recommended)", the option reading "Now (1–2
days): timeouts and disconnects get their existing answers. Later (1–2 weeks, a plan): node failures on a
send get 'nothing was sent' or 'may have been sent', the latter with the transaction hash."

The first part landed as #2107. The plan builds the second. Six questions remain. Each one fixes
something an app developer will read and code against, so it is hard to change later. Nobody using the
wallet sees a difference: no screen, no History row and no wording in the wallet changes.

In every option the number stays -32603, which apps already get today for these failures, so an app that
looks only at the number keeps working. No new wallet method is added.

## O1. The two code words

An app tells failures apart by a code word (`data.walletErrorCode`).

- **A.** `NOTHING_SENT` and `SEND_UNCONFIRMED`.
- **B.** `TX_NOT_SENT` and `TX_MAYBE_SENT`.
- **C.** `NOT_BROADCAST` and `BROADCAST_UNKNOWN`.

Recommendation: **A**. They are the words History already uses for the same two outcomes ("Nothing was
sent", "Unconfirmed"), so an app developer and a person reading History talk about one thing. Strongest
case against: "unconfirmed" can be read as "the person did not confirm"; B cannot be misread.

## O2. The two sentences

Apps often show our sentence to the person as it is.

- **A.** "Nothing was sent. The request failed before it reached the network." and "This transaction may
  have been sent. Check it on the network before sending it again."
- **B.** "Nothing was sent." and "This transaction may have been sent."
- **C.** "The wallet stopped before sending this transaction." and "The wallet couldn't confirm this
  transaction. It may still go through, so check it before sending it again."

Recommendation: **A**. The second sentence tells the person what to do at the moment a second payment is
the risk, and the first says why it is safe to try again. Strongest case against: for a transaction that
was included and reverted, "may have been sent" is less than the wallet could say (the app learns the
rest from the hash).

## O3. What comes with "may have been sent"

- **A.** The transaction hash, as `data.txHash`.
- **B.** A, plus `data.expiresAt` when the transaction has an expiry (all do but those
  built on a network's very first block): the time after which no new block can include it, at most a day away. It does not say the
  transaction was never included before that, so an app still has to look.
- **C.** A, plus `data.accepted`: true when the network's node had acknowledged the transaction before
  something later failed (usually the wait for its result), false when even that is unknown.

Recommendation: **A**. The hash is what an app needs to look the transaction up. C is only as good as the
node's word, B invites "the time passed, so send again", and a field can be added later but never taken
back. Strongest case against: without B, an app whose hash the network does not know cannot tell until
when the transaction can still arrive.

## O4. Which failures say "nothing was sent"

Your words name node failures. Before a transaction leaves the wallet, other things fail too: a contract
refuses it in the trial run, a fee cannot be worked out.

- **A.** Every failure while the wallet runs the approved request and before it sends, unless it already
  has its own code word (a cancel, an ended session, a timeout and so on keep theirs). The answer does
  not say which failure it was. A request that never gets that far (the window could not open, or the
  wallet's profile changed right after the approval) keeps today's answer, which proves nothing.
- **B.** Only node failures. A contract's refusal keeps today's answer, which says nothing.
- **C.** No code word for this side. Only "may have been sent" gets one; a failure before sending keeps
  today's answer, which proves nothing either way.

Recommendation: **A**. "Is it safe to send again?" has the same answer for all of them, and it is the
cheapest to build correctly: most node failures happen inside Aztec's own engine, which hides from us that
the node was the cause, so B would miss many of them. Strongest case against: an app may retry a request
that will fail every time, because A does not tell it whether trying again can help.

## O5. The first transaction of an account

One answer already exists for a send the node refused: `DUPLICATE_INITIALIZATION`, "Another first
transaction initialized this account — wait for network sync, then retry." The wallet gives it when an
account's first transaction is refused because the account is already set up. That also happens when the
wallet's own first attempt went through and only its answer got lost. The app is then told to retry a
payment that already happened.

- **A.** Answer `SEND_UNCONFIRMED` with the hash, like every other failure after sending. Apps no longer
  receive `DUPLICATE_INITIALIZATION`.
- **B.** Keep that code word, add the hash, and replace its sentence with O2's "may have been sent" one.
- **C.** Keep the code word and the sentence, and add the hash.

Recommendation: **A**. One rule for every app: if there is a hash, check it before sending again. We never
documented this code word for apps, so retiring it costs little. Strongest case against: an app that did
learn it loses the hint that the account was already set up; B keeps the hint. C leaves an answer that says
"retry" and "check first" at once. All three reviewers advised against it.

## O6. When the node clearly says no

Sometimes the node answers a send with a refusal and its reason, for example that the account cannot pay
the fee.

- **A.** `SEND_UNCONFIRMED` with the hash, exactly as when the answer is lost.
- **B.** A, plus `data.refused: true`, so an app can tell a refusal from a lost answer.
- **C.** A third code word, `SEND_REFUSED`, with the hash and "The network refused this transaction. Check
  it on the network before sending it again."

"Nothing was sent" is not on offer here, because it could cause a double payment. The wallet tries a send
up to four times, and a refusal can be the answer to a second try of a transaction the first try already
delivered. A dishonest node can also say no and pass the transaction on.

Recommendation: **A**. In all three the advice is the same, look before sending again, so one code word is
enough, and B can be added later. Strongest case against: after an ordinary refusal the app is told to look
for a transaction that will most likely never appear, and only B or C tells it so. This is the app's answer
only: History keeps its own rules, including yours from #112 for the two refusals it treats as final
(already spent, expired).
