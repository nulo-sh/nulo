/**
 * Composition test (integration-test rollout): drives the REAL TokenService
 * graph in-process via `ServiceCollection.start()` against the shared dumb PXE
 * fake + FakeBrowserApi storage — NO Aztec sandbox / offscreen worker / proving
 * / browser. Proves the SHALLOW token-interface path: resolve the contract +
 * dedup-register + extract function candidates from a REAL artifact.
 *
 * SCOPE (narrow, on purpose): targets `parseTokenInterface` — the shallow
 * register + name-based candidate-extraction path. It does NOT touch
 * `fetchTokenMetadata`/`addToken`, which run a view simulation (deep — e2e).
 * Candidate extraction is bb-FREE (it filters the artifact's functions by name/
 * params); the contract instance is a HARDCODED fake (deriving one needs the
 * Barretenberg WASM, which vitest/jsdom doesn't load). See
 * `apps/extension/tests/COMPOSITION-TESTS.md`.
 */
import { describe, expect, test, vi } from "vitest"
import type { Fr } from "@aztec-labs/foundation/curves/bn254"
import { ProfileDeletionState } from "@/wallet/services/profile/profile-deletion-state"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import type { ContractArtifact } from "@aztec-labs/stdlib/abi"
import type { ContractInstanceWithAddress } from "@aztec-labs/stdlib/contract"
import { TokenContractArtifact } from "@aztec-labs/noir-contracts.js/Token"
import { FakeBrowserApi } from "@nulo/wallet-core/testing"
import {
	ContractNotFoundError,
	ListedClassDownloadError,
	ListedClassPendingError,
	ListedClassUnrunnableError,
	UnsupportedContractClassError,
} from "@nulo/extension-messaging/errors"
import type { ListedClassState } from "@nulo/aztec-runtime/listed-artifacts"
import { ConfigStore } from "@/wallet/config"
import { LoggerStore } from "@/wallet/logger"
import { ServiceCollection } from "@/wallet/base"
import { ProfileService } from "@/wallet/services/profile/service"
import { NetworkService } from "@/wallet/services/network/service"
import { AccountService } from "@/wallet/services/account/service"
import { TaskService } from "@/wallet/services/task/service"
import { OperationJournalService } from "@/wallet/services/operation-journal/service"
import { makeShallowPxeFake, type ShallowPxeFakeConfig } from "@/wallet/services/pxe/shallow-port.fake"
import { svc } from "@/wallet/services/composition-harness"
import { EventHandler } from "@nulo/wallet-core/utils"
import { fakeBrowser } from "@webext-core/fake-browser"
import type { ParkedAdds } from "./parked-adds"
import { TokenService, type TokenServiceOptions } from "./service"
import { PinMismatchError, TokenSeeder, type TokenSeederDeps } from "./seeder"
import { TOKEN_LIST_SERVICE_NAME, type TokenListSnapshot } from "@/wallet/services/token-list/spec"
import type { TokenListEntry } from "@nulo/token-list"
import { PARKED_REFUSAL, type Token, type TokenInterface } from "./spec"
import { txAmount } from "@/utils/tx-amount"
import { rowKeysForEveryProfile } from "@/wallet/storage/sealed-entity-storage.testing"
import { advanceSeeders, markerStore } from "./seeder.harness"

/** One key for every profile, as the profile fakes hold it. */
const ROW_KEY_FAKE = await rowKeysForEveryProfile()

/** The default-token paths run against a fixture list entry, served by a stubbed token list. */
const FIXTURE_SEED = {
	chainId: 2,
	contract: `0x${"0c".repeat(32)}`,
	expectedClassId: "0xc1a55",
	expectedSymbol: "cUSD",
	expectedDecimals: 6,
	displayName: "Compressed USD",
}
const FIXTURE_LIST: TokenListSnapshot = {
	sequence: 1,
	keyId: "nulo-ci-1",
	flagged: [],
	priceFeeds: {},
	entries: [
		{
			chainId: FIXTURE_SEED.chainId,
			address: FIXTURE_SEED.contract,
			classId: FIXTURE_SEED.expectedClassId,
			symbol: FIXTURE_SEED.expectedSymbol,
			decimals: FIXTURE_SEED.expectedDecimals,
			name: FIXTURE_SEED.displayName,
		},
	],
}

const NETWORK = { id: "net1", chainId: 1, primaryEndpointId: "ep1", endpoints: [{ id: "ep1", rpcUrl: "http://fake" }] }
const CONTRACT = AztecAddress.fromNumberUnsafe(0x1234).toString()
const CLASS_ID = `0x${"c1a55".padStart(64, "0")}`

/** Hardcoded fake instance — deriving a real one needs the bb WASM (not loaded in vitest). */
function fakeTokenInstance(contract = CONTRACT): ContractInstanceWithAddress {
	return {
		address: AztecAddress.fromStringUnsafe(contract),
		currentContractClassId: { toString: () => CLASS_ID } as unknown as Fr,
	} as unknown as ContractInstanceWithAddress
}

async function makeHarness(
	fakeConfig?: ShallowPxeFakeConfig,
	opts: {
		listedPushed?: () => Promise<void>
		onListChanged?: EventHandler<TokenListSnapshot>
		seeder?: boolean
		journal?: Record<string, unknown> | "real"
		awaited?: TokenListEntry[]
		listedStatesChanged?: EventHandler<void>
	} = {},
) {
	const fake = makeShallowPxeFake(
		fakeConfig ?? {
			instances: new Map([[AztecAddress.fromStringUnsafe(CONTRACT).toString(), fakeTokenInstance()]]),
			artifacts: new Map([[CLASS_ID, TokenContractArtifact]]),
			registered: [],
		},
	)
	const api = new FakeBrowserApi()
	api.reset()
	const logger = new LoggerStore(new ConfigStore())
	const fakeTask = { complete: vi.fn(), fail: vi.fn(), startSubtask: vi.fn() }
	fakeTask.startSubtask.mockReturnValue(fakeTask)

	const collection = new ServiceCollection()
	collection.add(
		svc(ProfileService.name, {
			...ROW_KEY_FAKE,
			getActiveProfile: async () => ({ id: "p1" }),
			onProfileDeleted: { add: () => {} },
			onActiveProfileChanged: new EventHandler(),
			getDeletionState: () => new ProfileDeletionState(),
			captureExecutionFence: async () => ({ profileId: "p1", epoch: 0 }),
			isFenceLive: () => true,
			getProfiles: async () => [{ id: "p1" }],
		}),
	)
	collection.add(
		svc(NetworkService.name, {
			getNetwork: async () => ({ ...NETWORK, profileId: "p1" }),
			registerChainPurgeSubscriber: () => {},
			onActiveNetworkChanged: new EventHandler(),
			isNetworkLive: async () => true,
			isChainQuarantined: async () => false,
			isChainLive: async () => true,
		}),
	)
	collection.add(svc(AccountService.name, { onAccountAdded: new EventHandler() }))
	const startNewTask = vi.fn(() => fakeTask)
	collection.add(svc(TaskService.name, { startNewTask }))
	const journal = opts.journal === "real" ? new OperationJournalService(logger, api) : undefined
	collection.add(journal ?? svc(OperationJournalService.name, (opts.journal as Record<string, unknown>) ?? {}))
	collection.add(
		svc(TOKEN_LIST_SERVICE_NAME, {
			getSnapshot: () => undefined,
			onListChanged: opts.onListChanged ?? new EventHandler(),
			onListedStatesChanged: opts.listedStatesChanged ?? new EventHandler(),
			awaitedEntries: () => opts.awaited ?? [],
			listedPushed: opts.listedPushed ?? (async () => {}),
		}),
	)
	const tokenService = new TokenService(logger, api, {
		pxeClientFactory: () => fake.client,
		seederOverrides: opts.seeder === false ? { enabled: false } : undefined,
	})
	collection.add(tokenService)
	await collection.start()
	return { tokenService, fake, api, fakeTask, startNewTask, journal }
}

describe("TokenService composition — in-process, no sandbox", () => {
	test("parseTokenInterface resolves + dedup-registers + extracts real candidates", async () => {
		const { tokenService, fake } = await makeHarness()

		const ti = await tokenService.parseTokenInterface(NETWORK.id, CONTRACT)

		expect(ti.contract).toBe(CONTRACT)
		// Real candidate extraction against the real Token artifact (bb-free, name-based).
		expect(ti.getNameFnCandidates.length).toBeGreaterThan(0)
		expect(ti.transferPublicFnCandidates.length).toBeGreaterThan(0)
		// getContracts() returned [] → the contract was registered exactly once.
		expect(fake.registerCalls).toHaveLength(1)
	})

	test("an address the PXE and the node hold no instance at refuses as ContractNotFoundError, before any registration", async () => {
		const { tokenService, fake } = await makeHarness({ instances: new Map(), artifacts: new Map(), registered: [] })
		await expect(tokenService.parseTokenInterface(NETWORK.id, CONTRACT)).rejects.toBeInstanceOf(ContractNotFoundError)
		expect(fake.registerCalls).toHaveLength(0)
	})

	test("a lookup the node could not answer keeps its own error, never ContractNotFoundError", async () => {
		const { tokenService, fake } = await makeHarness()
		const unreachable = new Error("fetch failed")
		fake.pxe.getContractInstance = async () => Promise.reject(unreachable)
		const refused = await tokenService.parseTokenInterface(NETWORK.id, CONTRACT).catch((err: unknown) => err)
		expect(refused).toBe(unreachable)
		expect(refused).not.toBeInstanceOf(ContractNotFoundError)
	})

	test.each<[ListedClassState, new () => Error]>([
		["pending", ListedClassPendingError],
		["failed", ListedClassDownloadError],
		["unrunnable", ListedClassUnrunnableError],
		["unlisted", UnsupportedContractClassError],
	])(
		"a class with no artifact whose listed state is %s refuses with its typed error, before any registration",
		async (state, refusal) => {
			const instances = new Map([[AztecAddress.fromStringUnsafe(CONTRACT).toString(), fakeTokenInstance()]])
			const { tokenService, fake } = await makeHarness({
				instances,
				artifacts: new Map(),
				listedStates: new Map([[CLASS_ID, state]]),
			})
			await expect(tokenService.parseTokenInterface(NETWORK.id, CONTRACT)).rejects.toBeInstanceOf(refusal)
			expect(fake.registerCalls).toHaveLength(0)
		},
	)

	test("Send's signed set is read from the PXE only once the list's last push landed there", async () => {
		let land!: () => void
		const landed = new Promise<void>((resolve) => {
			land = resolve
		})
		const { tokenService } = await makeHarness(
			{ instances: new Map(), artifacts: new Map(), registered: [], signedListedClasses: [CLASS_ID] },
			{ listedPushed: () => landed },
		)
		let answer: string[] | undefined
		const read = tokenService.getSignedListedClasses(NETWORK.id).then((classes) => {
			answer = classes
		})
		await new Promise((resolve) => setTimeout(resolve, 20))
		expect(answer).toBeUndefined()
		land()
		await read
		expect(answer).toEqual([CLASS_ID])
	})

	test("every list change reaches Send as an invalidation, with no seeder to announce it", async () => {
		const onListChanged = new EventHandler<TokenListSnapshot>()
		const { tokenService } = await makeHarness(undefined, { onListChanged, seeder: false })
		const heard: number[] = []
		tokenService.onSignedListChanged.add((sequence) => heard.push(sequence))
		onListChanged.invoke({ sequence: 7 } as TokenListSnapshot)
		onListChanged.invoke({ sequence: 7 } as TokenListSnapshot)
		expect(heard).toEqual([7, 7])
	})

	test("parseTokenInterface skips registration when already registered (dedup)", async () => {
		const { tokenService, fake } = await makeHarness({
			instances: new Map([[AztecAddress.fromStringUnsafe(CONTRACT).toString(), fakeTokenInstance()]]),
			artifacts: new Map([[CLASS_ID, TokenContractArtifact]]),
			registered: [AztecAddress.fromStringUnsafe(CONTRACT)],
		})

		await tokenService.parseTokenInterface(NETWORK.id, CONTRACT)
		expect(fake.registerCalls).toHaveLength(0) // getContracts() already lists it → no register
	})

	test("an address typed in upper case parses to the spelling a dApp call records, so its mint reads", async () => {
		const lettered = AztecAddress.fromNumberUnsafe(0xabcdef).toString()
		const { tokenService, fake } = await makeHarness({
			instances: new Map([[lettered, fakeTokenInstance(lettered)]]),
			artifacts: new Map([[CLASS_ID, TokenContractArtifact]]),
			registered: [AztecAddress.fromStringUnsafe(lettered)],
		})

		const ti = await tokenService.parseTokenInterface(NETWORK.id, `0x${lettered.slice(2).toUpperCase()}`)

		expect(ti.contract).toBe(lettered)
		expect(fake.registerCalls).toHaveLength(0)
		const token = { contract: ti.contract, classId: ti.classId, decimals: 6, symbol: "TST", hasDecimals: true }
		const mint = { contract: lettered, method: "mint_to_public", args: [CONTRACT, "1000000"], classId: CLASS_ID }
		expect(txAmount([mint], [token])).toEqual({ units: 1_000_000n, decimals: 6, symbol: "TST" })
	})
})

describe("TokenService.restore — shared numeric cursor (nextNumericId + restoreRows)", () => {
	const mkToken = (contract: string): Token =>
		({ id: 0, profileId: "p1", chainId: 1, contract, name: contract, symbol: contract, decimals: 18 }) as Token

	test("assigns a shared numeric cursor — ids are consecutive across the batch", async () => {
		const { tokenService } = await makeHarness()

		const restored = await tokenService.restore([mkToken("0xa"), mkToken("0xb"), mkToken("0xc")])

		expect(restored.every((r) => r.restoreError === undefined)).toBe(true)
		const ids = restored.map((r) => r.id)
		expect(ids[1]).toBe(ids[0] + 1)
		expect(ids[2]).toBe(ids[1] + 1)
		// The reassigned ids are what actually landed in the store.
		expect((await tokenService.getTokensRaw("p1")).map((t) => t.id).sort((a, b) => a - b)).toEqual(ids)
	})

	test("a failed row write records a restoreError STRING; its reserved id stays consumed", async () => {
		const { tokenService, api } = await makeHarness()
		// Fail only the first row's write, after its id reservation landed; the surviving rows must
		// still restore.
		const set = api.storage.local.set.bind(api.storage.local)
		let failed = false
		vi.spyOn(api.storage.local, "set").mockImplementation(async (items: Record<string, unknown>) => {
			if (!failed && Object.keys(items).some((key) => key.startsWith("nulo:core:tokens@"))) {
				failed = true
				throw new Error("disk full")
			}
			await set(items)
		})

		const [a, b, c] = await tokenService.restore([mkToken("0xa"), mkToken("0xb"), mkToken("0xc")])

		expect(a.restoreError).toBe("disk full")
		expect(typeof a.restoreError).toBe("string")
		expect(b.restoreError).toBeUndefined()
		expect(c.restoreError).toBeUndefined()
		expect([b.id, c.id]).toEqual([2, 3])
		expect((await tokenService.getTokensRaw("p1")).map((t) => t.contract).sort()).toEqual(["0xb", "0xc"])
	})
})

describe("TokenService seeding — composition (simulate-free slice)", () => {
	// The deep half of the seed flow (previewTokenMetadata → simulate) is
	// covered at the seeder-deps seam in seeder.test.ts — D2 keeps it out of
	// composition. This slice drives the REAL graph for everything else:
	// register-free pin reads, the seed-only persist path + journal labeling,
	// tombstone-on-delete, and the three seed-trigger hooks.
	const CUSD = FIXTURE_SEED.contract
	/** Chains the harness's network service reports quarantined. */
	const quarantined = new Set<number>()

	async function seedHarness(seederOverrides?: TokenServiceOptions["seederOverrides"]) {
		const fake = makeShallowPxeFake({
			instances: new Map([[AztecAddress.fromStringUnsafe(CONTRACT).toString(), fakeTokenInstance()]]),
			artifacts: new Map([[CLASS_ID, TokenContractArtifact]]),
			registered: [],
		})
		const api = new FakeBrowserApi()
		api.reset()
		const logger = new LoggerStore(new ConfigStore())
		const fakeTask = { complete: vi.fn(), fail: vi.fn(), startSubtask: vi.fn() }
		fakeTask.startSubtask.mockReturnValue(fakeTask)

		const onActiveProfileChanged = new EventHandler<{ id: string } | undefined>()
		const onActiveNetworkChanged = new EventHandler<unknown>()
		const onAccountAdded = new EventHandler<unknown>()
		const onListChanged = new EventHandler<TokenListSnapshot>()
		const journal = {
			createOperation: vi.fn(async (input: Record<string, unknown>) => ({ id: "op1", ...input })),
			transitionOperation: vi.fn(async () => {}),
			setOperationMeta: vi.fn(async () => {}),
			purgeForProfile: vi.fn(async () => {}),
		}

		const collection = new ServiceCollection()
		collection.add(
			svc(ProfileService.name, {
				...ROW_KEY_FAKE,
				getActiveProfile: async () => ({ id: "p1" }),
				onProfileDeleted: { add: () => {} },
				onActiveProfileChanged,
				getDeletionState: () => new ProfileDeletionState(),
				captureExecutionFence: async () => ({ profileId: "p1", epoch: 0 }),
			}),
		)
		collection.add(
			svc(NetworkService.name, {
				getNetwork: async () => NETWORK,
				getActiveNetwork: async () => NETWORK,
				registerChainPurgeSubscriber: () => {},
				onActiveNetworkChanged,
				isNetworkLive: async () => true,
				isChainQuarantined: async (_p: string, chainId: number) => quarantined.has(chainId),
				isChainLive: async () => true,
			}),
		)
		collection.add(svc(AccountService.name, { getAccounts: async () => [{ address: "0xacc1" }], onAccountAdded }))
		collection.add(svc(TaskService.name, { startNewTask: () => fakeTask }))
		collection.add(svc(OperationJournalService.name, journal))
		collection.add(
			svc(TOKEN_LIST_SERVICE_NAME, {
				getSnapshot: () => FIXTURE_LIST,
				onListChanged,
				onListedStatesChanged: new EventHandler(),
				awaitedEntries: () => [],
				listedPushed: async () => {},
			}),
		)
		const tokenService = new TokenService(logger, api, { pxeClientFactory: () => fake.client, seederOverrides })
		collection.add(tokenService)
		await collection.start()
		return { tokenService, fake, api, journal, onActiveProfileChanged, onActiveNetworkChanged, onAccountAdded, onListChanged }
	}

	const seedIface = (chainId: number, contract: string) => ({ chainId, contract, isComplete: true }) as unknown as TokenInterface

	test("pinned parse: matching class id registers once and returns the interface from THAT fetch", async () => {
		const { tokenService, fake } = await seedHarness()
		const ti = await tokenService.parseTokenInterface(NETWORK.id, CONTRACT, undefined, CLASS_ID)
		expect(ti.contract).toBe(CONTRACT)
		expect(fake.registerCalls).toHaveLength(1)
	})

	test("a seeded add stores the class its pinned parse matched", async () => {
		const { tokenService } = await seedHarness()
		const tokenInterface = await tokenService.parseTokenInterface(NETWORK.id, CONTRACT, undefined, CLASS_ID)

		await tokenService.addSeededToken({
			profileId: "p1",
			networkId: NETWORK.id,
			accountAddress: "0xacc1",
			tokenInterface,
			name: "Compressed USD",
			symbol: "cUSD",
			decimals: 6,
		})

		expect((await tokenService.getTokensRaw("p1", NETWORK.chainId))[0].classId).toBe(CLASS_ID)
	})

	test("pinned parse: class-id mismatch throws PinMismatchError BEFORE any PXE registration", async () => {
		const { tokenService, fake } = await seedHarness()
		await expect(tokenService.parseTokenInterface(NETWORK.id, CONTRACT, undefined, "0xNOTTHECLASS")).rejects.toThrow(PinMismatchError)
		expect(fake.registerCalls).toHaveLength(0)
	})

	test("addSeededToken persists the given snapshot with origin=seed journaling; idempotent", async () => {
		const { tokenService, journal } = await seedHarness()
		const input = {
			profileId: "p1",
			networkId: NETWORK.id,
			accountAddress: "0xacc1",
			tokenInterface: seedIface(NETWORK.chainId, CONTRACT),
			name: "Compressed USD",
			symbol: "cUSD",
			decimals: 6,
		}
		const info = await tokenService.addSeededToken(input)
		expect(info.symbol).toBe("cUSD")
		expect(info.decimals).toBe(6)

		expect(journal.createOperation).toHaveBeenCalledWith(
			expect.objectContaining({ kind: "token_import", origin: "seed", subtitle: "Default token", title: "cUSD" }),
		)
		expect(journal.transitionOperation).toHaveBeenLastCalledWith("op1", { stage: "succeeded" })

		const rows = await tokenService.getTokensRaw("p1", NETWORK.chainId)
		expect(rows).toHaveLength(1)
		expect(rows[0].name).toBe("Compressed USD")

		// Idempotency: a second call short-circuits before journaling.
		await tokenService.addSeededToken(input)
		expect(journal.createOperation).toHaveBeenCalledTimes(1)
		expect(await tokenService.getTokensRaw("p1", NETWORK.chainId)).toHaveLength(1)
	})

	test("(ORDERING PIN) a failed import journals 'failed' BEFORE the token lock releases", async () => {
		// The catch lives INSIDE the withLock closure: a queued token op must
		// never observe the operation mid-failure. If the catch ever moves
		// outside the lock, the queued op below runs before the journal write
		// and this ordering assertion reds.
		const { tokenService, journal } = await seedHarness()
		const events: string[] = []
		let releaseFailed!: () => void
		const failedGate = new Promise<void>((r) => {
			releaseFailed = r
		})
		let startQueued!: () => void
		const queuedStarted = new Promise<void>((r) => {
			startQueued = r
		})
		;(journal.transitionOperation as ReturnType<typeof vi.fn>).mockImplementation(async (...args: unknown[]) => {
			const stage = (args[1] as { stage: string }).stage
			if (stage === "simulating") {
				// We are UNDER the token lock now: let the test enqueue a second
				// locked op behind us, give it a beat to reach the lock queue,
				// then fail the import.
				startQueued()
				await new Promise((r) => setTimeout(r, 0))
				throw new Error("sim boom")
			}
			if (stage === "failed") {
				// The discriminator: the failed transition BLOCKS until the test
				// releases it. With the catch inside the closure, the token lock
				// is held through this await — the queued op below must stay
				// blocked while the gate is closed. A catch outside the lock
				// releases first and the mid-flight assertion reds.
				await failedGate
				events.push("journal:failed-complete")
			}
		})
		const failing = tokenService
			.addSeededToken({
				profileId: "p1",
				networkId: NETWORK.id,
				accountAddress: "0xacc1",
				tokenInterface: seedIface(NETWORK.chainId, CONTRACT),
				name: "Compressed USD",
				symbol: "cUSD",
				decimals: 6,
			})
			.catch(() => {})
		await queuedStarted
		const queued = tokenService.restore([]).then(() => events.push("queued-op:ran"))
		// Generous window for the queued op to (wrongly) slip in while the failed
		// transition is still pending — it must not.
		await new Promise((r) => setTimeout(r, 20))
		expect(events).toEqual([])
		releaseFailed()
		await Promise.all([failing, queued])
		expect(events).toEqual(["journal:failed-complete", "queued-op:ran"])
	})

	test("deleting a DEFAULT token writes the user tombstone marker", async () => {
		const { tokenService } = await seedHarness()
		const info = await tokenService.addSeededToken({
			profileId: "p1",
			networkId: NETWORK.id,
			accountAddress: "0xacc1",
			tokenInterface: seedIface(FIXTURE_SEED.chainId, CUSD),
			name: "Compressed USD",
			symbol: "cUSD",
			decimals: 6,
		})
		await tokenService.deleteToken(info.id)

		const marker = (await markerStore(fakeBrowser.storage.local).get("p1")) as Record<string, { outcome?: string }>
		expect(marker[`${FIXTURE_SEED.chainId}:${CUSD.toLowerCase()}`].outcome).toBe("deleted")
	})

	test("deleting a NON-default token tombstones it too, so a later list cannot seed it", async () => {
		const { tokenService } = await seedHarness()
		const info = await tokenService.addSeededToken({
			profileId: "p1",
			networkId: NETWORK.id,
			accountAddress: "0xacc1",
			tokenInterface: seedIface(NETWORK.chainId, CONTRACT),
			name: "Other",
			symbol: "OTH",
			decimals: 18,
		})
		await tokenService.deleteToken(info.id)
		const marker = (await markerStore(fakeBrowser.storage.local).get("p1")) as Record<string, { outcome?: string }>
		expect(marker[`${NETWORK.chainId}:${CONTRACT.toLowerCase()}`].outcome).toBe("deleted")
	})

	test("an unarmed TokenService seeds from the signed list, and an armed source that wrote nothing defers to it", async () => {
		// Every other seeding test injects `getSeeds` or drives the armed e2e
		// reader, so all of them would stay green if the production fallback
		// regressed to `async () => []` — which would silently stop seeding
		// defaults in a shipped wallet.
		for (const overrides of [undefined, { getSeeds: async () => undefined }]) {
			const { tokenService } = await seedHarness(overrides)
			const { seeder } = tokenService as unknown as { seeder: { deps: TokenSeederDeps } }
			expect(await seeder.deps.getSeeds()).toEqual([FIXTURE_SEED])
		}
	})

	test("a new list fences the seeder, and the seed version moves with the list's sequence", async () => {
		const listChanged = vi.spyOn(TokenSeeder.prototype, "listChanged").mockResolvedValue(undefined)
		vi.stubGlobal("chrome", { ...chrome, runtime: { ...chrome.runtime, getManifest: () => ({ version: "6.1.0" }) } })
		try {
			const { tokenService, onListChanged } = await seedHarness()
			const { seeder } = tokenService as unknown as { seeder: { getVersion: () => string } }
			expect(seeder.getVersion()).toBe("6.1.0+1")
			FIXTURE_LIST.sequence = 2
			onListChanged.invoke(FIXTURE_LIST)
			expect(listChanged).toHaveBeenCalledTimes(1)
			expect(seeder.getVersion()).toBe("6.1.0+2")
		} finally {
			FIXTURE_LIST.sequence = 1
			vi.unstubAllGlobals()
			listChanged.mockRestore()
		}
	})

	test("unlock + active-network-change + account-added all trigger a seed pass through the REAL init wiring", async () => {
		const runSpy = vi.spyOn(TokenSeeder.prototype, "run").mockResolvedValue(undefined)
		try {
			const { onActiveProfileChanged, onActiveNetworkChanged, onAccountAdded } = await seedHarness()
			onActiveProfileChanged.invoke({ id: "p1" })
			expect(runSpy).toHaveBeenCalledTimes(1)
			// Lock (undefined) must NOT trigger a pass.
			onActiveProfileChanged.invoke(undefined)
			expect(runSpy).toHaveBeenCalledTimes(1)
			onActiveNetworkChanged.invoke(NETWORK)
			expect(runSpy).toHaveBeenCalledTimes(2)
			// The one that was missing: both events above fire before a chain's
			// first account exists, so this is the only trigger that can seed a
			// fresh profile.
			onAccountAdded.invoke({ address: "0xacc1", chainId: NETWORK.chainId })
			expect(runSpy).toHaveBeenCalledTimes(3)
		} finally {
			runSpy.mockRestore()
		}
	})

	test("a fresh service graph with no popup connected: resumeSeeding runs a due default-token retry exactly once", async () => {
		// The previous service worker recorded an attempt and its retry time, then
		// died. Nothing but the boot-time resume exists in this one: no popup RPC, no
		// profile/network/account event.
		const seed = { ...FIXTURE_SEED, chainId: NETWORK.chainId }
		const markerKey = "nulo:core:token-seeded@p1"
		const seedKey = `${seed.chainId}:${seed.contract}`
		// The metadata read is simulate-backed (deep): stubbed at the service seam.
		const preview = vi.spyOn(TokenService.prototype, "previewTokenMetadata").mockRejectedValue(new Error("rpc down"))
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
		try {
			const { tokenService } = await seedHarness({ getSeeds: async () => [seed], getVersion: () => "1.0.0" })
			await fakeBrowser.storage.local.set({
				[markerKey]: JSON.stringify({ [seedKey]: { attempts: 1, nextAttemptAt: Date.now() - 1 } }),
			})
			await tokenService.resumeSeeding()
			await tokenService.resumeSeeding()
			expect(preview).not.toHaveBeenCalled()
			await advanceSeeders(1_000)
			expect(preview).toHaveBeenCalledTimes(1)
			const stored = (await markerStore(fakeBrowser.storage.local).get("p1")) as Record<string, { attempts: number }>
			expect(stored[seedKey].attempts).toBe(2)
			expect((await tokenService.getSeedStatus(seed.chainId)).entries).toEqual([
				expect.objectContaining({ contract: seed.contract, status: "pending" }),
			])
			const { seeder } = tokenService as unknown as { seeder: TokenSeeder }
			seeder.dispose()
		} finally {
			vi.useRealTimers()
			preview.mockRestore()
		}
	})

	test("a quarantined chain reads as one with no accounts: a due retry burns no attempt and runs nothing", async () => {
		const seed = { ...FIXTURE_SEED, chainId: NETWORK.chainId }
		const markerKey = "nulo:core:token-seeded@p1"
		const seedKey = `${seed.chainId}:${seed.contract}`
		const preview = vi.spyOn(TokenService.prototype, "previewTokenMetadata").mockRejectedValue(new Error("rpc down"))
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
		quarantined.add(NETWORK.chainId)
		try {
			const { tokenService } = await seedHarness({ getSeeds: async () => [seed], getVersion: () => "1.0.0" })
			await fakeBrowser.storage.local.set({
				[markerKey]: JSON.stringify({ [seedKey]: { attempts: 1, nextAttemptAt: Date.now() - 1 } }),
			})
			await tokenService.resumeSeeding()
			await tokenService.ensureSeeding()
			await advanceSeeders(120_000)
			expect(preview).not.toHaveBeenCalled()
			const stored = (await markerStore(fakeBrowser.storage.local).get("p1")) as Record<string, { attempts: number }>
			expect(stored[seedKey].attempts).toBe(1)
			const { seeder } = tokenService as unknown as { seeder: TokenSeeder }
			seeder.dispose()
		} finally {
			quarantined.clear()
			vi.useRealTimers()
			preview.mockRestore()
		}
	})

	test("purgeForProfile re-purges journals AFTER the seeder fence — a late seed's journal row cannot orphan", async () => {
		const { tokenService, journal } = await seedHarness()
		await tokenService.addSeededToken({
			profileId: "p1",
			networkId: NETWORK.id,
			accountAddress: "0xacc1",
			tokenInterface: seedIface(NETWORK.chainId, CONTRACT),
			name: "Compressed USD",
			symbol: "cUSD",
			decimals: 6,
		})
		// The coordinator purges journals BEFORE TokenService.purgeForProfile
		// runs; a seed committing in between creates a journal row nothing
		// later sweeps — unless this purge re-runs the journal purge itself.
		await tokenService.purgeForProfile("p1")
		expect(journal.purgeForProfile).toHaveBeenCalledWith("p1")
	})
})

describe("TokenService — a person's add of a contract whose listed file is not verified yet", () => {
	const ADDRESS = AztecAddress.fromStringUnsafe(CONTRACT).toString()
	const OTHER_CLASS = `0x${"c1a56".padStart(64, "0")}`
	async function harnessIn(state: ListedClassState | undefined) {
		const instances = new Map([[ADDRESS, fakeTokenInstance()]])
		const artifacts = new Map<string, ContractArtifact>(state === undefined ? [[CLASS_ID, TokenContractArtifact]] : [])
		const listedStates = new Map<string, ListedClassState>(state === undefined ? [] : [[CLASS_ID, state]])
		const listedStatesChanged = new EventHandler<void>()
		const h = await makeHarness({ instances, artifacts, listedStates }, { journal: "real", seeder: false, listedStatesChanged })
		const journal = h.journal as OperationJournalService
		const rows = () => journal.getOperations({ kind: "token_import", profileId: "p1" })
		return { ...h, journal, rows, instances, artifacts, listedStates, listedStatesChanged }
	}

	test("a class that runs now is ready, and nothing is kept", async () => {
		const { tokenService, rows } = await harnessIn(undefined)
		expect(await tokenService.parkTokenAdd("p1", NETWORK.id, "0xacct", CONTRACT)).toBe("ready")
		expect(await rows()).toEqual([])
	})

	test.each<ListedClassState>(["pending", "failed"])(
		"a file %s is kept once, sealed as the person's add, and only a failed one is downloaded again",
		async (state) => {
			const { tokenService, fake, rows } = await harnessIn(state)
			const retry = vi.spyOn(fake.client, "retryListedClass")
			expect(await tokenService.parkTokenAdd("p1", NETWORK.id, "0xacct", CONTRACT)).toBe("parked")
			expect(await tokenService.parkTokenAdd("p1", NETWORK.id, "0xacct", CONTRACT)).toBe("parked")
			const kept = await rows()
			expect(kept).toHaveLength(1)
			expect(kept[0]).toMatchObject({
				kind: "token_import",
				origin: "popup",
				networkId: NETWORK.id,
				accountAddress: "0xacct",
				contractAddress: ADDRESS,
				terminalAt: null,
				progress: { stage: "awaiting_contract", classId: CLASS_ID },
			})
			if (state === "failed") expect(retry).toHaveBeenCalledWith(CLASS_ID)
			else expect(retry).not.toHaveBeenCalled()
			await expect(tokenService.parkTokenAdd("p2", NETWORK.id, "0xacct", CONTRACT)).rejects.toThrow("unauthorized profile")
		},
	)

	test.each<[ListedClassState, new () => Error]>([
		["unrunnable", ListedClassUnrunnableError],
		["unlisted", UnsupportedContractClassError],
	])("a class %s is refused with its typed error, and nothing is kept", async (state, refusal) => {
		const { tokenService, rows } = await harnessIn(state)
		await expect(tokenService.parkTokenAdd("p1", NETWORK.id, "0xacct", CONTRACT)).rejects.toBeInstanceOf(refusal)
		expect(await rows()).toEqual([])
	})

	test.each(["a verified file announced", "a worker that starts after it verified"])(
		"%s finishes only under the class the row waited on: an address that now names another class fails its row",
		async (wake) => {
			const { tokenService, rows, instances, artifacts, listedStates, listedStatesChanged } = await harnessIn("pending")
			const pass = vi.spyOn((tokenService as unknown as { parkedAdds: ParkedAdds }).parkedAdds, "finishReady")
			await tokenService.parkTokenAdd("p1", NETWORK.id, "0xacct", CONTRACT)
			// The park's own pass ends while the file is still pending.
			await vi.waitFor(() => expect(pass).toHaveBeenCalledOnce())
			await pass.mock.results[0]?.value
			expect((await rows())[0]?.progress.stage).toBe("awaiting_contract")
			listedStates.set(CLASS_ID, "verified")
			artifacts.set(OTHER_CLASS, TokenContractArtifact)
			instances.set(ADDRESS, {
				...fakeTokenInstance(),
				currentContractClassId: { toString: () => OTHER_CLASS },
			} as unknown as ContractInstanceWithAddress)
			if (wake === "a worker that starts after it verified") await tokenService.resumeSeeding()
			else listedStatesChanged.invoke()
			await vi.waitFor(async () => expect((await rows())[0]?.progress.stage).toBe("failed"))
			const [refused] = await rows()
			expect(refused?.error?.kind).toBe(PARKED_REFUSAL.unsupported)
			expect(await tokenService.removeParkedAdd(refused?.id ?? "")).toBe(true)
			expect(await rows()).toEqual([])
		},
	)

	test("the list's tokens of an unverified class show from the list's words until it verifies, never one held or deleted; Retry downloads one again", async () => {
		const entry = (address: string, classId: string, symbol: string) => ({
			chainId: NETWORK.chainId,
			address,
			classId,
			symbol,
			decimals: 18,
			name: `Test ${symbol}`,
		})
		// The seeder's status names the extension version its markers were written under.
		vi.stubGlobal("chrome", {
			...globalThis.chrome,
			runtime: { ...globalThis.chrome.runtime, getManifest: () => ({ version: "1.0.0" }) },
		})
		const [waiting, failed, never] = [`0x${"a1".padStart(64, "0")}`, `0x${"a2".padStart(64, "0")}`, `0x${"a3".padStart(64, "0")}`]
		const { tokenService, fake } = await makeHarness(
			{
				listedStates: new Map<string, ListedClassState>([
					[waiting, "pending"],
					[failed, "failed"],
					[never, "unrunnable"],
				]),
			},
			{
				seeder: false,
				awaited: [
					entry("0xweth", waiting, "WETH"),
					entry("0xdai", failed, "DAI"),
					entry("0xold", never, "OLD"),
					entry("0xHELD", waiting, "HELD"),
					entry("0xgone", waiting, "GONE"),
				],
			},
		)
		await tokenService.restore([
			{ id: 0, profileId: "p1", chainId: NETWORK.chainId, contract: "0xheld", name: "Held", symbol: "HELD", decimals: 18 } as Token,
		])
		await (tokenService as unknown as { seeder: TokenSeeder }).seeder.markDeletedByUser("p1", NETWORK.chainId, "0xGONE")
		const { entries } = await tokenService.getSeedStatus(NETWORK.chainId)
		expect(entries.map((e) => [e.symbol, e.displayName, e.status])).toEqual([
			["WETH", "Test WETH", "downloading"],
			["DAI", "Test DAI", "download-failed"],
		])
		expect(await tokenService.retrySeed(NETWORK.chainId, "0xDAI")).toBe(true)
		expect(await fake.client.getListedClassState(failed)).toBe("pending")
	})
})
