import { RegistrationsUsedUpError, ValidationError } from "@nulo/extension-messaging/errors"
import { z } from "zod"
import { isSealedText, type SealedEntityStorage } from "@/wallet/storage/sealed-entity-storage"
import { Lock } from "@/wallet/utils"
import { isRecord } from "@nulo/wallet-core/guards"
import { APP_REGISTRATIONS_PER_CHAIN, DAPP_REGISTRATIONS_PER_CHAIN, REGISTRATION_LIMITS, type RegistrationUse } from "./spec"

export { APP_REGISTRATIONS_PER_CHAIN, DAPP_REGISTRATIONS_PER_CHAIN }

/** Per origin, the canonical addresses an app spent a count on. */
type AppLists = Record<string, string[]>

/** Chain id → the registrations all apps made on it, each app's, keyed by origin, the addresses each
 *  app registered with their own secret key, the senders each app registered, and the limit the
 *  person gave each app that is not the standard one. */
export type RegistrationCounts = Record<
	string,
	{ total: number; apps: Record<string, number>; keyed?: AppLists; senders?: AppLists; shares?: Record<string, number> }
>

/** What a counted registration records: a keyed contract's address is send authority (a send may name
 *  it) and its count never comes back; a sender's count comes back when the person removes it. */
export type ListedRegistration = { kind: "keyed" | "senders"; address: string }

const count = z.number().int().nonnegative()
const appLists = z.record(z.string(), z.array(z.string()))
const ChainCountsSchema = z.object({
	total: count,
	apps: z.record(z.string(), count),
	keyed: appLists.optional(),
	senders: appLists.optional(),
	shares: z.record(z.string(), count).optional(),
})
export const RegistrationCountsSchema = z.record(z.string(), ChainCountsSchema)

/** The fields that postdate this root's seal. */
const POST_SEAL = ["keyed", "senders", "shares"] as const

/** The stored counts; a chain's entry that does not parse reads as none. */
export function decodeRegistrationCounts(stored: unknown): RegistrationCounts {
	if (!isRecord(stored)) return {}
	return Object.fromEntries(
		Object.entries(stored).flatMap(([chainId, raw]) => {
			const parsed = ChainCountsSchema.safeParse(raw)
			return parsed.success ? [[chainId, parsed.data]] : []
		}),
	)
}

function listOf(chain: RegistrationCounts[string] | undefined, list: ListedRegistration["kind"], origin: string): string[] {
	const lists = chain?.[list]
	return lists !== undefined && Object.hasOwn(lists, origin) ? lists[origin] : []
}

/** The lists and limits postdate this root's seal, so a plaintext row holding one was planted by a
 *  storage writer: its counts read, its lists and limits never do and are never sealed. */
function plaintextHoldsPostSeal(raw: string): boolean {
	if (isSealedText(raw)) return false
	try {
		const parsed: unknown = JSON.parse(raw)
		return (
			isRecord(parsed) &&
			Object.values(parsed).some((chain) => isRecord(chain) && POST_SEAL.some((field) => Object.hasOwn(chain, field)))
		)
	} catch {
		return false
	}
}

function withoutPostSeal(counts: RegistrationCounts): RegistrationCounts {
	return Object.fromEntries(
		Object.entries(counts).map(([chainId, { keyed: _keyed, senders: _senders, shares: _shares, ...chain }]) => [chainId, chain]),
	)
}

/** The most `origin` may use on the chain: the standard unless the person gave it more, never
 *  below the standard nor past the chain's total, whatever the row holds. */
function limitOf(chain: RegistrationCounts[string] | undefined, origin: string): number {
	const shares = chain?.shares
	if (shares === undefined || !Object.hasOwn(shares, origin)) return APP_REGISTRATIONS_PER_CHAIN
	return Math.min(Math.max(shares[origin], APP_REGISTRATIONS_PER_CHAIN), DAPP_REGISTRATIONS_PER_CHAIN)
}

function useOf(chain: RegistrationCounts[string] | undefined, origin: string): RegistrationUse {
	return {
		used: chain !== undefined && Object.hasOwn(chain.apps, origin) ? chain.apps[origin] : 0,
		limit: limitOf(chain, origin),
		networkUsed: chain?.total ?? 0,
		networkTotal: DAPP_REGISTRATIONS_PER_CHAIN,
	}
}

/** `chain` with `origin`'s limit set; the standard one is stored as no entry. */
function withShare(chain: RegistrationCounts[string], origin: string, limit: number): RegistrationCounts[string] {
	const { shares: before, ...rest } = chain
	const { [origin]: _replaced, ...others } = before ?? {}
	const shares = limit === APP_REGISTRATIONS_PER_CHAIN ? others : { ...others, [origin]: limit }
	return { ...rest, ...(Object.keys(shares).length ? { shares } : {}) }
}

/** `chain` with `address` off every app's sender list and each such app's count back. Every count
 *  stays at or above zero, since a negative one fails the schema and the chain's entry reads as empty;
 *  the total drops only by what the apps gave back. */
function returningSender(chain: RegistrationCounts[string], address: string): RegistrationCounts[string] | undefined {
	const payers = Object.entries(chain.senders ?? {}).filter(([, listed]) => listed.includes(address))
	if (payers.length === 0) return undefined
	const apps = { ...chain.apps }
	const senders: AppLists = { ...chain.senders }
	let returned = 0
	for (const [origin, listed] of payers) {
		const left = listed.filter((entry) => entry !== address)
		if (left.length > 0) senders[origin] = left
		else delete senders[origin]
		const used = Object.hasOwn(apps, origin) ? apps[origin] : 0
		apps[origin] = Math.max(0, used - 1)
		returned += used - apps[origin]
	}
	const { senders: _before, ...rest } = chain
	return { ...rest, total: Math.max(0, chain.total - returned), apps, ...(Object.keys(senders).length ? { senders } : {}) }
}

/**
 * The registrations dApps have made on each of a profile's chains. Every admitted call spends one,
 * except a repeat of an address already on the app's own list for its kind, so whether a call is
 * admitted depends only on this record, never on what the chain's PXE holds.
 */
export class RegistrationAllowance {
	private readonly lock = new Lock()

	/** `rows` is the sealed counts root, one row per profile at the profile's id. */
	public constructor(private readonly rows: SealedEntityStorage<unknown>) {}

	/** Seals the profile's plaintext counts under the lock every writer holds; a planted list or limit
	 *  stays plaintext until the next write drops it. The skip judges the very text being sealed. */
	public sealLegacy(profileId: string): Promise<number> {
		return this.rows.sealLegacy(
			profileId,
			(fn) => this.lock.withLock(fn),
			(_id, text) => plaintextHoldsPostSeal(text),
		)
	}

	/** Spends one of `origin`'s registrations on the chain, or refuses, writing nothing, once the app's
	 *  limit or the chain's total is used up. `listed`, a canonical address, joins the app's list of
	 *  its kind in the same write, and one already on it spends nothing. `assertLive` runs under the
	 *  lock `purgeProfile` takes, so a call it refuses cannot write after the purge. */
	public admit(
		profileId: string,
		chainId: number,
		origin: string,
		assertLive: () => void = () => {},
		listed?: ListedRegistration,
	): Promise<void> {
		return this.lock.withLock(async () => {
			assertLive()
			const counts = await this.read(profileId)
			const chain = counts[String(chainId)] ?? { total: 0, apps: {} }
			const list = listed === undefined ? [] : listOf(chain, listed.kind, origin)
			if (listed !== undefined && list.includes(listed.address)) return
			const used = Object.hasOwn(chain.apps, origin) ? chain.apps[origin] : 0
			if (used >= limitOf(chain, origin) || chain.total >= DAPP_REGISTRATIONS_PER_CHAIN) {
				throw new RegistrationsUsedUpError()
			}
			const joined = listed === undefined ? {} : { [listed.kind]: { ...chain[listed.kind], [origin]: [...list, listed.address] } }
			await this.rows.set(profileId, {
				...counts,
				[String(chainId)]: { ...chain, total: chain.total + 1, apps: { ...chain.apps, [origin]: used + 1 }, ...joined },
			})
		})
	}

	/** Gives back the count of every app that registered `address`, canonical, as a sender on the
	 *  profile's chain, and takes it off their lists; a keyed registration of it keeps its count.
	 *  `assertLive` runs under the lock, as in `admit`. */
	public returnSender(profileId: string, chainId: number, address: string, assertLive: () => void = () => {}): Promise<void> {
		return this.lock.withLock(async () => {
			assertLive()
			const counts = await this.read(profileId)
			const chain = counts[String(chainId)]
			const returned = chain && returningSender(chain, address)
			if (returned) await this.rows.set(profileId, { ...counts, [String(chainId)]: returned })
		})
	}

	/** Sets the most `origin` may use on the profile's chain to one of `REGISTRATION_LIMITS`, the
	 *  person's choice; a lower one stops new registrations once the app reaches it and removes none.
	 *  `assertLive` runs under the lock, as in `admit`. */
	public async setShare(
		profileId: string,
		chainId: number,
		origin: string,
		limit: number,
		assertLive: () => void | Promise<void> = () => {},
	): Promise<RegistrationUse> {
		if (!REGISTRATION_LIMITS.includes(limit)) throw new ValidationError(`An app's limit is one of ${REGISTRATION_LIMITS.join(", ")}`)
		return this.lock.withLock(async () => {
			await assertLive()
			const counts = await this.read(profileId)
			const before = counts[String(chainId)]
			const chain = withShare(before ?? { total: 0, apps: {} }, origin, limit)
			if (before !== undefined || chain.shares !== undefined) await this.rows.set(profileId, { ...counts, [String(chainId)]: chain })
			return useOf(chain, origin)
		})
	}

	/** `origin`'s registrations on the profile's chain, its limit and all apps' use there. */
	public async useOf(profileId: string, chainId: number, origin: string): Promise<RegistrationUse> {
		return useOf((await this.read(profileId))[String(chainId)], origin)
	}

	/** The addresses `origin` registered with their own secret key on the profile's chain. */
	public async keyedOf(profileId: string, chainId: number, origin: string): Promise<string[]> {
		return listOf((await this.read(profileId))[String(chainId)], "keyed", origin)
	}

	public clearChain(profileId: string, chainId: number): Promise<void> {
		return this.lock.withLock(async () => {
			const counts = await this.read(profileId)
			if (!Object.hasOwn(counts, String(chainId))) return
			const { [String(chainId)]: _cleared, ...rest } = counts
			await (Object.keys(rest).length ? this.rows.set(profileId, rest) : this.rows.delete(profileId))
		})
	}

	public purgeProfile(profileId: string): Promise<void> {
		return this.lock.withLock(() => this.rows.delete(profileId))
	}

	/** A row that does not parse or open reads as none; a failed storage read propagates, so it never
	 *  resets the counts. With no row keys every write refuses, so no reset follows a keyless read. */
	private async read(profileId: string): Promise<RegistrationCounts> {
		const stored = await this.rows.readStorageId(profileId)
		const counts = decodeRegistrationCounts(stored?.row)
		return stored?.located.sealed ? counts : withoutPostSeal(counts)
	}
}
