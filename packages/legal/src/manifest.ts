export type LegalDocument = "terms" | "privacy"

export interface LegalVersion {
	/** `major.minor` or `major.minor.patch`. A material version always bumps minor or major. */
	readonly version: string
	/** The effective date exactly as the document prints it, or `null` while it is still a placeholder. */
	readonly effective: string | null
	/** Material versions require re-acceptance; the rest take effect on publication. */
	readonly material: boolean
	/** What a user who accepted the previous version needs to know. Hand-written, never derived. */
	readonly changes: readonly string[]
}

/** Oldest first. The last entry of each list is what `legal/<doc>.md` currently says. */
export const LEGAL_MANIFEST: Readonly<Record<LegalDocument, readonly LegalVersion[]>> = {
	terms: [
		{ version: "1.0", effective: null, material: true, changes: ["First published version."] },
		{
			version: "1.1",
			effective: "26 October 2026",
			material: true,
			changes: ["You accepted a draft of these Terms. This version is the one in effect."],
		},
		{
			version: "1.2",
			effective: "27 October 2026",
			material: true,
			changes: [
				"Passkey profiles now have a recovery phrase.",
				"A full backup of a passkey profile is always protected with a file password.",
			],
		},
		{
			version: "1.2.1",
			effective: "5 November 2026",
			material: false,
			changes: ["The summary box names the default network as Nulo shows it, Alpha."],
		},
		{
			version: "1.2.2",
			effective: "19 November 2026",
			material: false,
			changes: [
				"When a network has more than one endpoint, Nulo uses the primary first and the others, in order, while it fails. Each endpoint you add can receive its requests (§ 7.1).",
			],
		},
		{
			version: "1.2.3",
			effective: "19 November 2026",
			material: false,
			changes: [
				"The second default endpoint of Alpha and Testnet is Nulo's relay, operated by the Developer, which passes requests to a third-party provider (§ 7.1).",
			],
		},
		{
			version: "1.2.4",
			effective: "19 November 2026",
			material: false,
			changes: [
				"Transactions sent through Nulo's relay go through it to its provider (§ 2), and edge hosting for Nulo's relay is among the supporting services (§ 7.5).",
			],
		},
	],
	privacy: [
		{ version: "1.0", effective: "23 September 2026", material: true, changes: ["First published version."] },
		{
			version: "1.1",
			effective: "6 October 2026",
			material: true,
			changes: [
				'Names the site the "Get Fee Juice" and "Get private gas" links open, which I operate, and what a click reveals (§ 5.10).',
			],
		},
		{
			version: "1.1.1",
			effective: "6 October 2026",
			material: false,
			changes: ["Updated the address for reporting security vulnerabilities."],
		},
		{
			version: "1.2",
			effective: "13 October 2026",
			material: true,
			changes: [
				"The wallet now downloads its list of default tokens from tokens.nulo.sh, a host I operate. The request carries no wallet data. Cloudflare, which hosts it, receives your IP address and browser headers (§ 5.11).",
			],
		},
		{
			version: "1.2.1",
			effective: "15 October 2026",
			material: false,
			changes: ["The explorer is disabled in Settings → Privacy, not Settings → Advanced (§ 5.3)."],
		},
		{
			version: "1.2.2",
			effective: "25 October 2026",
			material: false,
			changes: [
				"The token-list and price requests bypass the browser's HTTP cache, and the price request carries no cookies and no referrer (§§ 5.2, 5.11).",
			],
		},
		{
			version: "1.2.3",
			effective: "25 October 2026",
			material: false,
			changes: [
				"Contacts, history, balances, accounts, tokens, networks and app permissions are now stored encrypted on your device, readable only after you unlock the profile.",
			],
		},
		{
			version: "1.2.4",
			effective: "25 October 2026",
			material: false,
			changes: ["Pinned tokens, fee-payer choices and the last-selected account are now stored encrypted too."],
		},
		{
			version: "1.2.5",
			effective: "25 October 2026",
			material: false,
			changes: ["Only the default Testnet endpoint uses the Developer's provider account (§ 5.1)."],
		},
		{
			version: "1.2.6",
			effective: "27 October 2026",
			material: false,
			changes: [
				"Passkey profiles have a recovery phrase, and a passkey-profile backup restores with its file password alone (§§ 3, 5.4, 9).",
			],
		},
		{
			version: "1.2.7",
			effective: "27 October 2026",
			material: false,
			changes: ["The website nulo.sh and its mailing list are now described in a separate Website Privacy Notice (§ 5.5)."],
		},
		{
			version: "1.2.8",
			effective: "5 November 2026",
			material: false,
			changes: [
				"Prices are requested for the price identifiers the signed token list names, and for AZTEC, which prices Fee Juice (§ 5.2).",
			],
		},
		{
			version: "1.2.9",
			effective: "5 November 2026",
			material: false,
			changes: [
				"The token list is downloaded about every six hours, retried within minutes then less often after a failure, and on request in Settings → Tokens (§§ 5.11, 6).",
			],
		},
		{
			version: "1.2.10",
			effective: "19 November 2026",
			material: false,
			changes: [
				"When a network has more than one endpoint, Nulo uses the primary first and the others, in order, while it fails. Each endpoint you add can receive its requests (§ 5.1).",
			],
		},
		{
			version: "1.2.11",
			effective: "19 November 2026",
			material: false,
			changes: ["With Let every site see that Nulo is installed on, any site learns that Nulo is installed and its version (§ 5.7)."],
		},
		{
			version: "1.3",
			effective: "19 November 2026",
			material: true,
			changes: [
				"Nulo's relay, which the Developer operates, is the second default endpoint of Alpha and Testnet.",
				"It receives a network's requests while the endpoints before it fail and recover, passes them to a provider without your IP address, and its application writes no log of them; Cloudflare's hosting records apply (§ 5.12).",
			],
		},
		{
			version: "1.3.1",
			effective: "19 November 2026",
			material: false,
			changes: [
				"After the primary endpoint fails, the others are used until it has answered two checks at least 30 seconds apart, up to 30 minutes apart after repeated failures (§ 5.1).",
			],
		},
		{
			version: "1.3.2",
			effective: "19 November 2026",
			material: false,
			changes: [
				'On Alpha, the "Get Fee Juice" and "Get private Fee Juice" links open Shield, a bridge application that human.tech, a third party, operates; on every other network they open the bridge application I operate (§ 5.10).',
				"A click still carries no wallet data: the site and its host receive your IP address and browser headers.",
			],
		},
		{
			version: "1.4",
			effective: "18 December 2026",
			material: true,
			changes: [
				"The token list can also name contract files: the code of token contracts the extension does not ship, signed with the same key (§ 5.11).",
				"Soon after a list naming a new one arrives, the extension downloads each such file it can run and does not already hold from tokens.nulo.sh, keeps it on your device for every profile, and uses it only if its size and fingerprint match the list.",
				"Reading the tokens the list names runs that code in the wallet's contract sandbox, without a prompt (§ 13).",
			],
		},
	],
}

export interface RiskPoint {
	readonly lead: string
	readonly body: string
}

export const RISK_POINTS: readonly RiskPoint[] = [
	{ lead: "You hold the keys.", body: "Nobody else has them: not the developer, not a server, not anyone." },
	{
		lead: "Lose what protects your wallet and your money is gone.",
		body: "Permanently. There is no reset and no support ticket. Your recovery phrase or a full backup is the only way back.",
	},
	{ lead: "Sent is sent.", body: "A transaction cannot be cancelled, reversed or refunded by anyone." },
	{ lead: "Nulo has not been audited, and Aztec is young.", body: "Use what you can afford to lose entirely." },
]

/** The control labels Terms § 3 names verbatim; a test pins them against the document. */
export const CONSENT_LABEL = "I agree to the Terms of Use"
export const CONTINUE_LABEL = "Continue"

export const LEGAL_SITE_ORIGIN = "https://nulo.sh"
