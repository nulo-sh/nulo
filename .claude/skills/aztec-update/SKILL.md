---
name: aztec-update
description: Runbook for bumping the Aztec version line, @aztec-labs/* and @aztec-foundation/* (rc bumps, protocol forks, testnet resets). Use when the user asks to update/bump Aztec, aztec.js, the Aztec packages, or to move to a new rc/release — or runs /aztec-update. Covers the full pin surface, drift detection, the execution canaries, and the wallet side of a testnet reset (the bridge's generation redeploy belongs to alejoamiras/unleashed).
---

# Aztec version update

Operational runbook distilled from the shipped bumps (4.2→5.0 hard fork: `implementations-plan/archive/aztec-5.0-upgrade/`; rc.1→rc.2 + testnet redeploy: `implementations-plan/archive/aztec-5.0-rc2/`; rc.2→5.0.0 stable + reset under intent tooling: `implementations-plan/archive/aztec-5.0.0-stable/`; 5.2.0→6.0.0-rc.1, a scope move with a network reset and a new address regime: `implementations-plan/archive/nulo-v6/` — read those records for worked examples). Non-trivial bumps still go through `/blueprint` — this skill is the domain checklist the plan draws from, not a substitute for planning.

The bridge's half of a bump — the generation runbook, the Noir contract surface and the bridge drift detectors — lives with the bridge in [`alejoamiras/unleashed`](https://github.com/alejoamiras/unleashed).

> **This skill is the source of truth for the Aztec-bump process. Update it when the process changes** — a new pin surface, a new failure mode, a toolchain/proving shift. A durable lesson from a bump belongs HERE (not only in the plan's `lessons/`). CLAUDE.md's skill-routing table points here for that reason.

## Phase 0 — classify the bump (do this FIRST, it forks everything)

Two independent questions:

1. **Did the target network reset?** Probe the live node and compare against our pin. The Testnet
   seed (`TESTNET_RPC_URL`) is dRPC's keyless endpoint, so probe it directly (or the target
   network's announced endpoint). The node's methods are namespaced `aztec_`:
   ```bash
   curl -s -X POST https://aztec-testnet.drpc.org -H 'content-type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"aztec_getNodeInfo","params":[]}' | jq '.result | {nodeVersion, rollupVersion}'
   rg -n 'TESTNET_ROLLUP_VERSION' apps/extension/src/utils/chain-ids.ts
   ```
   Different rollupVersion ⇒ **NETWORK RESET** ⇒ Branch B below (the wallet's side of the reset) is mandatory. The bridge's new generation on that network belongs to `alejoamiras/unleashed`.
2. **Does the vendored account artifact still run on the new PXE?** The PXE refuses a contract
   compiled for another `ORACLE_VERSION_MAJOR` on its first private execution, and no address pin
   sees it. Compare the vendored artifact's major with the new PXE's before anything installs:
   ```bash
   jq -r '.file_map[] | select(.path | endswith("/aztec/src/oracle/version.nr")) | .source' \
     packages/aztec-runtime/src/account/artifacts/SchnorrAccount.json | rg 'ORACLE_VERSION_MAJOR'
   npm pack @aztec-labs/pxe@<new> --pack-destination "$scratch" && tar -xOzf "$scratch"/aztec-labs-pxe-<new>.tgz \
     package/dest/oracle_version.js | rg 'ORACLE_VERSION_MAJOR'
   ```
   A different major ⇒ the frozen account cannot execute on the new line: hold it, or rotate the
   regime (CLAUDE.md, Account-address freeze), which moves every address and is the owner's call.
   `artifact-freeze.test.ts` checks the same pair once the line is installed. Run the same `jq` over
   every other held artifact, today the PrivateFPC and the aztec-standards Token (`PRIVATE_FPC_FILES`
   and `STANDARDS_TOKEN_FILES` in `packages/aztec-runtime/src/pxe/held-artifacts.ts`) and each copy
   under `packages/aztec-runtime/src/pxe/frozen-samples/<version>/` (the Testnet SponsoredFPC): a
   different major there holds the bump too, and `held-artifacts.test.ts` and
   `frozen-samples.test.ts` check it once installed.
3. **What changed upstream?** `@aztec-labs/*` is built from `aztec-labs-eng/aztec-node` (`gh api repos/aztec-labs-eng/aztec-node/compare/v<old>...v<new>`); `@aztec-foundation/bb.js`, the noir wasm pair and `l1-artifacts` still come from `AztecProtocol/aztec-packages` (the same compare there). Scan `!:` commits, then grep OUR surface for the broken symbols before assuming they bite. Expect class-id shifts from ANY toolchain/bytecode change even when no API we call moved.

**Then gate on the user via the `AskUserQuestion` tool** — present what the probes FOUND (rollupVersions, `!:` commit count, our-surface hits), never ask blind. **No implementation starts while ANY clarifying question is open**: Q1 below is the mandatory minimum, and anything else the probes left ambiguous — the exact target version, validation depth (network-e2e on both browsers?), whether the extension release timing matters — gets batched into the same `AskUserQuestion` call(s) up front. Silent assumptions are how a bump strands funds (Fee Juice paid to a wrong PrivateFPC address is unrecoverable). The fixed question:

- **Q1 "Bump class"** (single-select) — options grounded in the probe result, e.g.:
  - `Version-only bump` — rollupVersion unchanged; pins + detectors + canaries, the wallet's chain identity untouched (Branch A).
  - `Network reset — wallet-side cascade` — rollupVersion moved; the bump carries the wallet's chain-identity cascade and client-side reset (Branch B). Recommend whichever the probe supports and mark it "(Recommended)".
  - Note the third state: **rollupVersion unchanged but the Phase-1 drift detector fires anyway** (an upstream toolchain/derivation change moved the wallet's derived PrivateFPC address without a reset). It cannot be classified up front; when the detector goes red on a "version-only" run, STOP and re-gate through `AskUserQuestion` (hold the bump vs a conscious re-pin, which owes a review of the new artifact and unleashed's manifest naming the new address; see the drift detector below). *(This second re-gate is load-bearing: Q1 is answered BEFORE the Phase-1 detectors run, so the Phase-0 gate is sufficient only in combination with it — do not remove it.)*

Do not start Phase 1 before the answer. Mid-run surprises that change the shape of what was authorized (a forced storage migration, an unexpected re-pin) go back through `AskUserQuestion` — authorization for one scope doesn't extend to the next.

## Phase 1 — the bump (always)

**The pin surface** — miss one and you get a mixed old/new set:
- `@aztec-labs/*` and `@aztec-foundation/*` exact pins across the workspace package.json files (`rg '"@aztec-(labs|foundation)/' apps/*/package.json packages/*/package.json infra/*/package.json`). `infra/rpc-proxy` pins `@aztec-labs/stdlib` for its method allowlist's drift test, which fails until the pin equals the extension's and until `infra/rpc-proxy/src/methods.ts` lists every method a new `AztecNodeApiSchema` adds.
- **`@alejoamiras/presto`** (extension + aztec-runtime) — it exact-depends on `@aztec-labs` transitives; skipping it silently reintroduces the old line. Bump it WITH the Aztec line: the page-side status client sends the extension's `@aztec-foundation/bb.js` pin and the offscreen prover sends the SDK's own, and a drift between the two surfaces as the visible `version-mismatch` state. Move the extension's direct `@alejoamiras/presto-core` pin to the version the new SDK depends on, or the bundle carries two copies. Native proving also needs an `AztecProtocol/aztec-packages` GitHub release `v<bb.js pin>`: `presto-server` downloads `bb` from it, and npm can publish a line before that release exists (6.2.0 did). Check `gh api repos/AztecProtocol/aztec-packages/releases/tags/v<pin>` in Phase 0. While it is 404, the installer, the sandbox and every proverless lane still work; the prover-ON canary job cannot, and an installed Presto falls back to in-browser proving. Hold the merge until the release exists; never seed another `bb`.
- **`@alejoamiras/private-fee-juice`** (3 pins: `apps/extension`, `apps/playground`, `packages/aztec-runtime`) moves with the line, its artifact never. The owner releases it once per Aztec line, each release peering on that line and shipping the 6.0.0 PrivateFPC bytes, possibly in a per-version folder; a moved file changes `PRIVATE_FPC_FILES` (`packages/aztec-runtime/src/pxe/held-artifacts.ts`) and no digest, class id or address. `held-artifacts.test.ts` and `protocol-fpcs.test.ts` stay green with zero edits, or the release is held (the drift detector below). The release is as young as the line: add it to the line's `minimumReleaseAgeExcludes` below.
- **`@aztec-foundation/aztec-standards`** (3 pins across the same workspaces) is **held at 6.0.0**, not moved with the line: `STANDARDS_LINE` in `scripts/aztec-hold-residue-check.ts`. Its Token is the class every default seed and user-added standards token runs (`default-tokens.test.ts` pins the two together), compiled into the wallet from the raw file `STANDARDS_TOKEN_FILES` names; `held-artifacts.test.ts` pins its bytes, class id and oracle major. The package declares no Aztec dependency, and the wallet's production code imports none of its JavaScript, so holding it runs no 6.0.0 code in the shipped wallet on a later line (tests, e2e fixtures and `apps/playground` still import its `Token.js`). A later Token class never arrives by moving this pin; the wallet admits no other class until the signed token list can carry one. A fixture, test or dApp that needs a later release takes it under an npm alias in its own workspace (`"<alias>": "npm:@aztec-foundation/aztec-standards@<version>"`), so every copy the wallet builds from stays 6.0.0; the residue check refuses that lockfile entry until the same PR allows its one key there, and listing aztec-standards in `HELD_ROOTS` instead would drop the check of its 6.0.0 line. Moving the pin anyway is the owner's decision and moves the class: that reds the token list's tree check on the signed envelope, and `publish-token-list.yml` runs that check before `sign`, so nothing can re-sign it: publish a list both class sets accept (an empty one, an owner UI decision) before the class moves (`implementations-plan/archive/aztec-rc3/lessons/phase-4.md`).
- **One zod, by range.** Six Aztec packages (aztec.js, foundation, stdlib, entrypoints, ethereum, world-state) pin `zod` by a tilde range, `~4.6.7` at 6.2.0. After `bun install`, confirm a single patched `zod@` (≥ 4.6.6, advisory 1243066) under `node_modules/.bun`. Aztec 6.0.0's `~4.4.3` needed a root `overrides.zod` for that; one comes back only if a line's range excludes the patched release.
- **The `@nulo-sh/*` npm packages** (`scripts/publish/`): they peer exactly on the workspace's Aztec pins, so unleashed cannot take the new line until a new lockstep version is on npm. Once the bump is on `dev`, move the Aztec line in `scripts/publish/readme/*.md`, rehearse the new version and record its digests (`scripts/publish/README.md` § A later version), and hand the owner the `publish-packages.yml` dispatch, which no agent runs.
- **Five version readers keyed by package name**:
  - `.github/actions/setup-aztec/action.yml`, `apps/extension/scripts/e2e/docker-ci-like.sh` and `apps/extension/tests/e2e/global-setup.ts` read the `@aztec-labs/aztec.js` pin to pick the toolchain.
  - `apps/extension/vite.shared.ts` reads `@aztec-labs/pxe` into `__AZTEC_VERSION__` (the About page, the backup envelope's `aztec-version`).
  - It also reads `@aztec-foundation/bb.js` into `__BB_VERSION__`, Presto's version handshake: the SDK sends its bb.js pin as `x-aztec-version`, and that number can differ from the labs line (it did at 6.0.0-rc.3; 6.0.0 shares one).
  - Both throw on a missing key. A package or scope rename moves all five.
- **CI's installer pins** (`.github/actions/setup-aztec/installer-pins.sha256`): SHA-256 of the per-version installer (`https://install.aztec-labs.com/<pin>/install`), of the `versions` manifest beside it, and of the noir (`noir-x86_64-unknown-linux-gnu.tar.gz`) and Foundry (`foundry_v<foundry>_linux_amd64.tar.gz`) release tarballs that manifest's `noir:` and `foundry:` lines name. `setup-aztec/install.sh` hashes each before use and refuses a version with no pin, so a bump that skips them fails every cold network-e2e job at setup. A pin certifies the bytes you read: diff the new installer against the pinned one, and confirm it still reads `INSTALL_URI` and `NARGO`, still ends its block with exactly one `main "$@"` and one `exit` line, still defines `install_foundry` and `install_aztec_packages` with the steps install.sh replaces, and fetches nothing new. install.sh refuses an installer that loses the block shape or one of the two steps' known lines, but not one that adds work around them: read both function bodies whole. Then `sha256sum` both files; check each tarball's hash against its release asset's `digest` (`gh api repos/noir-lang/noir/releases/tags/v<noir>`, `gh api repos/foundry-rs/foundry/releases/tags/v<foundry>`); for a new Foundry, extract the tarball (exactly the members `FOUNDRY_MEMBERS` in `install.sh` names: since 1.8.5, `forge`, `cast`, `anvil`, `chisel` and the `solar` compiler the installer never copies) and `gh attestation verify <binary> --repo foundry-rs/foundry` each binary, recording the signer workflow and commit in the pin file's header. Replace the old lines in the bump commit.
- **setup-aztec's Node** (`node-version` in `.github/actions/setup-aztec/action.yml`): an exact version, never a bare major (a major takes whatever patch the runner caches), at or above the new `versions` manifest's `node:` line; `install.sh` refuses a lower one at setup. `docker-ci-like.sh`'s `NODE_VERSION` and its line in `docker-ci-like.pins.sha256` (hash from nodejs.org's `SHASUMS256.txt`, checked against the downloaded archive) move in the same commit; `setup-aztec-pins.test.ts` fails while the two differ. Prefer the newest patch past the 7-day age; only the jobs that call setup-aztec move.
- **The CLI's npm lockfile** (`.github/actions/setup-aztec/cli/`): `install.sh` installs `@aztec-labs/aztec` and `@aztec-labs/cli-wallet` with `npm ci --ignore-scripts` from the committed lockfile, so a bump regenerates it: `.github/actions/setup-aztec/lock.sh <new version>` (a lock-only resolve under the 7-day gate, Aztec scopes exempt). Review the lockfile diff like any dependency change; `scripts/ci-cd/setup-aztec-pins.test.ts` fails until both packages sit at the extension's pin, every entry is a registry tarball with a sha512, and no copy of `glob`, `minimatch`, `systeminformation` or `ws` is below the floor the test names. `lock.sh`'s template carries those npm `overrides` entries: at each bump, check the removal condition and the major-version note in the comment above them; dropping one needs no test edit. Between bumps, an in-range fix moves in place: with npm ≥ 11.17.0, from `cli/`, `npm update <pkg> --package-lock-only --ignore-scripts --no-audit --no-fund` under `lock.sh`'s three `npm_config_*` settings. npm prints `up to date` even when it rewrites the lockfile, so prove the move with a keyed compare of `.packages`. If the new tree adds a package with an install script the toolchain needs, it fails at run time, not install: prove the failure, read the script, then add the package to `REBUILD` in `install.sh` (today: `bcrypto`, which `@aztec-labs/aztec-node` loads natively). This lockfile has no `bun audit` gate (the gate reads `bun.lock` only), so GitHub's Dependabot alerts are its only report: after the bump, re-triage them on the repository's Security tab. An alert the new tree fixes closes itself; one that stays is dismissed as `tolerable_risk` with the reason "transitive to the pinned Aztec CLI line installed for CI only; nothing from it is bundled or published" (the owner's decision of 2026-10-28, #1278), and a direct dependency of this repository never takes that reason.
- **Name-keyed sites tsc cannot see** — a rename misses them silently (the full list: `implementations-plan/archive/nulo-v6/plan.md#name-keyed-sites`): the bb.js fetch-code shim's importer match in `apps/extension/vite.config.ts`, `HEAVY_SCOPES` and `NEVER_GROUPED` in `apps/extension/scripts/vendor-chunks.ts` (keeps the content script one file), the scope prefixes in `store-listing.test.ts`, `presto-core-deps.test.ts`, `scripts/lockfile-exception-diff.ts` and `scripts/publish/stage.ts`, the `@nulo/resolve-asset` and `require.resolve` strings (`layout-identity.test.ts`, `packages/resolve-asset/src/index.test.ts`, `scripts/ci-cd/test-soak/lib.ts`), and the Vite `dedupe`, `optimizeDeps` and noir alias keys.
- **The third-party notices overrides** (`packages/third-party-notices/src/policy.ts`): the `@aztec-labs/*` packages ship neither a licence field nor a licence file, so each override is bound to a `reviewedVersion` and the extension build REFUSES the new line until it is re-verified. Re-check, at the new tags, `aztec-node`'s root LICENSE, `aztec-packages`' root and `barretenberg/` LICENSE files, the noir submodule commit (`gh api 'repos/AztecProtocol/aztec-packages/contents/noir/noir-repo?ref=v<new>'`) and the sqlite3mc pin in `@aztec-labs/sqlite3mc-wasm`'s README (the wasm must stay byte-identical to the upstream release zip it names); refresh `texts/` only from those tagged sources, then bump `reviewedVersion` and the URLs. When the sqlite3mc version moves, re-read what its amalgamation compiles in (the `#include`s of `src/sqlite3mc.c` at the new tag) for code under its own licence: each such component gets a `VENDORED` entry under the `sqlite3.wasm` trigger (2.6.1 compiles libsodium's ChaCha20 and Poly1305, ISC, unconditionally). The `DERIVED` record of the frozen artifact copies keeps the tag each copy was taken at, not the line's. Procedure: that package's README, § When a build is refused.
- **`apps/extension/store/remote-code.md`'s upstream citations**: `store-listing.test.ts` checks that each cited `path:line` exists, not what it holds, so they drift green. Open every `@aztec-*` citation at the new line and move it to the symbol the sentence names.
- The two noir patches: rename `patches/@aztec-foundation%2Fnoir-{acvm_js,noirc_abi}@<v>.patch` + the `patchedDependencies` keys in the root package.json (Bun drops an unmatched key silently; the `"node":` marker checks in `layout-identity.test.ts` and `resolve-asset/src/index.test.ts` are the proof a patch applied).
- The `@aztec-labs/pxe` patch: rename `patches/@aztec-labs%2Fpxe@<v>.patch` + its `patchedDependencies` key. It is one line in `dest/pxe.js`: `registerAccount` no longer returns before its address write, so an account whose keys were stored without their address heals on the next registration. If the new `dest/pxe.js` moved, re-apply it with `bun patch`, then delete the root `node_modules/@aztec-labs/pxe` copy it leaves (a phantom path under the isolated linker) and run `bun install --frozen-lockfile --force`; once upstream's `registerAccount` reaches the address write on its own, delete the patch, its key, the source pin in `packages/aztec-runtime/src/pxe/register-account-heal.test.ts` and the modified-file sentence in the pxe `OVERRIDES` note. That test is the proof it applied (its source pin fails on a dropped key) and that it still heals.
- `bunfig.toml` `minimumReleaseAgeExcludes`: fresh publishes are min-age-blocked, and the gate bites TRANSITIVES too — enumerate every `@aztec-labs/*` and `@aztec-foundation/*` name from `bun.lock` (~30), plus `@alejoamiras/presto` and `@alejoamiras/private-fee-juice`, which move too (`aztec-standards` is held). They are needed whenever `bun install` RESOLVES the new line: once `bun.lock` is final, delete them again in the same PR and prove it with `bun install --frozen-lockfile --force` (a frozen install never re-gates). For the following 7 days, any `package.json` edit in a workspace that reaches the new line (`apps/extension`, `packages/aztec-runtime`, …) re-gates it and fails the install — so land the bump's dependency changes in the bump PR, and for a stray later edit re-add the excludes locally without committing them. Keep a dated exclude across PRs only when a later PR of the same bump must re-resolve.

**The lockfile ritual** — `bun install` after editing the pins. Targeted re-resolution holds
transitives to the min-age gate (Bun ≥ 1.4), so a plain install is the default; `rm bun.lock` is
the last resort for unresolvable conflicts only (a full regen re-gates every already-locked
version and invites unrelated churn).
- ⚠️ `bunfig.toml` pins `linker = "isolated"` — do NOT change it. Asset lookups stay
  layout-agnostic through `@nulo/resolve-asset`;
  `apps/extension/scripts/layout-identity.test.ts` is the executable
  guarantee (and carries `expectVersion` literals that MUST move with the line).
- Diff the lock with `bun scripts/lockfile-exception-diff.ts <base-lock> bun.lock` and
  disposition every `exceptions/added/removed` entry (no blanket acceptance).
- **Residue is an ALLOWLIST check, not a zero check.** When any package is deliberately held,
  old-line entries legitimately remain. `bun scripts/aztec-hold-residue-check.ts` encodes it:
  graph-reachability from the held roots (bun.lock v2 shortens a single-dependent nested key to
  the bare position, so key-prefix matching gives false failures) plus `realpath` resolution
  from every consumer workspace. Anything else on the old line is a missed pin.
- Fresh publishes are min-age-blocked. Prefer waiting; when a first-party release must land
  immediately, add ONE `minimumReleaseAgeExcludes` entry, record the provenance you verified in the PR
  (registry signature + npm/SLSA attestation binding the tarball to a repo+commit), and delete
  the entry in the same PR once the lockfile is written.
- Provenance actually runs like this: build a scratch npm project from the exception-diff's
  resolved `name@version` set, `npm install --ignore-scripts`, THEN `npm audit signatures`.
  `--package-lock-only` makes audit a no-op ("found no dependencies to audit"), so a run made
  that way proves nothing.

**API churn**: `bun run typecheck:all` is the fast-fail — **but typecheck is NOT sufficient on a fork-class bump.** Surfaces typecheck can't see (5.0-fork precedent): copied/adapted upstream logic (fee options, gas math) that must be re-diffed against the new upstream; the `@nulo/wallet-sdk-schema-patch` package (it extends `WalletSchema` at runtime and throws if the wallet-sdk schema shape moved; its `apply.test.ts` and `packages/wallet-bridge/src/dispatcher.test.ts` under `test:all` exercise it, typecheck doesn't); and native-proving required-mode (`VITE_NULO_PRESTO_REQUIRED`) surviving the proving-stack change. Port mechanically and behavior-preserving; wrap renamed upstream APIs inside our service layer so OUR RPC surfaces don't ripple (precedent: PXE senders → tagging-secret sources, wrapped in `PxeService`). Non-mechanical churn (a removed API we depend on) → stop, triage it with a second reviewer, re-plan.

**The frozen account surface (never bumped with the line)**: the account artifact is VENDORED
(`packages/aztec-runtime/src/account/artifacts/SchnorrAccount.json`) and, with the instantiation
descriptor + regime record (`frozen-artifact.ts`, `instantiation-descriptor.ts`,
`address-freeze.ts`), fixes every derived account address. A bump must leave the KAT
(`derivation-vectors.test.ts`) and all freeze tests green with ZERO vector regeneration and zero
pin edits — if a bump reds any of them, upstream moved a protocol-level input (6.0.0-rc.3's
contract-address domain separator did): STOP and re-gate. Hold the bump, or rotate the regime on
the owner's recorded decision: append a `REGIMES` entry the build binds (the last one), re-vendor
the artifact byte-exact with its `PROVENANCE.md`, add a `reference/<regime>/` generator with its
own lockfile, regenerate the vectors twice with an empty diff, and move the tests to the new
truth. Off Mainnet that ships in place as an update, and a profile holding the earlier regime's
addresses meets the takeover's address-change reset (Branch B, step 2); a Mainnet-serving build
rotates only as a new extension major (CLAUDE.md "Account-address freeze"). Worked example:
`implementations-plan/archive/aztec-rc3/plan.md` (`nulo-v6.1`).

**The scope guard's coverage.** `PxeService` refuses to sync a scope the PXE holds no keys for,
because the HandshakeRegistry sync would move that account's cursor past its handshakes for good
(`packages/aztec-runtime/src/pxe/handshake-delivery.sources.test.ts` pins the three upstream
behaviours behind it). The guard sits in the six methods that reach `ensureContractSynced` today; on
every bump, grep the new `@aztec-labs/pxe` `dest/` for `ensureContractSynced(` callers and confirm
each is still reached only through `getNotes`, `simulateTx`, `proveTx`, `profileTx`,
`executeUtility` or `getPrivateEvents` (`scope-registration.test.ts`). A new entry point needs the
guard before the bump ships.

**The drift detector** (GREEN on a bump, reset or not, unless upstream's address derivation moved: the address is network-independent, but a protocol bump that rotates the contract-address domain separator moves it on purpose):
`apps/extension/src/wallet/services/fpc/protocol-fpcs.test.ts` re-derives the PrivateFPC through
the wallet's own `derivePrivateFpc()` (`protocol-fpcs.ts`: the `private-fee-juice` artifact, salt
`0x…01`, deployer zero) and pins salt, deployer and address to the canonical deployment. The same
file pins the artifact's reviewed digest (function flags such as `isStatic` sit outside the class id,
yet the wallet copies them into the calls it builds) and that the package's runtime copy
(`dist/target/`, what fixtures and dApps register) equals the one the wallet derives from;
`packages/aztec-runtime/src/pxe/held-artifacts.test.ts` pins the file's raw sha256 from every
workspace that declares the package, its class id and its oracle major. A release with other bytes
reds the raw digest on any byte, the class id on code, the address last. Red means the artifact,
the salt or upstream's derivation moved, and the wallet would pay Fee Juice to an address the
bridge does not fund — an UNRECOVERABLE loss — and its users would leave the anonymity set the old
address holds. Default response: HOLD the package's release. A new address is the owner's decision,
never a re-pin to green a bump: review the new artifact, re-pin, and hand the address to
`alejoamiras/unleashed`, whose bridge credits Fee Juice to it; a release may ship only once
unleashed's manifest names the address the wallet pins. The same file pins the SponsoredFPC the
wallet offers by default, derived from the frozen copy in `@nulo/aztec-runtime/frozen-samples` (salt
zero, deployer zero) to the instance deployed on Testnet; `frozen-samples.test.ts` pins the copy's
digest, class id and oracle major. `noir-contracts.js` recompiles the contract on every release, so
the package's own SponsoredFPC moves with the line and the copy never does: a red pin there means the
copy changed, never a reason to re-copy it. The canonical PrivateFPC is
initializerless and private-only, so nothing is ever deployed at it: the seed preflight answers
`NOT FOUND` for it on every network, and that is its normal state, not a missing deploy. Never
silence the test. The other tripwires: the account KAT and freeze tests (above); `apps/extension/src/wallet/services/token/default-tokens.test.ts`
(the bundled aztec-standards Token class equals every seed's live class — red means a standards move
would strand every deployed token, so HOLD aztec-standards; the seeds are what the chain serves and
are never re-pinned to match); `scripts/aztec-hold-residue-check.ts` (the lockfile ritual) and
`descriptors-real-artifact.test.ts` (Gotchas).

**The three execution canaries (MANDATORY, every Aztec bump PR)**: run
`bun run e2e:agent tests/e2e/network/frozen-account-canary.test.ts tests/e2e/network/passkey-execution-canary.test.ts tests/e2e/network/private-fpc-canary.test.ts`
**prover-ON** before merge, **on Chrome and again under `NULO_E2E_BROWSER=firefox`** (geckodriver on
PATH; `apps/extension/tests/e2e/FIREFOX.md`). First `aztec-up install <new @aztec-labs/aztec.js pin>`: the
sandbox boots only from the complete pinned toolchain under `$AZTEC_HOME/versions/<pin>` (CLI,
`aztec-anvil`, `internal-bin/{forge,anvil}`; `AZTEC_HOME` defaults to `~/.aztec`), and `e2e:agent`
fails closed without it. On a machine other agents share, install into a private home
(`AZTEC_HOME=<dir> aztec-up install <pin>`) and run with the same `AZTEC_HOME`: the installer
re-points the shared `~/.aztec/current`, and foundryup refuses to install beside a running anvil. LOCALLY, `e2e:agent` has NO Presto enforcement — it silently falls back to in-browser WASM if
no prover is up, which would pass the canary WITHOUT proving anything about native proving. To
actually run it prover-ON locally: start `PRESTO_ALLOW_ALL=1 presto-server` on `127.0.0.1:59833` (the
SHA-pinned binary from `_extension-network-e2e.yml`; the variable is scoped to that one process and
auto-approves the wallet's origin), build the wallet with `VITE_NULO_PRESTO_REQUIRED=1`, and confirm at
least one `Proving succeeded` in the presto log during the run (`Received /prove request` is logged
before authorization, so a denied request prints it too). In CI this is
automatic: the canaries are named files in the prover-ON `network-e2e-canary` job of
`_extension-network-e2e-lane.yml`, which **both** network lanes call — `pr-extension-network-e2e.yml`
(`extension-network-e2e-status`) and `pr-extension-network-e2e-firefox.yml` (`extension-network-e2e-firefox-status`,
required on `dev` and `main`) — and each lane's `Assert canary results` step
reads the run's json report back against `scripts/ci-cd/canary-expectations.json`, so a canary that
skipped, vanished or never ran reds the job. That is the authoritative gate; the local run is a
pre-flight. The frozen canary proves the regime's frozen account bytecode still simulates, proves natively,
and is accepted by the bumped node/toolchain across the full arc (frozen-ctor multicall deploy →
init-nullifier flip → authwit consume → background-restart re-derive + tx); the passkey canary proves
the same for a passkey profile's account (in-page ceremony → frozen ctor → authwit consume →
background-restart ceremony re-unlock + tx); the PrivateFPC canary proves the held 6.0.0 PrivateFPC
still pays a fee (`pay_fee`) with a real proof the node accepts. The address KAT and the artifact
pins cannot see execution breakage — these canaries are the only gate that does. **A red canary on either browser BLOCKS the bump** (read the
Firefox lane's canary job on the bump PR by hand — advisory means it cannot block a merge, not that it
may be ignored): default response is HOLD the Aztec line; an address-regime rotation (above) is
the deliberate alternative — never a casual fix.

## Branch A — bump-only (no reset, detectors green)

**Hold a bump that moves the PXE store schema.** `packages/aztec-runtime/src/pxe/opfs-store.test.ts` fails when the installed `@aztec-labs/pxe` moves `PXE_DATA_SCHEMA_VERSION`; every chain's PXE store stamped with the old version then refuses to open, and a network reset (Branch B) purges only the chain it resets, so the Local Network's and every added network's stay stranded. Hold the line: moving the pin needs a plan that treats every chain's store, and the owner's decision.

**A bump that moves the PXE line runs the live in-place update** from the last release on both browsers, beside the replay the `release` skill runs before a promote: `build-update-candidate.sh <browser>` from the bump's committed head, then `update-in-place.test.ts` under `e2e:agent` with `NULO_E2E_UPDATE_FROM=<last release tag>` and `NULO_E2E_UPDATE_TO` the candidate, then `update-replay.test.ts` (commands: `apps/extension/tests/e2e/README.md`, the in-place update). The release runs against the bump's sandbox, as it runs against Testnet's newer nodes; if it cannot populate there, stop and report. It is the only gate that opens a store the old line wrote with the new PXE, and only a fresh balance projection after the update proves the store opened: the page's first paint is the cached row.

Normal delivery: `test:all` + `lint` + the builds (`bun run build:chrome`, `bun run build:firefox`, `bun run --cwd apps/playground build`, `bun run --cwd apps/landing build`) + **the prover-ON execution canaries (above)** → PR labeled **`e2e:extension-network` + `e2e:extension-smoke`** (forces both suites — the dep diff warrants it) → all three required checks green → merge. Done.

## Branch B — network reset (the wallet side)

A reset moves the wallet's chain identity and wipes everything deployed on the old rollup. The bridge-side work it forces — a new bridge generation, whose manifest must name the wallet's PrivateFPC, and the live bridge canaries — belongs to `alejoamiras/unleashed`. The wallet's share:

1. **ChainId cascade** — the wallet chainId is `walletChainId(l1ChainId, rollupVersion) = (l1 ^ rollupVersion) >>> 0` (`apps/extension/src/utils/chain-ids.ts`: bump `TESTNET_ROLLUP_VERSION`; `CHAIN_IDS`/`DEFAULT_SEEDS` derive from it) + `chain-ids.test.ts`. `rg` the old rollupVersion AND the old wallet chainId repo-wide — comments, test fixtures and `apps/extension/scripts/seed-preflight.ts` carry the literal — and classify every hit. In the same commit, append the outgoing chain (Testnet's, or Mainnet's when `MAINNET_ROLLUP_VERSION` moves) to `RETIRED_CHAINS` beside `CHAIN_IDS` and to the copy `chain-ids.test.ts` pins: its literal chainId with its old pair, its network, its Aztec major and its name, so a stored account or session on it reads as that name instead of `Aztec:<id>`. The name is `<Network> V<major>`, plus `-RC.<n>` (the release candidate it was pinned under) only when another chain of that network, retired or live, shares the major. A final release has no `-RC.<n>` to add, so one that shares its major with retired release candidates (today's Testnet 6.0.0 does) has no name the form settles. Either way the name is user-facing copy: the bump proposes one and the owner decides it (CLAUDE.md § UI changes). Entries are never edited, so a proposal that would make an existing name ambiguous goes to the owner too.
2. **Client-side reset**: the in-place reset the classifier offers on the first unlock; no migration and no network deletion. The new seed moves Testnet's chainId, so the stored row reads as a network reset and the takeover offers to reset it: `NetworkResetService` purges the old chain's rows through `NetworkService.purgeChain` → each service's `clearChainState` (the `registerChainPurgeSubscriber` cascade + `PxeServiceClient.clearChainState`), re-keys the row to the seed and re-creates the accounts with their names, indexes and visibility. User-authored roots (contacts) are NOT chain-coupled and persist. A reset bump runs `apps/extension/tests/e2e/stale-network.test.ts` on both browsers, and `apps/extension/tests/e2e/network/stale-network-reset.test.ts` (the reset, then a real sync and send on the new chain) under `bun run e2e:agent` on both. A Mainnet derivation change stays new-major territory: Mainnet is quarantined and never reset. (Storage shape is separate: a shape change the bump forces ships a migration or a reviewed additive mark, CLAUDE.md § Persisted-storage shape changes. Before the next promote, the update replay takes the last release's recorded storage through this reset on both browsers: the `release` skill, step 1.)
3. **Default-token list** — the wallet's defaults are the entries of the signed token list, `infra/token-list/list.source.json`, each keyed by its literal `chainId`, so a reset leaves them on the old chain: wallets on the new chainId see no defaults until a list keyed on it is published. Every testnet entry mirrors an L2 token unleashed's testnet generation pre-creates (`bridge.tokens[].l2Token` in unleashed's `apps/tools/public/testnet-bridge.json`, read as data). When a reset or a new generation moves them, rewrite every Testnet entry in `list.source.json` with the new chainId and address, keep its `priceId`, carry each `flagged` pair that still needs a warning on the new chain the same way, re-run both preflights against the new node for every entry (from `apps/extension`: `bun run scripts/seed-preflight.ts <address> <expectedClassId>` and `bun run scripts/seed-preflight-metadata.ts <address>`): the class, symbol and decimals they print are the entry's `classId`, `symbol` and `decimals`, the pins the seeder enforces, the name is the label a row shows before the chain answers (never compared), and `default-tokens.test.ts` holds the bundled class to the Standards Token class. From the repo root, `bun infra/token-list/scripts/live-check.ts <keyless node URL>...`, one URL per chain the list holds, then reads every entry back as the publish run's advisory step will, and must print `matches` on each row. That step pins one keyless node per chain the list holds, `https://aztec-testnet.drpc.org` and `https://aztec-mainnet.drpc.org` (in `publish-token-list.yml` and `behavior-gating.test.ts`), and reads each entry only from the node that names its chain; if none serves the new chainId, its rows read `not checked`, so repoint both files, keyless only. Then publish it: merge the source change, dispatch `publish-token-list.yml` on `dev`, approve its `token-list` run, and merge the publish PR it opens (`infra/token-list/README.md`); dropping the old chain's entries is a delisting, so that PR also raises the compiled floor. The wallet release does not wait on it, and the list does not wait on a release. A token the manifest adds or drops, a re-pin or a replaced entry changes what a fresh wallet shows, and a priced row what it is worth: an owner UI decision (CLAUDE.md § UI changes need explicit owner sign-off), never a runbook default.
4. **PrivateFPC** — its canonical address is network-independent, so nothing here moves unless the drift detector fires, and nothing is redeployed: the contract is initializerless and private-only, so the preflight answers `NOT FOUND` for it on every network, which is its normal state. What a release that targets the new network checks is that unleashed's manifest for its new generation names the address `protocol-fpcs.test.ts` pins; a different address means the bridge credits Fee Juice the wallet never spends.

Then Branch A's delivery gates.

## Gotchas (hard-won)

- **Sweep version literals across the WHOLE workspace, not just the app.** Test fixtures pin the
  expected Aztec version in places a per-app grep misses — `apps/extension/scripts/
  layout-identity.test.ts` AND `packages/resolve-asset/src/index.test.ts` both hardcode it, and
  the second one only surfaced in CI. Run `rg -l '<old-version>' --glob '!node_modules'
  --glob '!bun.lock'` from the repo root and classify every hit.
- **`test:all` passes only when its EXIT CODE is 0.** Counting `Exited with code 0` lines is not
  a pass signal — failing packages hide behind passing ones. Check `rc=$?` and grep for
  `Exited with code [1-9]`/`FAIL ` explicitly.

- **One Aztec generation in the bundle, always.** Upstream's `getVKIndex`
  (`noir-protocol-circuits-types/artifacts/vks/tree.ts`) discriminates with `instanceof`, so two
  copies of that module make it treat the VK object as its own hash and abort with
  `VK index for [object Object] not found in VK tree` — thrown in-wallet BEFORE any `/prove`
  request, so the presto log is silent and it looks like a proving failure that never
  reached the prover. Any package that exact-pins its own Aztec deps (the Presto SDK)
  must move WITH the line; holding it is not an option. A package whose Aztec PEERS are pinned at
  another version (private-fee-juice) does not nest a second generation on Bun 1.4.2 (probed
  2026-12): the linker warns `incorrect peer dependency` and binds each peer to the copy in the
  workspace's tree, so its JavaScript would run on a line it was not built for, on behaviour no
  document promises; it moves with the line too. Only a package that declares no Aztec dependency
  (standards) is safe to hold. Gate: `scripts/aztec-hold-residue-check.ts`, which keeps one line per numbering
  (`@aztec-labs/*`, the `@aztec-foundation/*` toolchain, `aztec-standards`).
- **Upstream recompiles `@aztec-labs/accounts` artifacts on toolchain changes** (5.2.0 moved
  SchnorrAccount's class id, −3,892 bytes). Production is immune — addresses come from the
  vendored frozen artifact — but any E2E fixture that builds accounts through
  `EmbeddedWallet.createSchnorrAccount` will fund one address and deploy another. Fix at the
  wallet-construction seam: `EmbeddedWallet`'s constructor takes an `AccountContractsProvider`,
  so subclass it and serve the frozen artifact for schnorr (see `FrozenArtifactWallet` in
  `apps/extension/tests/e2e/fixtures/aztec.ts`). Symptom order if you patch it piecemeal:
  address-parity mismatch → `Public keys not registered for account` → `Account "0x…" does not
  exist on this wallet` — those are three different upstream steps you'd be re-implementing;
  don't, use the provider.
- **Bun applies a patch hunk by line number, with no context check** (1.4.2). A `dest/` file that
  moved under the patch takes the edit at the wrong line and installs clean, so a renamed patch is
  proven only by diffing the installed file against the `npm pack` tarball: the patched line must
  be the only difference, and `bun patch` re-creates it when it is not. And Bun reuses a store
  directory with the same patch suffix, so a tree that ran a trial patch is not a pristine base:
  delete that `node_modules/.bun/<name>@<v>+<hash>` entry before `bun patch`
  (`implementations-plan/archive/aztec-6-0-0/lessons/phase-1.md`).
- **Clear `<app>/node_modules/.vite` after a dependency-line swap**, before the first e2e run.
  Stale dep-optimizer caches make dev-served apps fail with `.vite/deps/*.js does not exist`,
  which surfaces as a page that never loads and a test that times out far from the cause.
- **Don't edit fixtures while a suite is running.** Vitest workers load them per-worker, so a
  mid-run edit yields a mix of old and new code and results you must throw away.
- **Match the local run to CI's topology, and keep it to the affected specs.** CI runs the
  network pool proverless in shards and only its canary lane prover-ON, and the labelled PR's
  required lanes are the gate of record: no local full-suite run (CLAUDE.md § Quality gates).
  Run prover-ON for the canaries + fee/tx-send paths and proverless for the other affected specs;
  the runner refuses a file marked `@requires-proverless` in a prover-ON selection. Never two
  `e2e:agent` runs in one worktree, since each rebuilds and owns that worktree's `dist` and
  `.e2e-state/`, and its global setup `pkill`s every Chrome loaded from that `dist` (e2e-testing
  skill, § Hazards). To chase a red CI shard, run the files its log lists
  (`apps/extension/tests/e2e/README.md` § CI sharding). Two prover-ON runs on one host queue on the
  single presto-server at the hardcoded port 59833.
- **`BB_BINARY_PATH` is a footgun**: Presto's `find_bb` honours the seed before the versioned
  cache, so a version-mismatched seed proves everything with the wrong bb while the log shows a
  download of the right one. Run the server unseeded.

- rc.2+ `DeployMethod.send()` returns `Promise<DeployResultMined>` (no `.deployed()` chain), and codegen'd `Contract.deploy` needs the **EmbeddedWallet itself** as the `Wallet` (the account object lacks `getContractClassMetadata`) with the account as `from`.
- A CONFLICTING PR runs **zero CI silently** (GitHub can't build the merge ref) — check `mergeable` before wondering where the checks went.
- `FeeJuice.claim_and_end_setup` is ONLY valid as the fee payload (setup phase — where `FeeJuicePaymentMethodWithClaim` places it). An app-phase claim under a sponsored fee must use plain `claim`, or it asserts on EVERY attempt — which looks exactly like a slow L1→L2 message sync if the retry loop swallows errors. Print the caught error on the retry cadence, and when a claim "never syncs", independently check the message witness (`node_getL1ToL2MessageMembershipWitness` with the key from the portal's deposit event) before blaming the network.
- Blanket `biome check --write` on test trees converts `vi.fn(function () {…})` mocks to arrows and breaks `new`-constructed service-client mocks (~95 failures) — format only the files you touched.

- **CI's toolchain npm tree changes only with the lockfile.** `npm ci` installs exactly
  `setup-aztec/cli/package-lock.json`, so a transitive published upstream never reaches CI on its
  own; it arrives when `lock.sh` re-resolves, under the 7-day gate (`@aztec-labs/*` and
  `@aztec-foundation/*` exempt), and an exact third-party pin younger than that fails the resolve
  with `ETARGET` (wait it out). Before the lockfile, `snappy@7.4.0` (broken Node entry chain —
  unconditionally reaches the never-installed-on-linux `@napi-rs/snappy-wasm32-wasi` fallback)
  killed every fresh CI sandbox boot the day it published. A broken package can still land through
  a regenerated lockfile: diagnose by diffing the lockfile, then a scratch install
  (`CI=1 HOME=<scratch> AZTEC_HOME=<scratch>/.aztec AZTEC_VERSION=<v> bash .github/actions/setup-aztec/install.sh`,
  then `node -e "require('<pkg>')"` against the version dir) before rerunning CI.
- **The first CI run on a new line has no toolchain cache.** Every job downloads the Aztec CLI's
  pieces from GitHub releases, so one HTTP 500 fails a job before any test (6.0.0-rc.1: Foundry's
  attestation file, the noir tarball). Once a run has saved `Linux-aztec-<pin>-<setup-aztec dir hash>-v4`
  (any change under `.github/actions/setup-aztec/` changes the key too), `gh run rerun <id> --failed`.
- **presto-server's bb fetch calls the GitHub API with no token** to check bb's digest. On a host
  whose 60-an-hour anonymous budget other agents share, it returns 403 for up to an hour, so read
  `api.github.com/rate_limit` before reading it as code. For local prover-ON canaries, give
  presto-server a private `PRESTO_HOME` and send one warm-up prove once the budget has room, so a
  missing bb fails before the suite instead of as a canary result. CI hands the server the
  workflow token (`PRESTO_GITHUB_API_TOKEN`); a personal token would make it a keyed run.
  A cached `bb` whose `bb.sha256.json` marker matches the binary needs no lookup, so a private
  `PRESTO_HOME` seeded from such a cache proves with the budget spent. `presto-server` reads no
  `--help` (1.1.1): any invocation starts a server on 59833 under the default home.
- **Upstream's JSON-RPC client prints the node URL**: in its debug fetch line, its error-level
  retry line and the errors it throws (`Error fetching from host <url>`). The Testnet endpoint
  carries its API key in the path, so a script that reads it goes through the silent single-read
  client (`createPreflightNodeClient` in `apps/extension/scripts/seed-preflight-node.ts`) and
  prints origins only.
- **Grep `node_modules` for an unknown contract address before theorizing.** On 5.0.1, seven wrong
  identifications of an address in an error came before the grep that named it: a registry from the
  old standards package, pulled in by the test token and absent on the new sandbox
  (`implementations-plan/archive/aztec-5.0.1-line/plan.md#unknown-address`).

- **Standards/token package swaps: noir struct paths are NOT stable across dep graphs.** The same
  `AztecAddress` param can arrive as `aztec::protocol_types::…::AztecAddress` from one compile and
  `authorization_contract::aztec::protocol_types::…::AztecAddress` (crate-prefixed by the artifact's
  import chain) from another. Any exact-path ABI matching silently zeroes out — in the wallet this
  made every balance/transfer descriptor resolve no candidates, so token imports returned
  `isComplete: false` and the popup dead-ended with "Couldn't auto-detect this token's interface"
  (the whole network suite red via `importToken` timeouts, mislabeled a "hang"). Match struct paths
  suffix-tolerantly (`matchesStructPath` in
  `apps/extension/src/wallet/services/token/functions/descriptors.ts`) and, after ANY standards bump,
  run `descriptors-real-artifact.test.ts` — it pins all nine token-fn kinds against the REAL installed
  artifact and is the first thing that must go red if upstream reshapes the ABI. Also remember 5.x
  `loadContractArtifact` splits public fns into `artifact.nonDispatchPublicFunctions` — a raw-JSON
  diff is NOT what the wallet's matcher sees; probe through the package's own `Token.js` export.
