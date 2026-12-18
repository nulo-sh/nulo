# Arc 4 — the wallet's download path

Branch `artifact-lines-1-wallet`, stacked on `artifact-lines-1-list` (Arc 3).

## Phase 4.1 — record, cache and resolution (`857fd463b`, `9c784e6c4`, `68b32345f`, `bb63b00b4`)

- **Host** (`packages/aztec-runtime/src/pxe/listed-artifacts.ts`): files in OPFS at
  `listed-artifacts/<sha256>.json`, one download at a time with `privateFetchInit`, a deadline and the
  list service's backoff, the body read as bytes capped at the entry's `bytes` (`readBodyBytesCapped`
  in `wallet-core`). Checks in order: length, SHA-256, UTF-8 JSON, oracle major from `file_map`,
  `loadContractArtifact`, class id. A class for another oracle major is never requested.
- **The class id is computed a function at a time** (`listedClassId`), yielding to the host between
  the per-function hashes: upstream's `getContractClassFromArtifact` runs them as one microtask burst,
  about 1 s on a 16 MiB file in Bun. Two tests pin it to upstream's id for the 6.0.0 Dripper and Token.
- **PXE surface**: `setListedClasses` and `getListedClassState` join the descriptors (29 → 31),
  internal only (`ipxe: false`); no dApp RPC. The registry resolves `known`, then `listed`, then the
  store; a listed class is its verified file or nothing, and nothing when the store holds other
  executed code. `registerContract` / `registerContractClass` write the signed copy or refuse with
  the typed error of the class's state, outside the chain lock, waiting at most 45 s on a pending file.
- **Record** (`nulo:core:listed-classes`): owned by the token-list service; the host reports each
  verified pair, accepted only when the admitted list names that file under its own key. One additive
  stamp, its pin and two goldens; no pin or golden edited. The stamp pushed `snapshot.json` past
  Biome's 1 MiB default file size, so the generator's format step failed: `biome.json` `files.maxSize`
  is now 4 MiB.
- **Delivery**: the service pushes the admitted set to the host on every list change through one
  lazily connected PXE client, which starts the offscreen document; the host pulls the set as it
  starts. § g's "soon after a list naming a new one arrives" describes exactly that.
- **Consumers**: adding a token with no artifact refuses with `ListedClassPendingError`,
  `ListedClassDownloadError`, `ListedClassUnrunnableError` or `UnsupportedContractClassError` from the
  host's state, without waiting. A backup sheds listed code first, then app code, then the wallet's
  own; a restore of a code-less entry of a listed class registers without code, so the host writes
  the signed copy or refuses. A verified listed token gets its balance-note row from its
  `storageLayout` (`private_balances` in the standards Token, `balances` in noir-contracts').
- **Not the plan's wording, kept deliberately**: the host also downloads a listed class it compiles
  in (resolution takes the compiled-in copy first). `BUNDLED_TOKEN_CLASS_IDS`'s comment ("the wallet
  never fetches an artifact") goes stale in Phase 4.2, when the supported set widens.

### Traps

- **The smoke runner never rebuilds.** A probe against `dist/` built before the change answered
  neither new RPC and fetched nothing; rebuild armed (`_extension-smoke-e2e.yml`'s flags) after every
  code change, and again after Gate B, which overwrites `dist/` with release builds.
- The extension's runner also collects `packages/aztec-runtime/src/**`; a test that computes a real
  class id faults there (`BBApiException: std::bad_cast`) and goes on its exclude list.
- `useLogFilters.scan.test.ts` resolves `services.add(x)` only when `x` is bound by `const x = new X(`.
- `inline-guard-ban.test.ts` refuses a `0x…{64}` regex; the class-id checks use the list's own
  `isFieldHex`, which also bounds the id below the field modulus.

### Measurement: the longest blocking stretch of verification in the host

The armed smoke build, a profile created with the Terms accepted, the loopback list host serving a list
signed with the run's test key and one class file; a 10 ms timer in the host realm (the offscreen
document on Chrome, the background page whose same-origin iframe is the host on Firefox) records every
gap from the refresh until the record holds the pair. Two launches per browser, host load 300–360.
Scratch harness, not committed; the egress guard refused every outside host.

| browser | file | bytes | refresh → recorded (ms) | longest stretch (ms) |
|---|---|---|---|---|
| Chrome | noir-contracts Token | 7,513,407 | 1,013–1,053 | 203–240 |
| Chrome | synthetic (Token's functions repeated) | 16,674,006 | 1,018–1,546 | 347–390 |
| Firefox | noir-contracts Token | 7,513,407 | 1,575–1,618 | 296–305 |
| Firefox | synthetic | 16,674,006 | 1,588–1,710 | 346–352 |

Under 1 s on both browsers at the ceiling, so verification stays on the host's thread and no worker
is added. The stripped artifact's round trip is bounded by the transport measurement in
`phase-3.md` (16 MiB: 657–699 ms Chrome, 337–339 ms Firefox, against the 90 s call timeout).

### Gates at `bb63b00b4`

- G: `lint`, `typecheck:all`, `test`, `test:all`, `test:ci-gating` and `lint:actions` exit 0 (ci-gating's
  publish timing tests failed once at load ~320 and passed on the rerun).
- B: `build:chrome`, `build:firefox`, the playground build exit 0. No import moved under the folders
  that need Storybook.
- Smoke `token-list.test.ts` and `rows.test.ts` (the specs the list fixture reaches): 12/12 on Chrome
  (118 s) and Firefox (183 s). `network/register-token.test.ts` also signs through the fixture; a list
  with no `classes` signs the same source text as before, so it was not rerun.
