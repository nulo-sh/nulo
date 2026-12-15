# update-from-1.4.0: recon (2026-12-15)

No Explore agent: v1.4.0's product source equals `dev`'s at `7f1fd7bef` but for one indirection (F3), so the planner read the tag by hand, as the v1.3.0 lane did. Every `git show` was at the tag named; `apps/extension/src/wallet/constants/network-endpoints.ts` was opened at no revision (its blob id compared only).

## The release

- Tag `v1.4.0` on `e5c55020736bfeaa76fa413a44959656e2dfc66a` (`chore(main): release 1.4.0 (#2077)`, on `main`). Published 2026-12-15 16:19 UTC, `isImmutable: true`. Downloaded with `gh release download v1.4.0 --repo nulo-sh/nulo` into an empty scratch folder:
  - `nulo-chrome-1.4.0.zip` `4635135a8d851c8f05be42e24e9f78b416ea7d69ba9cb29037ff5db5b605312e`
  - `nulo-firefox-1.4.0.zip` `c782a837c04d3269ddf51f02dc106f7099a76c26f96cd03854a994cec3e8a630`
- `sha256sum -c SHASUMS256.txt`: both OK. GitHub's asset digests: equal. `gh attestation verify <zip> --repo nulo-sh/nulo --signer-workflow nulo-sh/nulo/.github/workflows/release.yml --source-digest e5c55020736bfeaa76fa413a44959656e2dfc66a --deny-self-hosted-runners`: exit 0 for both. `gh release verify v1.4.0` and `gh release verify-asset v1.4.0 <zip>`: exit 0.
- Both manifests read `1.4.0.0`. `@aztec-labs/*` 6.0.0 at v1.3.0, v1.4.0 and `dev`.

## Traits, from the tag's files

Paths under `apps/extension/src/`; blob ids at v1.3.0 → v1.4.0 → `dev`.

| Trait | v1.4.0 | Decided by |
|---|---|---|
| `storage` | `sealed` | `wallet/services/ui-preference/service.ts:77-80` seals the pins, both pick maps and the selection (blob `7e08967e0` → `142e5d290` → `142e5d290`) |
| `connect` | `own-window` | `wallet/services/wallet-sdk/session-established.ts:262`, `createPlaced` (`28e46dae2` throughout) |
| `passkey` | `unlocks` | `wallet/services/profile/profile-row.ts:113`, `newPasskeyRow` (`65cd7efea` from v1.1.0 to `dev`) |
| `testnetHost` | `aztec-testnet.drpc.org` | the zips' `assets/seeds-uIQKtDb6.js` (one file in both), read with every URL cut to its host: `aztec-testnet.drpc.org`, `aztec-mainnet.drpc.org`, `testnet.rpc.nulo.sh`, `rpc.nulo.sh`, `localhost`, the set v1.3.0's names. `wallet/services/network/seeds.ts` (`f0f449801`) and `network-endpoints.ts` (`c3668a2c5`) are one blob each at v1.3.0, v1.4.0 and `dev` |
| `sponsor` | `listed-chains` | `wallet/services/fpc/sponsored-fpc-chains.ts:6`: Testnet and the Local Network (`fd0a60de6` throughout) |
| `send` | `person-first` | `popup/components/modules/send/SendPersonStep.vue:50` (`send-person-step`); `popup/pages/send.vue:999` (`send-from-type`, in the form a chosen recipient opens); `popup/components/modules/send/FeeMethodRadios.vue:77` (`send-fee-payers`), whose radio emits on `change` alone (`:98`) |

## What moved between v1.3.0 and v1.4.0 that a scenario touches

From `CHANGELOG.md` at the tag, each checked against the scenario code:

- **The app window's first payer** (#1891, #1915). The run's sandbox is a custom chain, which offers no sponsor (`offersNoSponsor`, `composables/useFeeSelection.ts:189-192`), and its account holds only the public Fee Juice the run bridges, so v1.4.0's window opens on public Fee Juice (`appDefault`, `:200-208`: #1915's branch, which keys on a chain without a sponsor, not on Mainnet) after a fresh balance read (`:365`). The scenarios still press their payer (`runApprovedPgCall` → `approveExecute` → `selectFeeMethod`), and v1.4.0 saves every enabled row press, the selected row's included: `FeeMethodSelector.vue:22-25` emits `update:modelValue`, `FeeSettingsCard.vue:362-367` calls `rules.pick`, `composables/useFeeSelection.ts:319-323` (`pickForApp`) persists.
- **A full backup's contract part, format 2** (#2005, #2035). Neither scenario exports from the release; the replay exports only from the candidate (`update-replay.test.ts:684`, `:748`), which is v1.4.0's source.
- **The contact-name rule** (#2002, #2015, #2031) refuses a name shaped like an address. The scenarios' contacts are `Alice` and `Bob` (`network/update-in-place.test.ts:118`).
- **Endpoint edits** (#1989): `updateEndpoint(networkId, endpointId, label, rpcUrl)` keeps its parameters (`wallet/services/network/service.ts:876-881`), which `fixtures/update/loopback-endpoints.ts:68-69` calls.
- `wallet/storage/stores.ts` changed (`1566f4090` → `605f28be8`) by a guard refactor only; no key family added.

## The candidate

- `dev` at `7f1fd7bef` reads `1.4.0` (sync #2078), so `build-update-candidate.sh` makes `1.4.0-update.1`, manifest `1.4.0.1`, above the release's `1.4.0.0`.
- `git diff --stat v1.4.0 7f1fd7bef` outside tests, docs, CI and plans: `apps/extension/vite.shared.ts`, `packages/aztec-runtime/{package.json,src/pxe/held-artifacts.ts}` (#2067: the PrivateFPC artifact's package path read from one record; same file).
