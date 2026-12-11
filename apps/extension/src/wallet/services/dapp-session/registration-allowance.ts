import { ScopeViolationError } from "@nulo/extension-messaging/errors"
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

export const REGISTRATIONS_USED_UP = "Scope violation: no registrations left for this app on this network"

/** Chain id → the registrations all apps made on it, each app's, keyed by origin, and the addresses
 *  each app registered with their own secret key. */
export type RegistrationCounts = Record<string, { total: number; apps: Record<string, number>; keyed?: Record<string, string[]> }>

const count = z.number().int().nonnegative()
const ChainCountsSchema = z.object({
	total: count,
	apps: z.record(z.string(), count),
	keyed: z.record(z.string(), z.array(z.string())).optional(),
})
export const RegistrationCountsSchema = z.record(z.string(), ChainCountsSchema)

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

function keyedOf(chain: RegistrationCounts[string] | undefined, origin: string): string[] {
	return chain?.keyed !== undefined && Object.hasOwn(chain.keyed, origin) ? chain.keyed[origin] : []
}

/** Keyed lists postdate this root's seal, so a plaintext row holding one was planted by a storage
 *  writer: its counts read, its list never does and is never sealed. */
function plaintextHoldsKeyed(raw: string | undefined): boolean {
	if (raw === undefined || isSealedText(raw)) return false
	try {
		const parsed: unknown = JSON.parse(raw)
		return isRecord(parsed) && Object.values(parsed).some((chain) => isRecord(chain) && Object.hasOwn(chain, "keyed"))
	} catch {
		return false
	}
}

function withoutKeyed(counts: RegistrationCounts): RegistrationCounts {
	return Object.fromEntries(Object.entries(counts).map(([chainId, { keyed: _planted, ...chain }]) => [chainId, chain]))
}

/**
 * The registrations dApps have made on each of a profile's chains. Every admitted call spends one,
 * a repeat included, except a keyed registration of an address already on the app's list, so whether
 * a call is admitted depends only on this record, never on what the chain's PXE holds.
 */
export class RegistrationAllowance {
	private readonly lock = new Lock()

	/** `rows` is the sealed counts root, one row per profile at the profile's id. */
	public constructor(private readonly rows: SealedEntityStorage<unknown>) {}

	/** Seals the profile's plaintext counts under the lock every writer holds; a planted keyed list
	 *  stays plaintext until the next write drops it. */
	public async sealLegacy(profileId: string): Promise<number> {
		const planted = plaintextHoldsKeyed(await this.rows.rawValue(profileId))
		return this.rows.sealLegacy(
			profileId,
			(fn) => this.lock.withLock(fn),
			(id) => planted && id === profileId,
		)
	}

	/** Spends one of `origin`'s registrations on the chain, or refuses, writing nothing, once the app's
	 *  share or the chain's total is used up. `keyed`, the canonical address of a contract registered
	 *  with its secret key, joins the app's list in the same write, and one already on it spends
	 *  nothing. `assertLive` runs under the lock `purgeProfile` takes, so a call it refuses cannot
	 *  write after the purge. */
	public admit(profileId: string, chainId: number, origin: string, assertLive: () => void = () => {}, keyed?: string): Promise<void> {
		return this.lock.withLock(async () => {
			assertLive()
			const counts = await this.read(profileId)
			const chain = counts[String(chainId)] ?? { total: 0, apps: {} }
			const listed = keyedOf(chain, origin)
			if (keyed !== undefined && listed.includes(keyed)) return
			const used = Object.hasOwn(chain.apps, origin) ? chain.apps[origin] : 0
			if (used >= APP_REGISTRATIONS_PER_CHAIN || chain.total >= DAPP_REGISTRATIONS_PER_CHAIN) {
				throw new ScopeViolationError(REGISTRATIONS_USED_UP)
			}
			const appKeyed = keyed === undefined ? {} : { keyed: { ...chain.keyed, [origin]: [...listed, keyed] } }
			await this.rows.set(profileId, {
				...counts,
				[String(chainId)]: { ...chain, total: chain.total + 1, apps: { ...chain.apps, [origin]: used + 1 }, ...appKeyed },
			})
		})
	}

	/** The addresses `origin` registered with their own secret key on the profile's chain. */
	public async keyedOf(profileId: string, chainId: number, origin: string): Promise<string[]> {
		return keyedOf((await this.read(profileId))[String(chainId)], origin)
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
		return stored?.located.sealed ? counts : withoutKeyed(counts)
	}
}
