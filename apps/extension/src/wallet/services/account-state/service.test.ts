/**
 * Tests for AccountStateService.getSendersAcrossActiveNetworks().
 *
 * Validates the OR-across-active-networks behavior used by the
 * contacts export to mark which contacts are senders. The test stubs
 * the per-network getSenders + the NetworkService dependency so the
 * PXE roundtrip stays out of scope; we only assert the OR + active-
 * status gating logic.
 */

import { STANDARD_AUTH_REGISTRY_ADDRESS } from "@aztec-labs/standard-contracts/auth-registry/constants"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import type { IService, ServiceCollection as ServiceCollectionType } from "@/wallet/base"
import { ServiceCollection } from "@/wallet/base"
import { LoggerStore } from "@/wallet/logger"
import { ConfigStore } from "@/wallet/config"
import { RecoveryModeError, SessionEndedError } from "@nulo/extension-messaging/errors"
import { assertWireArtifactClassId } from "@nulo/aztec-runtime/pxe"
import { NETWORK_SERVICE_NAME, type Network, NodeStatus } from "@/wallet/services/network/spec"
import { NetworkService } from "@/wallet/services/network/service"
import { FakeNodeFactory } from "@/core/testing/fake-node-factory"
import { FakeBrowserApi } from "@nulo/wallet-core/testing"
import { LOCAL_L1_CHAIN_ID } from "@/utils/chain-ids"
import { MAX_SEALABLE_TEXT_BYTES } from "@/utils/full-backup-helpers"
import { ACCOUNT_STATE_CAPS, normalizeAccountStateSlice } from "./normalize"
import { AccountStateService, SENDER_PROBE_TIMEOUT_MS } from "./service"
import { FakeFenceProfileService, LIVE_FENCE } from "./fence.fixtures"
import { svc } from "@/wallet/services/composition-harness"
import { PROFILE_SERVICE_NAME } from "@/wallet/services/profile/spec"
import { DAPP_SESSION_SERVICE_NAME } from "@/wallet/services/dapp-session/spec"

// The fixtures carry stub instances and artifacts; the class-id check has its own real-data tests.
vi.mock("@nulo/aztec-runtime/pxe", async (importOriginal) => ({
	...(await importOriginal<typeof import("@nulo/aztec-runtime/pxe")>()),
	assertWireArtifactClassId: vi.fn(async () => undefined),
}))

/** Minimal NetworkService fake — satisfies the methods
 *  AccountStateService.getSendersAcrossActiveNetworks needs. */
class FakeNetworkService implements IService {
	public static readonly name = NETWORK_SERVICE_NAME
	public readonly name = NETWORK_SERVICE_NAME

	public networks: Network[] = []
	public statuses: Map<string, NodeStatus> = new Map()

	public async start(): Promise<void> {}

	public async getNetworks(): Promise<Network[]> {
		return [...this.networks]
	}

	public async getNodeStatus(networkId: string): Promise<NodeStatus> {
		return this.statuses.get(networkId) ?? NodeStatus.Inactive
	}

	public async probeNodeStatus(networkId: string, _timeoutMs: number): Promise<NodeStatus> {
		return this.statuses.get(networkId) ?? NodeStatus.Inactive
	}
}

function makeNetwork(id: string, chainId: number): Network {
	return {
		id,
		chainId,
		name: `Net ${id}`,
		endpoints: [],
		primaryEndpointId: "primary",
	} as unknown as Network
}

describe("AccountStateService.backup", () => {
	test("the contracts every PXE boot registers are left out before their instance or artifact is read; a custom one is kept", async () => {
		const networkService = new FakeNetworkService()
		const services = new ServiceCollection()
		services.add(networkService)
		services.add(new FakeFenceProfileService())
		const accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
		networkService.networks = [{ ...makeNetwork("net-a", 7), endpoints: [{ id: "primary", rpcUrl: "https://a.example/" }] } as Network]
		networkService.statuses.set("net-a", NodeStatus.Active)
		const protocol = `0x${"00".repeat(31)}03`
		const custom = `0x${"07".repeat(32)}`
		vi.spyOn(accountStateService, "getSenders").mockResolvedValue([])
		vi.spyOn(accountStateService, "getContracts").mockResolvedValue([protocol, STANDARD_AUTH_REGISTRY_ADDRESS.toString(), custom])
		const classId = `0x${"0c".repeat(32)}`
		const instance = { currentContractClassId: { toString: () => classId } }
		const pxe = {
			getContractInstance: vi.fn(async () => instance),
			getContractArtifact: vi.fn(async () => ({ name: "Custom", functions: [], fileMap: {} })),
		}
		;(accountStateService as unknown as { pxeService: typeof pxe }).pxeService = pxe

		const slice = await accountStateService.backup()

		expect(slice).toEqual({
			format: 2,
			classes: [{ classId, artifact: { name: "Custom", functions: [], fileMap: {} } }],
			items: [{ networkId: "net-a", chainId: 7, senders: [], contracts: [{ address: custom, instance }] }],
		})
		expect(pxe.getContractInstance).toHaveBeenCalledTimes(1)
		expect(pxe.getContractArtifact).toHaveBeenCalledTimes(1)
	})

	test("each class's artifact is fetched once for the whole export and stored once, with no debug info", async () => {
		const networkService = new FakeNetworkService()
		const services = new ServiceCollection()
		services.add(networkService)
		services.add(new FakeFenceProfileService())
		const accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
		const live = (id: string, chainId: number) =>
			({ ...makeNetwork(id, chainId), endpoints: [{ id: "primary", rpcUrl: `https://${id}.example/` }] }) as Network
		networkService.networks = [live("net-a", 7), live("net-b", 9)]
		networkService.statuses.set("net-a", NodeStatus.Active)
		networkService.statuses.set("net-b", NodeStatus.Active)
		const [classA, classB] = [`0x${"0a".repeat(32)}`, `0x${"0b".repeat(32)}`]
		const address = (byte: string) => `0x${byte.repeat(32)}`
		const classOf: Record<string, string> = { "11": classA, "12": classA, "13": classA, "14": classB, "21": classA }
		vi.spyOn(accountStateService, "getSenders").mockResolvedValue([])
		vi.spyOn(accountStateService, "getContracts").mockImplementation(async (id) =>
			(id === "net-a" ? ["11", "12", "13", "14"] : ["21"]).map(address),
		)
		const compiled = (name: string) => ({
			name,
			functions: [{ name: "f", debugSymbols: "opcode locations", debug: { debugSymbols: {}, files: {} } }],
			fileMap: { 1: { source: "fn f() {}", path: "main.nr" } },
		})
		const pxe = {
			getContractInstance: vi.fn(async (_info: unknown, a: { toString(): string }) => ({
				currentContractClassId: { toString: () => classOf[a.toString().slice(2, 4)] },
			})),
			getContractArtifact: vi.fn(async (_info: unknown, id: { toString(): string }) =>
				compiled(id.toString() === classA ? "A" : "B"),
			),
		}
		;(accountStateService as unknown as { pxeService: typeof pxe }).pxeService = pxe

		const slice = (await accountStateService.backup()) as unknown as {
			classes: { classId: string; artifact: ReturnType<typeof compiled> }[]
			items: { contracts: unknown[] }[]
		}

		expect(slice.classes.map((c) => [c.classId, c.artifact.name])).toEqual([
			[classA, "A"],
			[classB, "B"],
		])
		expect(slice.items.map((i) => i.contracts.length)).toEqual([4, 1])
		expect(pxe.getContractArtifact).toHaveBeenCalledTimes(2)
		for (const { artifact } of slice.classes) {
			expect(artifact.fileMap).toEqual({})
			expect(artifact.functions).toEqual([{ name: "f", debugSymbols: "" }])
		}
	})

	test("each item names its chain beside the network id — the import rebinds by chain, never by the exported id", async () => {
		const networkService = new FakeNetworkService()
		const services = new ServiceCollection()
		services.add(networkService)
		services.add(new FakeFenceProfileService())
		const accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
		const live = { ...makeNetwork("net-a", 7), endpoints: [{ id: "primary", rpcUrl: "https://a.example/" }] } as Network
		networkService.networks = [live, makeNetwork("net-b", 9)]
		networkService.statuses.set("net-a", NodeStatus.Active)
		networkService.statuses.set("net-b", NodeStatus.Inactive)
		vi.spyOn(accountStateService, "getSenders").mockResolvedValue(["0xalice"])
		vi.spyOn(accountStateService, "getContracts").mockResolvedValue([])

		const slice = await accountStateService.backup()

		expect(slice).toEqual({
			format: 2,
			classes: [],
			items: [{ networkId: "net-a", chainId: 7, senders: [{ address: "0xalice" }], contracts: [] }],
		})
	})

	test("recovery mode OMITS the network's PXE state (injected at the PXE client, through the real viaPxe wrapper); any other PXE failure still aborts", async () => {
		const networkService = new FakeNetworkService()
		const services = new ServiceCollection()
		services.add(networkService)
		services.add(new FakeFenceProfileService())
		const accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
		const live = (id: string, chainId: number) =>
			({ ...makeNetwork(id, chainId), endpoints: [{ id: "primary", rpcUrl: `https://${id}.example/` }] }) as Network
		networkService.networks = [live("net-a", 7), live("net-b", 9)]
		networkService.statuses.set("net-a", NodeStatus.Active)
		networkService.statuses.set("net-b", NodeStatus.Active)
		// `getNetwork` is what getSenders/getContracts resolve the NetworkInfo through.
		;(networkService as unknown as { getNetwork: (id: string) => Promise<Network> }).getNetwork = async (id) =>
			networkService.networks.find((n) => n.id === id) as Network
		const pxe = {
			// The SW-side admission gate rejects BEFORE any offscreen round-trip; net-b is healthy.
			getSenders: vi.fn(async (info: { profileId: string; chainId: number }) => {
				if (info.chainId === 7) throw new RecoveryModeError()
				return [{ toString: () => "0xbob" }]
			}),
			getContracts: vi.fn(async () => []),
		}
		;(accountStateService as unknown as { pxeService: typeof pxe }).pxeService = pxe

		const slice = await accountStateService.backup()
		expect(slice).toEqual({
			format: 2,
			classes: [],
			items: [{ networkId: "net-b", chainId: 9, senders: [{ address: "0xbob" }], contracts: [] }],
		})

		// An unrelated failure is NOT swallowed — the export aborts with the opaque wrapper error.
		pxe.getContracts.mockRejectedValueOnce(new Error("boom"))
		await expect(accountStateService.backup()).rejects.toThrow("PXE request failed")
	})
})

describe("AccountStateService.backup over the network service's own status check", () => {
	test("an edited Local Network whose node answers travels as its own chain-0 item; a custom network answering for another chain stays out", async () => {
		const editedUrl = "http://localhost:18080"
		const factory = new FakeNodeFactory()
		factory.setOverrides(editedUrl, { getNodeInfo: async () => ({ l1ChainId: LOCAL_L1_CHAIN_ID, rollupVersion: 1 }) as never })
		const browserApi = new FakeBrowserApi()
		browserApi.reset()
		const networkService = new NetworkService(new LoggerStore(new ConfigStore()), browserApi, factory)
		Object.assign(networkService, { profileService: { getActiveProfile: async () => ({ id: "p1" }) }, initialized: true })
		const row = (id: string, kind: string, chainId: number) => ({
			id,
			profileId: "p1",
			chainId,
			l1ChainId: LOCAL_L1_CHAIN_ID,
			name: id,
			primaryEndpointId: "e1",
			endpoints: [{ id: "e1", rpcUrl: editedUrl }],
			kind,
		})
		await browserApi.storage.local.set({
			"nulo:core:networks@loc": JSON.stringify(row("loc", "local", 0)),
			"nulo:core:networks@cust": JSON.stringify(row("cust", "custom", 7)),
		})
		const services = new ServiceCollection()
		services.add(new FakeNetworkService())
		services.add(new FakeFenceProfileService())
		const accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
		const pxe = { getSenders: vi.fn(async () => [{ toString: () => "0xbob" }]), getContracts: vi.fn(async () => []) }
		Object.assign(accountStateService, { networkService, pxeService: pxe })

		const slice = await accountStateService.backup()

		expect(slice).toEqual({
			format: 2,
			classes: [],
			items: [{ networkId: "loc", chainId: 0, senders: [{ address: "0xbob" }], contracts: [] }],
		})
	})
})

/** A network id as the allocator writes it, so the import's remap cannot lengthen the part. */
const SEEDED_ID = "0a1b2c3d"

/** A backup whose slice serializes to exactly `units` code units: one Active network, one padded sender. */
async function backupSizedTo(units: number) {
	const networkService = new FakeNetworkService()
	const services = new ServiceCollection()
	services.add(networkService)
	services.add(new FakeFenceProfileService())
	const accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
	services.add(accountStateService)
	await services.start()
	networkService.networks = [{ ...makeNetwork(SEEDED_ID, 7), endpoints: [{ id: "primary", rpcUrl: "https://a.example/" }] } as Network]
	networkService.statuses.set(SEEDED_ID, NodeStatus.Active)
	const frame = JSON.stringify({
		format: 2,
		classes: [],
		items: [{ networkId: SEEDED_ID, chainId: 7, senders: [{ address: "" }], contracts: [] }],
	}).length
	vi.spyOn(accountStateService, "getSenders").mockResolvedValue(["a".repeat(units - frame)])
	vi.spyOn(accountStateService, "getContracts").mockResolvedValue([])
	const warn = vi.spyOn(accountStateService as unknown as { logWarn: (...a: unknown[]) => void }, "logWarn")
	return { backup: () => accountStateService.backup(), warn }
}

describe("AccountStateService.backup against the import's slice cap", () => {
	const CAP = ACCOUNT_STATE_CAPS.maxSliceCodeUnits

	test("a slice exactly at the cap is exported whole with the size warning, and the import keeps it", async () => {
		const { backup, warn } = await backupSizedTo(CAP)
		const items = await backup()
		expect(JSON.stringify(items).length).toBe(CAP)
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^backup: account-state slice is ${CAP} code units of ${CAP} `)))
		const imported = normalizeAccountStateSlice(JSON.parse(JSON.stringify(items)))
		// The padding is no valid address, so the import drops that one sender; the slice itself is kept.
		expect(imported.items.map((i) => i.networkId)).toEqual([SEEDED_ID])
		expect(imported.violations.map((v) => v.restoreError)).toEqual(["1 malformed sender/contract entries dropped"])
	})

	test("one code unit over the cap, the import discards the whole slice", () => {
		const over = [{ networkId: "net-a", chainId: 7, senders: [{ address: "" }], contracts: [] }]
		over[0].senders[0].address = "a".repeat(CAP + 1 - JSON.stringify(over).length)
		expect(JSON.stringify(over).length).toBe(CAP + 1)
		expect(normalizeAccountStateSlice(over)).toEqual({
			items: [],
			violations: [
				{ networkId: "(slice)", senders: [], contracts: [], restoreError: `account-state slice too large (${CAP + 1} code units)` },
			],
		})
	})
})

describe("AccountStateService.backup, contract code left out", () => {
	test("logs one line with the count, the sizes and each class's name, and no name that is not a short identifier", async () => {
		const networkService = new FakeNetworkService()
		const services = new ServiceCollection()
		services.add(networkService)
		services.add(new FakeFenceProfileService())
		const service = new AccountStateService(new LoggerStore(new ConfigStore()), undefined, async () => new Set<string>())
		services.add(service)
		await services.start()
		networkService.networks = [
			{ ...makeNetwork(SEEDED_ID, 7), endpoints: [{ id: "primary", rpcUrl: "https://a.example/" }] } as Network,
		]
		networkService.statuses.set(SEEDED_ID, NodeStatus.Active)
		const names = ["BigApp", `0x${"ab".repeat(32)}`, "two\nlines"]
		const classIds = names.map((_, i) => `0x${(i + 1).toString(16).padStart(64, "0")}`)
		const addresses = names.map((_, i) => `0x${(i + 0x200).toString(16).padStart(64, "0")}`)
		const field = (hex: string) => ({ toString: () => hex, toJSON: () => hex })
		vi.spyOn(service, "getSenders").mockResolvedValue([])
		vi.spyOn(service, "getContracts").mockResolvedValue(addresses)
		;(service as unknown as { pxeService: unknown }).pxeService = {
			getContractInstance: async (_info: unknown, a: { toString(): string }) => ({
				address: a.toString(),
				currentContractClassId: field(classIds[addresses.indexOf(a.toString())]),
			}),
			getContractArtifact: async (_info: unknown, id: { toString(): string }) => {
				const i = classIds.indexOf(id.toString())
				return { name: names[i], functions: [], pad: "p".repeat(3000 - 1000 * i) }
			},
		}
		const warn = vi.spyOn(service as unknown as { logWarn: (...a: unknown[]) => void }, "logWarn")

		const part = await service.backup({ compactBytes: MAX_SEALABLE_TEXT_BYTES, prettyBytes: 0 })
		expect((part as { classes: unknown[] }).classes).toEqual([])
		expect(warn).toHaveBeenCalledTimes(1)
		const line = warn.mock.calls[0][0] as string
		expect(line).toMatch(
			/^backup: contract code of 3 class\(es\), \d+ code units, left out of the account-state part \(\d+ of 41943040, 3 contract\(s\)\): BigApp=\d+, \(unnamed\)=\d+, \(unnamed\)=\d+$/,
		)
		expect(line).not.toContain("0x")
	})
})

describe("AccountStateService.getSendersAcrossActiveNetworks", () => {
	let networkService: FakeNetworkService
	let accountStateService: AccountStateService
	let services: ServiceCollectionType
	let logger: LoggerStore

	beforeEach(async () => {
		networkService = new FakeNetworkService()
		logger = new LoggerStore(new ConfigStore())

		services = new ServiceCollection()
		services.add(networkService)
		services.add(new FakeFenceProfileService())
		accountStateService = new AccountStateService(logger)
		services.add(accountStateService)
		await services.start()
		// The retrying status check can hold a stalled endpoint for minutes: the read must never wait on it.
		vi.spyOn(networkService, "getNodeStatus").mockImplementation(() => new Promise<never>(() => {}))
	})

	afterEach(() => {
		vi.useRealTimers()
		expect(networkService.getNodeStatus).not.toHaveBeenCalled()
	})

	test("returns empty list when no networks are configured", async () => {
		networkService.networks = []
		const result = await accountStateService.getSendersAcrossActiveNetworks()
		expect(result).toEqual([])
	})

	test("returns empty list when no networks are Active", async () => {
		networkService.networks = [makeNetwork("net-a", 1), makeNetwork("net-b", 2)]
		networkService.statuses.set("net-a", NodeStatus.Inactive)
		networkService.statuses.set("net-b", NodeStatus.Inactive)
		// Stub getSenders so even if called we'd see it (we shouldn't).
		const getSendersSpy = vi.spyOn(accountStateService, "getSenders").mockResolvedValue([])

		const result = await accountStateService.getSendersAcrossActiveNetworks()
		expect(result).toEqual([])
		expect(getSendersSpy).not.toHaveBeenCalled()
	})

	test("returns union of senders from Active networks", async () => {
		networkService.networks = [makeNetwork("net-a", 1), makeNetwork("net-b", 2)]
		networkService.statuses.set("net-a", NodeStatus.Active)
		networkService.statuses.set("net-b", NodeStatus.Active)
		vi.spyOn(accountStateService, "getSenders").mockImplementation(async (id: string) => {
			if (id === "net-a") return ["0xalice", "0xbob"]
			if (id === "net-b") return ["0xbob", "0xcarol"]
			return []
		})

		const result = await accountStateService.getSendersAcrossActiveNetworks()
		expect(new Set(result)).toEqual(new Set(["0xalice", "0xbob", "0xcarol"]))
	})

	test("skips Inactive networks but includes Active ones", async () => {
		networkService.networks = [makeNetwork("net-a", 1), makeNetwork("net-b", 2), makeNetwork("net-c", 3)]
		networkService.statuses.set("net-a", NodeStatus.Active)
		networkService.statuses.set("net-b", NodeStatus.Inactive)
		networkService.statuses.set("net-c", NodeStatus.Active)
		const getSendersSpy = vi.spyOn(accountStateService, "getSenders").mockImplementation(async (id: string) => {
			if (id === "net-a") return ["0xalice"]
			if (id === "net-b") return ["0xbob"]
			if (id === "net-c") return ["0xcarol"]
			return []
		})

		const result = await accountStateService.getSendersAcrossActiveNetworks()
		expect(new Set(result)).toEqual(new Set(["0xalice", "0xcarol"]))
		expect(getSendersSpy).not.toHaveBeenCalledWith("net-b")
	})

	test("getSenders failure on one network does not abort the export", async () => {
		networkService.networks = [makeNetwork("net-a", 1), makeNetwork("net-b", 2)]
		networkService.statuses.set("net-a", NodeStatus.Active)
		networkService.statuses.set("net-b", NodeStatus.Active)
		vi.spyOn(accountStateService, "getSenders").mockImplementation(async (id: string) => {
			if (id === "net-a") return ["0xalice"]
			if (id === "net-b") throw new Error("PXE flake")
			return []
		})

		const result = await accountStateService.getSendersAcrossActiveNetworks()
		// net-b is silently skipped; the user gets a partial truth.
		expect(new Set(result)).toEqual(new Set(["0xalice"]))
	})

	test("dedupes networks that share the same chainId", async () => {
		// Two `NetworkRow`s pointing at the same chainId (different
		// endpoints — the network model allows multiple endpoints per
		// chain). Only one of them should be queried.
		networkService.networks = [makeNetwork("net-a-1", 1), makeNetwork("net-a-2", 1), makeNetwork("net-b", 2)]
		networkService.statuses.set("net-a-1", NodeStatus.Active)
		networkService.statuses.set("net-a-2", NodeStatus.Active)
		networkService.statuses.set("net-b", NodeStatus.Active)
		const getSendersSpy = vi.spyOn(accountStateService, "getSenders").mockImplementation(async () => ["0xalice"])

		await accountStateService.getSendersAcrossActiveNetworks()
		// chainId 1 is queried once, chainId 2 once = 2 calls total.
		expect(getSendersSpy).toHaveBeenCalledTimes(2)
	})

	test("every network's probe starts at once, with the limit, so two probes that take it all cost one limit", async () => {
		vi.useFakeTimers()
		networkService.networks = [makeNetwork("net-a", 1), makeNetwork("net-b", 2)]
		const probe = vi
			.spyOn(networkService, "probeNodeStatus")
			.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(NodeStatus.Active), SENDER_PROBE_TIMEOUT_MS)))
		vi.spyOn(accountStateService, "getSenders").mockImplementation(async (id: string) => [`0x${id}`])

		let result: string[] | undefined
		void accountStateService.getSendersAcrossActiveNetworks().then((senders) => {
			result = senders
		})
		await vi.advanceTimersByTimeAsync(0)
		expect(probe.mock.calls).toEqual([
			["net-a", SENDER_PROBE_TIMEOUT_MS],
			["net-b", SENDER_PROBE_TIMEOUT_MS],
		])
		await vi.advanceTimersByTimeAsync(SENDER_PROBE_TIMEOUT_MS)
		expect(result).toEqual(["0xnet-a", "0xnet-b"])
	})

	test("a wrong chain or a probe that throws skips only its network", async () => {
		networkService.networks = [makeNetwork("net-a", 1), makeNetwork("net-b", 2), makeNetwork("net-c", 3)]
		networkService.statuses.set("net-a", NodeStatus.InvalidChain)
		networkService.statuses.set("net-c", NodeStatus.Active)
		const probe = networkService.probeNodeStatus.bind(networkService)
		vi.spyOn(networkService, "probeNodeStatus").mockImplementation(async (id, ms) => {
			if (id === "net-b") throw new Error("no such network")
			return probe(id, ms)
		})
		const getSendersSpy = vi.spyOn(accountStateService, "getSenders").mockImplementation(async (id: string) => [`0x${id}`])

		expect(await accountStateService.getSendersAcrossActiveNetworks()).toEqual(["0xnet-c"])
		expect(getSendersSpy.mock.calls).toEqual([["net-c"]])
	})
})

describe("AccountStateService.restore (nested restoreError normalization)", () => {
	let accountStateService: AccountStateService
	let services: ServiceCollectionType

	beforeEach(async () => {
		services = new ServiceCollection()
		services.add(new FakeNetworkService())
		services.add(new FakeFenceProfileService())
		accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
	})

	test("normalizes nested sender + contract restore errors to message strings", async () => {
		// A backup item whose networkId is absent from `networks` makes both
		// inner loops throw "Network not found"; the per-child catch stores the
		// normalized message STRING (via toRestoreError) — not a raw Error
		// object. (Contract entries need instance+artifact to pass the
		// normalizer's shape boundary.)
		const backup = [
			{
				networkId: "missing",
				senders: [{ address: "0x1" }],
				contracts: [{ address: "0x2", instance: { i: 1 }, artifact: { a: 1 } }],
			},
		] as unknown as Parameters<typeof accountStateService.restore>[0]

		const restored = await accountStateService.restore(backup, [], LIVE_FENCE)
		const item = restored.find((r) => r.networkId === "missing")
		expect(item?.senders[0]?.restoreError).toBe("Network not found")
		expect(item?.contracts[0]?.restoreError).toBe("Network not found")
		expect(typeof item?.senders[0]?.restoreError).toBe("string")
	})

	test("a registration failure logs its error as an argument, never inside the line", async () => {
		const warn = vi.spyOn(accountStateService as unknown as { logWarn: (...a: unknown[]) => void }, "logWarn")
		const backup = [{ networkId: "missing", senders: [{ address: "0x1" }], contracts: [] }] as unknown as Parameters<
			typeof accountStateService.restore
		>[0]

		const restored = await accountStateService.restore(backup, [], LIVE_FENCE)
		expect(restored.find((r) => r.networkId === "missing")?.senders[0]?.restoreError).toBe("Network not found")
		const registrationLines = warn.mock.calls.filter(([line]) => String(line).startsWith("restore: registration failed"))
		expect(registrationLines).toHaveLength(1)
		const [line, err] = registrationLines[0]
		expect(line).toBe("restore: registration failed on missing")
		expect(err).toBeInstanceOf(Error)
		expect((err as Error).message).toBe("Network not found")
	})

	test("a shape-malformed item (senders: null) becomes a bounded violation record, NOT an uncaught throw", async () => {
		// This runs AFTER finalizeRestore where rollback is suppressed — a checksum-valid but
		// malformed slice must not throw uncaught mid-iteration and strand a partial restore
		// The normalizer collapses it into top-level violation records
		// (previously a per-item restoreError that the error collector silently DROPPED —
		// the vanishing-malformed-item bug).
		const backup = [
			{ networkId: "n1", senders: null, contracts: [] },
			{ networkId: "n2", senders: [], contracts: undefined },
		] as unknown as Parameters<typeof accountStateService.restore>[0]

		const restored = await accountStateService.restore(backup, [], LIVE_FENCE)
		const violations = restored.filter(
			(r) => typeof r.restoreError === "string" && /malformed account-state item/.test(String(r.restoreError)),
		)
		expect(violations.map((v) => v.networkId).sort()).toEqual(["n1", "n2"])
		// The coerced items still come back (empty children, no error).
		expect(
			restored
				.filter((r) => !r.restoreError)
				.map((r) => r.networkId)
				.sort(),
		).toEqual(["n1", "n2"])
	})
})

describe("AccountStateService.restore (bounded)", () => {
	let networkService: FakeNetworkService
	let accountStateService: AccountStateService
	let logger: LoggerStore

	interface FakePxe {
		registerSender: ReturnType<typeof vi.fn>
		registerContract: ReturnType<typeof vi.fn>
	}
	let pxe: FakePxe

	// A network with a resolvable primary endpoint — `networkInfoFrom` needs it
	// before any register call can even be built.
	// Must pass the restore boundary's NetworkSchema filter (an invalid row
	// behaves as an absent network), so every schema-required field is real.
	const NET = {
		id: "net-a",
		profileId: "p1",
		chainId: 1,
		l1ChainId: 1,
		name: "Net net-a",
		endpoints: [{ id: "primary", rpcUrl: "http://localhost:9" }],
		primaryEndpointId: "primary",
	} as Network
	const sender = (i: number) => ({ address: `0x${String(i).padStart(2, "0").repeat(32)}` })
	const item = (senders: Array<{ address: string }>) => ({ networkId: "net-a", senders, contracts: [] })

	beforeEach(async () => {
		networkService = new FakeNetworkService()
		logger = new LoggerStore(new ConfigStore())
		const services = new ServiceCollection()
		services.add(networkService)
		services.add(new FakeFenceProfileService())
		accountStateService = new AccountStateService(logger)
		services.add(accountStateService)
		await services.start()
		pxe = {
			registerSender: vi.fn(async (_info: unknown, addr: { toString(): string }) => addr),
			registerContract: vi.fn(async () => undefined),
		}
		;(accountStateService as unknown as { pxeService: FakePxe }).pxeService = pxe
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	// Restore again hands over the live rows, and a URL saved before a rule tightened must not turn
	// its network into an absent one.
	test("a network holding a saved http://[::1] endpoint still restores through its primary", async () => {
		const legacy = { ...NET, endpoints: [...NET.endpoints, { id: "v6", rpcUrl: "http://[::1]:8080" }] } as Network
		const result = await accountStateService.restore([item([sender(1)])], [legacy], LIVE_FENCE)
		expect(result[0].restoreError).toBeUndefined()
		expect(pxe.registerSender).toHaveBeenCalledTimes(1)
	})

	test("registers every sender/contract when nothing fails and no deadline is set", async () => {
		const result = await accountStateService.restore([item([sender(1), sender(2)])], [NET], LIVE_FENCE)
		expect(pxe.registerSender).toHaveBeenCalledTimes(2)
		expect(result).toHaveLength(1)
		expect(result[0].restoreError).toBeUndefined()
		expect(result[0].senders.every((s) => !s.restoreError)).toBe(true)
	})

	/** Only `Date` is faked, so the budget moves when the first registration spends `ms`, never with the host's speed. */
	function firstRegistrationTakes(ms: number): void {
		vi.useFakeTimers({ toFake: ["Date"] })
		pxe.registerSender.mockImplementationOnce(async (_info: unknown, addr: { toString(): string }) => {
			vi.advanceTimersByTime(ms)
			return addr
		})
	}

	test("PER-LAUNCH deadline: a slow-but-successful first registration crossing the deadline stops the SECOND from ever launching", async () => {
		firstRegistrationTakes(30)
		const result = await accountStateService.restore([item([sender(1), sender(2), sender(3)])], [NET], LIVE_FENCE, 10)
		expect(pxe.registerSender).toHaveBeenCalledTimes(1)
		expect(result[0].senders).toHaveLength(1)
		expect(result[0].restoreError).toContain("ran out of time")
		expect(result[0].restoreError).toContain("2 registration(s) not attempted")
	})

	test("PER-LAUNCH deadline: a first registration inside the budget lets every later one launch", async () => {
		firstRegistrationTakes(5)
		const result = await accountStateService.restore([item([sender(1), sender(2), sender(3)])], [NET], LIVE_FENCE, 10)
		expect(pxe.registerSender).toHaveBeenCalledTimes(3)
		expect(result[0].restoreError).toBeUndefined()
	})

	test("deadline clamp floor: a hostile negative deadline skips everything without launching", async () => {
		const result = await accountStateService.restore([item([sender(1)])], [NET], LIVE_FENCE, -5)
		expect(pxe.registerSender).not.toHaveBeenCalled()
		expect(result[0].restoreError).toContain("ran out of time")
	})

	test("connectivity fail-fast: a transport-shaped failure skips the network's REMAINING registrations without launching them", async () => {
		pxe.registerSender.mockRejectedValueOnce(new Error("Request to http://x timed out after 5000ms"))
		const result = await accountStateService.restore(
			[
				{
					networkId: "net-a",
					senders: [sender(1), sender(2)],
					contracts: [{ address: `0x${"07".repeat(32)}`, instance: { i: 1 }, artifact: { a: 1 } }],
				},
			] as never,
			[NET],
			LIVE_FENCE,
		)
		expect(pxe.registerSender).toHaveBeenCalledTimes(1)
		expect(pxe.registerContract).not.toHaveBeenCalled()
		expect(result[0].senders[0].restoreError).toContain("timed out")
		expect(result[0].senders[1].restoreError).toBe("Skipped: couldn't reach the network")
		expect(result[0].contracts[0].restoreError).toBe("Skipped: couldn't reach the network")
	})

	test("a payload-shaped failure does NOT fail-fast the rest", async () => {
		pxe.registerSender.mockRejectedValueOnce(new Error("Invalid artifact: missing function abi"))
		const result = await accountStateService.restore([item([sender(1), sender(2)])], [NET], LIVE_FENCE)
		expect(pxe.registerSender).toHaveBeenCalledTimes(2)
		expect(result[0].senders[0].restoreError).toContain("Invalid artifact")
		expect(result[0].senders[1].restoreError).toBeUndefined()
	})

	test("malformed slice content becomes bounded violation records, never a throw", async () => {
		const result = await accountStateService.restore(
			[null, { networkId: "net-a", senders: null, contracts: [] }] as never,
			[NET],
			LIVE_FENCE,
		)
		expect(result.some((r) => String(r.restoreError).includes("malformed"))).toBe(true)
		expect(pxe.registerSender).not.toHaveBeenCalled()
	})

	test("a contract whose artifact fails the class-id check is refused alone; its sibling still registers", async () => {
		const MISMATCH = "Contract artifact doesn't match instance's current class id"
		const contract = (b: string) => ({ address: `0x${b.repeat(32)}`, instance: { i: b }, artifact: { a: b } })
		const [crafted, genuine] = [contract("07"), contract("08")]
		vi.mocked(assertWireArtifactClassId).mockRejectedValueOnce(new Error(MISMATCH))
		const result = await accountStateService.restore(
			[{ networkId: "net-a", senders: [], contracts: [crafted, genuine] }] as never,
			[NET],
			LIVE_FENCE,
		)
		expect(vi.mocked(assertWireArtifactClassId).mock.calls).toStrictEqual([
			[crafted.instance, crafted.artifact, expect.any(Function)],
			[genuine.instance, genuine.artifact, expect.any(Function)],
		])
		expect(pxe.registerContract).toHaveBeenCalledTimes(1)
		expect(pxe.registerContract).toHaveBeenCalledWith(expect.anything(), { instance: genuine.instance, artifact: genuine.artifact })
		expect(result[0].contracts).toStrictEqual([{ address: crafted.address, restoreError: MISMATCH }, { address: genuine.address }])
	})

	test("unknown network: per-child 'Network not found' errors, no dial, no fail-fast misclassification", async () => {
		const result = await accountStateService.restore(
			[{ networkId: "ghost", senders: [sender(1), sender(2)], contracts: [] }] as never,
			[NET],
			LIVE_FENCE,
		)
		expect(pxe.registerSender).not.toHaveBeenCalled()
		expect(result.at(-1)?.senders).toHaveLength(2)
		expect(result.at(-1)?.senders.every((s) => String(s.restoreError).includes("Network not found"))).toBe(true)
	})
})

describe("AccountStateService.restore (run fence)", () => {
	let profiles: FakeFenceProfileService
	let accountStateService: AccountStateService
	let pxe: { registerSender: ReturnType<typeof vi.fn>; registerContract: ReturnType<typeof vi.fn> }

	const NET = {
		id: "net-a",
		profileId: "p1",
		chainId: 1,
		l1ChainId: 1,
		name: "Net net-a",
		endpoints: [{ id: "primary", rpcUrl: "http://localhost:9" }],
		primaryEndpointId: "primary",
	} as Network
	const SUCCESSOR = { ...LIVE_FENCE, epoch: 1, session: 2 }
	const sender = (i: number) => ({ address: `0x${String(i).padStart(2, "0").repeat(32)}` })
	const contract = { address: `0x${"07".repeat(32)}`, instance: { i: 1 }, artifact: { a: 1 } }

	beforeEach(async () => {
		const services = new ServiceCollection()
		services.add(new FakeNetworkService())
		profiles = new FakeFenceProfileService()
		services.add(profiles)
		accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
		pxe = {
			registerSender: vi.fn(async (_info: unknown, addr: unknown) => addr),
			registerContract: vi.fn(async () => undefined),
		}
		;(accountStateService as unknown as { pxeService: typeof pxe }).pxeService = pxe
	})

	test("a live fence registers, every call carrying the incarnation read under it", async () => {
		const result = await accountStateService.restore(
			[{ networkId: "net-a", senders: [sender(1)], contracts: [contract] }] as never,
			[NET],
			LIVE_FENCE,
		)
		expect(result[0]).toEqual({ networkId: "net-a", senders: [sender(1)], contracts: [{ address: contract.address }] })
		expect(pxe.registerSender.mock.calls[0][0]).toMatchObject({ profileId: "p1", chainId: 1, pxeGeneration: "gen-1" })
		expect(pxe.registerContract.mock.calls[0][0]).toMatchObject({ profileId: "p1", pxeGeneration: "gen-1" })
	})

	test("a network row of another profile is treated as absent", async () => {
		const result = await accountStateService.restore(
			[{ networkId: "net-a", senders: [sender(1)], contracts: [] }] as never,
			[{ ...NET, profileId: "p2" }],
			LIVE_FENCE,
		)
		expect(pxe.registerSender).not.toHaveBeenCalled()
		expect(result[0].senders[0].restoreError).toBe("Network not found")
	})

	test("a same-id successor restored after the fence was issued gets nothing", async () => {
		profiles.live = SUCCESSOR
		profiles.generation = "gen-2"
		await expect(
			accountStateService.restore([{ networkId: "net-a", senders: [sender(1)], contracts: [] }] as never, [NET], LIVE_FENCE),
		).rejects.toThrow(SessionEndedError)
		expect(pxe.registerSender).not.toHaveBeenCalled()
	})

	test("a fence that dies mid-run refuses every later launch and records it", async () => {
		pxe.registerSender.mockImplementationOnce(async (_info: unknown, addr: unknown) => {
			profiles.live = undefined
			return addr
		})
		const result = await accountStateService.restore(
			[{ networkId: "net-a", senders: [sender(1), sender(2)], contracts: [] }] as never,
			[NET],
			LIVE_FENCE,
		)
		expect(pxe.registerSender).toHaveBeenCalledTimes(1)
		expect(result[0].senders[0]).toEqual(sender(1))
		expect(result[0].senders[1].restoreError).toBe(new SessionEndedError().message)
	})

	test("a delete and same-id re-import during the artifact check sends nothing under the successor", async () => {
		let release = () => {}
		vi.mocked(assertWireArtifactClassId).mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					release = resolve
				}),
		)
		const running = accountStateService.restore(
			[{ networkId: "net-a", senders: [], contracts: [contract] }] as never,
			[NET],
			LIVE_FENCE,
		)
		await vi.waitFor(() => expect(assertWireArtifactClassId).toHaveBeenCalled())
		profiles.live = SUCCESSOR
		profiles.generation = "gen-2"
		release()

		const result = await running
		expect(pxe.registerContract).not.toHaveBeenCalled()
		expect(result[0].contracts[0].restoreError).toBe(new SessionEndedError().message)
	})
})

describe("AccountStateService.addSender under a run fence", () => {
	const FENCE = { profileId: "p1", epoch: 0, session: 1, incarnation: "w1" }
	const SENDER = "0x01904dba18e847d163097ce15dcd8597e763fb11fe19ef1273d266d6e959ec4a"

	async function fencedService(profile: { assertRunFence: (f: unknown) => Promise<void>; isFenceLive: (f: unknown) => boolean }) {
		const services = new ServiceCollection()
		services.add(svc(PROFILE_SERVICE_NAME, profile))
		services.add(new FakeNetworkService())
		const accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
		const pxe = { registerSender: vi.fn(async (_info: unknown, addr: { toString(): string }) => addr) }
		const network = { ...makeNetwork("net-a", 7), endpoints: [{ id: "primary", rpcUrl: "https://a.example/" }] }
		Object.assign(accountStateService, { networkService: { getNetwork: async () => network }, pxeService: pxe })
		const logError = vi.spyOn(accountStateService as unknown as { logError: (...a: unknown[]) => void }, "logError")
		return { accountStateService, pxe, logError }
	}

	test.each([
		["refused by the fence check", { assertRunFence: async () => Promise.reject(new SessionEndedError()), isFenceLive: () => true }],
		["ended while the network was read", { assertRunFence: async () => {}, isFenceLive: () => false }],
	])("a session %s registers nothing, refuses as a stop and logs nothing at Error", async (_when, profile) => {
		const { accountStateService, pxe, logError } = await fencedService(profile)
		await expect(accountStateService.addSender("net-a", SENDER, FENCE)).rejects.toBeInstanceOf(SessionEndedError)
		expect(pxe.registerSender).not.toHaveBeenCalled()
		expect(logError).not.toHaveBeenCalled()
	})

	test("control: a live fence registers the sender", async () => {
		const { accountStateService, pxe } = await fencedService({ assertRunFence: async () => {}, isFenceLive: () => true })
		await expect(accountStateService.addSender("net-a", SENDER, FENCE)).resolves.toBe(SENDER)
		expect(pxe.registerSender).toHaveBeenCalledTimes(1)
	})

	test.each([
		["has ended is a stop, logged nothing at Error", false],
		["still holds is a PXE failure, logged at Error (control)", true],
	])("a PXE failure after which the session %s", async (_case, liveAfter) => {
		let live = true
		const { accountStateService, pxe, logError } = await fencedService({ assertRunFence: async () => {}, isFenceLive: () => live })
		pxe.registerSender.mockImplementationOnce(async () => {
			live = liveAfter
			throw new Error("store key unavailable")
		})
		const refused = await accountStateService.addSender("net-a", SENDER, FENCE).catch((e: unknown) => e)
		expect(refused instanceof SessionEndedError).toBe(!liveAfter)
		expect(logError).toHaveBeenCalledTimes(liveAfter ? 1 : 0)
	})
})

describe("AccountStateService.deleteSender gives back the apps' counts", () => {
	const FENCE = { profileId: "p1", epoch: 3, session: 1 }
	const SENDER = "0x01904dba18e847d163097ce15dcd8597e763fb11fe19ef1273d266d6e959ec4a"

	async function removalService(refund: () => Promise<void> = async () => {}, profileId = "p1") {
		const order: string[] = []
		const returnSenderRegistration = vi.fn(async (..._args: unknown[]) => {
			order.push("refund")
			await refund()
		})
		const services = new ServiceCollection()
		services.add(svc(PROFILE_SERVICE_NAME, { captureExecutionFence: async () => FENCE }))
		services.add(svc(DAPP_SESSION_SERVICE_NAME, { returnSenderRegistration }))
		services.add(new FakeNetworkService())
		const accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
		const removeSender = vi.fn(async () => {
			order.push("removeSender")
		})
		const network = { ...makeNetwork("net-a", 7), endpoints: [{ id: "primary", rpcUrl: "https://a.example/" }], profileId }
		Object.assign(accountStateService, { networkService: { getNetwork: async () => network }, pxeService: { removeSender } })
		accountStateService.onSenderDeleted.add(() => order.push("emit"))
		return { accountStateService, order, returnSenderRegistration }
	}

	test("refunds under the captured fence, by canonical address, before the PXE removal", async () => {
		const { accountStateService, order, returnSenderRegistration } = await removalService()
		await expect(accountStateService.deleteSender("net-a", SENDER.toUpperCase().replace("0X", "0x"))).resolves.toBeDefined()
		expect(order).toEqual(["refund", "removeSender", "emit"])
		expect(returnSenderRegistration).toHaveBeenCalledWith(FENCE, 7, SENDER)
	})

	test("a failed refund removes nothing, so the sender stays listed to remove again", async () => {
		const { accountStateService, order } = await removalService(async () => {
			throw new Error("storage unavailable")
		})
		await expect(accountStateService.deleteSender("net-a", SENDER)).rejects.toThrow("storage unavailable")
		expect(order).toEqual(["refund"])
	})

	test("a network of another profile than the fence's is refused before anything", async () => {
		const { accountStateService, order } = await removalService(undefined, "p2")
		await expect(accountStateService.deleteSender("net-a", SENDER)).rejects.toBeInstanceOf(SessionEndedError)
		expect(order).toEqual([])
	})
})

describe("AccountStateService.getContractRows", () => {
	const CUSTOM = `0x${"07".repeat(32)}`
	const PROTOCOL = `0x${"00".repeat(31)}02`
	const UNNAMED = `0x${"00".repeat(31)}05`
	const ORPHAN = `0x${"0b".repeat(32)}`

	async function rowsService(pxe: object) {
		const services = new ServiceCollection()
		services.add(new FakeNetworkService())
		services.add(new FakeFenceProfileService())
		const accountStateService = new AccountStateService(new LoggerStore(new ConfigStore()))
		services.add(accountStateService)
		await services.start()
		const network = { ...makeNetwork("net-a", 7), endpoints: [{ id: "primary", rpcUrl: "https://a.example/" }] }
		Object.assign(accountStateService, { networkService: { getNetwork: async () => network }, pxeService: pxe })
		return accountStateService
	}

	test("each listed contract reads its class from the PXE's store alone; the built-ins are marked, and named where known", async () => {
		const listed = [PROTOCOL, STANDARD_AUTH_REGISTRY_ADDRESS.toString(), UNNAMED, CUSTOM, ORPHAN].map((a) => ({ toString: () => a }))
		const pxe = {
			getContracts: vi.fn(async () => listed),
			getContractInstance: vi.fn(async (_info: unknown, address: { toString(): string }, _opts?: { pxeOnly?: boolean }) =>
				address.toString() === ORPHAN
					? undefined
					: { originalContractClassId: { toString: () => `class-of-${address.toString()}` } },
			),
		}
		const accountStateService = await rowsService(pxe)

		await expect(accountStateService.getContractRows("net-a")).resolves.toEqual([
			{ address: PROTOCOL, classId: `class-of-${PROTOCOL}`, builtIn: true, name: "Contract Instance Registry" },
			{
				address: STANDARD_AUTH_REGISTRY_ADDRESS.toString(),
				classId: `class-of-${STANDARD_AUTH_REGISTRY_ADDRESS.toString()}`,
				builtIn: true,
				name: "Auth Registry",
			},
			{ address: UNNAMED, classId: `class-of-${UNNAMED}`, builtIn: true },
			{ address: CUSTOM, classId: `class-of-${CUSTOM}`, builtIn: false },
			{ address: ORPHAN, builtIn: false },
		])
		expect(pxe.getContractInstance).toHaveBeenCalledTimes(listed.length)
		for (const call of pxe.getContractInstance.mock.calls) expect(call[2]).toEqual({ pxeOnly: true })
		// The backup's own read stays the bare list.
		await expect(accountStateService.getContracts("net-a")).resolves.toEqual([
			PROTOCOL,
			STANDARD_AUTH_REGISTRY_ADDRESS.toString(),
			UNNAMED,
			CUSTOM,
			ORPHAN,
		])
	})

	test("a failed instance read fails the whole list with the opaque error, its cause only in the log", async () => {
		const cause = new Error("store read failed")
		const pxe = {
			getContracts: vi.fn(async () => [{ toString: () => CUSTOM }]),
			getContractInstance: vi.fn(async () => Promise.reject(cause)),
		}
		const accountStateService = await rowsService(pxe)
		const logError = vi.spyOn(accountStateService as unknown as { logError: (...a: unknown[]) => void }, "logError")

		await expect(accountStateService.getContractRows("net-a")).rejects.toThrow("PXE request failed")
		// The line names no contract; the cause rides as its own argument, where the redactor reaches it.
		expect(logError.mock.calls).toEqual([["Failed to fetch registered contracts", cause]])
	})
})
