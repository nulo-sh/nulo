# Phase 1: record and rule

- `test:all` reds that typecheck misses: a fake of `IDappSessionWriter` in `apps/extension/src/wallet/services/wallet-sdk/background.refusal-log.test.ts` needed `keyedRegistrationsOf`, and the type-roles inventory pins a digest of `packages/wallet-bridge/src/dispatcher.ts` (`apps/extension/scripts/type-roles/identifier-sites.expected.json`), re-pinned after checking no producer moved. Any later edit of `dispatcher.ts` re-pins it.
- A test address must be a field element: `0xe1…` exceeds the modulus and fails to parse; `0x1e…` does not.
- The additive stamp (7) was accepted by the stored-shape registry; the generator sealed the two new goldens.
