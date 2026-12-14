// @vitest-environment node
/**
 * Pre-extraction pins for `buildStandard` — its FIRST direct suite (a decomposition
 * moves the action switch + prelude; existing coverage is
 * indirect via the composition suites). Everything asserted here is frozen
 * contract: error strings, action → array filing ORDER, the ExecutionPayload
 * slot layout, the drift-assert-before-resolution ordering, cap-gate hash
 * order, and the result's provenance fields.
 */
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { encodeArguments, type FunctionCall, FunctionSelector, FunctionType } from "@aztec-labs/stdlib/abi"
import { AuthWitness } from "@aztec-labs/stdlib/auth-witness"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import { GasFees } from "@aztec-labs/stdlib/gas"
import { HashedValues } from "@aztec-labs/stdlib/tx"
import {
	DefaultEntrypointMultiCallError,
	DefaultEntrypointNoCallError,
	DefaultEntrypointPublicCallError,
	DefaultEntrypointUtilityCallError,
	ScopeViolationError,
	SessionEndedError,
} from "@nulo/extension-messaging/errors"
import { beforeEach, describe, expect, test, vi } from "vitest"
import z from "zod"
import { getAuthRegistryAddress, getSetAuthorizedFn } from "@/wallet/utils/auth-registry"
import { RunReads } from "./run-reads"
import { TxRequestBuilder } from "./tx-request-builder"

const FENCE = { profileId: "p1", epoch: 0, session: 1 }

const ACCOUNT_ADDR = AztecAddress.fromBigIntUnsafe(0xacc7n)
const CONTRACT = AztecAddress.fromBigIntUnsafe(0xc0den).toString()
const CLASS_ID = Fr.fromString("0xc1a55")
const UPGRADED_CLASS_ID = Fr.fromString("0xc1a56")
// chainId must equal (l1ChainId ^ rollupVersion) >>> 0 for the drift assert.
const NODE_INFO = { l1ChainId: 0, rollupVersion: 31337, txsLimits: { gas: { daGas: 111n, l2Gas: 222n } } }
const NETWORK = {
	id: "net-1",
	profileId: "p1",
	chainId: 31337,
	l1ChainId: 0,
	name: "N",
	endpoints: [{ id: "e1", rpcUrl: "http://n:1" }],
	primaryEndpointId: "e1",
}

/** A minimal private fn with zero parameters so encodeArguments is trivial. */
const FN = {
	name: "transfer",
	parameters: [],
	functionType: FunctionType.PRIVATE,
	isStatic: false,
	returnType: { kind: "boolean" },
}

type Harness = ReturnType<typeof makeHarness>
function makeHarness() {
	const calls: string[] = []
	const buildArgs: unknown[] = []
	const flags = { initializesAccount: false }
	const account = {
		address: ACCOUNT_ADDR,
		ensureRegistered: vi.fn(async () => {
			calls.push("ensureRegistered")
		}),
		ensureContractRegistered: vi.fn(async () => {
			calls.push("ensureContractRegistered")
		}),
		createAuthWit: vi.fn(async (h: Fr) => new AuthWitness(h, [Fr.fromString("0x77")])),
		requiresInitialization: vi.fn(async () => false),
		buildTxExecutionRequest: vi.fn(async (...args: unknown[]) => {
			calls.push("buildTxExecutionRequest")
			buildArgs.push(args)
			const meta = args[6] as { initializesAccount?: boolean }
			meta.initializesAccount = flags.initializesAccount
			return { fake: "txRequest" }
		}),
	}
	const instance = { currentContractClassId: CLASS_ID }
	const artifact = { functions: [FN], nonDispatchPublicFunctions: [] }
	const node = {
		getNodeInfo: vi.fn(async () => {
			calls.push("getNodeInfo")
			return NODE_INFO
		}),
		getContract: vi.fn(async (): Promise<unknown> => ({ currentContractClassId: CLASS_ID })),
		getPredictedMinFees: vi.fn(async () => [new GasFees(1n, 1n)]),
	}
	const deps = {
		pxeService: { getPXE: vi.fn(() => ({ fake: "pxe" })) },
		profileService: {
			assertFence: vi.fn(async () => {}),
			isFenceLive: vi.fn(() => true),
			getActiveProfile: vi.fn(async () => ({ id: "p-active", name: "P", type: "password" })),
		},
		networkService: {
			getNetwork: vi.fn(async () => {
				calls.push("getNetwork")
				return NETWORK
			}),
			getNode: vi.fn(async () => node),
		},
		accountService: { getAccount: vi.fn(async () => ({})), getAccountContract: vi.fn(async () => account) },
		authRegistryService: {
			assertWithinCap: vi.fn(async () => {
				calls.push("assertWithinCap")
			}),
		},
		taskService: {
			startNewTask: vi.fn(() => ({ complete: vi.fn(), fail: vi.fn(), startSubtask: vi.fn() })),
		},
		resolver: {
			extractContracts: vi.fn(() => [CONTRACT]),
			resolveInstances: vi.fn(async () => {
				calls.push("resolveInstances")
				return new Map([[CONTRACT, instance]])
			}),
			resolveArtifacts: vi.fn(async () => new Map([[CLASS_ID.toString(), artifact]])),
			ensureContractsRegistered: vi.fn(async () => undefined),
		},
		authwit: {
			computeCallMessageHash: vi.fn(async () => Fr.fromString("0xca11")),
			computeEncodedCallMessageHash: vi.fn(async () => Fr.fromString("0xe11c")),
			computeIntentMessageHash: vi.fn(async () => Fr.fromString("0x1447")),
		},
		logger: { log: vi.fn() },
	}
	const builder = new TxRequestBuilder(
		deps.pxeService as never,
		deps.profileService as never,
		deps.networkService as never,
		deps.accountService as never,
		deps.authRegistryService as never,
		deps.taskService as never,
		deps.resolver as never,
		deps.authwit as never,
		deps.logger as never,
	)
	return { builder, deps, account, node, calls, buildArgs, flags }
}

function build(h: Harness, actions: unknown[], gasSettings?: unknown, reads?: RunReads) {
	return h.builder.buildStandard(
		{ networkId: "net-1", accountAddress: ACCOUNT_ADDR.toString(), actions: actions as never },
		FENCE,
		{ fake: "feeMethod" } as never,
		undefined,
		gasSettings as never,
		reads,
	)
}

let h: Harness
beforeEach(() => {
	h = makeHarness()
})

describe("account resolution", () => {
	test.each([
		{ entry: "buildStandard", run: (h: Harness) => build(h, []) },
		{
			entry: "buildNoFrom",
			run: async (h: Harness) =>
				h.builder.buildNoFrom(
					{ networkId: "net-1", accountAddress: ACCOUNT_ADDR.toString(), exec: { calls: [await oneCall()] }, opts: {} } as never,
					FENCE,
				),
		},
	])("$entry: a session that ends while the account resolves throws before the account is used", async ({ run }) => {
		h.deps.accountService.getAccountContract.mockImplementationOnce(async () => {
			h.deps.profileService.isFenceLive.mockReturnValue(false)
			return h.account
		})
		await expect(run(h)).rejects.toBeInstanceOf(SessionEndedError)
		expect(h.deps.profileService.isFenceLive).toHaveBeenCalledWith(FENCE)
		expect(h.calls).toEqual(["getNetwork"])
	})
})

describe("buildStandard pins", () => {
	test("an ended session throws SessionEndedError before anything else", async () => {
		h.deps.profileService.assertFence.mockRejectedValueOnce(new SessionEndedError())
		await expect(build(h, [])).rejects.toBeInstanceOf(SessionEndedError)
		expect(h.deps.networkService.getNetwork).not.toHaveBeenCalled()
		expect(h.deps.accountService.getAccountContract).not.toHaveBeenCalled()
		expect(h.deps.pxeService.getPXE).not.toHaveBeenCalled()
		expect(h.deps.resolver.resolveInstances).not.toHaveBeenCalled()
	})

	test("the account is resolved for the fence's profile, never the active one", async () => {
		await build(h, [])
		expect(h.deps.profileService.assertFence).toHaveBeenCalledWith(FENCE)
		expect(h.deps.accountService.getAccountContract).toHaveBeenCalledWith("p1", 31337, ACCOUNT_ADDR.toString())
		expect(h.deps.profileService.getActiveProfile).not.toHaveBeenCalled()
	})

	test("drift assert runs BEFORE any resolver work, and a drifted node rejects", async () => {
		h.deps.networkService.getNode.mockResolvedValueOnce({
			getNodeInfo: vi.fn(async () => {
				h.calls.push("getNodeInfo")
				return { ...NODE_INFO, rollupVersion: 999 }
			}),
		} as never)
		await expect(build(h, [])).rejects.toThrowError(/Chain identity mismatch/)
		expect(h.deps.resolver.extractContracts).not.toHaveBeenCalled()
		expect(h.deps.resolver.resolveInstances).not.toHaveBeenCalled()
	})

	test("happy ordering: getNodeInfo precedes resolveInstances", async () => {
		await build(h, [])
		expect(h.calls.indexOf("getNodeInfo")).toBeLessThan(h.calls.indexOf("resolveInstances"))
	})

	test("capsule actions map contract/storageSlot/values/scope, ORDER preserved across multiple", async () => {
		const scope = AztecAddress.fromBigIntUnsafe(0x5c09en)
		const result = await build(h, [
			{ kind: "add_capsule", contract: CONTRACT, storageSlot: "0x05", capsule: ["0x01", "0x02"], scope: scope.toString() },
			{ kind: "add_capsule", contract: CONTRACT, storageSlot: "0x09", capsule: ["0x03"] },
		])
		const payload = (h.buildArgs[0] as unknown[])[2] as {
			capsules: Array<{ contractAddress: { toString(): string }; storageSlot: Fr; data: Fr[]; scope?: AztecAddress }>
		}
		expect(payload.capsules.map((c) => c.scope)).toEqual([scope, undefined])
		expect(payload.capsules).toHaveLength(2)
		expect(payload.capsules[0].contractAddress.toString()).toBe(CONTRACT)
		expect(payload.capsules[0].storageSlot.toString()).toBe(new Fr(5n).toString())
		expect(payload.capsules[0].data.map((f) => f.toBigInt())).toEqual([1n, 2n])
		expect(payload.capsules[1].storageSlot.toString()).toBe(new Fr(9n).toString())
		expect(payload.capsules[1].data.map((f) => f.toBigInt())).toEqual([3n])
		expect(result.pendingPublicAuthwits).toEqual([])
	})

	test("scopes: the account, then each additional scope once, as the wire carries them", async () => {
		const second = AztecAddress.fromBigIntUnsafe(0xb0bn)
		expect((await build(h, [])).scopes).toEqual([ACCOUNT_ADDR])
		const additionalScopes = [second.toString(), second.toString(), ACCOUNT_ADDR.toString()]
		const result = await h.builder.buildStandard(
			{ networkId: "net-1", accountAddress: ACCOUNT_ADDR.toString(), actions: [], opts: { additionalScopes } },
			FENCE,
			{ fake: "feeMethod" } as never,
		)
		expect(result.scopes).toEqual([ACCOUNT_ADDR, second])
	})

	test("extra-args action hashes through HashedValues.fromArgs, slot 4 of the payload", async () => {
		await build(h, [{ kind: "add_extra_args", args: ["0x01", "0x02"] }])
		const payload = (h.buildArgs[0] as unknown[])[2] as { extraHashedArgs: HashedValues[] }
		expect(payload.extraHashedArgs).toHaveLength(1)
		const expected = await HashedValues.fromArgs([Fr.fromString("0x01"), Fr.fromString("0x02")])
		expect(payload.extraHashedArgs[0].hash.toString()).toBe(expected.hash.toString())
	})

	test("invalid authwit content kind throws the frozen string", async () => {
		await expect(build(h, [{ kind: "add_private_authwit", content: { kind: "mystery" } }])).rejects.toThrowError(
			"Invalid authwit content kind",
		)
	})

	test("provided private authwit is used verbatim; created one goes through createAuthWit — ORDER preserved", async () => {
		await build(h, [
			{ kind: "add_private_authwit", content: { kind: "message_hash", messageHash: "0x11" }, authwit: ["0xaa"] },
			{ kind: "add_private_authwit", content: { kind: "intent", stuff: 1 } },
		])
		const payload = (h.buildArgs[0] as unknown[])[2] as { authWitnesses: AuthWitness[] }
		expect(payload.authWitnesses).toHaveLength(2)
		// First: provided witness carried verbatim (requestHash = the message hash).
		expect(payload.authWitnesses[0].requestHash.toString()).toBe(Fr.fromString("0x11").toString())
		expect(payload.authWitnesses[0].witness.map((f) => f.toString())).toEqual([Fr.fromString("0xaa").toString()])
		// Second: created via the account for the intent-computed hash.
		expect(h.account.createAuthWit).toHaveBeenCalledTimes(1)
		expect(payload.authWitnesses[1].requestHash.toString()).toBe(Fr.fromString("0x1447").toString())
	})

	test("authwit content kinds route to their OWN hash computations (call vs encoded_call)", async () => {
		const callContent = { kind: "call", stuff: "a" }
		const encodedContent = { kind: "encoded_call", stuff: "b" }
		await build(h, [
			{ kind: "add_private_authwit", content: callContent },
			{ kind: "add_private_authwit", content: encodedContent },
		])
		expect(h.deps.authwit.computeCallMessageHash).toHaveBeenCalledTimes(1)
		expect((h.deps.authwit.computeCallMessageHash.mock.calls as unknown[][])[0]?.[0]).toBe(callContent)
		expect(h.deps.authwit.computeEncodedCallMessageHash).toHaveBeenCalledTimes(1)
		expect((h.deps.authwit.computeEncodedCallMessageHash.mock.calls as unknown[][])[0]?.[0]).toBe(encodedContent)
		const payload = (h.buildArgs[0] as unknown[])[2] as { authWitnesses: AuthWitness[] }
		expect(payload.authWitnesses[0].requestHash.toString()).toBe(Fr.fromString("0xca11").toString())
		expect(payload.authWitnesses[1].requestHash.toString()).toBe(Fr.fromString("0xe11c").toString())
	})

	test("public authwits: pending filing (account/hash/content, in order) + ordered cap hashes + registry call/txCall pairing", async () => {
		const c1 = { kind: "message_hash", messageHash: "0x21" }
		const c2 = { kind: "intent", stuff: 2 }
		const result = await build(h, [
			{ kind: "add_public_authwit", content: c1 },
			{ kind: "add_public_authwit", content: c2 },
		])
		expect(result.pendingPublicAuthwits).toEqual([
			{ account: ACCOUNT_ADDR.toString(), hash: Fr.fromString("0x21").toString(), content: c1 },
			{ account: ACCOUNT_ADDR.toString(), hash: Fr.fromString("0x1447").toString(), content: c2 },
		])
		expect(h.deps.authRegistryService.assertWithinCap).toHaveBeenCalledWith(
			{ profileId: "p1", chainId: 31337, account: ACCOUNT_ADDR.toString() },
			[Fr.fromString("0x21").toString(), Fr.fromString("0x1447").toString()],
		)
		// Each public authwit enqueues a set_authorized registry call + txCall,
		// index-paired: call[i]'s encoded args carry hash[i], and txCall[i]
		// mirrors it as raw [hash, true].
		const payload = (h.buildArgs[0] as unknown[])[2] as {
			calls: Array<{ name: string; to: { toString(): string }; args: Fr[] }>
		}
		expect(payload.calls).toHaveLength(2)
		const fn = getSetAuthorizedFn()
		const expectedHashes = [Fr.fromString("0x21"), Fr.fromString("0x1447")]
		for (let i = 0; i < 2; i++) {
			expect(payload.calls[i].name).toBe(fn.name)
			expect(payload.calls[i].to.toString()).toBe(getAuthRegistryAddress().toString())
			const expectedArgs = encodeArguments(fn, [expectedHashes[i], true])
			expect(payload.calls[i].args.map((a) => a.toString())).toEqual(expectedArgs.map((a) => a.toString()))
			expect(result.txCalls[i]).toEqual({
				contract: getAuthRegistryAddress().toString(),
				method: fn.name,
				args: [expectedHashes[i], true],
			})
		}
	})

	test("cap gate fires BEFORE the entrypoint build", async () => {
		await build(h, [{ kind: "add_public_authwit", content: { kind: "message_hash", messageHash: "0x21" } }])
		expect(h.calls.indexOf("assertWithinCap")).toBeLessThan(h.calls.indexOf("buildTxExecutionRequest"))
	})

	test("no public authwits → the cap gate never fires", async () => {
		await build(h, [{ kind: "add_capsule", contract: CONTRACT, storageSlot: "0x05", capsule: [] }])
		expect(h.deps.authRegistryService.assertWithinCap).not.toHaveBeenCalled()
	})

	test("call action resolves by name; unknown contract/method throw frozen strings", async () => {
		await expect(build(h, [{ kind: "call", contract: "0xdead", method: "transfer", args: [] }])).rejects.toThrowError(
			"Contract not found",
		)
		await expect(build(h, [{ kind: "call", contract: CONTRACT, method: "nope", args: [] }])).rejects.toThrowError("Method not found")
		const result = await build(h, [{ kind: "call", contract: CONTRACT, method: "transfer", args: [] }])
		expect(result.txCalls).toEqual([{ contract: CONTRACT, method: "transfer", args: [], classId: CLASS_ID.toString() }])
	})

	test("a call records the class the node reports over the PXE's original, the original when the node knows no instance, and none when the lookup fails, which never fails the build", async () => {
		const action = { kind: "call", contract: CONTRACT, method: FN.name, args: [] }
		const recorded = async () => (await build(h, [action])).txCalls[0].classId

		h.node.getContract.mockResolvedValueOnce({ currentContractClassId: UPGRADED_CLASS_ID })
		expect(await recorded()).toBe(UPGRADED_CLASS_ID.toString())
		expect(h.node.getContract).toHaveBeenLastCalledWith(AztecAddress.fromStringUnsafe(CONTRACT))
		h.node.getContract.mockResolvedValueOnce(undefined)
		expect(await recorded()).toBe(CLASS_ID.toString())
		h.node.getContract.mockRejectedValueOnce(new Error("node down"))
		expect(await recorded()).toBeUndefined()
		expect(h.account.buildTxExecutionRequest).toHaveBeenCalledTimes(3)
	})

	test("encoded_call resolves by selector from ABI truth; a mismatched dApp name is a scope violation", async () => {
		const selector = (await FunctionSelector.fromNameAndParameters(FN.name, FN.parameters)).toString()
		await expect(build(h, [{ kind: "encoded_call", to: CONTRACT, selector, args: ["0x02"], name: "sneaky" }])).rejects.toThrowError(
			/Scope violation/,
		)
		// Every execution field the dApp supplies lies, a stale `returnTypes` included; the call carries the ABI's.
		const lies = { type: FunctionType.PUBLIC, isStatic: true, returnType: { kind: "field" }, returnTypes: [{ kind: "field" }] }
		const result = await build(h, [{ kind: "encoded_call", to: CONTRACT, selector, args: ["0x02"], name: FN.name, ...lies }])
		expect(result.txCalls).toEqual([{ contract: CONTRACT, method: FN.name, args: ["0x02"], classId: CLASS_ID.toString() }])
		const payload = (h.buildArgs[0] as unknown[])[2] as { calls: FunctionCall[] }
		expect(payload.calls[0]).toMatchObject({ name: FN.name, type: FN.functionType, isStatic: FN.isStatic, returnType: FN.returnType })
		expect(payload.calls[0].args.map((a) => a.toBigInt())).toEqual([2n])
	})

	test("caller gasSettings are threaded to the entrypoint build verbatim", async () => {
		const gs = { marker: "gas" }
		await build(h, [], gs)
		expect((h.buildArgs[0] as unknown[])[5]).toBe(gs)
	})

	test("initializesAccount reflects the build meta the entrypoint wrote", async () => {
		h.flags.initializesAccount = true
		const result = await build(h, [])
		expect(result.initializesAccount).toBe(true)
	})

	test("result provenance: chainIdentity/txsLimits/nonce come from the asserted build, options threaded", async () => {
		const result = await build(h, [])
		expect(result.chainIdentity).toEqual({ l1ChainId: 0, rollupVersion: 31337 })
		expect(result.txsLimits.daGas).toBe(111n)
		expect(result.txsLimits.l2Gas).toBe(222n)
		expect(result.initializesAccount).toBe(false)
		const args = h.buildArgs[0] as unknown[]
		const options = args[3] as { cancellable: boolean; txNonce: Fr; feePaymentMethodOptions: unknown }
		expect(options.cancellable).toBe(false)
		expect(options.txNonce).toBe(result.nonce)
		expect(options.feePaymentMethodOptions).toEqual({ fake: "feeMethod" })
		// chainInfo committed to the entrypoint derives from the SAME nodeInfo.
		const chainInfo = args[4] as { chainId: Fr; version: Fr }
		expect(chainInfo.chainId.toBigInt()).toBe(0n)
		expect(chainInfo.version.toBigInt()).toBe(31337n)
	})
})

describe("a build under a run sends its node reads ahead", () => {
	const CALL = { kind: "call", contract: CONTRACT, method: FN.name, args: [] }

	test("each build reads for itself and hands on the node, not its own view; artifacts go through the run", async () => {
		const reads = new RunReads()
		const first = await build(h, [CALL, CALL], undefined, reads)
		expect(h.node.getContract).toHaveBeenCalledTimes(1)
		expect(h.node.getPredictedMinFees).toHaveBeenCalledTimes(1)
		expect(h.account.requiresInitialization).toHaveBeenCalledTimes(1)
		expect(first.node).toBe(h.node)
		// The account builds on the view its reads were sent through.
		expect((h.buildArgs[0] as unknown[])[0]).not.toBe(h.node)

		const second = await build(h, [CALL], undefined, reads)
		expect(h.node.getNodeInfo).toHaveBeenCalledTimes(2)
		expect(h.node.getContract).toHaveBeenCalledTimes(2)
		expect(h.node.getPredictedMinFees).toHaveBeenCalledTimes(2)
		expect(second.txCalls[0].classId).toBe(first.txCalls[0].classId)
		expect(h.deps.resolver.resolveArtifacts).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), reads)
	})

	test("a build refused for chain drift sends none of its other reads", async () => {
		const drifted = { ...h.node, getNodeInfo: vi.fn(async () => ({ ...NODE_INFO, rollupVersion: 999 })) }
		h.deps.networkService.getNode.mockResolvedValueOnce(drifted as never)
		await expect(build(h, [CALL], undefined, new RunReads())).rejects.toThrowError(/Chain identity mismatch/)
		expect(h.node.getContract).not.toHaveBeenCalled()
		expect(h.node.getPredictedMinFees).not.toHaveBeenCalled()
		expect(h.account.requiresInitialization).not.toHaveBeenCalled()
	})

	test("a build refused for a contract this wallet never registered sends none of its other reads", async () => {
		h.deps.resolver.resolveInstances.mockRejectedValueOnce(new Error("not registered"))
		await expect(build(h, [CALL], undefined, new RunReads())).rejects.toThrowError("not registered")
		expect(h.node.getContract).not.toHaveBeenCalled()
		expect(h.node.getPredictedMinFees).not.toHaveBeenCalled()
		expect(h.account.requiresInitialization).not.toHaveBeenCalled()
	})

	test("a caller's own fee cap: no minimum fee is read ahead; without a run nothing is", async () => {
		await build(h, [CALL], { maxFeesPerGas: { feePerDaGas: "0x1", feePerL2Gas: "0x1" } }, new RunReads())
		await build(h, [CALL])
		expect(h.node.getPredictedMinFees).not.toHaveBeenCalled()
		expect(h.account.requiresInitialization).toHaveBeenCalledTimes(1)
	})
})

describe("buildNoFrom pins", () => {
	test("drift assert runs BEFORE account registration and any resolver work; a drifted node rejects", async () => {
		h.deps.networkService.getNode.mockResolvedValueOnce({
			getNodeInfo: vi.fn(async () => {
				h.calls.push("getNodeInfo")
				return { ...NODE_INFO, rollupVersion: 999 }
			}),
		} as never)
		const op = { networkId: "net-1", accountAddress: ACCOUNT_ADDR.toString(), exec: { calls: [await oneCall()] }, opts: {} }
		await expect(h.builder.buildNoFrom(op as never, FENCE)).rejects.toThrowError(/Chain identity mismatch/)
		expect(h.calls).toEqual(["getNetwork", "getNodeInfo"])
		expect(h.account.ensureRegistered).not.toHaveBeenCalled()
		expect(h.account.ensureContractRegistered).not.toHaveBeenCalled()
		expect(h.deps.resolver.resolveInstances).not.toHaveBeenCalled()
	})

	test("an ended session throws SessionEndedError before any lookup; a live one resolves the fence's account", async () => {
		const op = { networkId: "net-1", accountAddress: ACCOUNT_ADDR.toString(), exec: { calls: [] }, opts: {} }
		h.deps.profileService.assertFence.mockRejectedValueOnce(new SessionEndedError())
		await expect(h.builder.buildNoFrom(op as never, FENCE)).rejects.toBeInstanceOf(SessionEndedError)
		expect(h.calls).toEqual([])
		expect(h.deps.pxeService.getPXE).not.toHaveBeenCalled()
		expect(h.deps.accountService.getAccountContract).not.toHaveBeenCalled()

		noFromHarness()
		await buildNoFrom(await oneCall())
		expect(h.deps.accountService.getAccountContract).toHaveBeenCalledWith("p1", 31337, ACCOUNT_ADDR.toString())
		expect(h.deps.profileService.getActiveProfile).not.toHaveBeenCalled()
	})
})

/** The rejection itself, so a message is compared whole: `toThrowError("text")` matches a substring. */
async function rejectionOf(run: Promise<unknown>): Promise<Error> {
	try {
		await run
	} catch (error) {
		return error as Error
	}
	throw new Error("expected a rejection")
}

const selectorOf = async () => (await FunctionSelector.fromNameAndParameters(FN.name, FN.parameters)).toString()

function noFromHarness() {
	const getCurrentMinFees = vi.fn(async () => new GasFees(1, 1))
	h.deps.networkService.getNode.mockResolvedValue({
		// The NO_FROM fee fallback divides the limits by the fees, so both are numbers here.
		getNodeInfo: vi.fn(async () => ({ ...NODE_INFO, txsLimits: { gas: { daGas: 111, l2Gas: 222 } } })),
		getCurrentMinFees,
	} as never)
	return getCurrentMinFees
}

/** The JSON shape `aztec_sendTx` carries for a NO_FROM call. */
const wireCall = (fields: Record<string, unknown>) => ({
	to: CONTRACT,
	type: FunctionType.PRIVATE,
	isStatic: false,
	hideMsgSender: false,
	args: [],
	...fields,
})

const oneCall = async () => wireCall({ name: FN.name, selector: await selectorOf() })

const buildNoFromCalls = (calls: unknown[], opts: unknown = {}) =>
	h.builder.buildNoFrom({ networkId: "net-1", accountAddress: ACCOUNT_ADDR.toString(), exec: { calls }, opts } as never, FENCE)
const buildNoFrom = (call: unknown, opts: unknown = {}) => buildNoFromCalls([call], opts)

describe("each scope account's contract is in the PXE before a run stubs it", () => {
	const OTHER = AztecAddress.fromBigIntUnsafe(0x07e5n)
	const withOther = () => {
		const other = { address: OTHER, ensureRegistered: vi.fn(async () => {}), ensureContractRegistered: vi.fn(async () => {}) }
		h.deps.accountService.getAccountContract.mockImplementation((async (_profile: string, _chain: number, address: string) =>
			address === OTHER.toString() ? other : h.account) as never)
		return other
	}
	const standard = (additionalScopes: string[]) =>
		h.builder.buildStandard(
			{ networkId: "net-1", accountAddress: ACCOUNT_ADDR.toString(), actions: [], opts: { additionalScopes } },
			FENCE,
			{ fake: "feeMethod" } as never,
		)

	test("a standard build registers another scope account's contract; one naming its sender alone resolves no other", async () => {
		const other = withOther()
		await standard([OTHER.toString()])
		expect(h.deps.accountService.getAccountContract).toHaveBeenCalledWith("p1", 31337, OTHER.toString())
		expect(other.ensureContractRegistered).toHaveBeenCalledTimes(1)

		h = makeHarness()
		await standard([ACCOUNT_ADDR.toString()])
		expect(h.deps.accountService.getAccountContract.mock.calls.map((call) => (call as unknown[])[2])).toEqual([ACCOUNT_ADDR.toString()])
		expect(h.account.ensureContractRegistered).not.toHaveBeenCalled()
	})

	test("a NO_FROM build registers another scope account's contract beside its own", async () => {
		noFromHarness()
		const other = withOther()
		await buildNoFrom(wireCall({ name: FN.name, selector: await selectorOf() }), { additionalScopes: [OTHER.toString()] })
		expect(h.account.ensureContractRegistered).toHaveBeenCalledTimes(1)
		expect(other.ensureContractRegistered).toHaveBeenCalledTimes(1)
	})

	test("a scope with no account row, a contract its app registered with its key, is left alone and never stubbed", async () => {
		const KEYED = AztecAddress.fromBigIntUnsafe(0x0e5c4n)
		const noRowFor = () =>
			h.deps.accountService.getAccount.mockImplementation((async (_p: string, _c: number, address: string) =>
				address === KEYED.toString() ? undefined : {}) as never)
		const other = withOther()
		noRowFor()
		const built = await standard([KEYED.toString(), OTHER.toString()])
		expect(built.scopes).toEqual([ACCOUNT_ADDR, KEYED, OTHER])
		expect(built.accountScopes).toEqual([ACCOUNT_ADDR, OTHER])
		expect(h.deps.accountService.getAccountContract.mock.calls.map((call) => (call as unknown[])[2])).not.toContain(KEYED.toString())
		expect(other.ensureContractRegistered).toHaveBeenCalledTimes(1)

		noFromHarness()
		noRowFor()
		const noFrom = await buildNoFrom(wireCall({ name: FN.name, selector: await selectorOf() }), {
			additionalScopes: [KEYED.toString()],
		})
		expect(noFrom.accountScopes).toEqual([ACCOUNT_ADDR])
	})

	test("a session that ends while a scope's account row is read throws, never reading the scope as keyed", async () => {
		withOther()
		h.deps.accountService.getAccount.mockImplementation((async () => {
			h.deps.profileService.isFenceLive.mockReturnValue(false)
			return undefined
		}) as never)
		await expect(standard([OTHER.toString()])).rejects.toBeInstanceOf(SessionEndedError)
	})
})

describe("selector binding: the dApp's name must be the selector's function", () => {
	const UNKNOWN_SELECTOR = "0x0badc0de"
	const MISMATCH = "Scope violation: call name does not match selector's function"

	test("NO_FROM: a matching name builds; an unknown selector, a wrong name and an empty name are refused before any fee read", async () => {
		const selector = await selectorOf()
		const getCurrentMinFees = noFromHarness()

		const unknown = await rejectionOf(buildNoFrom(wireCall({ name: FN.name, selector: UNKNOWN_SELECTOR })))
		expect(unknown.constructor).toBe(Error)
		expect(unknown.message).toBe("Method not found")
		for (const name of ["sneaky", ""]) {
			const refused = await rejectionOf(buildNoFrom(wireCall({ name, selector })))
			expect(refused.constructor).toBe(ScopeViolationError)
			expect(refused.message).toBe(MISMATCH)
		}
		expect(getCurrentMinFees).not.toHaveBeenCalled()

		const built = await buildNoFrom(wireCall({ name: FN.name, selector }))
		expect(getCurrentMinFees).toHaveBeenCalledTimes(1)
		expect(built.txRequest.functionSelector.toString()).toBe(selector)
	})

	test("NO_FROM: a call whose selector is a public or a utility function is refused, typed, before any fee read; a private one builds", async () => {
		const PUBLIC_FN = { ...FN, name: "transfer_public_to_public", functionType: FunctionType.PUBLIC }
		const UTILITY_FN = { ...FN, name: "balance_of_private", functionType: FunctionType.UTILITY }
		const artifact = { functions: [FN, UTILITY_FN], nonDispatchPublicFunctions: [PUBLIC_FN] }
		h.deps.resolver.resolveArtifacts.mockResolvedValue(new Map([[CLASS_ID.toString(), artifact]]) as never)
		const getCurrentMinFees = noFromHarness()
		const publicSelector = (await FunctionSelector.fromNameAndParameters(PUBLIC_FN.name, PUBLIC_FN.parameters)).toString()

		const refused = await rejectionOf(
			buildNoFrom(wireCall({ name: PUBLIC_FN.name, selector: publicSelector, type: FunctionType.PUBLIC })),
		)
		expect(refused.constructor).toBe(DefaultEntrypointPublicCallError)
		expect(refused.message).toBe("DefaultEntrypoint only supports private functions")
		expect(getCurrentMinFees).not.toHaveBeenCalled()
		const utilitySelector = (await FunctionSelector.fromNameAndParameters(UTILITY_FN.name, UTILITY_FN.parameters)).toString()
		const utility = await rejectionOf(
			buildNoFrom(wireCall({ name: UTILITY_FN.name, selector: utilitySelector, type: FunctionType.UTILITY })),
		)
		expect(utility.constructor).toBe(DefaultEntrypointUtilityCallError)
		expect(utility.message).toBe("DefaultEntrypoint only supports private functions")
		expect(getCurrentMinFees).not.toHaveBeenCalled()

		const built = await buildNoFrom(wireCall({ name: FN.name, selector: await selectorOf() }))
		expect(built.txRequest.functionSelector.toString()).toBe(await selectorOf())
	})

	test("NO_FROM: no call or two calls are refused, typed, before any network, PXE, contract or fee read", async () => {
		const getCurrentMinFees = noFromHarness()
		const call = await oneCall()

		const none = await rejectionOf(buildNoFromCalls([]))
		expect(none.constructor).toBe(DefaultEntrypointNoCallError)
		expect(none.message).toBe("DefaultEntrypoint requires exactly 1 call, got 0")
		const several = await rejectionOf(buildNoFromCalls([call, call]))
		expect(several.constructor).toBe(DefaultEntrypointMultiCallError)
		expect(several.message).toBe("DefaultEntrypoint requires exactly 1 call")
		expect(h.calls).toEqual([])
		expect(h.deps.pxeService.getPXE).not.toHaveBeenCalled()
		expect(h.deps.resolver.resolveInstances).not.toHaveBeenCalled()
		expect(getCurrentMinFees).not.toHaveBeenCalled()

		await buildNoFromCalls([call])
		expect(h.calls[0]).toBe("getNetwork")
		expect(h.deps.resolver.resolveInstances).toHaveBeenCalledTimes(1)
	})

	test("NO_FROM: an absent name never reaches the binding: the call schema refuses it", async () => {
		const selector = await selectorOf()
		const getCurrentMinFees = noFromHarness()
		const refused = await rejectionOf(buildNoFrom(wireCall({ selector })))
		expect(refused).toBeInstanceOf(z.ZodError)
		expect((refused as z.ZodError).issues.map((i) => i.path.join("."))).toEqual(["name"])
		expect(getCurrentMinFees).not.toHaveBeenCalled()
	})

	test("encoded_call: an unknown selector, a wrong name and an empty name are refused before the entrypoint build", async () => {
		const selector = await selectorOf()
		const unknown = await rejectionOf(build(h, [{ kind: "encoded_call", to: CONTRACT, selector: UNKNOWN_SELECTOR, args: [] }]))
		expect(unknown.constructor).toBe(Error)
		expect(unknown.message).toBe("Method not found")
		for (const name of ["sneaky", ""]) {
			const refused = await rejectionOf(build(h, [{ kind: "encoded_call", to: CONTRACT, selector, args: [], name }]))
			expect(refused.constructor).toBe(ScopeViolationError)
			expect(refused.message).toBe(MISMATCH)
		}
		expect(h.account.buildTxExecutionRequest).not.toHaveBeenCalled()
	})

	test("encoded_call: an absent name is bound to the selector's function and builds", async () => {
		const selector = await selectorOf()
		const result = await build(h, [{ kind: "encoded_call", to: CONTRACT, selector, args: [] }])
		expect(h.account.buildTxExecutionRequest).toHaveBeenCalledTimes(1)
		expect(result.txCalls).toEqual([{ contract: CONTRACT, method: FN.name, args: [], classId: CLASS_ID.toString() }])
	})
})

describe("a dApp call is recorded under its function's name, cleaned, or its selector when none is left", () => {
	const LONG = { ...FN, name: `‮${"n".repeat(70)}` }
	const BLANK = { ...FN, name: "‮" }
	const selectorFor = async (fn: typeof FN) => (await FunctionSelector.fromNameAndParameters(fn.name, fn.parameters)).toString()

	beforeEach(() => {
		const artifact = { functions: [FN, LONG, BLANK], nonDispatchPublicFunctions: [] }
		h.deps.resolver.resolveArtifacts.mockResolvedValue(new Map([[CLASS_ID.toString(), artifact]]) as never)
	})

	test("encoded_call: a plain name as it is (control), an overlong one clamped, a blank one as its selector", async () => {
		const methods: string[] = []
		for (const fn of [FN, LONG, BLANK]) {
			const result = await build(h, [{ kind: "encoded_call", to: CONTRACT, selector: await selectorFor(fn), args: [] }])
			methods.push(result.txCalls[0].method)
		}
		expect(methods).toEqual([FN.name, `${"n".repeat(64)}…`, await selectorFor(BLANK)])
	})

	test("NO_FROM: a plain name as it is (control), an overlong one clamped, a blank one as its selector", async () => {
		noFromHarness()
		const methods: string[] = []
		for (const fn of [FN, LONG, BLANK]) {
			const result = await buildNoFrom(wireCall({ name: fn.name, selector: await selectorFor(fn) }))
			methods.push(result.txCalls[0].method)
		}
		expect(methods).toEqual([FN.name, `${"n".repeat(64)}…`, await selectorFor(BLANK)])
	})
})

describe("NO_FROM account registration", () => {
	// Authorization discovery stubs the account by its registered instance.
	test("the account's contract is registered with its keys, before any resolver work", async () => {
		noFromHarness()
		await buildNoFrom(wireCall({ name: FN.name, selector: await selectorOf() }))
		expect(h.calls).toEqual(["getNetwork", "ensureRegistered", "ensureContractRegistered", "resolveInstances"])
	})
})

describe("an app's priority fee on a send", () => {
	const APP_PRIORITY = { feePerDaGas: 70n, feePerL2Gas: 80n }

	test("standard: the build reads no fee from the operation, so the entrypoint completes the gas settings itself", async () => {
		await h.builder.buildStandard(
			{
				networkId: "net-1",
				accountAddress: ACCOUNT_ADDR.toString(),
				actions: [],
				fee: { maxPriorityFeesPerGas: APP_PRIORITY },
			} as never,
			FENCE,
			{ fake: "feeMethod" } as never,
		)
		expect((h.buildArgs[0] as unknown[])[5]).toBeUndefined()
	})

	test("NO_FROM: the build commits the app's priority fee, and zero when it sets none", async () => {
		noFromHarness()
		const call = wireCall({ name: FN.name, selector: await selectorOf() })
		const built = await buildNoFrom(call, { fee: { gasSettings: { maxPriorityFeesPerGas: APP_PRIORITY } } })
		const { maxPriorityFeesPerGas } = built.txRequest.txContext.gasSettings
		expect([maxPriorityFeesPerGas.feePerDaGas, maxPriorityFeesPerGas.feePerL2Gas]).toEqual([70n, 80n])

		const none = (await buildNoFrom(call)).txRequest.txContext.gasSettings.maxPriorityFeesPerGas
		expect([none.feePerDaGas, none.feePerL2Gas]).toEqual([0n, 0n])
	})
})
