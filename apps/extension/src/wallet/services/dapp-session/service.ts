// Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0.
import { sealOnRowKeysReady } from "@/wallet/services/seal-on-unlock"
import type { ServiceCollection, ServiceSpec } from "@/wallet/base"
import { Service, defineRpcMethods } from "@nulo/extension-messaging/background"
import { CapabilityNotGrantedError, SessionEndedError, ValidationError } from "@nulo/extension-messaging/errors"
import { coversAnyContract, projectStoredGrants, readConsent } from "@nulo/wallet-bridge"
import type { ILogger } from "@/wallet/logger"
import type { ProfileService } from "@/wallet/services/profile/service"
import { PROFILE_SERVICE_NAME } from "@/wallet/services/profile/spec"
import { commitFencedCreate } from "@/wallet/services/create-fence"
import { type ExecutionFence, profileDeletedError } from "@/wallet/services/profile/profile-deletion-state"
import { requireActiveProfile } from "@/wallet/services/profile/require-active-profile"
import { purgeRows } from "@/wallet/services/purge-rows"
import { nextRandomId } from "@/wallet/services/id-allocators"
import { sealedEntityStorage } from "@/wallet/storage/stores"
import { DappSessionMacStorage } from "./mac-storage"
import { DiscoveryPolicy } from "./discovery-policy"
import { type ListedRegistration, RegistrationAllowance } from "./registration-allowance"
import { Lock } from "@/wallet/utils"
import { EventHandler } from "@nulo/wallet-core/utils"
import type { BrowserApi } from "@nulo/wallet-core/ports"
import {
	DAPP_SESSION_DAYS,
	DAPP_SESSION_SERVICE_NAME,
	type DappMetadata,
	type DappPermissions,
	type AccountsCapability,
	type CapabilityDecision,
	type DappSession,
	type GrantedCapabilityRecord,
	type RejectedCapabilityRecord,
	type AccessLevel,
	type Methods,
	type Events,
	type VerificationRefusal,
	type VerificationRefusalTarget,
	type RegistrationUse,
} from "./spec"

export * from "./spec"

function holdsCanCreateAuthWit(grants: readonly GrantedCapabilityRecord[]): boolean {
	return grants.some((g) => g.capability.type === "accounts" && (g.capability as AccountsCapability).canCreateAuthWit === true)
}

/** The consent goes with `canCreateAuthWit`, so a later re-grant starts from asking; every grant
 *  writer applies it after writing, so it reads grants the writer has just projected. */
function dropConsentWithoutAuthWit(session: DappSession): void {
	if (!holdsCanCreateAuthWit(session.capabilityGrants ?? [])) session.authorizationsWithoutAsking = undefined
}

/** An object sets the consent, `null` deletes it, `undefined` keeps it; anything unreadable is
 *  refused, since the schema would hide the row it was written to. */
function consentAfter(
	current: DappSession["authorizationsWithoutAsking"],
	decided: CapabilityDecision["authorizations"],
): DappSession["authorizationsWithoutAsking"] {
	if (decided === undefined) return current
	if (decided === null) return undefined
	const consent = readConsent(decided)
	if (consent === undefined) throw new ValidationError("Malformed authorizations consent")
	return consent
}

/** A chain id as `DappSession.chainId` stores one: a canonical non-negative integer. */
const CANONICAL_CHAIN_ID = /^(0|[1-9]\d*)$/

/** A key exchange's verification hash: HMAC-SHA-256, lower-case hex. */
const VERIFICATION_HASH = /^[0-9a-f]{64}$/

function readRefusalTarget(target: VerificationRefusalTarget): VerificationRefusalTarget {
	const { origin, chainId, profileId } = (target ?? {}) as Partial<Record<keyof VerificationRefusalTarget, unknown>>
	if (typeof profileId !== "string" || profileId === "") {
		throw new ValidationError("refuseVerification needs the row's profile id")
	}
	if (typeof origin !== "string" || typeof chainId !== "string") {
		throw new ValidationError("refuseVerification needs the app's origin and chain id")
	}
	return { origin, chainId, profileId }
}

export class DappSessionService extends Service<Methods, Events> implements ServiceSpec<Methods, Events> {
	protected readonly rpcMethods = defineRpcMethods<Methods>()(
		"getDappSessions",
		"getDappSession",
		"addDappSession",
		"updateDappSession",
		"deleteDappSession",
		"refuseVerification",
		"confirmVerification",
		"setVerificationHash",
		"setAuthorizationsWithoutAsking",
		"setAccountAliases",
		"setCapabilityGrants",
		"getCapabilityGrants",
		"setCapabilityRejections",
		"getCapabilityRejections",
		"applyCapabilityDecision",
		"getEverySite",
		"setEverySite",
		"getRegistrationUse",
		"setRegistrationShare",
	)
	public static name = DAPP_SESSION_SERVICE_NAME

	public readonly onDappSessionAdded = new EventHandler<DappSession>()
	public readonly onDappSessionUpdated = new EventHandler<DappSession>()
	public readonly onDappSessionDeleted = new EventHandler<DappSession>()
	public readonly onVerificationRefused = new EventHandler<{ origin: string; chainId: string; profileId: string }>()
	public readonly onVerificationConfirmed = new EventHandler<{ verificationHash: string }>()
	public readonly onEverySiteChanged = new EventHandler<{ profileId: string; on: boolean }>()

	private readonly storage: DappSessionMacStorage
	private readonly lock = new Lock()
	private readonly registrations: RegistrationAllowance
	private readonly discoveryPolicy: DiscoveryPolicy

	private profileService: ProfileService = null!

	public constructor(logger: ILogger, browserApi: BrowserApi) {
		super(DAPP_SESSION_SERVICE_NAME, logger)
		// The sealed store opens each row and validates it via `DappSessionSchema` BEFORE the MAC
		// layer verifies its integrity — every defense runs. Both key providers read
		// `this.profileService` lazily — it is set in `init`, before any storage operation runs.
		this.storage = new DappSessionMacStorage(
			sealedEntityStorage("dappSessions", browserApi.storage.local, (profileId) => this.profileService.rowKeys(profileId)),
			(profileId) => this.profileService.deriveDappSessionMacKey(profileId),
			logger,
		)
		this.registrations = new RegistrationAllowance(
			sealedEntityStorage("dappRegistrations", browserApi.storage.local, (profileId) => this.profileService.rowKeys(profileId)),
		)
		this.discoveryPolicy = new DiscoveryPolicy(
			sealedEntityStorage("discoveryPolicy", browserApi.storage.local, (profileId) => this.profileService.rowKeys(profileId)),
		)
	}

	protected async init(services: ServiceCollection) {
		this.profileService = services.get(PROFILE_SERVICE_NAME)
		// Profile-delete cleanup is now the coordinator's awaited `purgeForProfile` (D).
		sealOnRowKeysReady(
			this.profileService,
			(...data) => this.logWarn(...data),
			"sealing the profile's plaintext dApp sessions failed; the next worker retries",
			(profileId) => this.sealLegacyRows(profileId),
		)
	}

	/** Seals the profile's plaintext sessions and registration counts, each under the lock every
	 *  writer of it holds, so no write lands between a row's read and its sealed commit. */
	private async sealLegacyRows(profileId: string): Promise<void> {
		await this.storage.sealLegacy(profileId, (fn) => this.lock.withLock(fn))
		await this.registrations.sealLegacy(profileId)
	}

	/** `RegistrationAllowance.admit` under the fence's profile; a fence a deletion overtook writes
	 *  nothing. Not an RPC method. */
	public async admitDappRegistration(origin: string, fence: ExecutionFence, chainId: number, listed?: ListedRegistration): Promise<void> {
		await this.ensureInitialized()
		const deletion = this.profileService.getDeletionState()
		await this.registrations.admit(fence.profileId, chainId, origin, () => deletion.assertCurrent(fence.profileId, fence.epoch), listed)
	}

	/** `RegistrationAllowance.returnSender` under the fence's profile, for a sender the person is
	 *  removing; a fence a deletion overtook writes nothing. Not an RPC method. */
	public async returnSenderRegistration(fence: ExecutionFence, chainId: number, address: string): Promise<void> {
		await this.ensureInitialized()
		const deletion = this.profileService.getDeletionState()
		await this.registrations.returnSender(fence.profileId, chainId, address, () => deletion.assertCurrent(fence.profileId, fence.epoch))
	}

	/** The contracts `origin` registered with their own secret key on the profile's chain. Not an
	 *  RPC method. */
	public async keyedRegistrationsOf(origin: string, profileId: string, chainId: number): Promise<string[]> {
		await this.ensureInitialized()
		return this.registrations.keyedOf(profileId, chainId, origin)
	}

	public async getEverySite(): Promise<{ profileId: string; on: boolean }> {
		await this.ensureInitialized()
		const profile = await requireActiveProfile(this.profileService)
		return { profileId: profile.id, on: await this.discoveryPolicy.isOn(profile.id) }
	}

	/** The every-site switch, written only for the profile the person is in: a write for another
	 *  profile, or one a deletion of the profile overtook, writes nothing. */
	public async setEverySite(profileId: string, on: boolean): Promise<void> {
		if (typeof profileId !== "string" || typeof on !== "boolean") {
			throw new ValidationError("setEverySite takes a profile id and a boolean")
		}
		await this.ensureInitialized()
		const fence = await this.profileService.captureExecutionFence()
		if (fence.profileId !== profileId) throw new SessionEndedError()
		const deletion = this.profileService.getDeletionState()
		await this.discoveryPolicy.set(profileId, on, () => deletion.assertCurrent(fence.profileId, fence.epoch))
		this.emit("onEverySiteChanged", { profileId, on })
	}

	/** The registrations of the session's app on the session's chain. */
	public async getRegistrationUse(sessionId: string): Promise<RegistrationUse> {
		const { fence, origin, chainId } = await this.registrationTarget(sessionId)
		return this.registrations.useOf(fence.profileId, chainId, origin)
	}

	/** The person's limit for the session's app on the session's chain. The app, the chain and the
	 *  profile come from the stored session, never an argument, so the write lands on that app alone;
	 *  one for another profile's session, or one a deletion of the profile overtook, writes nothing.
	 *  A network reset deletes the chain's sessions before it clears its counts, so a write that finds
	 *  its session gone under the counts' lock writes nothing either. */
	public async setRegistrationShare(sessionId: string, limit: number): Promise<RegistrationUse> {
		const { fence, origin, chainId } = await this.registrationTarget(sessionId)
		const deletion = this.profileService.getDeletionState()
		return this.registrations.setShare(fence.profileId, chainId, origin, limit, async () => {
			deletion.assertCurrent(fence.profileId, fence.epoch)
			if (!(await this.storage.contains(sessionId))) throw new SessionEndedError()
		})
	}

	/** The live session's app and chain, under the profile the person is in. */
	private async registrationTarget(sessionId: string): Promise<{ fence: ExecutionFence; origin: string; chainId: number }> {
		if (typeof sessionId !== "string") throw new ValidationError("A session id is a string")
		await this.ensureInitialized()
		const fence = await this.profileService.captureExecutionFence()
		const session = await this.getDappSession(sessionId)
		if (session.profileId !== fence.profileId) throw new SessionEndedError()
		const origin = session.dappMetadata.url
		const chainId = Number(session.chainId)
		if (typeof origin !== "string" || origin === "" || !CANONICAL_CHAIN_ID.test(session.chainId) || !Number.isSafeInteger(chainId)) {
			throw new ValidationError("This session names no app or chain to count registrations for")
		}
		return { fence, origin, chainId }
	}

	/** Whether a new connection from `origin` skips the connect window under `profileId`. A read that
	 *  fails is off. Not an RPC method. */
	public async allowsNewSite(profileId: string, origin: string): Promise<boolean> {
		try {
			await this.ensureInitialized()
			return await this.discoveryPolicy.allows(profileId, origin)
		} catch (error) {
			this.logWarn("the every-site switch could not be read; it counts as off", { error })
			return false
		}
	}

	public async getDappSessions(): Promise<DappSession[]> {
		await this.ensureInitialized()
		const profile = await requireActiveProfile(this.profileService)
		await this.deleteExpired()
		return (await this.storage.getValues()).filter((x) => x.profileId === profile.id)
	}

	public async getDappSession(sessionId: string): Promise<DappSession> {
		const session = await this.storage.get(sessionId)
		if (!session) {
			throw new Error("Invalid id")
		}
		if (await this.isExpired(session)) {
			throw new Error("Session expired")
		}
		return session
	}

	public async tryGetDappSession(sessionId: string): Promise<DappSession | undefined> {
		const session = await this.storage.get(sessionId)
		if (session && (await this.isExpired(session))) {
			return undefined
		}
		return session
	}

	/**
	 * Find a non-expired DappSession by `(origin, chainId)`.
	 * Used by the wallet-sdk integration to auto-approve returning users:
	 * if a valid session already exists for the origin AND chain, we skip
	 * the connect popup and go straight to key exchange.
	 *
	 * `chainId` is REQUIRED. Sessions are per
	 * `(origin, chainId, profileId)` so a session remembered on testnet
	 * does not silently auto-approve on mainnet — that was a
	 * cross-network trust-bleed bug. The lookup matches the storage
	 * shape: `DappSession.chainId` is the source of truth; no
	 * `permissions[].chains?: string[]` redundancy.
	 */
	public async tryGetDappSessionByOriginAndChain(
		origin: string,
		chainId: string,
		forProfileId?: string,
	): Promise<DappSession | undefined> {
		await this.ensureInitialized()
		// `forProfileId` ANCHORS the lookup to a caller-known identity: the
		// dispatch path passes the session's establishment-stamped profile, so
		// an in-flight message racing a profile switch resolves its OWN
		// profile's row or nothing — never the newly active profile's. Callers
		// without a stamped identity (discovery, establishment) omit it and get
		// the live active profile, as before.
		const profileId = forProfileId ?? (await this.profileService.getActiveProfile())?.id
		if (!profileId) {
			return undefined
		}
		const sessions = (await this.storage.getValues()).filter(
			(x) => x.profileId === profileId && x.dappMetadata.url === origin && x.chainId === chainId,
		)
		for (const session of sessions) {
			if (!(await this.isExpired(session))) {
				return session
			}
		}
		return undefined
	}

	public async addDappSession(
		dappMetadata: DappMetadata,
		permissions: DappPermissions[],
		accounts: string[],
		confirmationLevel: AccessLevel,
		chainId: string,
		expectedProfileId: string,
	): Promise<DappSession> {
		await this.ensureInitialized()
		// Atomic read+capture: the expiry sweep + lock wait + id allocation below
		// can span the profile's deletion. An orphan here is worse than most —
		// a dApp-session row is a dormant permission grant. The capture's only
		// throw is the locked gate; re-thrown under this method's pinned message.
		let fence: ExecutionFence
		try {
			fence = await this.profileService.captureExecutionFence()
		} catch {
			throw new Error("Wallet is locked")
		}
		// The row is the caller's approval, so it is written under the profile that approval was given
		// under or not at all: a switch landing before the capture must not hand it to another profile.
		if (fence.profileId !== expectedProfileId) throw new SessionEndedError()
		const deletion = this.profileService.getDeletionState()
		await this.deleteExpired()
		return await this.lock.withLock(async () => {
			const id = await nextRandomId(this.storage, 64)

			const session: DappSession = {
				id,
				profileId: fence.profileId,
				chainId,
				dappMetadata: dappMetadata,
				permissions: permissions,
				accounts: accounts,
				confirmationLevel: confirmationLevel,
				expiry: Date.now() + DAPP_SESSION_DAYS * 24 * 60 * 60 * 1000,
			}
			const write = await this.storage.prepare(session.id, session)
			await commitFencedCreate(deletion, fence, write, () => this.storage.delete(session.id), {
				landed: () => this.emit("onDappSessionAdded", session),
			})

			return session
		})
	}

	/**
	 * The shared "load → require → mutate → persist → emit" body every
	 * single-field setter below repeats. Under the session lock: load the row,
	 * throw `Invalid id` if absent, apply `mutate` (synchronous), persist, and
	 * emit `onDappSessionUpdated`. `applyCapabilityDecision` intentionally does
	 * NOT route through here (it merges deltas under one lock).
	 */
	private patchSession(sessionId: string, mutate: (session: DappSession) => void): Promise<DappSession> {
		return this.lock.withLock(async () => {
			const session = await this.storage.get(sessionId)
			if (!session) throw new Error("Invalid id")
			mutate(session)
			await this.storage.set(sessionId, session)
			this.emit("onDappSessionUpdated", session)
			return session
		})
	}

	public async updateDappSession(
		sessionId: string,
		permissions: DappPermissions[],
		accounts: string[],
		confirmationLevel: AccessLevel,
	): Promise<DappSession> {
		return await this.patchSession(sessionId, (session) => {
			session.permissions = permissions
			session.accounts = accounts
			session.confirmationLevel = confirmationLevel
		})
	}

	public async setVerificationHash(sessionId: string, verificationHash: string): Promise<DappSession> {
		return await this.patchSession(sessionId, (session) => {
			session.verificationHash = verificationHash
		})
	}

	/** The Settings switch. On needs `canCreateAuthWit` and is broad only when the row the person
	 *  switched (`shownBroad`) and the grants under the lock both reach any contract, so a widening
	 *  that lands first leaves a narrow On narrow, which asks. Off always succeeds. It takes the
	 *  decision lock, so of a Settings write and a window decision the later one wins. */
	public async setAuthorizationsWithoutAsking(sessionId: string, on: boolean, shownBroad: boolean): Promise<DappSession> {
		if (typeof on !== "boolean" || typeof shownBroad !== "boolean") {
			throw new ValidationError("setAuthorizationsWithoutAsking takes two booleans")
		}
		return await this.patchSession(sessionId, (session) => {
			if (!on) {
				session.authorizationsWithoutAsking = undefined
				return
			}
			const grants = projectStoredGrants(session.capabilityGrants)
			if (!holdsCanCreateAuthWit(grants)) throw new CapabilityNotGrantedError("accounts")
			session.authorizationsWithoutAsking = { broad: shownBroad && coversAnyContract(grants.map((g) => g.capability)) }
		})
	}

	public async setAccountAliases(sessionId: string, aliases: Record<string, string>): Promise<DappSession> {
		return await this.patchSession(sessionId, (session) => {
			session.accountAliases = { ...session.accountAliases, ...aliases }
		})
	}

	public async setCapabilityGrants(sessionId: string, grants: GrantedCapabilityRecord[]): Promise<DappSession> {
		return await this.patchSession(sessionId, (session) => {
			session.capabilityGrants = projectStoredGrants(grants)
			dropConsentWithoutAuthWit(session)
		})
	}

	public async getCapabilityGrants(sessionId: string): Promise<GrantedCapabilityRecord[]> {
		const session = await this.storage.get(sessionId)
		if (!session) throw new Error("Invalid id")
		return projectStoredGrants(session.capabilityGrants)
	}

	public async setCapabilityRejections(sessionId: string, rejections: RejectedCapabilityRecord[]): Promise<DappSession> {
		return await this.patchSession(sessionId, (session) => {
			session.capabilityRejections = rejections
		})
	}

	public async getCapabilityRejections(sessionId: string): Promise<RejectedCapabilityRecord[]> {
		const session = await this.storage.get(sessionId)
		if (!session) throw new Error("Invalid id")
		return session.capabilityRejections ?? []
	}

	/**
	 * Apply a capability decision atomically. The DELTAS merge against the LATEST row under ONE
	 * lock, so a concurrent revoke cannot leave a partial write and a concurrent approval cannot be
	 * clobbered: accounts UNION, aliases merge, grants keep-latest-minus-REPLACED + new records (a
	 * rejected/denied widening PRESERVES its older grant), rejections preserve unrelated types (an
	 * approval clears its type's rejection), and the consent is set, deleted or kept as the decision
	 * says, then deleted when the resulting accounts grant lacks `canCreateAuthWit`.
	 * A missing row rejects cleanly with no partial write.
	 *
	 * Two tabs of one origin share this row, so two windows can decide at once: concurrent
	 * SAME-type approvals are last-completion-wins, and DIFFERENT-type ones both survive because the
	 * merge reads the latest row. A narrow consent landing after another window's widening to any
	 * contract reads as asking, since the read-time rule checks the scopes it sits beside.
	 */
	public async applyCapabilityDecision(sessionId: string, decision: CapabilityDecision): Promise<DappSession> {
		return await this.lock.withLock(async () => {
			const session = await this.storage.get(sessionId)
			if (!session) throw new Error("Invalid id")
			const now = Date.now()

			// Both sides are projected before any write: a malformed held grant refuses the decision
			// rather than narrowing, and the records any extension page sends are validated here.
			const heldGrants = projectStoredGrants(session.capabilityGrants)
			const newGrants = projectStoredGrants(decision.grantRecords)
			// A widening adds accounts to a grant the popup was opened against; revoked meanwhile,
			// the addition would land on a session without the grant — refuse before any write.
			const held = new Set(heldGrants.map((g) => g.capability.type))
			const revoked = (decision.requiresGrant ?? []).find((type) => !held.has(type as never))
			if (revoked !== undefined) throw new CapabilityNotGrantedError(revoked)
			const consent = consentAfter(session.authorizationsWithoutAsking, decision.authorizations)

			if (decision.addAccounts.length > 0) {
				session.accounts = [...new Set([...(session.accounts ?? []), ...decision.addAccounts])]
			}
			if (Object.keys(decision.aliasPatch).length > 0) {
				session.accountAliases = { ...session.accountAliases, ...decision.aliasPatch }
			}

			// Only REPLACED types drop their stored grant; a REJECTED type keeps its
			// existing grant — a denied widening (a re-consent the user declined) must
			// preserve the older, narrower grant, never revoke it.
			const replaceSet = new Set(decision.replaceTypes)
			session.capabilityGrants = [...heldGrants.filter((g) => !replaceSet.has(g.capability.type)), ...newGrants]

			// Preserve rejections for types this decision didn't touch; an approval
			// clears its type's prior rejection (only rejectedTypes get re-recorded).
			const touched = new Set<string>([...decision.approvedTypes, ...decision.rejectedTypes])
			session.capabilityRejections = [
				...(session.capabilityRejections ?? []).filter((r) => !touched.has(r.capabilityType)),
				...decision.rejectedTypes.map((t) => ({ capabilityType: t, rejectedAt: now })),
			]
			session.authorizationsWithoutAsking = consent
			dropConsentWithoutAuthWit(session)

			await this.storage.set(sessionId, session)
			this.emit("onDappSessionUpdated", session)
			return session
		})
	}

	public async deleteDappSession(sessionId: string): Promise<DappSession> {
		return await this.lock.withLock(async () => {
			const session = await this.storage.get(sessionId)
			if (!session) {
				throw new Error("Invalid id")
			}
			await this.storage.delete(sessionId)
			this.emit("onDappSessionDeleted", session)

			return session
		})
	}

	/**
	 * The emoji check's refusal. The app's live channels end first, on every path; then every row of
	 * the app under the window's profile is deleted, read raw and by storage key as the profile
	 * purge does, so neither a lock, another active profile nor recovery mode can hide one.
	 * `unavailable` means the channels ended but a row could not be deleted, or the profile has
	 * sealed rows this worker holds no key for, so which of them are the app's is unknown.
	 */
	public async refuseVerification(target: VerificationRefusalTarget): Promise<VerificationRefusal> {
		const { origin, chainId, profileId } = readRefusalTarget(target)
		await this.ensureInitialized()
		return await this.lock.withLock(async () => {
			this.emit("onVerificationRefused", { origin, chainId, profileId })
			// Queued on the policy's lock before any await, so a discovery the ended channels set off
			// reads the refusal.
			const recorded = this.recordCheckRefusal(profileId, origin)
			const outcome = await this.deleteRefusedRows(origin, chainId, profileId)
			await recorded
			return outcome
		})
	}

	/** Every row of the refused app under `profileId`, read raw and by storage key, under the lock. */
	private async deleteRefusedRows(origin: string, chainId: string, profileId: string): Promise<VerificationRefusal> {
		try {
			const { rows: all, keyless } = await this.storage.rowsForProfile(profileId)
			const rows = all.filter(({ row }) => row.dappMetadata?.url === origin && row.chainId === chainId)
			await purgeRows(
				rows,
				({ storageId }) => this.storage.delete(storageId),
				({ storageId, row }) => this.emit("onDappSessionDeleted", { ...row, id: storageId }),
			)
			// Decided by the scan, not by the keys now: an unlock during the deletes would make an
			// unread row look tampered. A row the held keys refused is tampered and never served.
			if (keyless.length > 0) throw new Error("sealed rows without their key")
			return rows.length > 0 ? "revoked" : "absent"
		} catch (err) {
			// No delete event will follow, and an establishment that read the row before the lock
			// may have stamped its channel since the first event: end the channels again.
			this.emit("onVerificationRefused", { origin, chainId, profileId })
			this.logWarn("refuseVerification: the app's channels ended but its rows could not be deleted", err)
			return "unavailable"
		}
	}

	/** While the every-site switch is on, the refused site gets the connect window again. Best
	 *  effort: a record that cannot be written leaves the refusal as it is, and the site still meets
	 *  the emoji check. */
	private recordCheckRefusal(profileId: string, origin: string): Promise<void> {
		const deletion = this.profileService.getDeletionState()
		const epoch = deletion.capture(profileId)
		const assertLive = () => {
			if (deletion.isReserved(profileId)) throw profileDeletedError(profileId)
			deletion.assertCurrent(profileId, epoch)
		}
		return this.discoveryPolicy
			.recordCheckRefusal(profileId, origin, assertLive)
			.catch((error: unknown) => this.logWarn("refuseVerification: the refused site could not be recorded", { error }))
	}

	/**
	 * The emoji check's They match, reported with the hash the window showed. The service worker's own
	 * listeners run before this returns, so the session it names is released by the time the window
	 * closes. Only extension pages reach a service port, and the hash binds the report to the one key
	 * exchange the person compared.
	 */
	public async confirmVerification(verificationHash: string): Promise<void> {
		if (typeof verificationHash !== "string" || !VERIFICATION_HASH.test(verificationHash)) {
			throw new ValidationError("confirmVerification needs the check's verification hash")
		}
		this.emit("onVerificationConfirmed", { verificationHash })
	}

	public async isExpired(session: DappSession): Promise<boolean> {
		if (session.expiry < Date.now()) {
			await this.lock.withLock(async () => {
				if (await this.storage.contains(session.id)) {
					this.logDebug(`Session ${session.id} has expired`)
					await this.storage.delete(session.id)
					this.emit("onDappSessionDeleted", session)
				}
			})
			return true
		}
		return false
	}

	public async deleteExpired(): Promise<void> {
		await this.lock.withLock(async () => {
			const now = Date.now()
			const expired = (await this.storage.getValues()).filter((x) => x.expiry < now)
			await purgeRows(
				expired,
				(session) => {
					this.logDebug(`Session ${session.id} has expired`)
					return this.storage.delete(session.id)
				},
				(session) => this.emit("onDappSessionDeleted", session),
			)
		})
	}

	/** Every session of `profileId` on `chainId`, read raw like `purgeForProfile`, so a lock or
	 *  recovery mode cannot hide one, and the apps' registration counts there. Not part of the chain
	 *  purge: a deleted network's sessions and counts stay, so a network added back on that chain
	 *  keeps them. Its one caller, a network reset, runs unlocked, so a sealed row that does not open
	 *  here is tampered: never served, so never an auto-approval, and left alone. */
	public async purgeForChain(profileId: string, chainId: number): Promise<void> {
		await this.ensureInitialized()
		await this.lock.withLock(async () => {
			const rows = (await this.storage.rowsForProfile(profileId)).rows.filter(({ row }) => Number(row.chainId) === chainId)
			await purgeRows(
				rows,
				({ storageId }) => this.storage.delete(storageId),
				({ row }) => this.emit("onDappSessionDeleted", row),
			)
		})
		await this.registrations.clearChain(profileId, chainId)
	}

	/** Awaited profile-scoped purge, called by the deletion coordinator (relocated
	 *  from the removed fire-and-forget `onProfileDeleted` sub). */
	public async purgeForProfile(profileId: string): Promise<void> {
		await this.ensureInitialized()
		this.logDebug(`purgeForProfile ${profileId}: remove related dapp sessions`)
		await this.lock.withLock(async () => {
			// MAC-free, key-aware raw purge: a DELETED profile may be INACTIVE (MAC
			// key underivable → `getValues()` HIDES its rows) or hold a schema-invalid
			// / key-aliased row; all must be removed or they revive on a same-secret
			// re-import. `rowsForProfile` returns the true `storageId` per row; delete
			// by it (not the self-reported id) and emit per successful delete so a
			// live wallet-SDK channel is torn down even on a partial failure.
			const { rows, unopened, keyless } = await this.storage.rowsForProfile(profileId)
			await purgeRows(
				rows,
				({ storageId }) => {
					this.logDebug(`Remove session @${storageId}`)
					return this.storage.delete(storageId)
				},
				({ row }) => this.emit("onDappSessionDeleted", row),
			)
			// A row that did not open was never served by this worker, so no channel holds it.
			for (const storageId of [...unopened, ...keyless]) await this.storage.delete(storageId)
		})
		await this.registrations.purgeProfile(profileId)
		await this.discoveryPolicy.purgeProfile(profileId)
	}
}
