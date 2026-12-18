# The Nulo token list, `nulo-token-list/1`

`https://tokens.nulo.sh/v1/list.json` is the list of default tokens the Nulo wallet offers on each
Aztec network. Anyone may read it; any wallet may use it. This page is enough to verify a copy by
hand. A change that breaks a reader moves to `/v2/`.

## Envelope

The file is a JSON object, at most 64 KiB:

```json
{
	"format": "nulo-token-list-envelope/1",
	"keyId": "nulo-ci-1",
	"payload": "<base64url, no padding>",
	"signature": "<base64url, no padding, 64 bytes>"
}
```

- `signature` is an Ed25519 signature (RFC 8032) over the UTF-8 bytes `nulo-token-list/1` and a
  newline (`0x0a`), followed by the exact bytes `payload` decodes to. Nothing is canonicalized.
- `keyId` names one of the public keys below. Refuse an envelope whose `keyId` you do not pin.
- Verify before you parse the payload. base64url has exactly one spelling per value here: no
  padding, no `+` or `/`, no stray trailing bits.

### Public keys

| keyId | Ed25519 public key (raw 32 bytes, base64url) | Role |
|---|---|---|
| `nulo-ci-1` | `Al201vPu8pwqVmqmVBOxQqozL55HI0oViOA1QVeU6k4` | signs every publish, in the `token-list` GitHub environment after an owner approval |
| `nulo-recovery-1` | `zxIA-cxJ7IPlSvaDWEW5V8UgFfzne2RsHoCN8kg1tl0` | offline; signs only after a rotation |

The wallet reads its keys from [`packages/token-list/src/keys.ts`](../../packages/token-list/src/keys.ts),
and a test keeps this table equal to it. The keys in that file at a released tag are the keys that
release accepts. A key removed from the file has been rotated out: refuse lists it signed.

## Payload

The payload is a UTF-8 JSON object:

```json
{
	"format": "nulo-token-list/1",
	"sequence": 1760000000,
	"issuedAt": "2025-10-09T08:53:20.000Z",
	"tokens": [
		{
			"chainId": 2904119610,
			"address": "0x0f8d…9ecf",
			"classId": "0x24c3…1505",
			"symbol": "USDC",
			"decimals": 6,
			"name": "Test USDC",
			"priceId": "usd-coin",
			"bridgeIcon": "data:image/svg+xml;base64,PHN2Zy…",
			"icon": "data:image/svg+xml;base64,PHN2Zy…"
		}
	],
	"flagged": [
		{
			"chainId": 2904119610,
			"address": "0x2a6c…41d7"
		}
	],
	"priceFeeds": {
		"usd-coin": { "min": 0.2, "max": 5, "ticker": "USDC" }
	},
	"classes": [
		{
			"classId": "0x1a7e…02c4",
			"release": "@aztec-foundation/aztec-standards@6.2.0",
			"sha256": "5f3c…9e21",
			"bytes": 5098645,
			"oracleMajor": 33,
			"metadataSlots": { "symbol": 3, "decimals": 5 }
		}
	]
}
```

| Field | Rule |
|---|---|
| `sequence` | Integer, 1 to 2^53 − 1: the signing time in seconds. Accept a list only if its `sequence` is above the last one you accepted. Nulo also refuses one below the floor its release compiles ([`floor.json`](../../packages/token-list/src/floor.json)), the sequence of the last list that delisted or flagged a token. |
| `issuedAt` | ISO 8601 UTC instant of the signing. |
| `chainId` | Unsigned 32-bit integer: the Aztec wallet chain id, `(l1ChainId ^ rollupVersion) >>> 0`. |
| `address`, `classId` | `0x` + 64 lower-case hex digits, below the BN254 scalar field modulus `0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001`. Other spellings are refused, never normalized. |
| `symbol` | 1 to 32 characters. |
| `name` | 1 to 80 characters. |
| `decimals` | Integer, 0 to 18. |
| `priceId` | Optional CoinGecko id: 1 to 64 characters of `a-z`, `0-9` and `-`, starting with a letter or digit. Absent means unpriced. |
| `bridgeIcon` | Optional picture of the bridge that carries the token, under [Pictures](#pictures). It is the publisher's statement, like `name`, and proves no affiliation. |
| `icon` | Optional picture of the token, under [Pictures](#pictures). The Nulo publisher signs no entry without one. |
| `flagged` | Optional array of `{chainId, address}` pairs, under the rules above: tokens the publisher flags as scams. Absent means none. |
| `priceFeeds` | Optional object, at most 32 keys: CoinGecko id → `{min, max, ticker}`, under [Price feeds](#price-feeds). Absent means every entry is unpriced. |
| `classes` | Optional array of at most 8 entries, each naming the contract file of a token class no Nulo release bundles, under [Contract classes](#contract-classes). Absent means none. |

`symbol` and `name` contain no control, format (bidi overrides, zero-width joiners) or line and
paragraph separator characters. Each (`chainId`, `address`) pair appears once across `tokens` and
`flagged`: a flagged token is never listed.

### What a reader does with it

- Ignore keys it does not know, in the payload and in each entry.
- Skip an entry whose `classId` it cannot verify on chain. Nulo seeds only Token classes whose
  artifact it holds, and checks the class, symbol and decimals against the chain before it adds a row.
- Leave an entry unpriced when the list carries no feed for its `priceId` that you accept.
- Use at most the first 16 entries per `chainId`. The publisher never signs more than 16.
- Drop an `icon` or a `bridgeIcon` you cannot accept and keep the entry. Draw an accepted one only
  as an image (`<img src>`), never as markup, and a `bridgeIcon` only as a badge on its own entry's
  picture.
- Warn wherever a flagged token shows, whoever added it, and never treat a flagged pair as listed.

### Price feeds

Each key of `priceFeeds` is a CoinGecko id, under the `priceId` rule; `aztec` is not a key, since
Fee Juice's feed is fixed in the wallet, and neither is a member of `Object.prototype`
(`constructor`). Each record is:

| Field | Rule |
|---|---|
| `min`, `max` | The USD band a unit's quote must sit in: finite numbers, 0.0001 ≤ `min` < `max` ≤ 1,000,000, and `max` at most 1000 × `min`. |
| `ticker` | 1 to 12 ASCII letters and digits: the Ethereum-side symbol the quote is for, shown beside the fiat figure. |

When `priceFeeds` is present, every entry's `priceId` has a record and every record is named by an
entry; the publisher never signs a list that breaks either.

A reader prices an entry only through the record its `priceId` names, and drops any quote outside
that record's band, whenever it was fetched. A record it cannot accept (a bad key, a field out of
range, a malformed ticker) leaves the entries naming it unpriced and the rest of the list, flags
included, in force. A `priceFeeds` that is not an object, or holds more than 32 keys, makes the
whole list unreadable, as an over-long `tokens` does. A reader that knows no `priceFeeds` ignores
the key and keeps its own table.

### Contract classes

Each `classes` entry names one file, the contract artifact of a token class, which Nulo serves at
`https://tokens.nulo.sh/v1/artifacts/<sha256>.json`; the list names no URL and no host. The envelope's
signature covers the entries like every other field: no entry carries a signature of its own.

| Field | Rule |
|---|---|
| `classId` | The class, under the `classId` rule above. Not a class any Nulo release bundles; each class appears once. |
| `release` | The npm release whose tarball ships the file, as `name@version` with an exact version. |
| `sha256` | SHA-256 of the file's exact bytes: 64 lower-case hex digits, no `0x`. The file is the upstream artifact byte for byte, so `npm pack <release>` reproduces it. |
| `bytes` | The file's size: an integer from 1 to 16,777,216 (16 MiB). |
| `oracleMajor` | The major version of the Aztec oracle interface the file is compiled for: an integer from 0 to 65,535. |
| `metadataSlots` | `{symbol, decimals}`: the public storage slots the class's `symbol` and `decimals` getters read, as integers. |

Every token whose class no release bundles names a class entry, and every class entry is named by a
token; the publisher never signs a list that breaks either. A published `classId` keeps its
`sha256`, `bytes` and `release` forever, and its file is never removed from the host.

A reader that acts on an entry downloads the file only when it runs the entry's `oracleMajor`, reads
at most `bytes` of it, and uses it only when its size and SHA-256 equal the entry's, it parses as a
contract artifact, the oracle major it carries equals the entry's and the class id computed from it
equals `classId`; once a file has passed for a class, it accepts no other file for that class. A class
entry a reader cannot accept (a field out of range, a bundled class, a class named twice) leaves the
tokens of that class out and the rest of the list in force. A `classes` that is not an array, or holds
more than 8 entries, makes the whole list unreadable. A reader that knows no
`classes` ignores the key and skips the tokens whose class it does not bundle, as before.

### Pictures

`icon` and `bridgeIcon` are each `data:image/svg+xml;base64,` followed by the SVG file in standard
base64 with padding and no whitespace, at most 3,072 characters in all for `icon` and 16,384 for
`bridgeIcon`. The file is a static drawing whose literal text is
what a parser reads:

- valid UTF-8, starting with `<svg`, with no `&`, `\`, `<!` or `<?` anywhere;
- every element unprefixed and one of `svg`, `g`, `defs`, `path`, `circle`, `ellipse`, `rect`, `line`,
  `polyline`, `polygon`, `clipPath`, `mask`, `linearGradient`, `radialGradient`, `stop`, `title`,
  `desc`;
- ignoring case, no `href`, `filter`, `image(`, `image-set(`, `src(` or `xml:base`, no attribute starting with `on`,
  and no `url(` other than `url(#`.

These checks do not make an SVG safe to embed as markup. A browser draws an SVG image with no script
and no outside load; that is what makes the picture safe to show.

A list is a suggestion of which contracts to show, not a statement that a token is safe or worth
anything. The class, symbol and decimals are checked against the chain. The name is a label: Nulo
shows it before the chain answers and where it names a known contract, and a token row takes the
chain's name. The chain is the source of truth for balances.

## Revisions

Each revision is additive: a reader that predates it ignores the new key and reads the rest as before.

- Price feeds, `priceFeeds` and an entry's `priceId` ([#1612](https://github.com/nulo-sh/nulo/pull/1612)).
- Pictures, an entry's `icon` ([#1778](https://github.com/nulo-sh/nulo/pull/1778)).
- Bridge pictures, an entry's `bridgeIcon`.
- Contract classes, `classes`: the file of each token class no release bundles.

## Verify by hand

```sh
curl -s https://tokens.nulo.sh/v1/list.json > list.json
bun -e '
const env = JSON.parse(await Bun.file("list.json").text())
const b64 = (s) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0))
const payload = b64(env.payload)
const message = new Uint8Array([...new TextEncoder().encode("nulo-token-list/1\n"), ...payload])
const key = await crypto.subtle.importKey("raw", b64(process.argv[1]), "Ed25519", false, ["verify"])
console.log(await crypto.subtle.verify("Ed25519", key, b64(env.signature), message))
console.log(new TextDecoder().decode(payload))
' '<the nulo-ci-1 public key>'
```

`true` and the payload mean the list is the one Nulo signed. Compare its `sequence` with the last
one you saw.
