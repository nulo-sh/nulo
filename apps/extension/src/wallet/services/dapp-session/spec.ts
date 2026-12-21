// Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0.
import { isObjectLike } from "@nulo/wallet-core/guards"
import { z } from "zod"
import {
	AccessLevel,
	type CapabilityDecision,
	type DappPermissions,
	type GrantedCapabilityRecord,
	type RejectedCapabilityRecord,
} from "@nulo/wallet-bridge"

export const DAPP_SESSION_SERVICE_NAME = "dapp-session"

/** How long an app's session row lives from its write. */
export const DAPP_SESSION_DAYS = 7

/** EntityStorage root for dApp session rows. Frozen: renaming detaches every connected session. */
export const DAPP_SESSION_STORAGE_ROOT = "nulo:core:dappSessions"

/** Sealed root, one row per profile at the profile's id: the registrations dApps have made on each
 *  chain (`registration-allowance.ts`). */
export const DAPP_REGISTRATIONS_STORAGE_ROOT = "nulo:core:dappRegistrations"

/** A profile's registration counts as their sealed root reads them: any JSON. The allowance's own
 *  decoder is its read, so a chain's entry that does not parse drops only itself. */
export const RegistrationCountsRowSchema = z.unknown()

/** The registrations an app may make on a profile's chain unless the person raised its limit. */
export const APP_REGISTRATIONS_PER_CHAIN = 32

/**
 * The most registrations all apps together may make on a profile's chain: each may add a tagging
 * secret the chain's PXE derives on every sync. A policy figure, twice the senders a backup carries
 * per network, not a measured threshold.
 */
export const DAPP_REGISTRATIONS_PER_CHAIN = 128

/** The limits a person may give one app on a chain: the standard, raised a standard at a time up to
 *  the chain's total. A limit only bounds; it reserves none of the total. */
export const REGISTRATION_LIMITS: readonly number[] = Array.from(
	{ length: DAPP_REGISTRATIONS_PER_CHAIN / APP_REGISTRATIONS_PER_CHAIN },
	(_, i) => (i + 1) * APP_REGISTRATIONS_PER_CHAIN,
)

/** An app's registrations on its session's chain: what it used of its limit, and what all apps
 *  used of the chain's total. `used` can pass `limit` once the person lowered it. */
export type RegistrationUse = { used: number; limit: number; networkUsed: number; networkTotal: number }

/** Sealed root, one row per profile at the profile's id: whether every site may see Nulo with no
 *  connect window, and the sites the emoji check refused since (`discovery-policy.ts`). */
export const DISCOVERY_POLICY_STORAGE_ROOT = "nulo:core:discoveryPolicy"

/** A profile's discovery policy as its sealed root reads it: any JSON. The policy's own decoder is
 *  its read, so a row that does not parse reads as off. */
export const DiscoveryPolicyRowSchema = z.unknown()

/**
 * Capability + scope types + AccessLevel + DappPermissions live in
 * `@nulo/wallet-bridge` (they belong to the wallet-sdk dispatcher layer,
 * not session storage). Re-exported here for backward compatibility with
 * existing consumers of `dapp-session/spec.ts`.
 */
export { AccessLevel } from "@nulo/wallet-bridge"
export type { CapabilityDecision } from "@nulo/wallet-bridge"
export type {
	AccountsCapability,
	Capability,
	ContractClassesCapability,
	ContractsCapability,
	DappPermissions,
	DataCapability,
	GrantedCapabilityRecord,
	RejectedCapabilityRecord,
	Scope,
	ScopePattern,
	SimulationCapability,
	TransactionCapability,
} from "@nulo/wallet-bridge"

export type DappMetadata = {
	name?: string
	description?: string
	logo?: string
	url?: string
}

export type DappSession = {
	id: string
	profileId: string
	/** Aztec chain id (composite `l1ChainId XOR rollupVersion`) as a
	 *  string, scoping the session. Sessions are per
	 *  `(origin, chainId, profileId)` — `chainId` is required so a session
	 *  remembered on testnet does not silently auto-approve on mainnet. */
	chainId: string
	dappMetadata: DappMetadata
	permissions: DappPermissions[]
	accounts: string[]
	confirmationLevel: AccessLevel
	expiry: number
	verificationHash?: string
	trustedVerification?: boolean
	accountAliases?: Record<string, string>
	capabilityGrants?: GrantedCapabilityRecord[]
	capabilityRejections?: RejectedCapabilityRecord[]
	/** The per-app authorizations consent. It lives on the row, never inside a capability: a stored
	 *  capability is built from the popup's echo of the dApp's own object. */
	authorizationsWithoutAsking?: { broad: boolean }
	/** HMAC-SHA256 (base64) over the canonical row minus this field.
	 *  Written on persist, verified on read; a row that fails (or lacks it) is
	 *  dropped so a storage-tampered row can't mint grants. */
	mac?: string
}

/** Storage codec row schema. Exact on the access-gating fields (permissions,
 *  accounts, confirmationLevel, chain/profile scoping — a drifted session row
 *  is HIDDEN, so the dApp must re-request: fail-closed); tolerant on the deep
 *  wallet-bridge capability records (display + re-grant bookkeeping). */
export const DappSessionSchema: z.ZodType<DappSession> = z.object({
	id: z.string(),
	profileId: z.string(),
	chainId: z.string(),
	dappMetadata: z.object({
		name: z.string().optional(),
		description: z.string().optional(),
		logo: z.string().optional(),
		url: z.string().optional(),
	}),
	permissions: z.array(z.object({ methods: z.array(z.string()).optional(), events: z.array(z.string()).optional() })),
	accounts: z.array(z.string()),
	confirmationLevel: z.enum(AccessLevel),
	expiry: z.number(),
	verificationHash: z.string().optional(),
	/** Read by nothing; kept because the row MAC covers every parsed key, so dropping it would
	 *  delete each row that carries it. */
	trustedVerification: z.boolean().optional(),
	accountAliases: z.record(z.string(), z.string()).optional(),
	capabilityGrants: z.array(z.custom<GrantedCapabilityRecord>(isObjectLike).describe("any non-null object, kept as stored")).optional(),
	capabilityRejections: z
		.array(z.custom<RejectedCapabilityRecord>(isObjectLike).describe("any non-null object, kept as stored"))
		.optional(),
	authorizationsWithoutAsking: z.object({ broad: z.boolean() }).strict().optional(),
	// The per-row integrity tag. Written by `DappSessionMacStorage`, which
	// wraps this store — the schema MUST carry it so the boundary codec doesn't
	// strip the `mac` before the MAC layer can verify it (zod object-parse drops
	// unknown keys). Mirrors the `mac?: string` field on the DappSession type.
	mac: z.string().optional(),
})

/** The app the emoji check refuses, taken from the wallet's own MAC-verified row, never the dApp. */
export type VerificationRefusalTarget = {
	origin: string
	chainId: string
	profileId: string
}

/** `unavailable`: the live channels ended, but a row of the app could not be deleted, so its saved
 *  permissions may remain. */
export type VerificationRefusal = "revoked" | "absent" | "unavailable"

export type Methods = {
	getDappSessions(): DappSession[]
	getDappSession(sessionId: string): DappSession
	addDappSession(
		dappMetadata: DappMetadata,
		permissions: DappPermissions[],
		accounts: string[],
		confirmationLevel: AccessLevel,
		chainId: string,
		expectedProfileId: string,
	): DappSession
	updateDappSession(sessionId: string, permissions: DappPermissions[], accounts: string[], confirmationLevel: AccessLevel): DappSession
	deleteDappSession(sessionId: string): DappSession
	refuseVerification(target: VerificationRefusalTarget): VerificationRefusal
	confirmVerification(verificationHash: string): void
	setVerificationHash(sessionId: string, verificationHash: string): DappSession
	/** On is refused unless `fingerprint` is the row's `consentFingerprint`, as the page showed it. */
	setAuthorizationsWithoutAsking(sessionId: string, on: boolean, fingerprint: string): DappSession
	setAccountAliases(sessionId: string, aliases: Record<string, string>): DappSession
	setCapabilityGrants(sessionId: string, grants: GrantedCapabilityRecord[]): DappSession
	getCapabilityGrants(sessionId: string): GrantedCapabilityRecord[]
	setCapabilityRejections(sessionId: string, rejections: RejectedCapabilityRecord[]): DappSession
	getCapabilityRejections(sessionId: string): RejectedCapabilityRecord[]
	applyCapabilityDecision(sessionId: string, decision: CapabilityDecision): DappSession
	/** The active profile and its "every site may see Nulo" switch. */
	getEverySite(): { profileId: string; on: boolean }
	/** Refused unless `profileId` is the active profile. */
	setEverySite(profileId: string, on: boolean): void
	/** The session's app's registrations on the session's chain, for the profile the person is in. */
	getRegistrationUse(sessionId: string): RegistrationUse
	/** Sets the session's app's limit on the session's chain to one of `REGISTRATION_LIMITS`. */
	setRegistrationShare(sessionId: string, limit: number): RegistrationUse
}

export type Events = {
	onDappSessionAdded: DappSession
	onDappSessionUpdated: DappSession
	onDappSessionDeleted: DappSession
	onVerificationRefused: { origin: string; chainId: string; profileId: string }
	onVerificationConfirmed: { verificationHash: string }
	onEverySiteChanged: { profileId: string; on: boolean }
}
