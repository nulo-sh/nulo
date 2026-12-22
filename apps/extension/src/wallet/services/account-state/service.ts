// Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0.
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import type { ContractArtifact } from "@aztec-labs/stdlib/abi"
import { ContractInstanceWithAddressSchema } from "@aztec-labs/stdlib/contract"
import { FROZEN_ACCOUNT_CLASS_ID } from "@nulo/aztec-runtime/account"
import { assertWireArtifactClassId, loadProductionKnownArtifacts, wireArtifactClassId, withoutDebugInfo } from "@nulo/aztec-runtime/pxe"
import { type RestoreGate, NOOP_RESTORE_GATE } from "@/e2e/restore-gate"
import { readBackupFileRest } from "@/utils/full-backup-helpers"
import { toRestoreError } from "@/utils/restore-error"
import type { ILogger } from "@/wallet/logger"
import type { Restored, ServiceCollection, ServiceSpec } from "@/wallet/base"
import { Service, defineRpcMethods } from "@nulo/extension-messaging/background"
import { ContractNotRegisteredError, RecoveryModeError, SessionEndedError } from "@nulo/extension-messaging/errors"
import { PxeServiceClient } from "@/wallet/services/pxe/client"
import type { NetworkService } from "@/wallet/services/network/service"
import type { Network, NetworkInfo } from "@/wallet/services/network/spec"
import { networkInfoFrom, NetworkSchema, NodeStatus, NETWORK_SERVICE_NAME } from "@/wallet/services/network/spec"
import type { DappSessionService } from "@/wallet/services/dapp-session/service"
import { DAPP_SESSION_SERVICE_NAME } from "@/wallet/services/dapp-session/spec"
import type { ProfileService } from "@/wallet/services/profile/service"
import { PROFILE_SERVICE_NAME } from "@/wallet/services/profile/spec"
import type { RunFence } from "@/wallet/services/profile/spec"
import { EventHandler, jsonStringify } from "@nulo/wallet-core/utils"
import {
	ACCOUNT_STATE_SERVICE_NAME,
	type AccountStateRestoreRecord,
	type AccountStateSlice,
	type BackupAccountState,
	type BackupContract,
	type BackupSender,
	type ContractRow,
	type Events,
	type Methods,
	type RestoredContract,
} from "./spec"
import {
	ACCOUNT_STATE_CAPS,
	ACCOUNT_STATE_SKIP_DEADLINE,
	ACCOUNT_STATE_SKIP_UNREACHABLE,
	encodeAccountState,
	type FittedAccountState,
	fitAccountStatePart,
	isAccountStateV2,
	isConnectivityErrorMessage,
	type NormalizedContract,
	normalizeAccountStateSlice,
	truncateErrorMessage,
} from "./normalize"
import { isPxeProvidedAddress, isPxeProvidedContract, pxeProvidedName } from "./pxe-provided"

export * from "./spec"

/** How long the contacts export waits on each network's node before it treats that network as
 *  having no senders. */
export const SENDER_PROBE_TIMEOUT_MS = 5_000

/** Class ids of the code the wallet itself ships: the compiled-in catalog and the vendored account. */
async function loadWalletClassIds(): Promise<ReadonlySet<string>> {
	const { artifacts } = await loadProductionKnownArtifacts()
	return new Set([...artifacts.keys(), FROZEN_ACCOUNT_CLASS_ID])
}

/** An artifact's name is logged when it is a Noir identifier of at most 32 characters, else as
 *  `(unnamed)`. */
const LOGGABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/
const logName = (name: unknown) => (typeof name === "string" && LOGGABLE_NAME.test(name) ? name : "(unnamed)")
const MAX_LOGGED_CLASSES = 8

/** `name=units` for the first classes, then how many more. */
function logClasses(classes: readonly { name: unknown; codeUnits: number }[]): string {
	const shown = classes.slice(0, MAX_LOGGED_CLASSES).map((c) => `${logName(c.name)}=${c.codeUnits}`)
	const more = classes.length - shown.length
	return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ")
}

export class AccountStateService extends Service<Methods, Events> implements ServiceSpec<Methods, Events> {
	protected readonly rpcMethods = defineRpcMethods<Methods>()(
		"getAccounts",
		"getSenders",
		"getSendersAcrossActiveNetworks",
		"addSender",
		"deleteSender",
		"getContracts",
		"getContractRows",
	)
	public static name = ACCOUNT_STATE_SERVICE_NAME

	public readonly dependencies = [PROFILE_SERVICE_NAME] as const

	public readonly onSenderAdded = new EventHandler<string>()
	public readonly onSenderDeleted = new EventHandler<string>()

	private pxeService: PxeServiceClient = null!
	private networkService: NetworkService = null!
	private profileService: ProfileService = null!
	/** Read when a sender is removed, so a collection without the session service still starts. */
	private services: ServiceCollection = null!

	public constructor(
		logger: ILogger,
		private readonly restoreGate: RestoreGate = NOOP_RESTORE_GATE,
		private readonly walletClassIds: () => Promise<ReadonlySet<string>> = loadWalletClassIds,
		private readonly listedClassIds: () => Promise<ReadonlySet<string>> = async () => new Set(),
	) {
		super(ACCOUNT_STATE_SERVICE_NAME, logger)
	}

	protected async init(services: ServiceCollection) {
		this.services = services
		this.pxeService = new PxeServiceClient(this.logger)
		this.networkService = services.get(NETWORK_SERVICE_NAME)
		this.profileService = services.get(PROFILE_SERVICE_NAME)
	}

	public async getAccounts(networkId: string): Promise<string[]> {
		await this.ensureInitialized()
		const network = await this.networkService.getNetwork(networkId)
		return this.viaPxe("fetch registered accounts", async () =>
			(await this.pxeService.getRegisteredAccounts(networkInfoFrom(network))).map((x) => x.address.toString()),
		)
	}

	public async getSenders(networkId: string): Promise<string[]> {
		await this.ensureInitialized()
		const network = await this.networkService.getNetwork(networkId)
		return this.viaPxe("fetch registered senders", async () =>
			(await this.pxeService.getSenders(networkInfoFrom(network))).map((x) => x.toString()),
		)
	}

	/** Union of registered sender addresses across every network in the active profile whose node
	 *  answers `Active` within {@link SENDER_PROBE_TIMEOUT_MS}. Every network is probed at once, so
	 *  the status wait costs one limit however many there are; a probe or `getSenders` that fails
	 *  skips only its network, whose contacts then export as non-senders, as `backup()` skips a
	 *  degraded network. A PXE that has to build behind an answering node is not bounded. Used by
	 *  the contacts export to mark which contacts are senders without per-network attribution (the
	 *  import side resolves against the active network only). */
	public async getSendersAcrossActiveNetworks(): Promise<string[]> {
		await this.ensureInitialized()
		const networks = await this.networkService.getNetworks()
		if (!networks.length) return []

		const seenChainIds = new Set<number>()
		const uniqueNetworks = networks.filter((n) => {
			if (seenChainIds.has(n.chainId)) return false
			seenChainIds.add(n.chainId)
			return true
		})

		const statuses = await Promise.all(uniqueNetworks.map((n) => this.probeForSenders(n.id)))
		const union = new Set<string>()
		for (const [i, n] of uniqueNetworks.entries()) {
			if (statuses[i] !== NodeStatus.Active) continue
			try {
				for (const addr of await this.getSenders(n.id)) union.add(addr)
			} catch (error) {
				this.logError(`Failed to read senders on network ${n.id}`, error)
			}
		}
		return [...union]
	}

	/** A probe that throws reads as not Active, so it skips its network instead of the export. */
	private async probeForSenders(networkId: string): Promise<NodeStatus | undefined> {
		try {
			return await this.networkService.probeNodeStatus(networkId, SENDER_PROBE_TIMEOUT_MS)
		} catch (error) {
			this.logError(`Failed to probe network ${networkId} for the contacts export`, error)
			return undefined
		}
	}

	public async addSender(networkId: string, address: string, fence?: RunFence | null): Promise<string> {
		await this.ensureInitialized()
		if (fence) await this.profileService.assertRunFence(fence)
		const network = await this.networkService.getNetwork(networkId)
		const info = networkInfoFrom(network)
		// A stop reaches the caller as a stop, never as a logged PXE failure; a registration that
		// already reached the PXE finishes in its own profile.
		const ended = () => fence != null && !this.profileService.isFenceLive(fence)
		if (ended()) throw new SessionEndedError()
		return this.viaPxe(
			"register sender",
			async () => {
				const sender = (await this.pxeService.registerSender(info, AztecAddress.fromStringUnsafe(address))).toString()
				this.emit("onSenderAdded", sender)
				return sender
			},
			ended,
		)
	}

	/** Gives the count of every app that registered the sender back before the PXE removal, so an
	 *  app's registration during the removal spends again, and a failed refund leaves the sender
	 *  listed to remove again. */
	public async deleteSender(networkId: string, address: string): Promise<string> {
		await this.ensureInitialized()
		const fence = await this.profileService.captureExecutionFence()
		const network = await this.networkService.getNetwork(networkId)
		if (network.profileId !== fence.profileId) throw new SessionEndedError()
		const sender = AztecAddress.fromStringUnsafe(address)
		await this.services
			.get<DappSessionService>(DAPP_SESSION_SERVICE_NAME)
			.returnSenderRegistration(fence, network.chainId, sender.toString())
		return this.viaPxe("remove sender", async () => {
			await this.pxeService.removeSender(networkInfoFrom(network), sender)
			this.emit("onSenderDeleted", address)
			return address
		})
	}

	public async getContracts(networkId: string): Promise<string[]> {
		await this.ensureInitialized()
		const network = await this.networkService.getNetwork(networkId)
		return this.viaPxe("fetch registered contracts", async () =>
			(await this.pxeService.getContracts(networkInfoFrom(network))).map((x) => x.toString()),
		)
	}

	/** `pxeOnly` keeps a store miss from reaching the node. */
	public async getContractRows(networkId: string): Promise<ContractRow[]> {
		await this.ensureInitialized()
		const network = await this.networkService.getNetwork(networkId)
		const info = networkInfoFrom(network)
		return this.viaPxe("fetch registered contracts", async () => {
			const addresses = await this.pxeService.getContracts(info)
			return Promise.all(
				addresses.map(async (address): Promise<ContractRow> => {
					const instance = await this.pxeService.getContractInstance(info, address, { pxeOnly: true })
					const row = address.toString()
					const name = pxeProvidedName(row)
					return {
						address: row,
						...(instance ? { classId: instance.originalContractClassId.toString() } : {}),
						builtIn: isPxeProvidedContract(row),
						...(name ? { name } : {}),
					}
				}),
			)
		})
	}

	/** Every PXE failure surfaces as the same opaque error; the cause goes to the log. The network
	 *  lookup stays outside so a missing network keeps its own error. */
	private async viaPxe<T>(action: string, fn: () => Promise<T>, ended?: () => boolean): Promise<T> {
		try {
			return await fn()
		} catch (error) {
			// The recovery sentence is the user's repair instruction and the backup assembler's
			// per-network omission signal — it must reach the caller by type, not as the opaque error.
			if (error instanceof RecoveryModeError) throw error
			if (ended?.()) throw new SessionEndedError()
			this.logError(`Failed to ${action}`, error)
			throw new Error("PXE request failed")
		}
	}

	/** One Active network's PXE recovery material. `undefined` in recovery mode: the store key
	 *  cannot be derived, so the network's contract/sender state is OMITTED the way a non-Active
	 *  network's is — the export still completes and the popup names the loss. Any other failure
	 *  aborts the export as before. `artifacts` holds each class's artifact, debug info left out,
	 *  once for the whole export: every instance of a class on any network shares the one object. */
	private async backupNetworkState(n: Network, artifacts: Map<string, ContractArtifact>): Promise<BackupAccountState | undefined> {
		try {
			const senders = await this.getSenders(n.id)
			const contracts = await this.getContracts(n.id)
			const contractsFull: BackupContract[] = []
			const nInfo = networkInfoFrom(n)
			let skipped = 0
			for (const c of contracts) {
				// A restore never needs them (every PXE boot registers them itself), and their artifacts
				// would only weigh against the import's slice cap.
				if (isPxeProvidedContract(c)) continue
				const instance = await this.pxeService.getContractInstance(nInfo, AztecAddress.fromStringUnsafe(c))
				const artifact =
					instance?.currentContractClassId && (await this.classArtifact(nInfo, instance.currentContractClassId, artifacts))
				if (!instance || !artifact) {
					skipped++
					continue
				}
				contractsFull.push({ address: c, instance, artifact })
			}
			if (skipped > 0) {
				this.logWarn(
					`backup: network ${n.id} — ${skipped} contract(s) OMITTED (no resolvable instance/artifact); their notes may not survive a fresh restore`,
				)
			}

			return {
				networkId: n.id,
				chainId: n.chainId,
				senders: senders.map((address) => ({ address })),
				contracts: contractsFull,
			}
		} catch (error) {
			if (!(error instanceof RecoveryModeError)) throw error
			this.logWarn(
				`backup: network ${n.id} (chain ${n.chainId}) — profile in recovery mode; its contract/sender state is OMITTED from this backup`,
			)
			return undefined
		}
	}

	/** The class's artifact for the export, fetched once per class id. A miss is not remembered: the
	 *  next network's PXE may hold the class. */
	private async classArtifact(
		info: NetworkInfo,
		classId: BackupContract["instance"]["currentContractClassId"],
		artifacts: Map<string, ContractArtifact>,
	): Promise<ContractArtifact | undefined> {
		const key = classId.toString()
		const known = artifacts.get(key)
		if (known) return known
		const fetched = await this.pxeService.getContractArtifact(info, classId)
		if (!fetched) return undefined
		const stripped = withoutDebugInfo(fetched)
		artifacts.set(key, stripped)
		return stripped
	}

	/** The part a full backup writes, sized to what the `rest` of the file leaves (see
	 *  `fitAccountStatePart`). */
	public async backup(rest?: unknown): Promise<AccountStateSlice | undefined> {
		const fileRest = readBackupFileRest(rest)
		const networks = await this.networkService.getNetworks()
		if (!networks.length) {
			return undefined
		}

		const result: BackupAccountState[] = []
		const artifacts = new Map<string, ContractArtifact>()

		const seenChainIds = new Set<number>()
		const uniqueNetworks = networks.filter((n) => {
			if (seenChainIds.has(n.chainId)) return false
			seenChainIds.add(n.chainId)
			return true
		})
		for (const n of uniqueNetworks) {
			if ((await this.networkService.getNodeStatus(n.id)) !== NodeStatus.Active) {
				// PXE recovery material (contracts/senders) is captured only from a reachable node;
				// a down endpoint would otherwise drop a network's custom-contract artifacts from an
				// otherwise-successful backup, so the omission is logged, never silent.
				this.logWarn(
					`backup: network ${n.id} (chain ${n.chainId}) is not Active — its contract/sender state is OMITTED from this backup`,
				)
				continue
			}
			const item = await this.backupNetworkState(n, artifacts)
			if (item) result.push(item)
		}

		const fitted = await fitAccountStatePart(encodeAccountState(result), fileRest, this.walletClassIds, this.listedClassIds)
		this.logFit(fitted)
		return fitted.part
	}

	/** Names and sizes, never an address: the line is pre-formatted, so it reaches the persisted and
	 *  CSV-exportable log verbatim. */
	private logFit({ part, codeUnits, left }: FittedAccountState): void {
		const contracts = (isAccountStateV2(part) ? part.items : part).reduce((n, item) => n + item.contracts.length, 0)
		const cap = ACCOUNT_STATE_CAPS.maxSliceCodeUnits
		if (left.length > 0) {
			const leftUnits = left.reduce((n, c) => n + c.codeUnits, 0)
			this.logWarn(
				`backup: contract code of ${left.length} class(es), ${leftUnits} code units, left out of the account-state part ` +
					`(${codeUnits} of ${cap}, ${contracts} contract(s)): ${logClasses(left)}`,
			)
			return
		}
		if (codeUnits <= cap * 0.8) return
		const classes = isAccountStateV2(part)
			? part.classes.map((c) => c.artifact)
			: part.flatMap((item) => item.contracts.map((c) => c.artifact))
		const largest = classes
			.map((a) => ({ name: a?.name, codeUnits: jsonStringify(a ?? {}).length }))
			.sort((a, b) => b.codeUnits - a.codeUnits)
			.slice(0, 5)
		this.logWarn(
			`backup: account-state slice is ${codeUnits} code units of ${cap} (${contracts} contract(s)); largest artifacts: ${logClasses(largest)}`,
		)
	}

	/**
	 * Restore PXE registrations from a backup slice. The slice is
	 * attacker-controlled and NOT registry-schema'd, so it passes through the
	 * shared normalizer first (caps, duplicate-network merge, malformed-entry
	 * collapse) — malformed content becomes bounded top-level records, never a
	 * mid-loop throw (this runs AFTER finalizeRestore, where rollback is
	 * suppressed, so an uncaught throw would leave a post-commit partial
	 * restore).
	 *
	 * `deadlineMs` (clamped to 0…30_000) is an absolute budget computed at
	 * entry and checked immediately before EVERY registration launch — one
	 * network can hold ~96 registrations across the two loops, and each
	 * launch carries the offscreen transport's own 90s envelope, so a
	 * per-item-only check could traverse minutes of work after a
	 * slow-but-successful call crossed the line. A connectivity-class failure
	 * fails the REST of that network fast (the payload can't register against
	 * an endpoint that isn't answering).
	 *
	 * The run belongs to `fence`'s session: only that profile's network rows are used, every PXE
	 * call carries the profile incarnation read while the fence was live, and none starts once the
	 * fence has died, so a page holding stale rows never registers into a same-id successor. A
	 * registration already started when the fence dies finishes in its own profile.
	 *
	 * Every contract is checked on its own (schema, current = original class, class id); only an
	 * artifact object's hash is shared, so the instances of one format-2 class cost one hash. On each
	 * network only the first successful registration of an artifact object carries it; the PXE then
	 * holds the class. The result records never carry code.
	 */
	public async restore(
		slice: AccountStateSlice,
		networks: Network[],
		fence: RunFence,
		deadlineMs?: number,
	): Promise<AccountStateRestoreRecord[]> {
		// E2e hold point: "account-state" parks a POST-finalize import RPC here
		// (this service restores only after finalizeRestore), so a crash test can
		// kill the worker at a known post-finalize phase. Production resolves
		// immediately.
		await this.restoreGate.waitAt("account-state")
		// The absolute deadline starts at ENTRY — init wait time counts against
		// it, never extends it (the caller's clock started at dispatch).
		const clamped =
			typeof deadlineMs === "number" && Number.isFinite(deadlineMs) ? Math.min(Math.max(deadlineMs, 0), 30_000) : undefined
		const deadlineAt = clamped !== undefined ? Date.now() + clamped : undefined
		await this.ensureInitialized()
		const expired = () => deadlineAt !== undefined && Date.now() >= deadlineAt
		const run = await this.openFencedRun(fence)

		const { items, violations } = normalizeAccountStateSlice(slice)
		const result: AccountStateRestoreRecord[] = [...violations]
		const classIdOf = artifactClassIdMemo()

		// The networks argument crosses the same trust boundary as the slice:
		// require an array, cap the scan, keep only schema-valid rows of the fence's profile — any
		// other entry behaves as an absent network ("Network not found").
		const safeNetworks = (Array.isArray(networks) ? networks : [])
			.slice(0, 64)
			.filter((n) => NetworkSchema.safeParse(n).success && n.profileId === fence.profileId)

		for (const item of items) {
			const network = safeNetworks.find((n) => n.id === item.networkId)
			// Cross-loop registration state: a connectivity-class sender failure
			// fail-fasts the remaining CONTRACT registrations too; deadline skips
			// accumulate across both kinds for the tail record.
			const reg: RestoreRegistrationState = {
				unreachable: false,
				skippedByDeadline: 0,
				classIdOf,
				carried: new Set(),
				resolved: new Map(),
			}
			const senders: Restored<BackupSender>[] = []
			const contracts: RestoredContract[] = []

			// `launch` is the only await: a skipped operation or an empty item awaits nothing.
			const target = network && run.target(network)
			for (const prepared of this.iterateRegistrations(item, target, expired, reg, senders, contracts)) {
				if (!prepared) continue
				try {
					await prepared.launch()
					prepared.recordSuccess()
				} catch (err) {
					prepared.recordFailure(err)
				}
			}

			result.push(this.finalizeRestoreItem(item.networkId, senders, contracts, reg))
		}

		return result
	}

	/** Asserts the fence, then reads its profile's incarnation once, while the fence is still live. */
	private async openFencedRun(fence: RunFence): Promise<{ target: (network: Network) => RegistrationTarget }> {
		await this.profileService.assertRunFence(fence)
		const pxeGeneration = await this.profileService.getPxeGeneration(fence.profileId)
		if (!pxeGeneration || !this.profileService.isFenceLive(fence)) throw new SessionEndedError()
		return {
			target: (network) => ({
				network,
				info: () => {
					if (!this.profileService.isFenceLive(fence)) throw new SessionEndedError()
					return { ...networkInfoFrom(network), pxeGeneration }
				},
			}),
		}
	}

	/** The returned text reaches the import's error viewer; the error is logged as an argument
	 *  so the redactor scrubs and bounds it. */
	private classifyRestoreFailure(networkId: string, err: unknown, reg: RestoreRegistrationState): string {
		const message = truncateErrorMessage(toRestoreError(err))
		if (isConnectivityErrorMessage(message)) reg.unreachable = true
		this.logWarn(`restore: registration failed on ${networkId}`, err)
		return message
	}

	/** Yields one prepared registration per sender, then per contract. Lazily: each preparation
	 *  samples its guards (unreachable, expired) only after the previous operation settled. */
	private *iterateRegistrations(
		item: { networkId: string; senders: BackupSender[]; contracts: NormalizedContract[] },
		network: RegistrationTarget | undefined,
		expired: () => boolean,
		reg: RestoreRegistrationState,
		senders: Restored<BackupSender>[],
		contracts: RestoredContract[],
	): Generator<PreparedRegistration | undefined> {
		for (const sender of item.senders) yield this.prepareSenderRegistration(item.networkId, sender, network, expired, reg, senders)
		for (const contract of item.contracts)
			yield this.prepareContractRegistration(item.networkId, contract, network, expired, reg, contracts)
	}

	/** Sync guard ladder for one sender: skips/deadline-counts record
	 *  immediately; returns the launchable op only when a registration should
	 *  actually be attempted. */
	private prepareSenderRegistration(
		networkId: string,
		sender: BackupSender,
		network: RegistrationTarget | undefined,
		expired: () => boolean,
		reg: RestoreRegistrationState,
		senders: Restored<BackupSender>[],
	): PreparedRegistration | undefined {
		if (reg.unreachable) {
			senders.push({ ...sender, restoreError: ACCOUNT_STATE_SKIP_UNREACHABLE })
			return undefined
		}
		if (expired()) {
			reg.skippedByDeadline++
			return undefined
		}
		return {
			launch: () => {
				if (!network) throw new Error("Network not found")
				return this.pxeService.registerSender(network.info(), AztecAddress.fromStringUnsafe(sender.address))
			},
			recordSuccess: () => senders.push(sender),
			recordFailure: (err) => senders.push({ ...sender, restoreError: this.classifyRestoreFailure(networkId, err, reg) }),
		}
	}

	private prepareContractRegistration(
		networkId: string,
		contract: NormalizedContract,
		network: RegistrationTarget | undefined,
		expired: () => boolean,
		reg: RestoreRegistrationState,
		contracts: RestoredContract[],
	): PreparedRegistration | undefined {
		const { address } = contract
		if (reg.unreachable) {
			contracts.push({ address, restoreError: ACCOUNT_STATE_SKIP_UNREACHABLE })
			return undefined
		}
		const precheck = precheckContractAddress(contract, network?.network)
		if (precheck === "pxe-provided") return undefined
		if (precheck !== "register") {
			contracts.push(precheck)
			return undefined
		}
		if (expired()) {
			reg.skippedByDeadline++
			return undefined
		}
		return {
			launch: async () => {
				if (!network) throw new Error("Network not found")
				const { instance } = contract
				const artifact = contract.artifact ?? (await this.ownClassArtifact(network, instance, reg))
				if (!artifact) return this.pxeService.registerContract(network.info(), { instance })
				// Upstream registration never checks the class id, so a backup could otherwise pair a
				// contract's instance with an artifact of another class.
				await assertWireArtifactClassId(instance, artifact, reg.classIdOf)
				const carry = !reg.carried.has(artifact)
				await this.pxeService.registerContract(network.info(), carry ? { instance, artifact } : { instance })
				reg.carried.add(artifact)
			},
			recordSuccess: () => contracts.push({ address }),
			recordFailure: (err) => contracts.push({ address, restoreError: this.classifyRestoreFailure(networkId, err, reg) }),
		}
	}

	/** The wallet's own copy of the class of an entry the file left without code: the compiled-in
	 *  catalog, else the signed list's verified file, else a copy the PXE store already holds, each
	 *  class-id checked by the lookup. Looked up
	 *  once per class per network, so its instances share one object, and written in the wire form a
	 *  file's artifacts have: the registration's class-id check parses its artifact, and a parsed
	 *  artifact does not parse again. Undefined for a listed class with no verified file yet: the
	 *  registration then writes the signed copy once its download ends, or refuses. */
	private async ownClassArtifact(
		target: RegistrationTarget,
		instance: unknown,
		reg: RestoreRegistrationState,
	): Promise<ContractArtifact | undefined> {
		const parsed = await ContractInstanceWithAddressSchema.safeParseAsync(instance)
		if (!parsed.success) throw new ContractNotRegisteredError(ARTIFACT_NOT_FOUND)
		const classId = parsed.data.originalContractClassId
		let lookup = reg.resolved.get(classId.toString())
		if (!lookup) {
			lookup = this.pxeService
				.getContractArtifact(target.info(), classId)
				.then((artifact) => artifact && (JSON.parse(jsonStringify(artifact)) as ContractArtifact))
			reg.resolved.set(classId.toString(), lookup)
		}
		const artifact = await lookup
		if (artifact) return artifact
		if ((await this.pxeService.getListedClassState(classId.toString())) !== "unlisted") return undefined
		throw new ContractNotRegisteredError(ARTIFACT_NOT_FOUND)
	}

	/** The per-item tail: the expired-budget warn line (an expired budget gates
	 *  the import's Continue screen with nothing written anywhere a field report
	 *  could show) + the item record with its counted restoreError. */
	private finalizeRestoreItem(
		networkId: string,
		senders: Restored<BackupSender>[],
		contracts: RestoredContract[],
		reg: RestoreRegistrationState,
	): AccountStateRestoreRecord {
		if (reg.skippedByDeadline > 0) {
			this.logWarn(
				`restore: budget expired on ${networkId} — ${reg.skippedByDeadline} registration(s) not attempted ` +
					`(${senders.length} sender(s), ${contracts.length} contract(s) done)`,
			)
		}
		return {
			networkId,
			senders,
			contracts,
			...(reg.skippedByDeadline > 0
				? { restoreError: `${ACCOUNT_STATE_SKIP_DEADLINE} (${reg.skippedByDeadline} registration(s) not attempted)` }
				: {}),
		}
	}
}

/** A network a fenced run registers into. `info` throws once the run's fence has died, so it is read
 *  right before each PXE call, with nothing awaited between the two. */
interface RegistrationTarget {
	network: Network
	info: () => NetworkInfo & { pxeGeneration: string }
}

/** One launchable PXE registration with its per-outcome recorders. */
interface PreparedRegistration {
	launch: () => Promise<unknown>
	recordSuccess: () => void
	recordFailure: (err: unknown) => void
}

/** Synchronous pre-launch gate for one contract: network-first error precedence (a missing
 *  network reports "Network not found", not the address-parse error), then the contracts every
 *  PXE boot registers by itself (the protocol contracts, upstream's preloaded standard
 *  contracts) are skipped outright. The parse stays here so a malformed address keeps its error.
 *  The profile's own account contracts and the protocol sponsors (`fpc/protocol-fpcs.ts`) stay
 *  registered from the slice: a dApp's utility read of one looks it up without registering it and
 *  fails unless the PXE already holds it, and nothing guarantees an earlier registration. */
function precheckContractAddress(
	contract: NormalizedContract,
	network: Network | undefined,
): "register" | "pxe-provided" | RestoredContract {
	let addressNum: bigint
	try {
		if (!network) throw new Error("Network not found")
		addressNum = AztecAddress.fromStringUnsafe(contract.address).toBigInt()
	} catch (err) {
		return { address: contract.address, restoreError: truncateErrorMessage(toRestoreError(err)) }
	}
	return isPxeProvidedAddress(addressNum) ? "pxe-provided" : "register"
}

const ARTIFACT_NOT_FOUND = "Contract artifact not found"

/** Each artifact's class id, hashed once per restore call per artifact object (a format-1 entry's own
 *  copy is its own object, so it is hashed on its own). A failed hash stays failed for that object. */
function artifactClassIdMemo(): (artifact: unknown) => Promise<string> {
	const memo = new Map<unknown, Promise<string>>()
	return (artifact) => {
		const known = memo.get(artifact)
		if (known) return known
		const computed = wireArtifactClassId(artifact)
		memo.set(artifact, computed)
		return computed
	}
}

/** Per-item registration state shared by the sender + contract loops. */
interface RestoreRegistrationState {
	unreachable: boolean
	skippedByDeadline: number
	classIdOf: (artifact: unknown) => Promise<string>
	/** Artifact objects a registration on this network already carried, so the PXE holds their class. */
	carried: Set<unknown>
	/** This network's lookups of the wallet's own copy of a class, by class id. */
	resolved: Map<string, Promise<ContractArtifact | undefined>>
}
