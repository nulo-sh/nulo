// @vitest-environment node

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

const compiledIn = vi.hoisted(() => new Map<string, unknown>())
vi.mock("./known-artifacts", () => ({
	loadProductionKnownArtifacts: async () => ({ artifacts: compiledIn, instances: new Map() }),
}))
vi.mock("./note-schemas", () => ({
	loadProductionNoteSchemas: async () => new Map<string, unknown>(),
}))

import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { jsonStringify } from "@aztec-labs/foundation/json-rpc"
import type { PXE } from "@aztec-labs/pxe/client/bundle"
import type { ContractInstanceWithAddress } from "@aztec-labs/stdlib/contract"
import type { ILogger } from "@nulo/wallet-core/logger"
import { FrozenSchnorrAccountArtifact } from "../account/frozen-artifact"
import { NuloAccount } from "../account/nulo-account"
import { ChainRuntime, endpointsKey, type NetworkInfo, type PxeFactory } from "./chain-runtime"
import { type IProfileReader, PxeService } from "./service"
import type { ListedArtifacts, ListedClassState } from "./listed-artifacts"
import { ContractArtifactSchema, contractArtifactFromBuffer, contractArtifactToBuffer } from "@aztec-labs/stdlib/abi"
import { withoutDebugInfo } from "./artifact-debug-info"
import {
	ListedClassDownloadError,
	ListedClassPendingError,
	ListedClassUnrunnableError,
	UnsupportedContractClassError,
} from "@nulo/extension-messaging/errors"
import { NO_ROUTE } from "./pxe-factory.testing"

const noopLogger: ILogger = { log: () => {} }
const noopProfiles: IProfileReader = {
	connect: async () => {},
	getProfiles: async () => [],
}
const network: NetworkInfo = {
	profileId: "p1",
	chainId: 31337,
	l1ChainId: 31337,
	endpoints: [{ id: "primary", rpcUrl: "http://localhost:8080" }],
}
const seed = Fr.fromHexString("0x0000000000000000000000000000000000000000000000000000000000000002")

function makeHarness(stored = new Map<string, unknown>(), listed?: ListedArtifacts) {
	const writes: string[] = []
	const registeredClasses: unknown[] = []
	const factory: PxeFactory = {
		createRoute: NO_ROUTE,
		createChainRuntime: async (n) => {
			const pxe = {
				getContractArtifact: async (id: Fr) => stored.get(id.toString()),
				registerContractClass: async (artifact: unknown) => {
					writes.push("registerContractClass")
					registeredClasses.push(artifact)
				},
				registerContract: async (instance: ContractInstanceWithAddress) => {
					writes.push("registerContract")
					return instance.address
				},
			} as unknown as PXE
			return new ChainRuntime(n.chainId, {} as never, pxe, endpointsKey(n.endpoints))
		},
	}
	const service = new PxeService(noopProfiles, noopLogger, factory, undefined, listed)
	;(service as unknown as { initialized: boolean }).initialized = true
	return { service, writes, registeredClasses }
}

/** The service parses the RPC wire form (hex strings), so serialize the real instance first. */
async function genuineInstance(): Promise<Record<string, unknown>> {
	const account = await NuloAccount.new(seed, noopLogger, "account")
	const instance = (account as unknown as { instance: ContractInstanceWithAddress }).instance
	return JSON.parse(jsonStringify(instance))
}
/** Same wire-form requirement for the artifact. */
const WIRE_ARTIFACT = JSON.parse(jsonStringify(FrozenSchnorrAccountArtifact))
const OTHER_ADDRESS = "0x000000000000000000000000000000000000000000000000000000000000ab12"

describe("PxeService.registerContract derives the address before writing", () => {
	beforeEach(() => {
		vi.stubGlobal("chrome", { runtime: { onMessage: { addListener: () => {} }, sendMessage: () => {} } })
	})
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	test("a genuine preimage/address pair registers the class, then the instance", async () => {
		const { service, writes } = makeHarness()
		await service.registerContract(network, { instance: (await genuineInstance()) as never, artifact: WIRE_ARTIFACT })
		expect(writes).toEqual(["registerContractClass", "registerContract"])
	})

	test("an address that does not derive from the preimage is rejected with NO write", async () => {
		const { service, writes } = makeHarness()
		const instance = await genuineInstance()
		const tampered = { ...instance, address: OTHER_ADDRESS }
		await expect(service.registerContract(network, { instance: tampered as never, artifact: WIRE_ARTIFACT })).rejects.toThrow(
			/registerContract address mismatch/,
		)
		expect(writes).toEqual([])
	})

	test("a current class id other than the original is rejected with NO write", async () => {
		const { service, writes } = makeHarness()
		const instance = await genuineInstance()
		const otherClass = { ...instance, currentContractClassId: new Fr(7n).toString() }
		await expect(service.registerContract(network, { instance: otherClass as never, artifact: WIRE_ARTIFACT })).rejects.toThrow(
			/registerContract class mismatch/,
		)
		expect(writes).toEqual([])
	})

	test("a tampered preimage field under the genuine address is rejected with NO write", async () => {
		const { service, writes } = makeHarness()
		const instance = await genuineInstance()
		const tampered = { ...instance, salt: new Fr(7n).toString() }
		await expect(service.registerContract(network, { instance: tampered as never })).rejects.toThrow(
			/registerContract address mismatch/,
		)
		expect(writes).toEqual([])
	})
})

describe("PxeService.registerContract writes the wallet's copy of a class it has one of", () => {
	beforeEach(() => {
		vi.stubGlobal("chrome", { runtime: { onMessage: { addListener: () => {} }, sendMessage: () => {} } })
	})
	afterEach(() => {
		compiledIn.clear()
		vi.unstubAllGlobals()
	})

	test("for a compiled-in class, the compiled-in copy is written, not the provided one", async () => {
		const instance = await genuineInstance()
		const ownCopy = { name: "the compiled-in copy" }
		compiledIn.set(String(instance.currentContractClassId), ownCopy)
		const { service, registeredClasses } = makeHarness()
		await service.registerContract(network, { instance: instance as never, artifact: WIRE_ARTIFACT })
		expect(registeredClasses).toHaveLength(1)
		expect(registeredClasses[0]).toBe(ownCopy)
	})

	test("for a class only the store holds, the stored copy is written", async () => {
		const instance = await genuineInstance()
		const stored = new Map<string, unknown>([[String(instance.currentContractClassId), FrozenSchnorrAccountArtifact]])
		const { service, registeredClasses } = makeHarness(stored)
		await service.registerContract(network, { instance: instance as never, artifact: WIRE_ARTIFACT })
		expect(registeredClasses).toHaveLength(1)
		expect(registeredClasses[0]).toBe(FrozenSchnorrAccountArtifact)
	})

	test("for a class the wallet has no copy of, the provided artifact is written (control)", async () => {
		const { service, registeredClasses } = makeHarness()
		await service.registerContract(network, { instance: (await genuineInstance()) as never, artifact: WIRE_ARTIFACT })
		expect(registeredClasses).toHaveLength(1)
		expect(registeredClasses[0]).not.toBe(FrozenSchnorrAccountArtifact)
		expect((registeredClasses[0] as { name: string }).name).toBe(FrozenSchnorrAccountArtifact.name)
	})
})

describe("PxeService.registerContract writes a listed class's signed copy or refuses", () => {
	beforeEach(() => {
		vi.stubGlobal("chrome", { runtime: { onMessage: { addListener: () => {} }, sendMessage: () => {} } })
	})
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	/** The account's class as a listed one, in `state` (each read takes the next of a sequence), its
	 *  verified file the frozen artifact without debug info, as the host serves it. */
	async function listedAs(...states: ListedClassState[]) {
		const signed = withoutDebugInfo(await ContractArtifactSchema.parseAsync(WIRE_ARTIFACT))
		const classId = (await genuineInstance()).originalContractClassId as string
		let reads = 0
		let current = states[0]
		const read = () => {
			current = states[Math.min(reads++, states.length - 1)]
			return current
		}
		const listed = {
			hasSet: () => true,
			known: async () => true,
			state: (id: string) => (id === classId ? read() : "unlisted"),
			settled: async (id: string) => (id === classId ? read() : "unlisted"),
			artifact: (id: string) => (id === classId && current === "verified" ? signed : undefined),
			verifiedArtifacts: () => (current === "verified" ? [[classId, signed]] : []),
		} as unknown as ListedArtifacts
		return { listed, signed, classId }
	}
	const altered = (change: "bytecode" | "flag" = "bytecode") => {
		const copy = JSON.parse(JSON.stringify(WIRE_ARTIFACT))
		if (change === "bytecode") copy.functions[0].bytecode = Buffer.from("altered").toString("base64")
		else copy.functions[0].isStatic = !copy.functions[0].isStatic
		return copy
	}

	test("before the host holds a class set, a supplied copy is refused and nothing is written", async () => {
		const unknown = { hasSet: () => false, known: async () => false, state: () => "unlisted" } as unknown as ListedArtifacts
		const { service, writes } = makeHarness(new Map(), unknown)
		const registering = service.registerContract(network, { instance: (await genuineInstance()) as never, artifact: altered() })
		await expect(registering).rejects.toBeInstanceOf(ListedClassPendingError)
		expect(writes).toEqual([])
	})

	test("before the host holds a class set, a class's state reads pending at once", async () => {
		const known = vi.fn(async () => false)
		const unknown = { hasSet: () => false, known, state: () => "unlisted" } as unknown as ListedArtifacts
		const { service } = makeHarness(new Map(), unknown)
		expect(await service.getListedClassState(`0x${"9".padStart(64, "0")}`)).toBe("pending")
		expect(known).not.toHaveBeenCalled()
	})

	test("a compiled-in class resolves without waiting for the host's first class set", async () => {
		const instance = await genuineInstance()
		const own = await ContractArtifactSchema.parseAsync(WIRE_ARTIFACT)
		compiledIn.set(instance.originalContractClassId as string, own)
		try {
			const known = vi.fn(async () => false)
			const unknown = { hasSet: () => false, known, state: () => "unlisted" } as unknown as ListedArtifacts
			const { service } = makeHarness(new Map(), unknown)
			expect(await service.getContractArtifact(network, instance.originalContractClassId as never)).toBe(own)
			expect(known).not.toHaveBeenCalled()
		} finally {
			compiledIn.clear()
		}
	})

	test("the wait for the first class set and for the class's file share one registration deadline", async () => {
		const { listed } = await listedAs("pending", "verified")
		const now = vi.spyOn(Date, "now").mockReturnValueOnce(1_000).mockReturnValueOnce(9_000)
		const settled = vi.spyOn(listed, "settled")
		const { service } = makeHarness(new Map(), listed)
		await service.registerContract(network, { instance: (await genuineInstance()) as never })
		now.mockRestore()
		expect(settled.mock.calls[0][1]).toBe(45_000 - 8_000)
	})

	test("before the host holds a class set, a copy in the store is never read back", async () => {
		const instance = await genuineInstance()
		const stored = new Map<string, unknown>([
			[instance.originalContractClassId as string, await ContractArtifactSchema.parseAsync(WIRE_ARTIFACT)],
		])
		const unknown = { hasSet: () => false, known: async () => false, state: () => "unlisted" } as unknown as ListedArtifacts
		const { service } = makeHarness(stored, unknown)
		expect(await service.getContractArtifact(network, instance.originalContractClassId as never)).toBeUndefined()
	})

	test("a supplied copy is never written: the signed one is, whether the supplied one differs or not", async () => {
		const { listed, signed } = await listedAs("verified")
		const { service, writes, registeredClasses } = makeHarness(new Map(), listed)
		await service.registerContract(network, { instance: (await genuineInstance()) as never, artifact: altered() })
		expect(writes).toEqual(["registerContractClass", "registerContract"])
		expect(registeredClasses).toEqual([signed])
	})

	test.each([
		["pending", ListedClassPendingError],
		["failed", ListedClassDownloadError],
		["unrunnable", ListedClassUnrunnableError],
	] as const)("a %s file refuses the registration with its typed error and writes nothing", async (state, error) => {
		const { listed } = await listedAs(state)
		const { service, writes } = makeHarness(new Map(), listed)
		await expect(
			service.registerContract(network, { instance: (await genuineInstance()) as never, artifact: WIRE_ARTIFACT }),
		).rejects.toBeInstanceOf(error)
		expect(writes).toEqual([])
	})

	test("a class the list no longer names takes the supplied copy, so a delisted class restores after a reset", async () => {
		const { listed } = await listedAs("unlisted")
		const { service, registeredClasses } = makeHarness(new Map(), listed)
		await service.registerContract(network, { instance: (await genuineInstance()) as never, artifact: WIRE_ARTIFACT })
		expect(registeredClasses).toHaveLength(1)
		expect((registeredClasses[0] as { name: string }).name).toBe(FrozenSchnorrAccountArtifact.name)
	})

	test.each(["bytecode", "flag"] as const)(
		"a store already holding a copy with another %s keeps the class unsupported there",
		async (change) => {
			const { listed, classId } = await listedAs("verified")
			const stored = new Map([[classId, await ContractArtifactSchema.parseAsync(altered(change))]])
			const { service, writes } = makeHarness(stored, listed)
			await expect(service.registerContract(network, { instance: (await genuineInstance()) as never })).rejects.toBeInstanceOf(
				UnsupportedContractClassError,
			)
			expect(writes).toEqual([])
		},
	)

	test("Send's set names a verified class this store holds in no other copy, and leaves out one it holds in another", async () => {
		const { listed, classId } = await listedAs("verified")
		const same = contractArtifactFromBuffer(contractArtifactToBuffer(await ContractArtifactSchema.parseAsync(WIRE_ARTIFACT)))
		const other = await ContractArtifactSchema.parseAsync(altered("flag"))
		const classes = async (stored: Map<string, unknown>) => makeHarness(stored as never, listed).service.getSignedListedClasses(network)
		expect(await classes(new Map())).toEqual([classId])
		expect(await classes(new Map([[classId, same]]))).toEqual([classId])
		expect(await classes(new Map([[classId, other]]))).toEqual([])
	})

	test("Send's set leaves out a class the list removed or moved while the store was read", async () => {
		const { signed, classId } = await listedAs("verified")
		const moved = withoutDebugInfo(await ContractArtifactSchema.parseAsync(WIRE_ARTIFACT))
		for (const after of [undefined, moved]) {
			let current: unknown = signed
			const listed = {
				state: () => "verified",
				artifact: (id: string) => (id === classId ? current : undefined),
				verifiedArtifacts: () => [[classId, signed]],
			} as unknown as ListedArtifacts
			const stored = new Map<string, unknown>()
			stored.get = () => {
				current = after
				return undefined
			}
			expect(await makeHarness(stored, listed).service.getSignedListedClasses(network)).toEqual([])
		}
	})

	test("a store holding the same copy, debug info and all, as its own store reads it back, keeps it", async () => {
		const { listed, classId } = await listedAs("verified")
		const roundTripped = contractArtifactFromBuffer(contractArtifactToBuffer(await ContractArtifactSchema.parseAsync(WIRE_ARTIFACT)))
		const { service, writes } = makeHarness(new Map([[classId, roundTripped]]), listed)
		await service.registerContract(network, { instance: (await genuineInstance()) as never })
		expect(writes).toEqual(["registerContract"])
	})

	test.each([
		["registerContract", "a class the list names", ["unlisted", "failed"], ListedClassDownloadError],
		["registerContractClass", "a class the list names", ["unlisted", "failed"], ListedClassDownloadError],
		["registerContract", "a class the list moves to another file", ["verified", "verified", "pending"], ListedClassPendingError],
		["registerContractClass", "a class the list moves to another file", ["verified", "verified", "pending"], ListedClassPendingError],
	] as const)("%s: %s while the registration waits for the write lock writes nothing", async (entry, _case, states, error) => {
		const { listed } = await listedAs(...states)
		const { service, writes } = makeHarness(new Map(), listed)
		const register =
			entry === "registerContract"
				? service.registerContract(network, { instance: (await genuineInstance()) as never, artifact: WIRE_ARTIFACT })
				: service.registerContractClass(network, WIRE_ARTIFACT as never)
		await expect(register).rejects.toBeInstanceOf(error)
		expect(writes).toEqual([])
	})
})
