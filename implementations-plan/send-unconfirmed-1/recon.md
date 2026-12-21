# Recon: send-unconfirmed-1

Base: `dev` at c5fdf9ed7. The lead read the send path end to end, starting from the research of lane
send-32603-1 (2026-12-21; five sandbox runs, reviewed by Codex and Gemini). Every line below was opened
at c5fdf9ed7. Paths under `execution/` are `apps/extension/src/wallet/services/execution/`.

## Reuse map

| Capability needed | Existing code | Verdict |
|---|---|---|
| The one place a transaction leaves the wallet | `sendTxTask` holds the only `node.sendTx` (`execution/execution-coordinator.ts:326`), pinned by `legal/call-sites.test.ts:24-32` with the statement order Terms, `assertLive()`, send. All three dApp pipelines and the popup's transfer reach it through `proveAndSend` (`:361-392`). | reuse as is |
| A callback from the send line to its caller | `onSent` (`execution-coordinator.ts:142`, called after the node accepts), `assertLive` (`:127`), `onJournalCreated` on the hooks (`packages/wallet-bridge/src/services-contract.ts:76`). | adapt: one more member beside `onSent` |
| Turn a caught failure into a result | `classifyOperationCatch` (`execution/rpc-cancel.ts:89`), called once, by `executeOperations` (`execution/service.ts:1046`). | adapt |
| Carry the hash in the result | `FailedOperationResult` is `{status, error, code?}` (`packages/wallet-bridge/src/operation-result.ts:9-21`); `unwrapOperationResult` rebuilds from code and message only (`dispatcher.ts:188`). `walletErrorFromPayload` already takes `details` (`packages/extension-messaging/src/errors.ts:874-886`). | adapt: one optional field |
| Typed error that survives a rebuild | `REBUILT_AS` (`errors.ts:821-862`); `boundedAssertion` shows the pattern for unvalidated details (`errors.ts:410-417`); `isHex32` (`packages/wallet-core/src/utils/field.ts:7`). | reuse the pattern |
| A constant dApp envelope | `CONSTANT_ENVELOPES`, one row per class (`wallet-sdk/error-envelope.ts:78-86`). | reuse for the no-hash answer; one arm for the hash |
| Tell a node's final refusal | `isFinalRefusal` (`operation-journal/final-refusal.ts`), for History (#112). | not used: a refusal can answer the wallet's own retry (F1, F6) |
| What a failed row proves | `isSendCheckable`, `wasNeverSent` (`operation-journal/spec.ts:314-325`), read by History (`utils/journal-state.ts:149-153`). | not used at answer time: see F4, F5 |
| Drive the three pipelines in process | `execution/send-tail.composition.test.ts` (#2107): real coordinator, lane, journal, `TransactionService`, `AuthRegistryService`, fake node, and a scan that fails on a fourth pipeline. | reuse: the new cases join its table |
| Lose a `sendTx` answer on the sandbox | `tests/e2e/fixtures/rpc-relay.ts` forwards, replies, holds, delays or kills; no fault forwards and then loses the answer (searched `forward`, `lose`, `drop` there). `fixtures/route-send.ts` prepares a mint behind two relays. `rpc-routing.sandbox.test.ts` drives relays and the real client with no browser, so it cannot see the dApp's answer. | adapt: one fault kind |

## Facts

- F1. `node.sendTx` runs in the service worker, through a client whose failed POST is retried after 1, 2
  and 3 s, each attempt up to 60 s (`packages/aztec-runtime/src/utils/fetch.ts:19, 193-218`). A node
  refusal arrives inside an HTTP 200 and is not retried.
- F2. Five throws can follow the call to `node.sendTx`: the call itself; the activity record
  (`transaction/service.ts:300-336`: deleted profile, missing owner, duplicate hash; and `prepare`, which
  throws `WalletLockedError` once the wallet has locked, `wallet/storage/sealed-entity-storage.ts:218`);
  the authorization index (`dapp-send-executor.ts:526-543`); and the dApp's receipt wait
  (`dapp-send-executor.ts:799-807`), which fails on a timeout, a dropped receipt or a revert. The
  `succeeded` write cannot throw (`execution-lane.ts:666-679` catches). All reach the dApp as the
  unclassified -32603 but F6's refusal, which has its code; none carries the hash.
- F3. `submitting` is committed before the send and carries the hash, but three checks still run after it
  and before `node.sendTx`: `checkCancelled`, the Terms check and `assertLive`
  (`execution-coordinator.ts:378-386, 324-326`). A row can therefore fail `from: submitting` with nothing
  sent. History knows the session case (`spec.ts:316, 324`), not the Terms one.
- F4. When the receipt wait fails, the row already reads `succeeded` (`execution-coordinator.ts:390`).
- F5. Reading the row at answer time can fail: it is sealed, so a lock hides it, and the `failed` write is
  best effort (`markJournal` swallows a refused write).
- F6. An existing-nullifier refusal of an account's first transaction is relabelled
  `DuplicateInitializationError` (`execution-coordinator.ts:327-332`), whose message tells the dApp to
  retry. The same refusal answers the wallet's own retry when an earlier attempt landed and was mined
  (the research's S2b, on a later transaction of an account).
- F7. The transport kind of a node failure is a symbol on the error (`utils/fetch.ts:39-66`). It is
  readable in the worker (`transportFailureOf`). In the offscreen document, `buildErrorResponseContent`
  keeps only `WalletError` payloads (`packages/extension-messaging/src/core/error-response.ts:25-32`), so
  the symbol is lost at the port. Before that, a node read that fails inside a private function is wrapped
  in `ExecutionError` with a `cause` (PXE 6.0.0, `oracle/private_execution.js:27-35`), which
  `transportFailureOf` does not walk.
- F8. A failed request's envelope is logged at `error`, a level every user's log keeps, unless it is an
  expected refusal (`wallet-sdk/wallet-message.ts:465-471, 507-519`); neither new class is one. The logging policy names a `txHash` as a link to private activity
  (`.claude/skills/logging-policy/SKILL.md:35-38`). The developer-mode report strips 32-byte values
  itself (`logger/utils.ts:334`).
- F9. A `sendTx` or `grantPublicAuthwit` leg is refused inside `batch` 
  (`BATCH_REFUSED_METHODS`), so one request holds one send.
- F10. After approval the interaction has left `storage` and its window is detached
  (`dapp-interaction/service.ts:318-327`), so only the execution's own result answers the dApp.
- F11. A profile switch during a send suppresses the dApp's answer (`wallet-message.ts:478-495`), so the
  `Invalid task id` that `task.fail` then throws reaches nobody.
- F12. #2107 pins that no PXE request follows `node.sendTx`, which is what makes `RPC_TIMEOUT` on a send
  mean "not broadcast".

## Open work and closed limits

- Open issues searched for `sendTx`, `-32603`, `broadcast`: none owns this. #1834 and #1957 are apart.
- #2083 (closed) is where a dApp met the bare -32603.
- #112 (closed): for History, the owner chose to end a send the node refused for good at once, although a
  lost earlier attempt can make that wrong (decision page 76, option C). It is about History's row, not
  the dApp's answer.
- Closed limits near this: #1490 (a wait with no deadline), #1547 (a cancel racing a refused claim read
  answers the storage error), #1841 (a lock after admission answers -32603).
