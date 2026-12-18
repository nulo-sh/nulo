# Privacy Policy

**Version 1.4 — effective 18 December 2026**

This policy explains what happens to information when you use Nulo. The published source shows the
extension's implemented data handling. Hosting, correspondence, authenticator and store processing
also depend on the configurations and provider practices identified below.

> **The short version.** Nulo has no accounts, no wallet telemetry, no analytics, no tracking, no
> advertising and no third-party scripts. The extension sends no wallet telemetry to the Developer;
> the Developer may receive information you voluntarily submit and the provider-account information
> described in § 5. Wallet
> secrets are protected locally as described below; some wallet metadata is stored without
> application-level encryption, and wallet operation sends the information described in § 5. A few
> things must leave your device for the wallet to work at all — requests to an Aztec node, downloads
> of public proving parameters and of the token list, and an optional price lookup — and this policy
> says what each one is, what it reveals, and which can be turned off or replaced.
>
> *This box is a summary. The sections below are the policy.*

---

## 1. Who is responsible

Nulo is maintained by **Alejo Amiras**, a natural person resident in Argentina ("**the Developer**",
"**I**"). There is no company.

Where applicable data-protection law applies, I am responsible as controller for processing carried
out for the Nulo website, the passkey relying-party host, the token-list host, Nulo's node relay,
and correspondence described below.
Independent providers are responsible for processing they determine themselves; providers acting on
my instructions are processors.

In Argentina that processing is governed by **Law No. 25,326** (*Protección de los Datos
Personales*), and the supervisory authority is the **Agencia de Acceso a la Información Pública
(AAIP)**. Where the GDPR or UK GDPR applies to particular processing, the bases stated below apply to
it.

Contact: **hello@nulo.sh**

## 2. No wallet telemetry; limited website and correspondence processing

I do not operate a backend that stores wallet data. Two services of mine are contacted by the wallet
by itself: `tokens.nulo.sh`, which serves the same signed list, and the contract files it names, to
every wallet of a version and receives no wallet data (§ 5.11), and Nulo's relay, which passes a
network's node requests to a provider while the
endpoints before it fail and recover; its application writes no log of them, and the hosting
records of § 5.5 apply (§ 5.12).
Nulo requires no Developer-hosted account or sign-up. It
creates local identifiers for wallet operation, including profile identifiers, but does not use them
for wallet telemetry.

Specifically, the extension contains **no** analytics SDK, **no** crash or error reporting service,
**no** telemetry, **no** advertising or marketing tags, **no** cookies set by me, **no**
fingerprinting, and **no** third-party scripts. Its content security policy forbids loading remote
scripts.

I do not sell personal information or share it for cross-context behavioural advertising. I and the
providers identified below process the limited website, correspondence and service data described in
this policy. The website `nulo.sh` and its mailing list are described in the separate
[Website Privacy Notice](website-privacy.md).

## 3. What Nulo stores on your device

Nulo stores wallet state in browser-managed storage. Local storage and network disclosure are
separate concerns: some locally stored information is also included in the requests or responses
described in § 5.

| What | Where | Protection |
|---|---|---|
| Recovery phrase and the keys it produces | Extension local storage | Encrypted under a key made from your password or your passkey |
| Passkey profile | The credential identifier and a random value the passkey needs, in extension local storage | Opens nothing on its own; used with your passkey to unlock the profile |
| Separately imported signing keys | Extension local storage | Encrypted using profile-specific key material |
| Contacts, account names and addresses | Extension local storage | Encrypted with a key derived from the profile's master secret, readable only after unlock |
| Profile names and settings | Extension local storage | Stored without application-level encryption |
| Tracked tokens and cached balances | Extension local storage | Encrypted as above |
| Cached prices | Extension local storage | Public data, stored without application-level encryption |
| The token list (default tokens and their price identifiers) | Extension local storage, shared by every profile; not included in backups | Public data, checked against its signature; stored without application-level encryption |
| Contract files the token list names, and a record of which file each contract version had | Browser Origin Private File System (the files) and extension local storage (the record), shared by every profile; the device's copy is in no backup, a copy a profile registered travels in its backup with the private execution database | Public data, checked against the list's signature; stored without application-level encryption |
| Transaction history, activity records, networks, granted app permissions | Extension local storage | Encrypted as above |
| Private execution database (notes, proving state) | Browser Origin Private File System, using SQLite | Encrypted with a profile-specific database key |
| Public proving-parameter cache | Browser cache / IndexedDB | Public parameters; not wallet-secret storage |
| Terms acceptance record (version accepted, time, which screen) and the Privacy Policy version shown | Extension local storage; never transmitted, not included in backups | Stored without application-level encryption |
| Session state | Extension session storage and process memory | Strict mode requires fresh authentication after worker loss; disabling it permits a locally stored credential capable of restoring the profile's session |
| Diagnostic logs | In memory; written to session storage only if you turn on Developer Mode | See § 8 |

A profile's data is converted to this form the first time it is unlocked after the update.
Exceptions: profile names; a profile not yet unlocked since the update; older transaction entries
the wallet cannot attribute to one profile; and records kept while a deletion, a network reset or an
account-integrity block is in progress.

**Deleting it.** Uninstalling or clearing the extension's storage removes its local browser-managed
data through the browser's deletion mechanisms. It does not delete exports, device backups,
authenticator credentials, blockchain records or copies held by others, and it is not a guarantee of
forensic erasure.

## 4. Your secrets

Normal wallet operation does not send your recovery phrase, master secret or password to the
Developer, to RPC providers or to connected applications. Secrets are processed within the extension
and your chosen authenticator as needed. User-requested exports and clipboard operations,
authenticator synchronisation, and local-prover processing are described separately in §§ 5.8 and 9.
Diagnostic redaction has the limitations described in § 8.

**Do not send wallet secrets to support contacts, websites or forms.** Enter them only into the
verified extension's own unlock, import or export flow. I will never ask you for them by email, chat
or form.

## 5. What leaves your device, and to whom

The extension's network functions and the destinations it can open on your request are described
below.

### 5.1 The Aztec node you are connected to

**What it is:** to read chain data and submit transactions, Nulo sends requests to the configured
Aztec node. Remote endpoints use HTTPS; loopback endpoints may use HTTP. Nulo ships with default
endpoints so the wallet works on first run: on Alpha and Testnet, one operated by a third-party
provider first and Nulo's relay second (§ 5.12); on the Local Network, your own machine.

**What the node receives:** protocol-defined transaction data, including proofs, public effects and
encrypted data, plus ordinary request metadata — your IP address, user agent, timing, and the shape
of your requests, which for some requests reveals the contracts and public addresses you are reading.

**What Nulo does not send:** your recovery phrase, password or master secret are never included in
an RPC request. Private-note plaintext is processed locally unless an application or operation
intentionally discloses it. Protocol privacy does not eliminate inference, and does not protect
information that a transaction makes public.

**Your control:** Settings → Networks lets you replace any endpoint with one you trust or run
yourself. When a network has more than one endpoint, Nulo uses the primary first and, while it fails, the others in the order Settings → Networks lists them, and afterwards until the first endpoint has answered two checks at least 30 seconds apart (up to 30 minutes apart after repeated failures), as § 5.12 already says for the relay. Each endpoint you add can receive the requests described above. **Pending transactions may continue to be checked through the endpoint used to submit
them, including after you change or remove that endpoint.** Changing an endpoint does not withdraw
information already disclosed.

**What the Developer can see:** nothing through the default endpoints a third-party provider
operates, which use no provider account of the Developer's. What the Developer can see of requests
that reach Nulo's relay is described in § 5.12.

### 5.2 Price data (CoinGecko)

**What it is:** with fiat values enabled, Nulo requests prices for the price identifiers the
signed token list names (§ 5.11), and for AZTEC, which prices Fee Juice.

**What it reveals:** the list is not selected from your holdings, and requests do not include your
balances, account addresses or transaction contents. The request carries no cookies and no
referrer, and bypasses the browser's HTTP cache. CoinGecko still receives ordinary request
metadata and may infer application use from timing or other information.

**When:** refreshes are scheduled approximately every three minutes during unlocked use, and may
also occur on unlock, on re-enabling fiat values, or when refreshing stale interface data.
Transaction execution reads cached prices and never triggers a fetch.

**Your control:** turning off fiat values in Settings disables the feed and clears the cached prices.

### 5.3 Block explorer links

**What it is:** transaction rows can link out to a public block explorer.

**What it reveals:** nothing until you click. When you click, the explorer sees your IP address and
the transaction hash you opened, like any website you visit.

**Your control:** the explorer can be disabled in Settings → Privacy, which removes the links.

### 5.4 `passkey.nulo.sh` — the passkey relying-party domain

If you protect a profile with a passkey, the WebAuthn ceremony is bound to the domain
`passkey.nulo.sh`, which I operate. The application response served by my Worker is a static page
without scripts and with restrictive response policies; it exists as a cryptographic anchor and
contains no application code. **Cloudflare may independently serve infrastructure or security
responses on that hostname, including challenge pages containing its own scripts.**

**The extension does not fetch that page.** Nulo's passkey ceremony code invokes the browser's
WebAuthn API with `passkey.nulo.sh` as the relying-party identifier; it does not make an HTTP request
to that domain or send the passkey secret or PRF output to its web server. Browser and authenticator
services may perform their own communications under their providers' policies.

Your browser and selected authenticator process the credential identifier, a random identifier Nulo
generates for the passkey, the profile's random value the passkey is used with, and the credential
label, "Nulo wallet · " followed by the profile's name. Depending on your provider,
passkey credentials and related metadata may be synchronised under that provider's own policies.

If you or a browser visit the domain directly, the hosting provider processes that request like any
website request. I do not run analytics on that host.

**Legal basis (GDPR):** legitimate interests — keeping the domain available and secure — under
Article 6(1)(f).

### 5.5 `passkey.nulo.sh` and `tokens.nulo.sh` hosting, contacting me, and the uninstall page

The website `nulo.sh`, including its mailing list, is described in the
[Website Privacy Notice](website-privacy.md). The extension opens it only on uninstall (below) and
when you follow a link to it.

Hosting for `passkey.nulo.sh`, `tokens.nulo.sh`, and Nulo's relay at `rpc.nulo.sh` and
`testnet.rpc.nulo.sh`, the hosts the wallet's functions involve, is
provided by Cloudflare, Inc. ([privacy policy](https://www.cloudflare.com/privacypolicy/)), which
also hosts `nulo.sh`. Requests to them expose IP addresses,
requested URLs and ordinary browser headers to the hosting provider. Information available to the
Developer through hosting tools is aggregate traffic statistics (requests, bandwidth, unique visitors
and countries) and, for up to the past 30 days, a sample of individual requests showing the time, IP
address, country, network, user agent, method, protocol, hostname, requested path, and how the
request was cached or filtered. Request logging on the `passkey.nulo.sh`, `tokens.nulo.sh` and relay
applications is turned off, and the hosting provider's browser analytics are not enabled. This processing supports delivery and
security of the
hosts, relying on legitimate interests where applicable. The retention information below and the
international-processing information in § 12 cover these hosting records.

The Feedback, Report Issue and Report Scam items in the wallet open your own email client addressed
to `hello@nulo.sh`; nothing is submitted to a form service, and no third-party form provider
receives anything.

If you email me, I receive what you send — your message, your email address, and any attachments —
through the email provider Google LLC (Google Workspace;
[privacy notice](https://cloud.google.com/terms/cloud-privacy-notice)). I use correspondence
to respond, investigate reported problems and maintain security, relying on legitimate interests
where that basis is available and appropriate. Writing to me is entirely optional. **Do not attach
wallet secrets, recovery phrases or unencrypted backups.**

**Retention.** Hosting and security records are kept only for as long as the hosting provider makes
them available in its dashboard (currently up to 30 days); I do not export or copy them.
Correspondence and attachments are retained until the matter is resolved and then for no more than
two years. Provider retention is set by each provider's data processing terms:
[Cloudflare's](https://www.cloudflare.com/cloudflare-customer-dpa/) and
[Google's](https://cloud.google.com/terms/data-processing-addendum). I may retain relevant records
longer where necessary to
comply with law or to establish, exercise or defend legal claims.

**Uninstall page.** If you remove the extension, your browser opens the site root, `nulo.sh`. There is
no uninstall survey. The URL the extension configures contains no wallet address and no
per-installation identifier. Opening it still exposes ordinary website request metadata, including IP
address, browser headers and any cookies applicable to that site, as the Website Privacy Notice
describes.

### 5.6 The extension stores

Google and Mozilla distribute Nulo and see installs, updates and whatever their platforms record,
under their own privacy policies. Store dashboards provide aggregate distribution statistics. I may
also see information you submit through reviews or support channels, including the account
information those platforms display.

### 5.7 Applications you connect to

When you connect Nulo to an application, that application learns what you approve: typically your
account address, and the details of what you ask it to do. Settings → Connected Apps shows what you
have granted and lets you revoke it. Disconnecting removes an application's wallet connection
permissions; it does not necessarily invalidate authorisations already issued or recorded on-chain.
If you turn on Let every site see that Nulo is installed in Settings → Connected Apps, any site you
open, and the scripts it runs, learns that Nulo is installed and its version without asking;
connecting and sharing an account still ask you.

A bundled content script relays wallet-discovery and connection messages between participating web
pages and the extension. **It does not scrape page text and does not run browsing analytics.** The
wallet processes the requesting origin, connection messages and approved application metadata in
order to establish and secure connections. The implementation is Nulo's own wrapper plus its bundled
wallet-SDK dependency.

### 5.8 Optional local proving application

When the optional native prover is available, the extension sends proving inputs — which can include
sensitive private transaction data — to a process on `127.0.0.1`. Production proving requests use
HTTPS; a limited HTTP health check may also occur, carrying no proving inputs.

The extension's connection is local. **The native application's own processing, storage and network
activity are governed by its implementation and its own privacy information**, available at
[its licence](https://github.com/alejoamiras/presto/blob/main/LICENSE) (AGPL-3.0-only) and
[its privacy notice](https://github.com/alejoamiras/presto/blob/main/PRIVACY.md).

### 5.9 Public proving parameters

Browser-based proving may download public cryptographic reference data from
`crs.aztec-cdn.foundation`, with `crs.aztec-labs.com` as a fallback, when the required data is not
already cached. Those hosts receive ordinary request metadata, including your IP address, timing and
the files or byte ranges requested.

These requests **download** public parameters; they do not upload transaction witnesses. Replacing
the RPC endpoint or disabling fiat prices does not disable them.

### 5.10 The "Get Fee Juice" and "Get private Fee Juice" links

**What it is:** the wallet links to a bridge application when an account cannot pay a transaction's
fee, on the review screen when paying the fee would publish your address as the fee payer, and in
Home's Get started list. On Alpha the links open `https://shield.human.tech/fee-juice`, Shield, a
bridge application that human.tech, a third party, operates. On every other network they open
`https://testnet.app.unleashed.systems`, a bridge application I operate as a separate project.

**What it reveals:** nothing until you click. The link carries no account address or other wallet
data and opens without a referrer, so a click is an ordinary website visit: the site and its host
receive your IP address and browser headers. Cloudflare, Inc. hosts the application I operate.

**After it opens:** the application runs on its own. The requests it makes, for example to an Aztec
node, are not Nulo's, and this policy does not describe them.

**Your control:** the site is contacted only if you follow the link.

### 5.11 `tokens.nulo.sh` — the token list

**What it is:** the tokens a wallet shows by default, and the price each one uses, come from one list
I publish at `https://tokens.nulo.sh/v1/list.json`, signed with a key I hold. The extension downloads
it once you have accepted the Terms, then about every six hours. After a failed attempt it tries again
within minutes, then less often, at most a day apart. Once you have accepted the Terms, you can also
ask for it in Settings → Tokens. It keeps a list only if the signature checks out against a key built
into the extension and the list is newer than the one it holds; otherwise it keeps what it had.

The list can also name contract files: the code of token contracts the extension does not ship,
signed with the same key. Soon after a list naming a new one arrives, the extension downloads each
such file it can run and does not already hold from `tokens.nulo.sh`, keeps it on your device for
every profile, and uses it only if its size and fingerprint match the list. Reading the tokens the
list names runs that code in the wallet's contract sandbox, without a prompt (§ 13).

**What it reveals:** every wallet of the same version requests the same files: the list, and each
contract file it names that this version can run. The request carries no account address,
balance, network, token or other wallet data, no cookies and no referrer. The request bypasses the
browser's HTTP cache, so it carries no cached copy's validator. Cloudflare, Inc., which hosts
the file, receives your IP address, the time and ordinary browser headers such as the user agent, and
can infer from them that you use Nulo. Depending on the browser, the request may also carry an
`Origin` header naming the extension; in Firefox that name is unique to your installation, and the
requests of §§ 5.1 and 5.2 may carry it too.

**What the Developer can see:** what § 5.5 describes for its hosts: aggregate statistics and, for up to
the past 30 days, a sample of individual requests, which can include requests for these files.

**Your control:** no request is made until you accept the Terms. While the extension is installed and
the Terms accepted, the regular download cannot be turned off; the default tokens depend on it, and a
token you remove stays removed.

**Legal basis (GDPR):** legitimate interests — delivering a verified list of default tokens and the
contract code they need, and keeping its host available and secure — under Article 6(1)(f).

### 5.12 `rpc.nulo.sh` and `testnet.rpc.nulo.sh` — Nulo's relay

**What it is:** on Alpha and Testnet, the second default endpoint is a relay I operate:
`https://rpc.nulo.sh` for Alpha and `https://testnet.rpc.nulo.sh` for Testnet. It passes each request
it accepts to a node of the provider dRPC, under my account there, and returns the provider's answer.
Nulo sends it a network's requests only while the endpoints listed before it fail, as § 5.1
describes, and afterwards until the first of them has answered two checks at least 30 seconds apart
(up to 30 minutes apart after repeated failures); or all of them once you move it first; and the
checks of a transaction submitted through it. A new profile, and a profile restored from a
backup, starts with it; a profile made before it is given it once, on a network whose first endpoint
is still the one Nulo set. Once you remove it from a profile, Nulo does not add it back to that
profile.

**What it receives:** the requests § 5.1 describes, with your IP address, the time and ordinary
browser headers such as the user agent and, depending on the browser, an `Origin` header naming the
extension. It refuses a request whose `Origin` is not a browser extension's.

**What it passes on:** the content of the request, with no cookie, `Origin`, user agent or IP address
of yours. The provider sees a Cloudflare address instead of yours, and a header Cloudflare adds that
names `nulo.sh`.

**What it keeps:** the relay application writes no log of the requests; its logging is turned off.
To limit abuse, it counts requests over ten seconds from each IPv4 address, or each IPv6 address's
/64 block, approximately and at each Cloudflare location, and refuses more than 100.
Cloudflare, Inc. hosts it, and the hosting records § 5.5 describes apply to it as to my other
hosts.

**What the Developer can see:** what § 5.5 describes for its hosts and, through the provider account,
aggregate usage statistics — request counts, compute units and cost by network, method, key and
request type, and average latency — over selectable periods, and an error log that groups failed
requests from the past 3 days by error, method and network.

**Your control:** Settings → Networks lets you remove the relay from a network or put your own
endpoints before it.

**Legal basis (GDPR):** legitimate interests — keeping the wallet working when a network's first
endpoint fails, and keeping the relay available and secure — under Article 6(1)(f).

## 6. Browser permissions, and what they do and do not cover

| Permission | Why |
|---|---|
| `storage`, `unlimitedStorage` | To keep your wallet data on your device; proving data is large |
| `alarms` | To schedule background refreshes: prices while unlocked, the token list about every six hours |
| `offscreen` (Chrome only) | To run the private execution environment in a hidden document; Firefox uses a fallback |
| `sidePanel` | The optional side-panel view |
| `downloads` | To save backups, account exports, contacts and diagnostic logs when **you** request an export |
| Access to `passkey.nulo.sh` | Required for the WebAuthn relying-party identifier (§ 5.4) |
| Access to `127.0.0.1` | The optional local prover (§ 5.8) |
| A script on web pages | Wallet discovery and connection messaging only (§ 5.7) |

Nulo does not request the dedicated history, bookmarks, identity, geolocation or clipboard-read
permissions. Broad page access supports wallet discovery and messaging. The extension can receive
connection-origin metadata, copy information to the clipboard at your request, and read files you
select for import.

## 7. Cookies

The extension sets no cookies. The website sets no cookies of its own; the hosting provider may set a
strictly necessary security cookie, subject to the deployed configuration.

## 8. Diagnostic logs

Nulo keeps a rolling in-memory log to help diagnose problems, capped in size.

- It is **not** sent anywhere — there is no remote logging endpoint in the extension.
- The logger redacts recognised sensitive fields and scrubs recognised endpoint URLs to their
  origin. **Redaction is incomplete:** logs may contain addresses, transaction identifiers,
  application details, or sensitive text carried in errors and dependency messages.
- Logs are written to session storage **only** if you turn on Developer Mode, and turning it off
  purges the stored copy. Session storage is cleared on a full browser shutdown and restart.
- You can export the log as a CSV file. **Review and redact an export before sharing it** — attaching
  it to a public bug report publishes it.

## 9. Backups and exports you create

Nulo supports both unencrypted and password-encrypted exports.

- For **password-profile** full backups, file encryption uses the profile password entered during
  export.
- For **passkey-profile** full backups, you choose a file-encryption password.
- **Unencrypted** password-profile and account exports may contain material sufficient to spend
  funds.
- A passkey-profile backup is always encrypted with the password you choose, and restores with that
  password alone.

Protect every export, and verify which format you saved. Nulo does not automatically send the
Developer copies of your exports, and the Developer cannot revoke an exported copy.

## 10. Your rights

Depending on the law applicable to you and the processing concerned, you may have rights to access,
correct, delete, restrict or obtain a copy of personal data, to object to processing, or to withdraw
consent where processing relies on consent.

Contact hello@nulo.sh to exercise applicable rights. I will respond within the applicable
legal period and explain any lawful limitation. I may request proportionate information needed to
locate records or verify a request, but will never ask for wallet secrets.

I cannot remotely access or delete information held only in your extension. Local deletion does not
remove blockchain records, exported files, or records held independently by other providers. You may
complain to the competent data-protection authority — in Argentina, the **Agencia de Acceso a la
Información Pública (AAIP)**; elsewhere, where applicable, the authority where you live or work.

## 11. Children

Nulo is not intended for anyone under 18, and I do not knowingly collect anything from children. See
the [Terms of Use](terms.md) § 3.

## 12. International processing

Providers used for website hosting and correspondence may process personal data outside your
country. For transfers for which I am responsible, the destinations and applicable safeguards are:

- **Cloudflare, Inc.** (hosting, Nulo's relay included; the United States and Cloudflare's global network): the EU Standard
  Contractual Clauses with the UK Addendum, and Cloudflare's participation in the EU–US Data Privacy
  Framework, under [Cloudflare's Data Processing Addendum](https://www.cloudflare.com/cloudflare-customer-dpa/).
- **Google LLC** (email; the United States): the Standard Contractual Clauses, or another recognised
  transfer solution, under
  [Google's Cloud Data Processing Addendum](https://cloud.google.com/terms/data-processing-addendum),
  which covers EU, UK and Swiss data.

Contact me for information about those safeguards.

Independent providers — including the node provider, the price API and the block explorer you reach
directly from your own browser — describe their own international processing in their privacy
notices. The provider behind Nulo's relay receives its requests without your IP address (§ 5.12).

## 13. Security

Wallet secrets are encrypted at rest with modern authenticated encryption, derived from your
password or passkey. The private execution database is encrypted with a profile-specific key. The
extension loads no remote code: no JavaScript or WebAssembly comes from the network. Contract code
does arrive, from applications you connect and from the token list (§ 5.11), whose files are used
only when they match its signature. The wallet's bundled contract sandbox runs that code, for a
listed token without a prompt. It cannot reach the extension's storage, web pages or any host but
your Aztec node, but it can read what any contract can read about your account in it and carry that
in the queries it makes to that node.

The Developer's passkey-host application response contains no scripts; hosting-provider responses and
their limitations are described in § 5.4. Keeping that domain and its eligible subdomains secure is
part of the passkey security model.

No software is perfectly secure. Nulo has not been audited by an independent security firm, and it
cannot protect you from a compromised device. See the [Terms of Use](terms.md) §§ 4.7 and 5.

To report a vulnerability, use GitHub's private vulnerability reporting at
https://github.com/nulo-sh/nulo/security rather than a public form.

## 14. Changes to this policy

Each version carries a version number and an effective date, and the current version is published at
`nulo.sh/privacy`. Before materially changing the personal-data processing described here, I will
provide the notice required by applicable law and obtain any required consent before the new
processing begins. Other changes take effect when published.

## 15. Contact

**Alejo Amiras** — hello@nulo.sh

---

## Appendix: extension store data disclosure

For the data-handling declarations required by the Chrome Web Store and Firefox Add-ons. **This table
summarises handling; it is not a substitute for completing each store's own categories from the
actual build.**

| Data | Handling |
|---|---|
| Wallet credentials and signing material | Processed locally; export and optional local-prover handling are described above |
| Account addresses, balances and transactions | Processed locally; the relevant requests and transaction data are transmitted to configured nodes and to approved applications |
| Application connection metadata | Used for discovery, connection security and permission management |
| Proving inputs | Processed in-browser, or sent to the optional local proving application on `127.0.0.1` |
| Public proving parameters | Downloaded from the hosts named in § 5.9 |
| Token list and the contract files it names | Downloaded from `tokens.nulo.sh` (§ 5.11); the requests carry no wallet data |
| Website requests and voluntary reports | Processed by the identified hosting and correspondence providers and, where described, by the Developer |
| Analytics and advertising data | No wallet analytics or advertising collection is implemented |

Nulo's single purpose is to act as a self-custody wallet for the Aztec network. It handles data to
provide its wallet features and the supporting functions described in this policy. It does not sell
user data, use it for advertising or creditworthiness decisions, or transfer it for purposes
unrelated to those disclosed functions. Disclosures to providers and connected applications are
described in § 5.

## Version history

| Version | Effective | Change |
|---|---|---|
| 1.0 | 23 September 2026 | First published version. |
| 1.1 | 6 October 2026 | Names the site the "Get Fee Juice" and "Get private gas" links open (§ 5.10). |
| 1.1.1 | 6 October 2026 | Updated the address for reporting security vulnerabilities. |
| 1.2 | 13 October 2026 | The wallet downloads its list of default tokens from `tokens.nulo.sh` (§ 5.11). |
| 1.2.1 | 15 October 2026 | The explorer is disabled in Settings → Privacy, not Settings → Advanced (§ 5.3). |
| 1.2.2 | 25 October 2026 | The token-list and price requests bypass the browser's HTTP cache, and the price request carries no cookies and no referrer (§§ 5.2, 5.11). |
| 1.2.3 | 25 October 2026 | Contacts, history, balances, accounts, tokens, networks and app permissions are now stored encrypted on your device, readable only after you unlock the profile. |
| 1.2.4 | 25 October 2026 | Pinned tokens, fee-payer choices and the last-selected account are now stored encrypted too. |
| 1.2.5 | 25 October 2026 | Only the default Testnet endpoint uses the Developer's provider account (§ 5.1). |
| 1.2.6 | 27 October 2026 | Passkey profiles have a recovery phrase, and a passkey-profile backup restores with its file password alone (§§ 3, 5.4, 9). |
| 1.2.7 | 27 October 2026 | The website and its mailing list are described in a separate Website Privacy Notice; § 5.5 keeps the hosts the wallet's functions involve. |
| 1.2.8 | 5 November 2026 | Prices are requested for the price identifiers the signed token list names, and for AZTEC, which prices Fee Juice (§ 5.2). |
| 1.2.9 | 5 November 2026 | The token list is downloaded about every six hours, retried within minutes then less often after a failure, and on request in Settings → Tokens (§§ 5.11, 6). |
| 1.2.10 | 19 November 2026 | When a network has more than one endpoint, Nulo uses the primary first and the others, in order, while it fails; each endpoint you add can receive its requests (§ 5.1). |
| 1.2.11 | 19 November 2026 | With Let every site see that Nulo is installed on, any site learns that Nulo is installed and its version (§ 5.7). |
| 1.3 | 19 November 2026 | Nulo's relay, which the Developer operates, is the second default endpoint of Alpha and Testnet and receives the requests the endpoint before it fails to answer (§§ 1, 2, 5.1, 5.5, 5.12, 12). |
| 1.3.1 | 19 November 2026 | After the primary endpoint fails, the others are used until it has answered two checks at least 30 seconds apart, up to 30 minutes apart after repeated failures (§ 5.1). |
| 1.3.2 | 19 November 2026 | On Alpha, the "Get Fee Juice" and "Get private Fee Juice" links open Shield, which human.tech, a third party, operates; on every other network, the bridge application the Developer operates (§ 5.10). |
| 1.4 | 18 December 2026 | The token list can name contract files: the code of token contracts the extension does not ship. The extension downloads each from `tokens.nulo.sh`, keeps it for every profile, and runs it, without a prompt, to read the tokens the list names (§§ 2, 3, 5.11, 13). |
