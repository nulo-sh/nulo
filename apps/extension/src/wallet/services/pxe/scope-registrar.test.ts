import type { IPXE } from "@nulo/aztec-runtime/pxe"
import { ContractNotRegisteredError } from "@nulo/extension-messaging/errors"
import { describe, expect, test, vi } from "vitest"
import { createScopeRegistrar } from "./scope-registrar"

const network = {
	profileId: "p1",
	chainId: 31337,
	l1ChainId: 31337,
	endpoints: [{ id: "primary", rpcUrl: "http://n/1" }],
	pxeGeneration: "gen-A",
}

/** A PXE holding the keys of `held`. */
const pxeHolding = (...held: string[]) =>
	({ getRegisteredAccounts: async () => held.map((address) => ({ address: { toString: () => address } })) }) as unknown as IPXE

function makeDeps(liveness: boolean[] = [true, true]) {
	const ensureRegistered = vi.fn(async () => {})
	const getAccount = vi.fn(async (_p: string, _c: number, address: string) =>
		address.startsWith("0xforeign") ? undefined : ({} as never),
	)
	const getAccountContract = vi.fn(async () => ({ ensureRegistered }) as never)
	const isChainLive = vi.fn(async () => liveness.shift() ?? true)
	return { ensureRegistered, getAccount, getAccountContract, isChainLive }
}

describe("createScopeRegistrar", () => {
	test("registers each scope the PXE lacks as the profile's account on the op's chain", async () => {
		const deps = makeDeps()
		const pxe = pxeHolding()
		await createScopeRegistrar(deps, deps)(pxe, network, ["0xa", "0xb"])
		expect(deps.getAccountContract.mock.calls).toEqual([
			["p1", 31337, "0xa"],
			["p1", 31337, "0xb"],
		])
		expect(deps.ensureRegistered.mock.calls).toEqual([[pxe], [pxe]])
	})

	test("a contract its app registered with its key, which the PXE holds, passes beside an account it registers", async () => {
		const deps = makeDeps()
		const pxe = pxeHolding("0xforeign-held")
		await createScopeRegistrar(deps, deps)(pxe, network, ["0xforeign-held", "0xa"])
		expect(deps.getAccountContract.mock.calls).toEqual([["p1", 31337, "0xa"]])
		expect(deps.ensureRegistered.mock.calls).toEqual([[pxe]])
	})

	test("a scope the PXE lacks with no account row is refused as unregistered and registers nothing", async () => {
		const deps = makeDeps()
		await expect(createScopeRegistrar(deps, deps)(pxeHolding(), network, ["0xforeign", "0xa"])).rejects.toBeInstanceOf(
			ContractNotRegisteredError,
		)
		expect(deps.ensureRegistered).not.toHaveBeenCalled()
	})

	test("a chain being deleted registers nothing", async () => {
		const deps = makeDeps([false])
		await expect(createScopeRegistrar(deps, deps)(pxeHolding(), network, ["0xa"])).rejects.toThrowError("the network was removed")
		expect(deps.getAccountContract).not.toHaveBeenCalled()
	})

	test("a chain deleted during registration refuses the retry", async () => {
		const deps = makeDeps([true, false])
		await expect(createScopeRegistrar(deps, deps)(pxeHolding(), network, ["0xa"])).rejects.toThrowError("the network was removed")
		expect(deps.ensureRegistered).toHaveBeenCalledTimes(1)
	})
})
