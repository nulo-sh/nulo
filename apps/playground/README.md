# @nulo/playground

Test dApp used by the network e2e suite. Exposes a known testid catalog, deploys a token contract on boot, and renders deterministic operations the suite drives end-to-end.

A wallet must already be installed in the dev browser for the page to be useful — typically the Nulo extension built via `bun run build`.

## Run standalone

```sh
bun run dev:playground   # http://localhost:5174
```

## Test mode

E2E tests append `?test=1` to the URL and run the Vite dev server with `VITE_DISABLE_HMR=1` so file saves don't fire `chrome.tabs.onUpdated` and terminate dApp sessions mid-test. Test mode also disables localStorage persistence and the protocol log to keep the DOM minimal for testid queries.

## Testid contract

- `pg-status` (with `data-status="idle|discovering|verifying|connected|error|disconnected"`)
- `pg-verification-hash` (hidden): the current connect attempt's `PendingConnection.verificationHash`, set before `confirm()`, so a test can compare the wallet's emoji grid with the dApp's own hash
- `pg-account-list` containing `pg-account-item[data-account-id][data-account-name]`
- `pg-btn-{action}` for every button (e.g. `pg-btn-connect`, `pg-btn-sendTx-default`)
- `pg-input-{name}` for every input (e.g. `pg-input-recipient`, `pg-input-amount`)
- `pg-bundle-select` with `<option data-bundle-id="X">` per capability bundle
- `pg-input-maxFeesPerGas` and `pg-input-maxPriorityFeesPerGas`: the app's own `maxFeesPerGas` and `maxPriorityFeesPerGas`, each `da,l2` in base units; when either is set, every `sendTx` button passes it as `opts.fee.gasSettings`
- `pg-btn-registerContract-escrow`: registers an aztec-standards `Escrow` whose salt is the acting account, with keys from `pg-input-escrowSecret` (random when empty), passing its secret key; its result is `{ address }`. `pg-btn-sendTx-escrowWithdraw` has the acting account withdraw `pg-input-amount` of `pg-input-tokenAddress` from the escrow at `pg-input-escrowAddress` to itself, with the escrow in `additionalScopes`, and waits for the receipt; the `transaction-keyed` bundle grants it
- `pg-select-transferFn`: the Token transfer function `pg-btn-sendTx-default` builds, one of `transfer_public_to_public` (untouched), `transfer_private_to_private`, `transfer_private_to_public`, `transfer_public_to_private`, or the reference Token's two-argument `transfer(to, amount)`, built from `@aztec-labs/noir-contracts.js`'s artifact, which names no `from`; the NoFrom, feePayer, app-sponsored, multicall and chunked buttons build `transfer_public_to_public`
- `pg-result` rows with `data-result-seq` (monotonic), `data-method`, `data-status="pending|ok|error"`, `data-result-json` (JSON-escaped). Tests snapshot the seq before invocation and wait for the matching row.
- `pg-error-text` (with `role="alert"`) for inline errors
- `pg-protocol-log` (debug only)

Testid stability is a hard contract with the e2e suite. Adding new testids is fine; renaming existing ones requires updating every test that selects them.

## Capability bundles

The playground groups capabilities into pre-baked **bundles** the test suite can grant in one approval gesture:

- `meta` — read-only data RPCs (`getAccounts`, `getChainInfo`, `getAddressBook`).
- `contracts` — `registerContract`, `registerSender`, metadata reads.
- `sendTx` — full transaction surface for a single account.
- `multi-account` — bundles for tests that need >1 account context.
- (others as needed; see `src/lib/bundles.ts`)

Bundles are a playground-only convenience: the wallet itself models capabilities individually via `requestCapabilities`. The bundle picker just chooses which capability set to ask for.

## Sections

| Section | Methods |
|---|---|
| Connect | `connect`, `disconnect`, `requestCapabilities` (with bundle picker) |
| Meta | `getChainInfo`, `getAccounts`, `getAddressBook` |
| Contracts | `registerContract` (and a keyed escrow), `registerSender`, `getContractMetadata`, `getContractClassMetadata` |
| Simulation | `simulateTx`, `profileTx`, `executeUtility` |
| Transactions | `sendTx` (default / NoFrom / NoFrom sponsored / feePayer / app-sponsored / multicall / chunked / delegated / escrow withdraw) |
| AuthWit | `createAuthWit` (callIntent / innerHash) |
| Data | `getPrivateEvents` |
| Batch | meta-only / mixed / partial-failure |

The NoFrom button sends a public transfer, which the wallet refuses: the default entrypoint runs only a private call. NoFrom sponsored sends the one private call that can stand alone, the canonical SponsoredFPC's `sponsor_unconditionally`, after registering the sponsor, so it needs the `transaction-contracts` bundle. App-sponsored sends a transfer the app pays for through a SponsoredFPC, built as aztec.js's `SponsoredFeePaymentMethod` builds it: the one at `pg-input-feePayer`, which the wallet must already hold, or, when that is empty, the app's own at the salt in `pg-input-sponsorSalt` (0 by default), which it registers first, so that takes the same bundle.

`registerToken` is the only Nulo-custom RPC surfaced on top of the canonical wallet-sdk schema — see `packages/wallet-bridge/README.md` for the schema-patch contract. `getCompleteAddress` and `simulateViews` were retired (both dApp-facing AND, in the case of `simulateViews`, the internal op kind too) and are not coming back; use the granted-accounts capability response and `simulateUtility` / `BatchCall.simulate()` respectively.

## Stack

- `@aztec-labs/wallet-sdk` — discovery + secure-channel client.
- `@aztec-labs/aztec.js` — types (`FunctionCall`, `Fr`, `AztecAddress`, `ExecutionPayload`).
- `@aztec-foundation/aztec-standards` — Token contract artifact for `sendTx` tests.
- Vite — dev server / build.
- No UI framework — plain DOM updates keyed off `pg-result` seq.

## Design notes

The playground's state is a single `PgState` object; each mutation calls `render()` which paints the whole DOM via `innerHTML`. No diff library — at most ~50 buttons and ~100 result rows; performance is irrelevant. Reactive frameworks (Vue, Svelte) introduce subtle reactivity-bug flake sources this harness explicitly avoids.

## Where to read next

- [`../extension/tests/e2e/README.md`](../extension/tests/e2e/README.md) — how the network e2e suite drives this dApp end-to-end, port allocation, parallel-safe agent runner.
