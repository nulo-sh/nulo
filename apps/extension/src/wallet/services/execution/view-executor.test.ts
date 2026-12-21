/**
 * `ViewExecutor` — facade-parity pins for the transplanted read-only
 * dApp RPC family. Fast-path internals are pinned in `fast-path.test.ts`
 * and resolver behavior in `contract-resolver.test.ts`; these tests pin
 * the executor's routing and the security-relevant call shapes:
 *
 *   - the stub-account msgSender pin on the standard simulate path
 *     (real signing keys never enter PXE during dApp simulateTx)
 *   - the chain-identity rebind on getChainInfo
 *   - fast-path → standard fallback routing (split null / result null)
 *   - the metadata answers: session-bound instances, node-sourced publication
 */

import { describe, expect, test, vi } from "vitest"
import {
	ContractNotRegisteredError,
	InvalidWalletArgumentsError,
	ScopeViolationError,
	UnsupportedMethodError,
} from "@nulo/extension-messaging/errors"
import { ContractInitializationStatus, WalletSchema } from "@aztec-labs/aztec.js/wallet"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { BlockNumber } from "@aztec-labs/foundation/branded-types"
import { getSchemaReturnType } from "@aztec-labs/foundation/schemas"
import type { PackedPrivateEvent } from "@aztec-labs/pxe/client/bundle"
import { type AbiType, EventSelector, FunctionSelector, FunctionType } from "@aztec-labs/stdlib/abi"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import { BlockHash } from "@aztec-labs/stdlib/block"
import { TxHash, UtilityExecutionResult } from "@aztec-labs/stdlib/tx"
import { BaseWallet } from "@aztec-labs/wallet-sdk/base-wallet"
import { toJsonSafe } from "@/wallet/services/wallet-sdk/to-json-safe"
import { toAppFacingSimulationResult } from "./app-facing-results"
import { simulationFixture } from "./app-facing-results.fixtures"
import { ContractResolver } from "./contract-resolver"
import type { RunReads } from "./run-reads"
import { ViewExecutor, type ViewExecutorDeps } from "./view-executor"

const fastPathMocks = vi.hoisted(() => ({
	rehydrateOptimizablePrefix: vi.fn(),
	runFastPath: vi.fn(),
}))
vi.mock("./fast-path", () => fastPathMocks)

// Gas shaping is pinned by the structural fee fixtures; no-op here so
// plain-object txRequest fakes survive.
vi.mock("./fee/fee-strategy", async (importOriginal) => ({
	...(await importOriginal<object>()),
	suggestGasLimits: vi.fn(),
}))
vi.mock("./fee/embedded-fpc-cap", () => ({ applyEmbeddedFpcGasCap: vi.fn(async () => {}) }))

// Mock ONLY `findFunctionBySelector` — the name↔selector bind added to
// executeAztecExecuteUtility. `findFunctionByName` (executeSimulateUtility) and
// everything else in the module stay real.
const contractResolverMocks = vi.hoisted(() => ({ findFunctionBySelector: vi.fn() }))
vi.mock("./contract-resolver", async (importOriginal) => ({
	...(await importOriginal<object>()),
	findFunctionBySelector: contractResolverMocks.findFunctionBySelector,
}))

function addr(hex: string) {
	return { toString: () => hex } as never
}

const FENCE = { profileId: "p1", epoch: 0, session: 1 }
const SECOND = addr("0xsecond")

function makeHarness(overrides: Partial<ViewExecutorDeps> = {}) {
	const network = {
		id: "net-1",
		profileId: "p1",
		// The live pair below matches it: (1 ^ 6) >>> 0 === 7, and the exact L1 is 1.
		chainId: 7,
		l1ChainId: 1,
		endpoints: [{ id: "e1", rpcUrl: "http://primary" }],
		primaryEndpointId: "e1",
	} as never
	const node = {
		getNodeInfo: vi.fn(async () => ({ l1ChainId: 1, rollupVersion: 6 })),
		getContract: vi.fn(async (_address: AztecAddress): Promise<unknown> => undefined),
		getContractClass: vi.fn(async (_id: Fr): Promise<unknown> => undefined),
	}
	const account = {
		address: addr("0xacct"),
		ensureRegistered: vi.fn(async () => {}),
		requiresInitialization: vi.fn(async () => false),
	}
	const simulated = simulationFixture({ tail: "public", publicOutput: true }).result
	const pxe = {
		simulateTx: vi.fn(async () => simulated),
		executeUtility: vi.fn(async () => ({ result: [] })),
		getContracts: vi.fn(async () => []),
		registerContract: vi.fn(async () => {}),
		profileTx: vi.fn(async () => ({ kind: "profile" })),
	}
	const deps: ViewExecutorDeps = {
		planner: { processAztecJsPayload: vi.fn(async () => ({ actions: [], feePaymentMethod: 0, feeOptions: {} })) } as never,
		resolver: {} as never,
		txBuilder: {
			buildStandard: vi.fn(async () => ({
				txRequest: { kind: "txr" },
				node,
				pxe,
				account,
				scopes: [account.address, SECOND],
				network,
			})),
		} as never,
		pxeService: {
			getPXE: vi.fn(() => pxe),
			getContractArtifact: vi.fn(async () => undefined),
			getContractInstance: vi.fn(async () => undefined),
			getPrivateEvents: vi.fn(async () => []),
		} as never,
		profileService: {
			getActiveProfile: vi.fn(async () => ({ id: "p1" })),
			captureExecutionFence: vi.fn(async () => FENCE),
		} as never,
		networkService: {
			getNetwork: vi.fn(async () => network),
			getNode: vi.fn(async () => node),
			getNodeFor: vi.fn(async () => node),
		} as never,
		accountService: { getAccountContract: vi.fn(async () => account) } as never,
		contactService: { getContacts: vi.fn(async () => []) } as never,
		logDebug: vi.fn(),
		logError: vi.fn(),
		...overrides,
	}
	return { deps, network, node, account, pxe, simulated, executor: new ViewExecutor(deps) }
}

// The fast-path arm wraps accountAddress via the REAL AztecAddress.fromString.
const VALID_ADDR = `0x${"22".repeat(32)}`

function makeSimOp(overrides: Record<string, unknown> = {}) {
	return {
		kind: "aztec_simulateTx",
		networkId: "net-1",
		accountAddress: VALID_ADDR,
		exec: { calls: [] },
		opts: { from: addr(VALID_ADDR), additionalScopes: [] },
		...overrides,
	} as never
}

describe("ViewExecutor.executeSimulateTransaction", () => {
	test("scopes=[account.address], fee enforcement skipped, projected result shape", async () => {
		const { executor, pxe, account, simulated } = makeHarness()
		const result = await executor.executeSimulateTransaction({
			kind: "simulate_transaction",
			networkId: "net-1",
			accountAddress: "0xacct",
			actions: [],
		} as never)

		const simArgs = pxe.simulateTx.mock.calls[0] as unknown[]
		expect(simArgs[1]).toEqual({ simulatePublic: false, skipFeeEnforcement: true, scopes: [account.address] })
		expect(result).toEqual({
			gasUsed: simulated.gasUsed,
			privateReturn: simulated.getPrivateReturnValues(),
			publicReturn: simulated.getPublicReturnValues(),
		})
	})
})

describe("ViewExecutor.executeAztecSimulateTx", () => {
	test("opts.from mismatch rejected with the frozen message", async () => {
		const { executor } = makeHarness()
		const op = makeSimOp({ opts: { from: addr("0xother") } })
		await expect(executor.executeAztecSimulateTx(op)).rejects.toThrow("Invalid `opts.from`")
	})

	test("split=null routes to the standard path: stub-account msgSender + scopes pin, and the answer comes back reduced", async () => {
		fastPathMocks.rehydrateOptimizablePrefix.mockReturnValue(null)
		const extra = addr("0xextra")
		const { executor, deps, pxe, simulated } = makeHarness()
		const result = await executor.executeAztecSimulateTx(makeSimOp({ opts: { from: addr(VALID_ADDR), additionalScopes: [extra] } }))

		expect(result).toEqual(toAppFacingSimulationResult(simulated))
		expect(result).not.toEqual(simulated)

		expect(fastPathMocks.runFastPath).not.toHaveBeenCalled()
		const simArgs = pxe.simulateTx.mock.calls[0] as unknown[]
		const build = (deps.txBuilder.buildStandard as ReturnType<typeof vi.fn>).mock.calls[0] as unknown[]
		expect((build[0] as { opts: { additionalScopes: unknown[] } }).opts.additionalScopes).toEqual([extra])
		const { scopes } = await (deps.txBuilder.buildStandard as ReturnType<typeof vi.fn>).mock.results[0].value
		expect((simArgs[1] as { scopes: unknown[] }).scopes).toBe(scopes)
		// THE PIN (defense-in-depth): third arg = stubAccountAddresses — the
		// simulated account is the stubbed pass-through; real signing keys
		// never enter PXE during a dApp simulateTx.
		expect(simArgs[2]).toEqual(["0xacct"])
	})

	test("the standard simulation builds under a run that is closed once it answers, or fails", async () => {
		const { executor, deps, pxe } = makeHarness()
		const op = () => makeSimOp({ opts: { from: addr(VALID_ADDR), additionalScopes: [addr(VALID_ADDR)] } })
		await executor.executeAztecSimulateTx(op())
		pxe.simulateTx.mockRejectedValueOnce(new Error("simulation failed"))
		await expect(executor.executeAztecSimulateTx(op())).rejects.toThrowError("simulation failed")

		// A closed run keeps nothing: it fetches an artifact every time it is asked.
		for (const call of (deps.txBuilder.buildStandard as ReturnType<typeof vi.fn>).mock.calls) {
			const fetch = vi.fn(async (): Promise<[string, never]> => ["class", {} as never])
			const reads = call[5] as RunReads
			await reads.artifact("class", fetch)
			await reads.artifact("class", fetch)
			expect(fetch).toHaveBeenCalledTimes(2)
		}
	})

	test("fast path result=null falls back to the standard path", async () => {
		fastPathMocks.rehydrateOptimizablePrefix.mockReturnValue({ optimizableCalls: [], remainingRaw: [] })
		fastPathMocks.runFastPath.mockResolvedValue(null)
		const { executor, pxe, deps } = makeHarness()
		const calls = [
			{ name: "balance_of_public", to: "0x01", selector: "0x11" },
			{ name: "transfer", to: "0x01", selector: "0x22" },
		]
		await executor.executeAztecSimulateTx(makeSimOp({ exec: { calls } }))

		expect(fastPathMocks.runFastPath).toHaveBeenCalledTimes(1)
		expect(pxe.simulateTx).toHaveBeenCalledTimes(1)
		// The standard path receives EVERY original call with its wire name intact — that is the
		// evidence `validateEncodedCallFn` re-checks after a fast-path fallback.
		const planned = (deps.planner.processAztecJsPayload as ReturnType<typeof vi.fn>).mock.calls[0][0] as { calls: unknown[] }
		expect(planned.calls).toEqual(calls)
	})

	test("a non-null fast path result comes back reduced; the merge gets the standard arm in full", async () => {
		fastPathMocks.rehydrateOptimizablePrefix.mockReturnValue({ optimizableCalls: [{}], remainingRaw: [] })
		const fastResult = simulationFixture({ tail: "public", publicOutput: true, appCallOffset: 1 }).result
		fastPathMocks.runFastPath.mockResolvedValue(fastResult)
		const { executor, pxe, simulated } = makeHarness()
		const result = await executor.executeAztecSimulateTx(makeSimOp())

		expect(result).toEqual(toAppFacingSimulationResult(fastResult))
		expect(result).not.toEqual(fastResult)
		expect(pxe.simulateTx).not.toHaveBeenCalled()
		const { runStandardArm } = fastPathMocks.runFastPath.mock.calls[0][0] as { runStandardArm: (calls: unknown[]) => Promise<unknown> }
		expect(await runStandardArm([])).toBe(simulated)
	})
})

describe("ViewExecutor builds under a fence captured at entry", () => {
	test("simulate_transaction and the standard aztec_simulateTx arm each hand the builder their capture", async () => {
		fastPathMocks.rehydrateOptimizablePrefix.mockReturnValue(null)
		const { executor, deps } = makeHarness()
		await executor.executeSimulateTransaction({
			kind: "simulate_transaction",
			networkId: "net-1",
			accountAddress: "0xacct",
			actions: [],
		} as never)
		await executor.executeAztecSimulateTx(makeSimOp())
		const builds = (deps.txBuilder.buildStandard as ReturnType<typeof vi.fn>).mock.calls as unknown[][]
		expect(builds.map((call) => call[1])).toEqual([FENCE, FENCE])
		expect(deps.profileService.captureExecutionFence).toHaveBeenCalledTimes(2)
	})

	test("a failed capture (locked) stops before any build", async () => {
		const { executor, deps } = makeHarness({
			profileService: {
				captureExecutionFence: vi.fn(async () => {
					throw new Error("Wallet locked")
				}),
			} as never,
		})
		await expect(
			executor.executeSimulateTransaction({
				kind: "simulate_transaction",
				networkId: "net-1",
				accountAddress: "0xacct",
				actions: [],
			} as never),
		).rejects.toThrow("Wallet locked")
		expect(deps.txBuilder.buildStandard).not.toHaveBeenCalled()
	})
})

describe("ViewExecutor.executeAztecGetChainInfo", () => {
	test("returns the live pair checked against the selected network, as two fields in wire order", async () => {
		const { executor } = makeHarness()
		const info = await executor.executeAztecGetChainInfo({ kind: "aztec_getChainInfo", networkId: "net-1" } as never)

		expect(Object.keys(info)).toEqual(["chainId", "version"])
		expect(info.chainId).toBeInstanceOf(Fr)
		expect(info.version).toBeInstanceOf(Fr)
		expect(info.chainId.toString()).toBe(`0x${"0".repeat(63)}1`)
		expect(info.version.toString()).toBe(`0x${"0".repeat(63)}6`)
	})

	test("a drifted live pair is refused, never reported to the dApp", async () => {
		const { executor, node } = makeHarness()
		node.getNodeInfo.mockResolvedValue({ l1ChainId: 1, rollupVersion: 2 })
		let refused: unknown
		try {
			await executor.executeAztecGetChainInfo({ kind: "aztec_getChainInfo", networkId: "net-1" } as never)
		} catch (error) {
			refused = error
		}
		expect((refused as Error).constructor).toBe(Error)
		expect((refused as Error).message).toBe(
			"Chain identity mismatch: selected network has chainId=7 but live node reports composite=3 (l1ChainId=1, rollupVersion=2). Refusing to sign/prove against a drifted endpoint.",
		)
	})
})

describe("ViewExecutor.executeAztecGetAddressBook", () => {
	test("a contact whose name reads as an address is answered with its own address as the name; any other name as stored", async () => {
		const shaped = "0x2f91d6a0c47e3b58e1a9d02c6f7400089a15d2c07f6e49b1a3d8c05e72f94a1b"
		const ana = "0x1d4c7a90b2e3f6081c5d9a2e7b4f03c6d8a1e5b29f7c0d4a6e3b8c1f5d2a9e07"
		const contacts = [
			{ id: "c1", profileId: "p1", name: "0x0c2b7e..4b5c", address: shaped, abbr: "0X" },
			{ id: "c2", profileId: "p1", name: "Ana", address: ana, abbr: "AN" },
		]
		const { executor } = makeHarness({ contactService: { getContacts: vi.fn(async () => contacts) } as never })

		const wire = JSON.parse(JSON.stringify(await executor.executeAztecGetAddressBook({ kind: "aztec_getAddressBook" } as never)))

		expect(wire).toEqual([
			{ alias: shaped, item: shaped },
			{ alias: "Ana", item: ana },
		])
		const parsed = getSchemaReturnType(WalletSchema.getAddressBook).parse(wire) as { alias: string }[]
		expect(parsed.map((entry) => entry.alias)).toEqual([shaped, "Ana"])
	})
})

describe("ViewExecutor.executeAztecGetPrivateEvents — the answer the dApp's SDK parses", () => {
	const ADDRESS: AbiType = {
		kind: "struct",
		path: "aztec::protocol_types::address::aztec_address::AztecAddress",
		fields: [{ name: "inner", type: { kind: "field" } }],
	}
	const EVENT: AbiType = {
		kind: "struct",
		path: "app::Deposited",
		fields: [
			{ name: "amount", type: { kind: "integer", sign: "unsigned", width: 128 } },
			{ name: "owner", type: ADDRESS },
			{ name: "delta", type: { kind: "integer", sign: "signed", width: 64 } },
			{ name: "open", type: { kind: "boolean" } },
			{ name: "tags", type: { kind: "array", length: 2, type: { kind: "field" } } },
		],
	}
	const OWNER = AztecAddress.fromBigIntUnsafe(0xa11cen)
	const SELECTOR = EventSelector.fromField(new Fr(0x5e1ec7edn))
	// As the dispatcher hands them on: the wire's own strings.
	const FILTER = { contractAddress: AztecAddress.fromBigIntUnsafe(0xc0n).toString(), scopes: [OWNER.toString()] }
	const metadataFor = (abiType: AbiType) => ({ eventSelector: SELECTOR.toString(), abiType, fieldNames: [] })
	const op = (abiType: AbiType) =>
		({ kind: "aztec_getPrivateEvents", networkId: "net-1", eventMetadata: metadataFor(abiType), eventFilter: FILTER }) as never

	function stored(packedEvent: Fr[], block: number): PackedPrivateEvent {
		return {
			packedEvent,
			l2BlockNumber: BlockNumber(block),
			l2BlockHash: BlockHash.random(),
			txHash: TxHash.random(),
			eventSelector: SELECTOR,
			randomness: Fr.random(),
		}
	}
	/** Sent as the response line sends it, and read back as the SDK's extension client reads it. */
	const sdkRead = (answer: unknown) =>
		getSchemaReturnType(WalletSchema.getPrivateEvents).parseAsync(JSON.parse(JSON.stringify(toJsonSafe(answer)))) as Promise<
			{ event: unknown; metadata: { l2BlockNumber: number; txHash: TxHash } }[]
		>
	function harnessWith(events: PackedPrivateEvent[]) {
		const harness = makeHarness()
		const getPrivateEvents = harness.deps.pxeService.getPrivateEvents as ReturnType<typeof vi.fn>
		getPrivateEvents.mockResolvedValue(events)
		return { ...harness, getPrivateEvents }
	}

	test("each event arrives decoded with the call's ABI and carries its block and tx, as the reference wallet answers", async () => {
		const events = [
			stored([new Fr(500n), OWNER.toField(), new Fr(2n ** 64n - 3n), new Fr(1n), new Fr(7n), new Fr(8n)], 27),
			stored([new Fr(9n), OWNER.toField(), new Fr(4n), Fr.ZERO, Fr.ZERO, new Fr(2n)], 31),
		]
		const { executor, getPrivateEvents } = harnessWith(events)

		const read = await sdkRead(await executor.executeAztecGetPrivateEvents(op(EVENT)))

		expect(getPrivateEvents).toHaveBeenCalledWith(expect.anything(), SELECTOR.toString(), FILTER)
		expect(read.map((entry) => entry.event)).toEqual([
			{ amount: 500n, owner: OWNER.toBigInt(), delta: -3n, open: true, tags: [7n, 8n] },
			{ amount: 9n, owner: OWNER.toBigInt(), delta: 4n, open: false, tags: [0n, 2n] },
		])
		expect(read.map((entry) => [entry.metadata.l2BlockNumber, entry.metadata.txHash.toString()])).toEqual(
			events.map((event) => [event.l2BlockNumber, event.txHash.toString()]),
		)
		const referenceWallet = { pxe: { getPrivateEvents: async () => events } } as unknown as BaseWallet
		const reference = await BaseWallet.prototype.getPrivateEvents.call(referenceWallet, metadataFor(EVENT) as never, FILTER as never)
		expect(read).toEqual(await sdkRead(reference))
	})

	test("no stored event answers an empty list", async () => {
		const { executor } = harnessWith([])
		expect(await sdkRead(await executor.executeAztecGetPrivateEvents(op(EVENT)))).toEqual([])
	})

	test("an ABI narrower than the stored event reads its leading fields, as the reference wallet does", async () => {
		const { executor } = harnessWith([stored([new Fr(5n), new Fr(6n)], 27)])
		const read = await sdkRead(await executor.executeAztecGetPrivateEvents(op({ kind: "field" })))
		expect(read.map((entry) => entry.event)).toEqual([5n])
	})

	async function refusalOf(run: Promise<unknown>): Promise<InvalidWalletArgumentsError> {
		try {
			await run
		} catch (error) {
			return error as InvalidWalletArgumentsError
		}
		throw new Error("expected a refusal")
	}
	function expectArgumentsRefusal(refused: InvalidWalletArgumentsError): void {
		expect(refused).toBeInstanceOf(InvalidWalletArgumentsError)
		expect(refused.message).toBe("Invalid arguments for wallet method: getPrivateEvents")
		expect([refused.details, refused.cause]).toEqual([undefined, undefined])
	}

	const SELECTOR_TYPE: AbiType = {
		kind: "struct",
		path: "aztec::protocol_types::abis::function_selector::FunctionSelector",
		fields: [{ name: "inner", type: { kind: "integer", sign: "unsigned", width: 32 } }],
	}
	test.each([
		["an ABI wider than the stored event", EVENT],
		// The decoder's own error quotes the field it could not hold.
		["an ABI whose type cannot hold a stored field", SELECTOR_TYPE],
	])("%s is refused as the dApp's arguments, with no cause", async (_label, abiType) => {
		const { executor } = harnessWith([stored([new Fr(2n ** 40n + 0x5ec7n)], 27)])
		expectArgumentsRefusal(await refusalOf(executor.executeAztecGetPrivateEvents(op(abiType))))
	})

	const EMPTY: AbiType = { kind: "struct", path: "app::Empty", fields: [] }
	const slots = (length: number, type: AbiType): AbiType => ({ kind: "array", length, type })
	const keyed = (name: string): AbiType => ({ kind: "struct", path: "app::Keyed", fields: [{ name, type: EMPTY }] })
	const nested = (
		depth: number,
		wrap = (type: AbiType): AbiType => ({ kind: "tuple", fields: [type] }),
		core: AbiType = { kind: "field" },
	) => Array.from({ length: depth }).reduce<AbiType>(wrap, core)

	test("an ABI at the value and key bounds decodes", async () => {
		const { executor } = harnessWith([stored([], 27)])
		// The array and its 255 empty structs.
		const atLeaves = await sdkRead(await executor.executeAztecGetPrivateEvents(op(slots(255, EMPTY))))
		// Eight keys of 126 characters serialize to 128 each, quotes included.
		const atKeys = await sdkRead(await executor.executeAztecGetPrivateEvents(op(slots(8, keyed("k".repeat(126))))))
		expect([atLeaves[0].event, atKeys[0].event].map((event) => (event as unknown[]).length)).toEqual([255, 8])
	})

	test.each([
		// Zero fields decode into this many empty structs: no stored event bounds it.
		["more values than the bound", slots(256, EMPTY)],
		// Each of the 9 slots holds 30 nested arrays, every one a value the decoder allocates.
		[
			"more nested arrays than the bound",
			slots(
				9,
				nested(30, (type) => slots(1, type), EMPTY),
			),
		],
		// A serialized answer repeats each key in every slot.
		["more key characters than the bound", slots(8, keyed("k".repeat(127)))],
		// Each character serializes to a six-character escape.
		["keys whose escapes pass the bound", keyed("\u0000".repeat(171))],
		// The decoder's `i < length` loop runs twice on each of these.
		["an array length that is not a whole number", slots(1.5, slots(1.5, slots(1.5, EMPTY)))],
		[
			"a struct key the decoder would take as the object's prototype",
			{
				kind: "struct",
				path: "app::Proto",
				fields: [
					{ name: "__proto__", type: ADDRESS },
					{ name: "toString", type: { kind: "field" } },
				],
			} as AbiType,
		],
		["nesting past the depth bound", nested(40)],
	])("an ABI with %s is refused before the PXE is read", async (_label, abiType) => {
		const { executor, getPrivateEvents } = harnessWith([stored([new Fr(1n), new Fr(2n)], 27)])
		expectArgumentsRefusal(await refusalOf(executor.executeAztecGetPrivateEvents(op(abiType))))
		expect(getPrivateEvents).not.toHaveBeenCalled()
	})
})

describe("ViewExecutor.executeAztecGetContractClassMetadata", () => {
	const CLASS_ID = Fr.random().toString()
	const run = (executor: ViewExecutor) =>
		executor.executeAztecGetContractClassMetadata({ kind: "aztec_getContractClassMetadata", networkId: "net-1", id: CLASS_ID } as never)

	test("publication is the node's answer; the artifact flag is the wallet's own", async () => {
		const { executor, deps, node } = makeHarness()
		node.getContractClass.mockResolvedValueOnce({ id: CLASS_ID })
		expect(await run(executor)).toEqual({ isContractClassPubliclyRegistered: true, isArtifactRegistered: false })
		expect(String(node.getContractClass.mock.calls[0]?.[0])).toBe(CLASS_ID)
		expect(deps.networkService.getNodeFor).toHaveBeenCalledWith(expect.objectContaining({ id: "net-1" }))
		expect(deps.networkService.getNode).not.toHaveBeenCalled()
	})

	test("a class the wallet holds but the node does not know is not published", async () => {
		const { executor } = makeHarness({
			pxeService: { getContractArtifact: vi.fn(async () => ({ kind: "artifact" })) } as never,
		})
		expect(await run(executor)).toEqual({ isContractClassPubliclyRegistered: false, isArtifactRegistered: true })
	})

	test("a node failure fails the call", async () => {
		const { executor, node } = makeHarness()
		node.getContractClass.mockRejectedValueOnce(new Error("node down"))
		await expect(run(executor)).rejects.toThrow("node down")
	})
})

describe("ViewExecutor.executeAztecGetContractMetadata", () => {
	const SESSION = `0x${"0a".repeat(32)}`
	const HIDDEN = `0x${"0b".repeat(32)}`
	const FRESH = `0x${"0c".repeat(32)}`
	const CONTRACT = `0x${"0d".repeat(32)}`
	const ids = (original: Fr, current: Fr = original) => ({ originalContractClassId: original, currentContractClassId: current })
	const stored = (address: string) => ({ address, ...ids(new Fr(1n)) })

	/** The store holds SESSION, HIDDEN (a hidden account row) and CONTRACT; FRESH is unknown. */
	function metadataHarness(nodeHas: Record<string, unknown> = {}) {
		const h = makeHarness({
			pxeService: {
				getContractInstance: vi.fn(async (_network: unknown, address: string) =>
					[SESSION, HIDDEN, CONTRACT].includes(address) ? stored(address) : undefined,
				),
				getContractArtifact: vi.fn(async () => ({ kind: "artifact" })),
			} as never,
			accountService: {
				getAccounts: vi.fn(async (_profileId: string, _chainId: number, all?: boolean) =>
					all ? [{ address: SESSION }, { address: HIDDEN }] : [{ address: SESSION }],
				),
			} as never,
		})
		h.node.getContract.mockImplementation(async (address: AztecAddress) => nodeHas[address.toString()])
		const read = (address: string, sessionAccounts: string[] = [SESSION]) =>
			h.executor.executeAztecGetContractMetadata({
				kind: "aztec_getContractMetadata",
				networkId: "net-1",
				address,
				sessionAccounts,
			} as never)
		return { ...h, read }
	}

	test("a profile account outside the session answers as an address the wallet never registered", async () => {
		const { read, deps, node } = metadataHarness()
		expect(await read(HIDDEN)).toEqual(await read(FRESH))
		expect(node.getContract.mock.calls.map(([address]) => address.toString())).toEqual([HIDDEN, FRESH])
		expect(deps.pxeService.getContractArtifact).not.toHaveBeenCalled()
		expect(deps.accountService.getAccounts).toHaveBeenCalledWith("p1", 7, true)
		expect(deps.networkService.getNodeFor).toHaveBeenCalledWith(expect.objectContaining({ id: "net-1" }))
		expect(deps.networkService.getNode).not.toHaveBeenCalled()
	})

	test("a session account returns its stored instance; publication is the node's answer", async () => {
		const { read } = metadataHarness()
		const meta = await read(SESSION)
		expect(meta.instance).toEqual(stored(SESSION))
		expect(meta.initializationStatus).toBe(ContractInitializationStatus.INITIALIZED)
		expect(meta.isContractPublished).toBe(false)
	})

	test("a stored contract the node reports upgraded is published and updated", async () => {
		const current = new Fr(2n)
		const { read } = metadataHarness({ [CONTRACT]: ids(new Fr(1n), current) })
		expect(await read(CONTRACT)).toEqual({
			instance: stored(CONTRACT),
			initializationStatus: ContractInitializationStatus.INITIALIZED,
			isContractPublished: true,
			isContractUpdated: true,
			updatedContractClassId: current,
		})
	})

	test("a node failure answers unpublished alike and logs no address", async () => {
		const { read, deps, node } = metadataHarness()
		node.getContract.mockImplementation(async (address: AztecAddress) => {
			throw new Error(`lookup failed for ${address.toString()}`)
		})
		const fresh = await read(FRESH)
		expect(await read(HIDDEN)).toEqual(fresh)
		expect(fresh.isContractPublished).toBe(false)
		expect(JSON.stringify(vi.mocked(deps.logDebug).mock.calls)).not.toMatch(/0b0b|0c0c/)
		expect(deps.logDebug).toHaveBeenCalled()
	})
})

describe("ViewExecutor.executeSimulateUtility / executeAztecExecuteUtility", () => {
	test("wallet locked → frozen error before any network access", async () => {
		const { executor, deps } = makeHarness({ profileService: { getActiveProfile: vi.fn(async () => undefined) } as never })
		await expect(executor.executeSimulateUtility({ kind: "simulate_utility", networkId: "net-1" } as never)).rejects.toThrow(
			"Wallet locked",
		)
		await expect(executor.executeAztecExecuteUtility({ kind: "aztec_executeUtility", networkId: "net-1" } as never)).rejects.toThrow(
			"Wallet locked",
		)
		expect(deps.networkService.getNetwork).not.toHaveBeenCalled()
	})

	function utilityHarness() {
		return makeHarness({
			resolver: {
				resolveInstance: vi.fn(async () => [null, { currentContractClassId: { toString: () => "class-1" } }]),
				resolveArtifact: vi.fn(async () => [null, {}]),
			} as never,
		})
	}

	function utilityOp(name: string) {
		return {
			kind: "aztec_executeUtility",
			networkId: "net-1",
			accountAddress: VALID_ADDR,
			// Every ABI-derived field lies, the stale `returnTypes` included: the bound call must ignore them all.
			call: {
				to: addr("0xtoken"),
				selector: addr("0xsel"),
				name,
				args: [],
				hideMsgSender: true,
				type: FunctionType.PUBLIC,
				isStatic: false,
				returnType: { kind: "boolean" },
				returnTypes: [{ kind: "field" }],
			},
			opts: { scopes: [] },
		} as never
	}

	test("rejects when call.name does not match the selector's real function — before PXE runs it", async () => {
		// dApp scoped for `symbol` sends the balance_of_private selector under
		// name "symbol". The bind must reject; the private read never happens.
		contractResolverMocks.findFunctionBySelector.mockResolvedValue({
			name: "balance_of_private",
			functionType: FunctionType.UTILITY,
			isStatic: true,
		})
		const { executor, pxe } = utilityHarness()
		await expect(executor.executeAztecExecuteUtility(utilityOp("symbol"))).rejects.toThrow(/Scope violation/)
		expect(pxe.executeUtility).not.toHaveBeenCalled()
	})

	test("executes the SELECTOR's function rebuilt from ABI truth when the name matches", async () => {
		const returnType = { kind: "integer", sign: "unsigned", width: 8 }
		contractResolverMocks.findFunctionBySelector.mockResolvedValue({
			name: "symbol",
			functionType: FunctionType.UTILITY,
			isStatic: true,
			returnType,
		})
		const { executor, pxe } = utilityHarness()
		await executor.executeAztecExecuteUtility(utilityOp("symbol"))
		expect(pxe.executeUtility).toHaveBeenCalledTimes(1)
		const boundCall = (pxe.executeUtility as ReturnType<typeof vi.fn>).mock.calls[0][0]
		expect(boundCall).toMatchObject({ name: "symbol", type: FunctionType.UTILITY, isStatic: true, hideMsgSender: false, returnType })
		expect(boundCall).not.toHaveProperty("returnTypes")
	})

	test("an empty call.name is REJECTED — NOT treated as absent (closes the {function:''} silent-authwit bypass)", async () => {
		contractResolverMocks.findFunctionBySelector.mockResolvedValue({
			name: "transfer",
			functionType: FunctionType.PRIVATE,
			isStatic: false,
		})
		const { executor, pxe } = utilityHarness()
		// name "" !== "transfer" → reject. Treating "" as "no name" would let a dApp
		// scope `{function:""}` and run any selector without a per-call popup.
		await expect(executor.executeAztecExecuteUtility(utilityOp(""))).rejects.toThrow(/Scope violation/)
		expect(pxe.executeUtility).not.toHaveBeenCalled()
	})

	test.each([
		["a scalar", { kind: "integer", sign: "unsigned", width: 128 }, [new Fr(42n)], 42n],
		["a tuple", { kind: "tuple", fields: [{ kind: "field" }, { kind: "boolean" }] }, [new Fr(5n), new Fr(1n)], [5n, true]],
		["nothing", undefined, [], undefined],
	])("simulate_utility decodes %s through the ABI's returnType", async (_label, returnType, result, decoded) => {
		// bb.js's poseidon2 cannot run under jsdom (see vitest.config.ts); this is `view()`'s real selector.
		vi.spyOn(FunctionSelector, "fromNameAndParameters").mockResolvedValue(FunctionSelector.fromString("0x0f8efe19"))
		const fn = { name: "view", functionType: FunctionType.UTILITY, isStatic: true, parameters: [], returnType }
		const { executor, pxe } = makeHarness({
			resolver: {
				resolveInstance: vi.fn(async () => [null, { currentContractClassId: { toString: () => "class-1" } }]),
				resolveArtifact: vi.fn(async () => [null, { functions: [fn], nonDispatchPublicFunctions: [] }]),
			} as never,
		})
		pxe.executeUtility.mockResolvedValueOnce({ result } as never)
		const op = {
			kind: "simulate_utility",
			networkId: "net-1",
			accountAddress: VALID_ADDR,
			contract: VALID_ADDR,
			method: "view",
			args: [],
		}

		await expect(executor.executeSimulateUtility(op as never)).resolves.toEqual(decoded)
	})
})

describe("ViewExecutor.executeAztecProfileTx", () => {
	test("every mode is refused as an unsupported method before the fence, a build or PXE; a simulate in the same harness builds", async () => {
		const { executor, deps, pxe } = makeHarness()
		for (const profileMode of ["gates", "execution-steps", "full"]) {
			const op = makeSimOp({ kind: "aztec_profileTx", opts: { from: addr(VALID_ADDR), additionalScopes: [], profileMode } })
			await expect(executor.executeAztecProfileTx(op)).rejects.toMatchObject({
				code: UnsupportedMethodError.CODE,
				message: "Unsupported wallet method: profileTx",
			})
		}
		expect(deps.profileService.captureExecutionFence).not.toHaveBeenCalled()
		expect(deps.txBuilder.buildStandard).not.toHaveBeenCalled()
		expect(pxe.profileTx).not.toHaveBeenCalled()

		fastPathMocks.rehydrateOptimizablePrefix.mockReturnValue(null)
		await executor.executeAztecSimulateTx(makeSimOp())
		expect(deps.txBuilder.buildStandard).toHaveBeenCalledTimes(1)
	})
})

describe("ViewExecutor.executeAztecExecuteUtility — the selector binding and the answer, with the call as the dispatcher parses it", () => {
	const TO = AztecAddress.fromBigIntUnsafe(0x70c3n)
	const SYMBOL = { name: "symbol", functionType: FunctionType.UTILITY, isStatic: true }

	function harness() {
		return makeHarness({
			resolver: {
				resolveInstance: vi.fn(async () => [null, { currentContractClassId: { toString: () => "class-1" } }]),
				resolveArtifact: vi.fn(async () => [null, {}]),
			} as never,
		})
	}
	const op = (name: string | undefined) =>
		({
			kind: "aztec_executeUtility",
			networkId: "net-1",
			accountAddress: VALID_ADDR,
			call: {
				to: TO,
				selector: FunctionSelector.fromString("0x0f8efe19"),
				name,
				args: [],
				hideMsgSender: false,
				type: FunctionType.UTILITY,
				isStatic: true,
			},
			opts: { scopes: [] },
		}) as never
	async function rejectionOf(run: Promise<unknown>): Promise<Error> {
		try {
			await run
		} catch (error) {
			return error as Error
		}
		throw new Error("expected a rejection")
	}

	test("an unknown selector, a wrong name and an empty name are refused before PXE runs anything", async () => {
		const { executor, pxe } = harness()
		contractResolverMocks.findFunctionBySelector.mockResolvedValueOnce(undefined)
		const unknown = await rejectionOf(executor.executeAztecExecuteUtility(op("symbol")))
		expect(unknown.constructor).toBe(Error)
		expect(unknown.message).toBe("Method not found")
		for (const name of ["balance_of_private", ""]) {
			contractResolverMocks.findFunctionBySelector.mockResolvedValueOnce(SYMBOL)
			const refused = await rejectionOf(executor.executeAztecExecuteUtility(op(name)))
			expect(refused.constructor).toBe(ScopeViolationError)
			expect(refused.message).toBe("Scope violation: call name does not match selector's function")
		}
		expect(pxe.executeUtility).not.toHaveBeenCalled()
	})

	test.each([
		["a public", FunctionType.PUBLIC],
		["a private", FunctionType.PRIVATE],
	])("%s function bound to its name is refused as invalid arguments before PXE runs anything", async (_label, functionType) => {
		const { executor, pxe } = harness()
		contractResolverMocks.findFunctionBySelector.mockResolvedValueOnce({ name: "symbol", functionType, isStatic: false })
		const refused = await rejectionOf(executor.executeAztecExecuteUtility(op("symbol")))
		expect(refused).toBeInstanceOf(InvalidWalletArgumentsError)
		expect(refused.message).toBe("Invalid arguments for wallet method: executeUtility")
		expect(pxe.executeUtility).not.toHaveBeenCalled()
	})

	test("a utility function bound to its name runs", async () => {
		const { executor, pxe } = harness()
		contractResolverMocks.findFunctionBySelector.mockResolvedValueOnce(SYMBOL)
		await executor.executeAztecExecuteUtility(op("symbol"))
		expect(pxe.executeUtility).toHaveBeenCalledTimes(1)
	})

	test("the dApp's answer keeps the call's result and drops the stats", async () => {
		const { executor, pxe } = harness()
		contractResolverMocks.findFunctionBySelector.mockResolvedValueOnce(SYMBOL)
		const full = new UtilityExecutionResult(
			[new Fr(7)],
			[{ data: [new Fr(8)], contractAddress: TO }],
			9n,
			UtilityExecutionResult.random().stats,
		)
		pxe.executeUtility.mockResolvedValueOnce(full as never)

		const answer = await executor.executeAztecExecuteUtility(op("symbol"))

		expect(full.stats).toBeDefined()
		expect(answer.stats).toBeUndefined()
		expect([answer.result, answer.offchainEffects, answer.anchorBlockTimestamp]).toEqual([
			full.result,
			full.offchainEffects,
			full.anchorBlockTimestamp,
		])
	})

	test("an absent name (a direct call; the wire schema requires one) runs the selector's function", async () => {
		const { executor, pxe } = harness()
		contractResolverMocks.findFunctionBySelector.mockResolvedValueOnce(SYMBOL)
		await executor.executeAztecExecuteUtility(op(undefined))
		expect(pxe.executeUtility).toHaveBeenCalledTimes(1)
		expect((pxe.executeUtility as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({ name: "symbol" })
	})
})

describe("ViewExecutor.executeAztecExecuteUtility — the target's registration", () => {
	test("an own account the PXE does not hold is refused, and the read registers no contract; once registered, it runs", async () => {
		const own = AztecAddress.fromBigIntUnsafe(0xacc0n)
		const held = new Set<string>()
		const pxe = {
			getContractInstance: vi.fn(async (a: AztecAddress) =>
				held.has(a.toString()) ? { address: a, currentContractClassId: Fr.fromString("0x0c1a55") } : undefined,
			),
			getContractArtifact: vi.fn(async () => ({})),
			registerContract: vi.fn(async () => {}),
			executeUtility: vi.fn(async () => ({ result: [] })),
		}
		const { executor, account, deps } = makeHarness({ resolver: new ContractResolver({ log: vi.fn() } as never) })
		const ensureContractRegistered = vi.fn(async () => {})
		Object.assign(account, { address: own, ensureContractRegistered })
		// `undefined` stands for the whole PXE, node and known-bundle lookup: the account contract is
		// never published, so only a registration can make it resolve.
		;(deps.pxeService.getPXE as ReturnType<typeof vi.fn>).mockReturnValue(pxe)
		const lookupValidity = {
			kind: "aztec_executeUtility",
			networkId: "net-1",
			accountAddress: own.toString(),
			call: { to: own, selector: FunctionSelector.fromString("0x0f8efe19"), name: "lookup_validity", args: [], hideMsgSender: false },
			opts: { scopes: [own.toString()] },
		} as never

		await expect(executor.executeAztecExecuteUtility(lookupValidity)).rejects.toThrow(
			new ContractNotRegisteredError("Contract instance not found"),
		)
		expect(account.ensureRegistered).toHaveBeenCalledTimes(1)
		expect(ensureContractRegistered).not.toHaveBeenCalled()
		expect(pxe.registerContract).not.toHaveBeenCalled()
		expect(pxe.executeUtility).not.toHaveBeenCalled()

		held.add(own.toString())
		contractResolverMocks.findFunctionBySelector.mockResolvedValueOnce({ name: "lookup_validity", functionType: FunctionType.UTILITY })
		await executor.executeAztecExecuteUtility(lookupValidity)
		expect(pxe.executeUtility).toHaveBeenCalledTimes(1)
	})
})
