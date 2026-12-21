import { RegistrationsUsedUpError } from "@nulo/extension-messaging/errors"
import { z } from "zod"
import { isSealedText, type SealedEntityStorage } from "@/wallet/storage/sealed-entity-storage"
import { Lock } from "@/wallet/utils"
import { isRecord } from "@nulo/wallet-core/guards"

export const APP_REGISTRATIONS_PER_CHAIN = 32

/**
 * The most registrations all apps together may make on a profile's chain: each may add a tagging
 * secret the chain's PXE derives on every sync. A policy figure, twice the senders a backup carries
 * per network, not a measured threshold.
 */
export const DAPP_REGISTRATIONS_PER_CHAIN = 128

/** Per origin, the canonical addresses an app spent a count on. */
type AppLists = Record<string, string[]>

/** Chain id → the registrations all apps made on it, each app's, keyed by origin, the addresses each
 *  app registered with their own secret key, and the senders each app registered. */
export type RegistrationCounts = Record<string, { total: number; apps: Record<string, number>; keyed?: AppLists; senders?: AppLists }>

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
})
export const RegistrationCountsSchema = z.record(z.string(), ChainCountsSchema)

const LISTS = ["keyed", "senders"] as const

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

/** Both lists postdate this root's seal, so a plaintext row holding one was planted by a storage
 *  writer: its counts read, its lists never do and are never sealed. */
function plaintextHoldsLists(raw: string | undefined): boolean {
	if (raw === undefined || isSealedText(raw)) return false
	try {
		const parsed: unknown = JSON.parse(raw)
		return (
			isRecord(parsed) && Object.values(parsed).some((chain) => isRecord(chain) && LISTS.some((list) => Object.hasOwn(chain, list)))
		)
	} catch {
		return false
	}
}

function withoutLists(counts: RegistrationCounts): RegistrationCounts {
	return Object.fromEntries(Object.entries(counts).map(([chainId, { keyed: _keyed, senders: _senders, ...chain }]) => [chainId, chain]))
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

	/** Seals the profile's plaintext counts under the lock every writer holds; a planted list stays
	 *  plaintext until the next write drops it. */
	public async sealLegacy(profileId: string): Promise<number> {
		const planted = plaintextHoldsLists(await this.rows.rawValue(profileId))
		return this.rows.sealLegacy(
			profileId,
			(fn) => this.lock.withLock(fn),
			(id) => planted && id === profileId,
		)
	}

	/** Spends one of `origin`'s registrations on the chain, or refuses, writing nothing, once the app's
	 *  share or the chain's total is used up. `listed`, a canonical address, joins the app's list of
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
			if (used >= APP_REGISTRATIONS_PER_CHAIN || chain.total >= DAPP_REGISTRATIONS_PER_CHAIN) {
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
		return stored?.located.sealed ? counts : withoutLists(counts)
	}
}
