# @nulo/wallet-bridge

The dApp-facing dispatcher. Implements the `@aztec-labs/wallet-sdk` capability map,
narrows protocol messages into typed service calls, and enforces session scope.
Does not depend on the Aztec runtime — the bridge is transport-shaped, not
chain-shaped.

## Position in the stack

```
wallet-core  →  wallet-crypto  →  extension-messaging  →  aztec-runtime  →  wallet-bridge  →  extension
```

Depends on `wallet-core` and `extension-messaging`. **Does not** depend on
`aztec-runtime`: keeping the bridge runtime-free is what allows the dispatcher
to live in the service worker while the PXE lives in the offscreen document.

## File map

| Path | Purpose |
|---|---|
| `src/dispatcher.ts` | The dispatcher. Routes every wallet-sdk method to typed service calls; narrows protocol shapes; threads the right session/capabilities through. |
| `src/capability-negotiation.ts` | Pure consent planning for `requestCapabilities`: projects the requested capabilities, decides which the stored grants already cover, and folds the window's answer into one session decision. The dispatcher owns every service call around it. |
| `src/grant-join.ts` | The join of approved capabilities into the held ones (`joinGrants`), the exact containment every coverage check reads (`admits`, `coversRequest`), the stored-grants ceiling (`GRANTS_CEILING_BYTES`, `grantsBytes`), the consent fingerprint and the display fold. Pure; the checkers are its oracle in `grant-join.test.ts`. |
| `src/capability-decision.ts` | `applyCapabilityDecisionTo`: the row after a decision, joined into what the row holds when the writer applies it (the writer calls it under its lock). |
| `src/method-descriptors.ts` | **Single source of truth** for per-method metadata: capability, routing (network/account/handler), scope-checker reference, exempt flag, batch refusal, F-/AUDIT markers. The six former parallel tables (`METHOD_CAPABILITY_MAP`, `EXEMPT_METHODS`, `METHOD_TO_KIND`, `NETWORK_ONLY_KINDS`, `ACCOUNT_KINDS`, `METHOD_SCOPE_CHECKER`) and `BATCH_REFUSED_METHODS` are DERIVED from `METHOD_REGISTRY` here. Add/reclassify a method = one row (a build-failing exhaustiveness test + the dispatch-entry guard catch a forgotten one). |
| `src/wallet-schema-args.ts` | The schema parse every dApp call passes before any scope checker, handler or window reads it: the reference wallet's `WalletSchema`, patched on a private copy, cut to each method's arity. A pass/fail predicate; every refusal is one `InvalidWalletArgumentsError`. |
| `src/testing/wire.ts` (`@nulo/wallet-bridge/testing`) | Test-only: call arguments as the SDK serializes them, for tests that must get past the parse. |
| `src/method-scope-checkers.ts` | Leaf module: per-method scope-check function bodies + their helpers. Referenced by the registry's `scopeCheck` fields and by `scope-enforcement.ts` — kept here (depended-on, never depending back) to break the registry↔scope-enforcement cycle. |
| `src/field-address.ts` | Leaf module: the listed-contract address form (`isFieldAddress`) and the one comparison every grant-to-call contract check uses (`sameFieldAddress`, over `fieldAddressKey`). It compares the 32-byte value, so the case a dApp wrote never decides a match, and a malformed value matches nothing, itself included. |
| `src/capability-map.ts` | Thin facade over the registry: `getRequiredCapability` / `isCapabilityExempt` read the derived capability map. |
| `src/capabilities.ts` | Capability-request types and resolution helpers. |
| `src/services-contract.ts` | Structural interfaces the dispatcher consumes (NetworkServices, AccountServices, DappSessionServices, …). Keeps the bridge import-free relative to concrete service impls in `@nulo/extension`. |
| `src/scope-enforcement.ts` | Per-message re-check entry points (`enforceScope` / `enforceScopeWithSession`) over the registry-derived method→checker map; owns the session-account-scope wrapper. Checker bodies live in `method-scope-checkers.ts`. |
| `src/session-types.ts` | DappSession shape; per-`(origin, chainId, profileId)` keying. |
| `src/dapp-interaction-protocol.ts` | Wire schemas for popup-driven interactions (discover, capabilities, execute, verify, json). |
| `src/action.ts`, `operation.ts`, `operation-result.ts`, `transaction-origin.ts` | Operation models that flow through the dispatcher. |
| `src/fee.ts` | Fee-payment-method protocol types shared with the popup. |
| `src/caip.ts` | CAIP-2 / CAIP-10 helpers (`aztec:<chainId>` / `aztec:<chainId>:<address>`). The single source of truth for parsing/formatting CAIP identifiers. |
| `src/authwit-content.ts` | Auth-witness content shapes. |
| `src/discovery-queue.ts` | Discovery-request queue. |
| `src/types.ts` | Shared protocol types. |

## The guard ladder

`dispatch()` runs, in order, for every call and again for every batch leg:

1. the dApp session read, once per call (each batch leg reads it again);
2. the method check, then the arity check (`args` is an array, and the method's `argSchema`; a
   `batch` carries at most 1,024 calls, none of them a `batch`);
3. for a `batch`, the popup-leg refusal (`refusedInBatch`), before any leg runs;
4. the capability check;
5. the schema parse (`wallet-schema-args.ts`). It runs after the capability check, so an origin with
   no grant cannot make the worker parse a large payload, and before the scope check, so no checker,
   handler or window reads an unparsed value. `requestCapabilities` is parsed for its header and
   every capability of a known type; an unknown type passes, so the connect window can show it. An
   authwit intent naming `caller` or `call` must also parse as a call intent, the branch every
   reader takes;
6. the scope check;
7. the handler, or the operation build and execution.

The parse discards its output: every layer after it reads the exact wire values.

## OperationResult

Every `executeOperations` call returns one `OperationResult` per requested
operation, in order. The union has four variants:

| Variant | Meaning |
|---|---|
| `{ status: "ok", result }` | Operation completed; `result` is its return value. |
| `{ status: "cancelled", jobId?, reason? }` | User cancelled mid-flight. Distinct from `failed`. |
| `{ status: "failed", error }` | Operation failed. `error` is a human-readable message. |
| `{ status: "skipped" }` | Batch sibling not attempted (a prior operation in the same batch returned non-`ok`). |

`cancelled` distinguishes "the user intentionally cancelled" from "the
operation failed". dApps should suppress error UI on cancellation — silent UX
is the expected behavior.

## dApp cancellation contract

When a user cancels an in-flight tx (or other cancellable operation) from the
wallet UI, the wallet-sdk delivers an error to the dApp's awaiting promise.

**The current upstream `@aztec-labs/wallet-sdk` collapses our structured envelope
to a plain `Error` whose `.message` is the JSON-serialized payload.** The
following recipe handles both that shape and a forward-compatible structured
shape, so dApps stay correct if the SDK ever preserves structure:

```ts
try {
  const txHash = await wallet.aztec.sendTx(payload)
} catch (err) {
  let info: { code?: number; message?: string; data?: unknown } | undefined

  // Forward-compat: structured payload (if SDK ever stops collapsing).
  if (typeof err === "object" && err !== null && "code" in err) {
    info = err as typeof info
  }
  // Today: SDK wraps as `new Error(JSON.stringify(response.error))`.
  else if (err instanceof Error) {
    try {
      info = JSON.parse(err.message)
    } catch {
      /* not a Nulo cancel — fall through to generic error handling */
    }
  }

  if (info?.code === 4001) {
    // User cancelled or rejected — silent UX, no failure dialog.
    return
  }

  // Real failure — surface info?.message ?? err.message to the user.
  console.error("Transaction failed:", info?.message ?? (err instanceof Error ? err.message : err))
}
```

### Cancel payload shape

When the wallet emits a cancel signal, the structured envelope (before SDK
collapse) is:

```jsonc
{
  "code": 4001,                                  // EIP-1193 user-rejected
  "message": "Transaction cancelled by user",
  "data": {
    "walletErrorCode": "JOB_CANCELLED",          // discriminates from USER_REJECTED
    "jobId": "<journal-uuid>"                    // for dApp-side correlation
  }
}
```

- **Code `4001`** matches [EIP-1193](https://eips.ethereum.org/EIPS/eip-1193#errors).
  dApps with existing EIP-1193 reject handling get cancel handling for free.
- **`data.walletErrorCode`** disambiguates "user cancelled mid-flight"
  (`JOB_CANCELLED`) from "user rejected at approval popup" (`USER_REJECTED`).
  Both share code 4001; the discriminator is for dApp-side telemetry.
- **`data.jobId`** correlates with the wallet's internal journal record.
  Optional for dApp consumers.

### What other error shapes look like

Every error is a JSON object, and its `data.walletTraceId` is the 8-hex id the
wallet minted for that request. A user with developer mode on downloads that
request's logs as `nulo-request-<walletTraceId>.txt`, so quote the id in an
issue. A failure the wallet does not classify (a network error, a simulation
failure) answers one constant envelope:

```jsonc
{
  "code": -32603,                                // JSON-RPC internal error
  "message": "The wallet could not process the request.",
  "data": { "walletTraceId": "1a2b3c4d" }
}
```

A wallet build from before the trace id answered that failure as the bare
string, which the recipe's `try { info = JSON.parse(...) } catch { ... }`
still handles.

On a send, that envelope does not say whether the transaction left the wallet:
the node may have taken it and its answer been lost. Check before sending again.

A request the wallet's PXE did not answer in time (at most 90 seconds, 30
minutes for a proof), or that could not be delivered to it, answers one of two
envelopes:

```jsonc
{
  "code": -32603,
  "message": "The wallet timed out while processing the request.",
  "data": { "walletErrorCode": "RPC_TIMEOUT" }
}
{
  "code": -32603,
  "message": "The wallet was disconnected while processing the request.",
  "data": { "walletErrorCode": "RPC_DISCONNECTED" }
}
```

Both are transient and leave the session connected. What they mean depends on
the method:

- **`sendTx`, `grantPublicAuthwit`**: nothing was broadcast, so sending again
  cannot submit the transaction twice. The wallet waits for no PXE answer after
  it hands a transaction to the node, so neither code can follow a broadcast.
- **`simulateTx`, `executeUtility`, `getPrivateEvents`, `getContractMetadata`,
  `getContractClassMetadata`, `createAuthWit`**: no result. Ask again.
- **`registerContract`, `registerSender`**: the registration may still have
  completed. Repeat it: a repeat of one that did changes nothing, and the two
  count once.
- **`registerToken`**: the token was not added. A repeat opens its window again.

The PXE does not stop work the wallet gave up on, so a retry sent at once can
wait behind it and time out too. A `batch` answers its first failing leg's
envelope; the legs before it ran.

A request its stored grant does not cover (a contract, call, class, account
or sender outside the grant, or a flag the grant does not set) is refused
before any window opens or anything runs, with one envelope for every such
refusal:

```jsonc
{
  "code": 4100,                                  // EIP-1193 unauthorized
  "message": "This request is outside the permissions you gave this app.",
  "data": { "walletErrorCode": "SCOPE_VIOLATION" }
}
```

The message is a constant and the envelope names no field and no value. A
dApp reads the contracts, calls, classes and flags it holds from its own
`requestCapabilities` answer, which is the stored grant, and asks again for
what it lacks: an approved request adds to what the app holds and never takes
a right away. The answer lists the session's accounts only when the grant
sets `canGet`, and `getAccounts` needs it too. `canGet` controls listing, not
which account a session acts as: a call's `from` must name a session account,
and a session with a simulation grant learns the account it ran as from any
simulation's results.

The same envelope answers a call whose selector does not run the function its
name claims. That check runs when the approval window estimates the fee or
previews the authorizations, and again at execution, so this refusal comes
after the window opens: the window then offers only Reject, and Reject or
closing the window answers this envelope. No wider manifest fixes it: the call
itself must name the function its selector runs.

`registerSender`, and `registerContract` with a secret key, add a sender or an
account to the chain's PXE. Each app may make 32 of them on a profile's chain,
and all apps together 128. The person, and only the person, may raise one app's
limit to 64, 96 or 128 from that app's page in Settings; no dApp call,
capability or message changes it, and a raised limit reserves none of the 128.
Each admitted call counts, except an address the
same app already registered the same way: a repeat is free, even once the
count is used up. An address another app or the person added still counts for
this app. Once either count is used up, every call that would count answers
its own envelope, the same whichever count ran out, and writes nothing,
neither the account nor its contract:

```jsonc
{
  "code": -32005,                                // JSON-RPC limit exceeded
  "message": "This app has no registrations left on this network.",
  "data": { "walletErrorCode": "REGISTRATIONS_USED_UP" }
}
```

It is not a permission refusal: no manifest fixes it, and retrying does not
either. A sender the person removes from the wallet gives its count back to
each app that spent one on it; a registration with a key keeps its count for
good. A keyless `registerContract` and the person's own registrations are not
counted and never refused for this.

The authorization registry's grant functions (`set_authorized`, `set_reject_all`,
`set_authorized_private`) answer only the wallet's own authorization action, so
a public authorization a dApp obtains by naming the registry is one the wallet
indexes and can revoke. No grant, a wildcard included, admits a `sendTx` call to them (matched
by selector, never by name) or a `createAuthWit` intent whose call or consumer
is the registry; both are refused before any window. A transaction whose own
contracts ask the account to authorize the registry is refused before the
wallet signs that authorization, while the window estimates or previews it,
and Reject or closing the window answers its envelope. These refusals keep the scope refusal's code with their own
text:

```jsonc
{
  "code": 4100,
  "message": "Apps cannot set public authorizations directly. Ask the wallet with grantPublicAuthwit.",
  "data": { "walletErrorCode": "SCOPE_VIOLATION" }
}
```

Simulating a registry call, its views included, is unaffected.

A `createAuthWit` inner hash whose consumer is the signing account itself is
refused before any window, whatever the grant, with the same code and its own
text:

```jsonc
{
  "code": 4100,
  "message": "An authorization's consumer cannot be the account that signs it. Name the contract that consumes it.",
  "data": { "walletErrorCode": "SCOPE_VIOLATION" }
}
```

A transaction whose own contracts ask for an authorization on behalf of another
account the session may use, while the request carries no witness for it, is
refused while the window estimates or previews it: the wallet signs only as the
sending account. Reject or closing the window answers this envelope, with the
same code and its own text, naming no account:

```jsonc
{
  "code": 4100,
  "message": "This transaction uses another account's authorization, and the request carries no witness for it. Attach the witness.",
  "data": { "walletErrorCode": "SCOPE_VIOLATION" }
}
```

A `requestCapabilities` whose approval would store more for the app than the
wallet keeps (64 KiB of grants per app, network and profile) is refused before
any window opens, with one envelope:

```jsonc
{
  "code": -32005,                                // JSON-RPC limit exceeded
  "message": "This app holds as many permissions as Nulo keeps. Disconnect it in Nulo and connect again.",
  "data": { "walletErrorCode": "PERMISSIONS_FULL" }
}
```

The same code answers too many pending sends with `walletErrorCode`
`TOO_MANY_PENDING`; only that one is worth a retry. A request the held grants
already cover is answered as before, so an app at the limit keeps working with
what it holds.

A call whose arguments the wallet API's schema refuses (a value that is not
an address or a field, a call without its selector, a missing option, a
`requestCapabilities` header without its version or metadata, a raw message
hash given to `createAuthWit`) is refused before the scope check, before any
window opens and before anything runs, with one envelope:

```jsonc
{
  "code": -32602,                                // JSON-RPC invalid params
  "message": "The request's arguments do not match the wallet API.",
  "data": { "walletErrorCode": "INVALID_PARAMS" }
}
```

The message is a constant: it names no method and no argument value. A stock
SDK never sends such a call, so it is the dApp's to fix.

A request on a connected session while the wallet is locked (the person locked
it, or it auto-locked) is refused before any method runs, with one envelope:

```jsonc
{
  "code": 4900,                                  // EIP-1193 disconnected
  "message": "The wallet is locked. Unlock it to continue.",
  "data": { "walletErrorCode": "WALLET_LOCKED" }
}
```

The session stays connected. Show the person an unlock prompt and retry once
they have unlocked the wallet; nothing opens or queues on the wallet's side,
so a background poll keeps getting this answer until then. A request already
running when the lock lands can answer `SESSION_ENDED`, `JOB_CANCELLED` or the
unclassified envelope instead; the next request answers `WALLET_LOCKED`.

## getAccounts before requestCapabilities

`wallet.getAccounts()` throws `CapabilityNotGrantedError` (code `4100`,
EIP-1193 "Unauthorized") when called on a session that has not yet been
granted the `accounts` capability. dApps should call `requestCapabilities()`
first; if they don't, the throw triggers their existing fallback path:

```ts
try {
  const accounts = await wallet.getAccounts()
} catch (err) {
  // Fallback works for ANY throw — bare-catch is fine (e.g. Nethermind faucet).
  // Code-aware discrimination (optional):
  const msg = err instanceof Error ? err.message : String(err)
  try {
    const parsed = JSON.parse(msg)
    if (parsed.code === 4100 && parsed.data?.walletErrorCode === "CAPABILITY_NOT_GRANTED") {
      // The wallet is telling us to request capabilities first.
    }
  } catch {
    /* not a structured error — bare-catch fallback handles it */
  }

  // Always send the full manifest: one popup grants accounts + simulation
  // + transaction + etc. The dApp can do everything afterwards.
  const granted = await wallet.requestCapabilities(myFullManifest)
}
```

The structured envelope (pre-SDK-collapse):

```jsonc
{
  "code": 4100,
  "message": "accounts capability not granted. Call requestCapabilities() first.",
  "data": {
    "walletErrorCode": "CAPABILITY_NOT_GRANTED",
    "capabilityType": "accounts"
  }
}
```

The `data.walletErrorCode` discriminator distinguishes this 4100 from any
other "unauthorized" surface the wallet might add later. The error message is
a public contract — it must stay byte-for-byte stable across versions because
some dApps will substring-match on it.

Every capability-gated method answers this when the session holds no grant
of the method's capability type, with `capabilityType` naming that type. A
method whose type is granted but whose request the grant does not cover gets
the `SCOPE_VIOLATION` envelope instead (§ What other error shapes look like).

## Scripts

| Command | Effect |
|---|---|
| `bun run typecheck` | `tsc --noEmit`. |
| `bun run test` | Unit tests via vitest. |

## Testing

Colocated `*.test.ts`. Dispatcher and scope-enforcement coverage live in
`dispatcher.test.ts` and `scope-enforcement.test.ts`. Both exercise the bridge
against a fake services-contract; no real chain or runtime needed.

## Key invariants

- **No `aztec-runtime` imports.** Enforced via biome `noRestrictedImports`.
  The bridge is transport-shaped; chain-shape concerns belong in the runtime
  or in the extension's service layer.
- **One CAIP source of truth.** Anything that parses `aztec:<chainId>` or
  `aztec:<chainId>:<address>` goes through `caip.ts`. Hand-rolled parsing is a
  bug; that's how the partial-validation drift this package was extracted to
  fix gets reintroduced.
- **Scope enforcement is per-message.** A granted session is not a free pass —
  `scope-enforcement.ts` re-checks each method's targets against the session's
  allow-list. Don't bypass it on the "trusted dispatcher" assumption.
- **Grants add, never replace.** An approved request is joined into the LATEST stored row inside
  the writer's lock (`applyCapabilityDecisionTo`), so a concurrent approval or revoke is never
  lost and no right the app held is taken away. The decision carries only the window's
  selection, built into additions from the dispatcher's own delta: the popup's answer can name
  nothing the window did not show. A decline writes only its rejection marks. A grant revoked
  while the window was open refuses the decision (`requiresGrant`, `CapabilityNotGrantedError`).
- **One call-scope record per approved window.** Transaction records, and each simulation
  branch, are stored one per window; enforcement and coverage admit a call only through ONE
  record, and a keyed contract in `additionalScopes` (or a utility's `scopes`) only when one
  record lists it for every call. Two windows' approvals never combine into a right neither
  showed. Contracts are stored one address set per flag.
- **Coverage is containment.** A request opens no window when every unit of it (one per
  contracts flag, one per simulation branch, otherwise the whole record) is admitted by one held
  record (`coversRequest`, exact against the checkers). An accounts request that only shares an
  account joins membership and changes no flag. A dApp never learns which accounts it lacks, only
  that a prompt opened.
- **The stored grants are bounded.** At most `GRANTS_CEILING_BYTES` (64 KiB, UTF-8, timestamps
  and rejection marks included) per session row: the dispatcher refuses a growing request before
  any window, measured as the writer would store it (the marks of the types it decides cleared),
  and the writer refuses a growing decision (`PermissionsFullError`); a mark that would
  pass the limit is left out; a request or decision that changes no grant is never refused, and
  keeps the row's records as stored.
- **The consent to sign without asking is bound to what was shown.** A window that showed the
  switch stores On only while the row's `consentFingerprint` still equals the one it was built
  from; a decision that did not show it and adds calls, signers or an account sets it back to
  asking. Off is always stored.
- **The answer is the stored grant.** One held record of the type is answered as stored. Several
  transaction records answer each as its own entry, the one admitting the request first; several
  simulation records answer the record admitting each asked branch joined into the first entry,
  the others after; the two contracts records answer one entry over the request's list, each
  asked flag set to whether its stored set covers that list.
- **Capabilities encode UX, not authority.** The `capability-map.ts` columns
  determine whether a popup opens; the underlying authority is the session
  itself. Adding a capability without updating the popup model leaves a silent
  path; removing one without a migration leaves stale sessions.
- **The dispatcher is the single chokepoint.** Every dApp-originated request
  flows through `dispatcher.ts`. New surface (e.g. a new wallet-sdk method)
  gets added here; bypass routes are not allowed. `dispatch()` resolves the
  method's `MethodDescriptor` up front — a method with no registry row is
  rejected (`Unsupported wallet method`) before any routing.
- **Method metadata lives in ONE place.** Capability, routing, and scope-checker
  facts for every method are `MethodDescriptor` rows in `method-descriptors.ts`;
  the old six parallel tables are derived. To add/reclassify a method, edit the
  row — a forgotten descriptor fails the exhaustiveness test (build) and the
  dispatch-entry guard (runtime). A method needing a NEW `Operation` kind also
  touches the kind→Operation build switches in `dispatcher.ts`; a new
  handler-routed method also needs its `dispatch()` branch.

## Versioning

Pre-1.0 — minor bumps allowed to widen public types non-breakingly (e.g. the
`cancelled` variant). Major/exhaustive consumers may need a
new case added to their switches.

## Custom RPC methods (Nulo extensions)

The wallet exposes three Nulo-custom RPCs on top of the canonical `@aztec-labs/wallet-sdk`
`WalletSchema` (all three are runtime-patched onto `WalletSchema`; see the
schema-patch contract below):

| Method | Signature | Capability | Popup |
|---|---|---|---|
| `registerToken` | `(account: AztecAddress, token: AztecAddress) => Promise<void>` | `accounts` | **Always** (per-call confirmation; AccessLevel.AppState) |
| `isTokenRegistered` | `(token: AztecAddress) => Promise<boolean>` | `contracts` | None (silent reader; scope-checked via `canGetMetadata`) |
| `grantPublicAuthwit` | `(account: AztecAddress, content: { caller, contract, method, args }) => Promise<TxHash>` | `transaction` | **Always** (execute confirmation; scope-checked against the granted transaction scope) |

`registerToken` adds the token to the wallet's **profile + chain** watchlist
(not per-account — every account on this chain tracks the token's balance
once added). The popup pre-fetches the token's `name` / `symbol` / `decimals`
via `parseTokenInterface` and renders them BEFORE Allow/Deny so the user can
recognise phishing tokens. The contract address is always shown alongside the
metadata — the strings come straight from the on-chain contract and are
attacker-controllable. Confirm stays disabled until the details are read, and
the commit stores only a read, of the class the window read, equal to what the
window showed; any other read fails the add with "Token details changed after
you approved them." and stores nothing.

### Schema-patch contract

`WalletSchema` is mutable upstream. We extend it at runtime with Zod entries
for the three Nulo-custom methods (`registerToken`, `isTokenRegistered`,
`grantPublicAuthwit`). The patch is a **single private package**,
[`@nulo/wallet-sdk-schema-patch`](../wallet-sdk-schema-patch/README.md), consumed
by both apps:

| Side | Import | In |
|---|---|---|
| Extension | `import "@nulo/wallet-sdk-schema-patch/register"` | `wallet-sdk/background.ts` (first import) |
| Playground | `import "@nulo/wallet-sdk-schema-patch/register"` | `lib/wallet.ts` (first import) |

`./register` is **side-effect only** — importing it first mutates `WalletSchema`
before any wallet-sdk proxy reads it. The dispatcher's own parse does not rely on
it: `wallet-schema-args.ts` applies `./apply` to a private copy at load, so neither
the host's import order nor a test that mocks `./register` can turn the parse off. The package also exports `./apply`
(`applyNuloSchemaPatch(schema)`), the pure patch body, unit-tested against mock
schema objects in `packages/wallet-sdk-schema-patch/src/apply.test.ts`. The
reachability guarantee is pinned by `dispatcher.test.ts` ("schema patch extends
WalletSchema with a 2-arg `registerToken` entry"), which now imports the shared
package. (It used to be three byte-identical inline copies with a copy-identity
drift pin; one source removed both the drift risk and that pin.) When adding a
new Nulo-custom RPC, edit the ONE source and add a paired reachability assertion.

Keeping the patch in a **dedicated private package** — not an export of
`wallet-bridge` itself — is deliberate: `wallet-bridge` depends on `wallet-core`
+ `extension-messaging` and must stay extension-internal, so exposing it to the
playground dApp surface would leak its dispatcher/protocol internals to
third-party dApps.

### Dropped surface

Previously Nulo-custom but no longer reachable from any dApp (the schema
patch does NOT restore them):

- `getCompleteAddress` — the `accounts` capability response already carries
  the account list. Use `wallet.requestCapabilities()` → granted accounts.
- `simulateViews` — fully retired. dApp-facing method AND internal
  `simulate_views` op kind both gone. Use `wallet.simulateUtility()` (or batch
  via `wallet.batch([{name: "executeUtility", ...}, ...])`). The internal
  batching logic that previously lived behind the op kind now lives in
  `apps/extension/src/wallet/services/execution/helpers/batched-view-simulation.ts`,
  called directly by balance-projector + gas-balance.

If a future Aztec.js version ships its own `registerToken`, the patch's
signature-drift guard throws at SW init (`expected 2 params, found N`). Pin the
`@aztec-labs/wallet-sdk` version exactly (`6.0.0` today) so the patch's
assumptions are stable across upgrades.

### Not in `batch`

`BatchedMethodSchema` is built from `WalletMethodSchemas` upstream, not from
`WalletSchema`. Our runtime patch mutates `WalletSchema` but the upstream
`BatchedMethodSchema` is already frozen. So `wallet.batch([{name:
"registerToken", ...}])` Zod-rejects on the dApp side, and so does a
`grantPublicAuthwit` leg. A raw protocol client skips that Zod, so the
dispatcher refuses both, like `sendTx`, before any leg of that batch runs
(`refusedInBatch` in `method-descriptors.ts`). Treat them as single-shot calls.
