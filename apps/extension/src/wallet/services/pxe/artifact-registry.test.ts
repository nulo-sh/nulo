import { describe, test, expect, vi } from "vitest"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { type ContractArtifact, contractArtifactFromBuffer, contractArtifactToBuffer } from "@aztec-labs/stdlib/abi"
import { FrozenSchnorrAccountArtifact } from "@nulo/aztec-runtime/account"
import { ArtifactRegistry } from "@nulo/aztec-runtime/pxe"
import type { ArtifactClassIdVerifier, KnownArtifactsLoader, ListedArtifactSource } from "@nulo/aztec-runtime/pxe"
import type { ListedClassState } from "@nulo/aztec-runtime/listed-artifacts"

const emptyLoader: KnownArtifactsLoader = async () => ({ artifacts: new Map(), instances: new Map() })

const makeArtifact = (name: string): ContractArtifact => ({ name }) as unknown as ContractArtifact

/**
 * Pass-through verifier for tests using fake artifacts that don't have
 * the structure needed by upstream `getContractClassFromArtifact`.
 * Treats any artifact as valid for any class id.
 *
 * Tests that exercise the verification path itself use
 * `makeMismatchVerifier()` or `makeRecordingVerifier()` below.
 */
const passthroughVerifier: ArtifactClassIdVerifier = {
	verify: async (artifact, _expected) => artifact,
}

/** Verifier that returns undefined for `mismatchClassIds` (simulating
 *  a class-id mismatch) and passes through otherwise. */
const makeMismatchVerifier = (mismatchClassIds: ReadonlySet<string>): ArtifactClassIdVerifier => ({
	verify: async (artifact: ContractArtifact, expected: Fr) => (mismatchClassIds.has(expected.toString()) ? undefined : artifact),
})

/** Verifier that records every (artifact, expected) call, then
 *  delegates to passthrough. Used to assert recompute + cache behavior. */
const makeRecordingVerifier = () => {
	const calls: Array<{ artifact: ContractArtifact; expected: string }> = []
	const verifier: ArtifactClassIdVerifier = {
		verify: async (artifact, expected) => {
			calls.push({ artifact, expected: expected.toString() })
			return artifact
		},
	}
	return { verifier, calls }
}

describe("ArtifactRegistry.resolve", () => {
	test("a compiled-in class resolves to the compiled-in copy, whatever this PXE stores for it", async () => {
		const classId = new Fr(42)
		const compiledIn = makeArtifact("known-hit")
		const loader: KnownArtifactsLoader = async () => ({ artifacts: new Map([[classId.toString(), compiledIn]]), instances: new Map() })
		const reg = new ArtifactRegistry(loader, { verifier: passthroughVerifier })
		const pxeLookup = vi.fn().mockResolvedValue(makeArtifact("stored, another byte form"))
		expect(await reg.resolve(classId, pxeLookup)).toBe(compiledIn)
		expect(pxeLookup).not.toHaveBeenCalled()
	})

	test("a class the bundle lacks resolves to this PXE's copy (control)", async () => {
		const reg = new ArtifactRegistry(emptyLoader, { verifier: passthroughVerifier })
		const pxeLookup = vi.fn().mockResolvedValue(makeArtifact("pxe-hit"))
		const got = await reg.resolve(new Fr(42), pxeLookup)
		expect((got as { name: string }).name).toBe("pxe-hit")
		expect(pxeLookup).toHaveBeenCalledTimes(1)
	})

	test("pxeOnly=true skips known", async () => {
		const knownArtifact = makeArtifact("known-hit")
		const loader: KnownArtifactsLoader = async () => ({
			artifacts: new Map([[new Fr(1).toString(), knownArtifact]]),
			instances: new Map(),
		})
		const reg = new ArtifactRegistry(loader, { verifier: passthroughVerifier })
		const pxeLookup = vi.fn().mockResolvedValue(undefined)
		const got = await reg.resolve(new Fr(1), pxeLookup, { pxeOnly: true })
		// known has it, but pxeOnly forced the registry to skip the known branch.
		expect(got).toBeUndefined()
		expect(pxeLookup).toHaveBeenCalledTimes(1)
	})

	test("smart-tighten precondition: unknown class-id and pxe-miss → undefined", async () => {
		// This is the case `aztec_registerContract` relies on: when a
		// dApp doesn't pass an artifact and we can't resolve via PXE
		// or the bundled `known` set, resolution returns undefined and
		// the caller throws a tightening error.
		const reg = new ArtifactRegistry(emptyLoader, { verifier: passthroughVerifier })
		const pxeLookup = vi.fn().mockResolvedValue(undefined)
		const got = await reg.resolve(new Fr(99), pxeLookup)
		expect(got).toBeUndefined()
		expect(pxeLookup).toHaveBeenCalledTimes(1)
	})

	test("a compiled-in class resolves without consulting the PXE (bundled-standards bypass)", async () => {
		// Smart-tighten counterpart: bundled standards still resolve
		// without the dApp passing an artifact.
		const classId = new Fr(11)
		const knownArtifact = makeArtifact("known-hit")
		const loader: KnownArtifactsLoader = async () => ({
			artifacts: new Map([[classId.toString(), knownArtifact]]),
			instances: new Map(),
		})
		const reg = new ArtifactRegistry(loader, { verifier: passthroughVerifier })
		const pxeLookup = vi.fn().mockResolvedValue(undefined)
		const got = await reg.resolve(classId, pxeLookup)
		expect(got).toBe(knownArtifact)
		expect(pxeLookup).not.toHaveBeenCalled()
	})

	test("ensureKnown dedupes concurrent calls", async () => {
		let loadCount = 0
		const loader = async () => {
			loadCount++
			await new Promise((r) => setTimeout(r, 0))
			return { artifacts: new Map(), instances: new Map() }
		}
		const reg = new ArtifactRegistry(loader, { verifier: passthroughVerifier })
		await Promise.all([reg.ensureKnown(), reg.ensureKnown(), reg.ensureKnown()])
		expect(loadCount).toBe(1)
	})

	test("getKnownInstance returns undefined until ensureKnown; populated after", async () => {
		const instance = {
			address: { toString: () => "0xabc" },
		} as unknown as import("@aztec-labs/stdlib/contract").ContractInstanceWithAddress
		const loader = async () => ({
			artifacts: new Map(),
			instances: new Map([["0xabc", instance]]),
		})
		const reg = new ArtifactRegistry(loader, { verifier: passthroughVerifier })
		expect(reg.getKnownInstance("0xabc")).toBeUndefined()
		await reg.ensureKnown()
		expect(reg.getKnownInstance("0xabc")).toBe(instance)
	})
})

/**
 * Trust-enforcement contract: every artifact returned to the caller
 * has had its class id verified. Mismatches fall through to the next
 * source (or return undefined if no source matched).
 */
describe("ArtifactRegistry.resolve — class-id trust enforcement", () => {
	test("a mismatched stored artifact resolves to nothing when the bundle lacks the class", async () => {
		const classId = new Fr(99)
		const verifier = makeMismatchVerifier(new Set([classId.toString()]))
		const reg = new ArtifactRegistry(emptyLoader, { verifier })
		// pxe-local returns a tampered artifact; verifier rejects.
		const pxeLookup = vi.fn().mockResolvedValue(makeArtifact("pxe-tampered"))

		const got = await reg.resolve(classId, pxeLookup)

		expect(got).toBeUndefined()
	})

	test("pxeOnly + mismatched pxe-local → undefined (no fall-through)", async () => {
		const classId = new Fr(7)
		const verifier = makeMismatchVerifier(new Set([classId.toString()]))
		const reg = new ArtifactRegistry(emptyLoader, { verifier })
		const pxeLookup = vi.fn().mockResolvedValue(makeArtifact("pxe-tampered"))

		const got = await reg.resolve(classId, pxeLookup, { pxeOnly: true })

		expect(got).toBeUndefined()
	})

	test("verifier cache: repeat resolve of the same artifact object does NOT recompute", async () => {
		const classId = new Fr(123)
		const { verifier, calls } = makeRecordingVerifier()
		const reg = new ArtifactRegistry(emptyLoader, { verifier })
		const pxeLookup = vi.fn().mockResolvedValue(makeArtifact("pxe-hit"))

		const first = await reg.resolve(classId, pxeLookup)
		const second = await reg.resolve(classId, pxeLookup)

		expect(second).toBe(first)
		expect(calls).toHaveLength(1)
		expect(calls[0].expected).toBe(classId.toString())
	})

	test("a class id verified in one store does not vouch for another store's object", async () => {
		const classId = new Fr(77)
		const verified = makeArtifact("store-a")
		const forged = makeArtifact("store-b")
		const seen: ContractArtifact[] = []
		const verifier: ArtifactClassIdVerifier = {
			verify: async (artifact) => {
				seen.push(artifact)
				return artifact === forged ? undefined : artifact
			},
		}
		const reg = new ArtifactRegistry(emptyLoader, { verifier })

		await expect(reg.resolve(classId, async () => verified, { pxeOnly: true })).resolves.toBe(verified)
		await expect(reg.resolve(classId, async () => forged, { pxeOnly: true })).resolves.toBeUndefined()
		expect(seen).toEqual([verified, forged])
	})

	test("a verifier that returns another object leaves nothing cached", async () => {
		const input = makeArtifact("input")
		const returned = makeArtifact("returned")
		const seen: ContractArtifact[] = []
		const verifier: ArtifactClassIdVerifier = {
			verify: async (artifact) => {
				seen.push(artifact)
				return artifact === input ? returned : artifact
			},
		}
		const reg = new ArtifactRegistry(emptyLoader, { verifier })

		await expect(reg.resolve(new Fr(5), async () => input)).resolves.toBe(returned)
		await expect(reg.resolve(new Fr(5), async () => input)).resolves.toBe(returned)
		await expect(reg.resolve(new Fr(5), async () => returned)).resolves.toBe(returned)
		expect(seen).toEqual([input, input, returned])
	})

	test("the same artifact object under another class id is verified again", async () => {
		const artifact = makeArtifact("pxe-hit")
		const { verifier, calls } = makeRecordingVerifier()
		const reg = new ArtifactRegistry(emptyLoader, { verifier })

		await reg.resolve(new Fr(1), async () => artifact)
		await reg.resolve(new Fr(2), async () => artifact)

		expect(calls.map((call) => call.expected)).toEqual([new Fr(1).toString(), new Fr(2).toString()])
	})

	test("known branch does NOT recompute (already keyed by load-time class id)", async () => {
		const classId = new Fr(11)
		const knownArtifact = makeArtifact("known-hit")
		const loader: KnownArtifactsLoader = async () => ({
			artifacts: new Map([[classId.toString(), knownArtifact]]),
			instances: new Map(),
		})
		const { verifier, calls } = makeRecordingVerifier()
		const reg = new ArtifactRegistry(loader, { verifier })
		const pxeLookup = vi.fn().mockResolvedValue(undefined)

		const got = await reg.resolve(classId, pxeLookup)

		expect(got).toBe(knownArtifact)
		// Known branch returned the artifact WITHOUT calling the
		// verifier — the load-time `loadProductionKnownArtifacts` step
		// already keyed by class-id-from-Poseidon, so the
		// `Map.get(classId.toString())` lookup is itself the equality
		// check. Recomputing would be hash twice.
		expect(calls).toHaveLength(0)
	})
})

describe("ArtifactRegistry.resolve, a class the current list names", () => {
	/** A store's own copy: what it reads back is a fresh object, parsed again. */
	const asStored = (artifact: ContractArtifact) => contractArtifactFromBuffer(contractArtifactToBuffer(artifact))
	const withOtherCode = () => {
		const copy = asStored(FrozenSchnorrAccountArtifact)
		copy.functions[0].bytecode = Buffer.from("other code")
		return copy
	}
	const classId = new Fr(7)
	const signed = FrozenSchnorrAccountArtifact
	const listedIn = (state: ListedClassState, artifact?: ContractArtifact): ListedArtifactSource => ({
		hasSet: () => true,
		state: (id) => (id === classId.toString() ? state : "unlisted"),
		artifact: (id) => (id === classId.toString() ? artifact : undefined),
	})

	test("before the host holds a set, no class resolves past the compiled-in ones, the store's copy included", async () => {
		const noSet: ListedArtifactSource = { hasSet: () => false, state: () => "unlisted", artifact: () => undefined }
		const reg = new ArtifactRegistry(emptyLoader, { verifier: passthroughVerifier, listed: noSet })
		expect(await reg.resolve(classId, vi.fn().mockResolvedValue(asStored(signed)))).toBeUndefined()
	})

	test("resolves to its verified file when the store holds none or the same code", async () => {
		const reg = new ArtifactRegistry(emptyLoader, { verifier: passthroughVerifier, listed: listedIn("verified", signed) })
		expect(await reg.resolve(classId, vi.fn().mockResolvedValue(undefined))).toBe(signed)
		expect(await reg.resolve(classId, vi.fn().mockResolvedValue(asStored(signed)))).toBe(signed)
	})

	test("resolves to nothing, never to the store's copy, while its file is not verified or the store holds other code", async () => {
		const other = withOtherCode()
		const stored = vi.fn().mockResolvedValue(other)
		for (const state of ["pending", "failed", "unrunnable"] as const) {
			const reg = new ArtifactRegistry(emptyLoader, { verifier: passthroughVerifier, listed: listedIn(state) })
			expect(await reg.resolve(classId, stored)).toBeUndefined()
		}
		const reg = new ArtifactRegistry(emptyLoader, { verifier: passthroughVerifier, listed: listedIn("verified", signed) })
		expect(await reg.resolve(classId, stored)).toBeUndefined()
		expect(await reg.resolve(new Fr(8), stored)).toBe(other)
	})
})
