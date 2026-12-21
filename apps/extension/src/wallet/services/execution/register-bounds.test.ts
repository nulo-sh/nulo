// @vitest-environment node
/**
 * A dApp's registrations through the real PXE service, with arguments crossing as JSON as the worker
 * hop sends them, admitted against the real registration counts: the refusal as the dApp reads it,
 * what a refused call writes, and a sender the person adds, which is not counted. Node environment
 * for the real key derivation.
 */

import { describe, expect, test } from "vitest"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { jsonStringify } from "@aztec-labs/foundation/json-rpc"
import type { PXE } from "@aztec-labs/pxe/client/bundle"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import { computePartialAddress, type ContractInstanceWithAddress } from "@aztec-labs/stdlib/contract"
import { RegistrationsUsedUpError } from "@nulo/extension-messaging/errors"
import { MemoryStorageArea } from "@nulo/wallet-core/storage"
import { FrozenSchnorrAccountArtifact, NuloAccount } from "@nulo/aztec-runtime/account"
import { ChainRuntime, endpointsKey, PxeService } from "@nulo/aztec-runtime/pxe"
import type { ILogger } from "@nulo/wallet-core/logger"
import { ConfigStore } from "@/wallet/config"
import { LoggerStore } from "@/wallet/logger"
import { AccountStateService } from "@/wallet/services/account-state/service"
import {
	APP_REGISTRATIONS_PER_CHAIN,
	type ListedRegistration,
	RegistrationAllowance,
} from "@/wallet/services/dapp-session/registration-allowance"
import { toWalletResponseError } from "@/wallet/services/wallet-sdk/error-envelope"
import { rowKeysForEveryProfile } from "@/wallet/storage/sealed-entity-storage.testing"
import { sealedEntityStorage } from "@/wallet/storage/stores"
import { RegistrationExecutor } from "./registration-executor"

const noRoute = (): never => {
	throw new Error("this test builds no send route")
}

/** One key for every profile, as an unlocked worker holds it. */
const ROW_KEYS = await rowKeysForEveryProfile()

const noopLogger: ILogger = { log: () => {} }
const NETWORK = { id: "net1", profileId: "p1", chainId: 1, primaryEndpointId: "ep1", endpoints: [{ id: "ep1", rpcUrl: "http://fake" }] }

const addressAt = (i: number) => AztecAddress.fromBigIntUnsafe(BigInt(i + 1))
const distinct = (from: number, count: number) => Array.from({ length: count }, (_, i) => addressAt(from + i))

/** An account instance in the wire form a dApp sends, with its own secret key. */
async function keyedInstance(seed: bigint) {
	const account = (await NuloAccount.new(new Fr(seed), noopLogger, "account")) as unknown as {
		instance: ContractInstanceWithAddress
		secretKey: Fr
	}
	return {
		instance: JSON.parse(jsonStringify(account.instance)),
		secretKey: account.secretKey.toString(),
		address: account.instance.address,
		partialAddress: (await computePartialAddress(account.instance)).toString(),
	}
}

function overTheWire<A extends unknown[], R>(call: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
	return async (...args) => call(...(JSON.parse(jsonStringify(args)) as A))
}

function makeService(senders: AztecAddress[], accounts: AztecAddress[]) {
	const writes: string[] = []
	const accountAddressOf = new Map<string, AztecAddress>()
	const pxe = {
		getTaggingSecretSources: async () => senders.map((sender) => ({ kind: "address-derived", sender })),
		registerTaggingSecretSource: async ({ sender }: { sender: AztecAddress }) => {
			writes.push("registerSender")
			senders.push(sender)
		},
		getRegisteredAccounts: async () => accounts.map((address) => ({ address })),
		registerAccount: async (_keys: unknown, partialAddress: Fr) => {
			const address = accountAddressOf.get(partialAddress.toString())
			if (!address) throw new Error("unknown test key")
			writes.push("registerAccount")
			accounts.push(address)
			return { address }
		},
		getContractArtifact: async () => undefined,
		registerContractClass: async () => {},
		registerContract: async (instance: ContractInstanceWithAddress) => {
			writes.push("registerContract")
			return instance.address
		},
	} as unknown as PXE
	const pxeService = new PxeService({ connect: async () => {}, getProfiles: async () => [] }, noopLogger, {
		createRoute: noRoute,
		createChainRuntime: async (n) => new ChainRuntime(n.chainId, {} as never, pxe, endpointsKey(n.endpoints)),
	})
	;(pxeService as unknown as { initialized: boolean }).initialized = true

	const allowance = new RegistrationAllowance(sealedEntityStorage("dappRegistrations", new MemoryStorageArea(), ROW_KEYS.rowKeys))
	const networkService = { getNetwork: async () => NETWORK }
	const wirePxe = {
		registerSender: overTheWire(pxeService.registerSender.bind(pxeService)),
		registerAccount: overTheWire(pxeService.registerAccount.bind(pxeService)),
		registerContract: overTheWire(pxeService.registerContract.bind(pxeService)),
		getContractArtifact: async () => FrozenSchnorrAccountArtifact,
	}
	const executor = new RegistrationExecutor({
		networkService,
		pxeService: wirePxe,
		dappSessionService: {
			admitDappRegistration: (origin: string, fence: { profileId: string }, chainId: number, listed?: ListedRegistration) =>
				allowance.admit(fence.profileId, chainId, origin, undefined, listed),
		},
	} as never) as unknown as {
		executeAztecRegisterSender(op: unknown, registrant: unknown): Promise<unknown>
		executeAztecRegisterContract(op: unknown, registrant: unknown): Promise<unknown>
	}
	const accountState = new AccountStateService(new LoggerStore(new ConfigStore()))
	Object.assign(accountState, { initialized: true, networkService, pxeService: wirePxe })
	const dapp = { origin: "https://app.example", fence: { profileId: NETWORK.profileId, epoch: 0, session: 1 } }
	const dappSender = (address: AztecAddress) =>
		executor.executeAztecRegisterSender({ kind: "aztec_registerSender", networkId: NETWORK.id, address: address.toString() }, dapp)
	const dappContract = (keyed: Awaited<ReturnType<typeof keyedInstance>>, withKey = true) => {
		accountAddressOf.set(keyed.partialAddress, keyed.address)
		return executor.executeAztecRegisterContract(
			{
				kind: "aztec_registerContract",
				networkId: NETWORK.id,
				instance: keyed.instance,
				secretKey: withKey ? keyed.secretKey : undefined,
			},
			dapp,
		)
	}
	const useUpShare = async (spent = 0) => {
		for (const address of distinct(1000, APP_REGISTRATIONS_PER_CHAIN - spent)) await dappSender(address)
		writes.length = 0
	}
	const ownSender = (address: AztecAddress) => accountState.addSender(NETWORK.id, address.toString())
	return { writes, dappSender, dappContract, ownSender, useUpShare }
}

const dappReads = (error: unknown) => toWalletResponseError(error)
const USED_UP_ENVELOPE = toWalletResponseError(new RegistrationsUsedUpError())

describe(`an app's registrations on a profile's chain stop at ${APP_REGISTRATIONS_PER_CHAIN}`, () => {
	test("past its share, its keyed contract registers neither the account nor the contract", async () => {
		const { writes, dappContract, useUpShare } = makeService([], [])
		await useUpShare()
		const refusal = await dappContract(await keyedInstance(2n)).catch((e: unknown) => e)
		expect(refusal).toBeInstanceOf(RegistrationsUsedUpError)
		expect(writes).toEqual([])
	})

	test("31 registrations of one sender spend one, so a second keyed contract still registers", async () => {
		const { writes, dappSender, dappContract } = makeService([], [])
		for (let i = 0; i < 31; i++) await dappSender(addressAt(500))
		await dappContract(await keyedInstance(2n))
		await dappContract(await keyedInstance(3n))
		expect(writes.filter((w) => w === "registerAccount")).toHaveLength(2)
	})

	test("an address the chain holds and a fresh one get the same answer, under the share and past it", async () => {
		const held = distinct(0, 100)
		const { writes, dappSender, useUpShare } = makeService([...held], distinct(100, 28))
		await dappSender(held[0])
		await dappSender(addressAt(500))
		expect(writes).toEqual(["registerSender", "registerSender"])
		await useUpShare(2)
		const refusals = await Promise.all([held[1], addressAt(501)].map((a) => dappSender(a).catch((e: unknown) => e)))
		expect(refusals.map(dappReads)).toEqual([USED_UP_ENVELOPE, USED_UP_ENVELOPE])
		expect(writes).toEqual([])
	})

	test("a keyless contract is not counted and is admitted past the share", async () => {
		const { writes, dappContract, useUpShare } = makeService([], [])
		await useUpShare()
		await dappContract(await keyedInstance(2n), false)
		expect(writes).toEqual(["registerContract"])
	})

	test("a sender the person adds is not counted and is admitted past the share", async () => {
		const { writes, ownSender, useUpShare } = makeService([], [])
		await useUpShare()
		await ownSender(addressAt(500))
		expect(writes).toEqual(["registerSender"])
	})
})
