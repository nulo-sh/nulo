// @vitest-environment node
/**
 * A dApp send's `additionalScopes` through the real dispatcher, execution service (keyed
 * `registerContract` with real key derivation) and session service; the PXE client and the approval
 * runner only record. Node environment: foundation's poseidon fails under jsdom.
 */
import { describe, expect, test, vi } from "vitest"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { jsonStringify } from "@aztec-labs/foundation/json-rpc"
import type { ContractInstanceWithAddress } from "@aztec-labs/stdlib/contract"
import { ScopeViolationError } from "@nulo/extension-messaging/errors"
import { FrozenSchnorrAccountArtifact, NuloAccount } from "@nulo/aztec-runtime/account"
import { type IDappInteractionRunner, WalletSdkDispatcher } from "@nulo/wallet-bridge"
import { wireAddress, wireCall, wirePayload } from "@nulo/wallet-bridge/testing"
import type { ILogger } from "@nulo/wallet-core/logger"
import { FakeBrowserApi } from "@nulo/wallet-core/testing"
import { EventHandler } from "@nulo/wallet-core/utils"
import { NOOP_PROOF_GATE } from "@/e2e/proof-gate"
import { ServiceCollection } from "@/wallet/base"
import { ConfigStore } from "@/wallet/config"
import { LoggerStore } from "@/wallet/logger"
import { AccountService } from "@/wallet/services/account/service"
import { AuthRegistryService } from "@/wallet/services/auth-registry/service"
import { svc } from "@/wallet/services/composition-harness"
import { ContactService } from "@/wallet/services/contact/service"
import { DappSessionService } from "@/wallet/services/dapp-session/service"
import { AccessLevel, type GrantedCapabilityRecord } from "@/wallet/services/dapp-session/spec"
import { ExecutionService } from "@/wallet/services/execution/service"
import { FpcService } from "@/wallet/services/fpc/service"
import { LegalAcceptanceService } from "@/wallet/services/legal/service"
import { NetworkService } from "@/wallet/services/network/service"
import { OperationJournalService } from "@/wallet/services/operation-journal/service"
import { PriceService } from "@/wallet/services/price/service"
import { type ExecutionFence, ProfileDeletionState } from "@/wallet/services/profile/profile-deletion-state"
import { ProfileService } from "@/wallet/services/profile/service"
import type { PxeServiceClient } from "@/wallet/services/pxe/client"
import { TaskService } from "@/wallet/services/task/service"
import { TokenService } from "@/wallet/services/token/service"
import { TransactionService } from "@/wallet/services/transaction/service"
import { toWalletResponseError } from "@/wallet/services/wallet-sdk/error-envelope"
import { rowKeysForEveryProfile } from "@/wallet/storage/sealed-entity-storage.testing"

const NETWORK = {
	id: "net1",
	profileId: "p1",
	chainId: 1,
	l1ChainId: 5,
	primaryEndpointId: "ep1",
	endpoints: [{ id: "ep1", rpcUrl: "http://fake" }],
}
const APP_A = "https://a.example"
const APP_B = "https://b.example"
/** The person's account approved for app A, and another account of theirs that is not. */
const APPROVED = wireAddress("0a")
const UNAPPROVED = wireAddress("0b")
/** The contract whose function the send calls. */
const CALLED = wireAddress("0c")
const CLAIM = "claim_winning_bid"
const SCOPE_ENVELOPE = toWalletResponseError(new ScopeViolationError("Scope violation"))
const noopLogger: ILogger = { log: () => {} }

/** A contract instance with keys of its own, as a dApp sends it, with the secret key it registers. */
async function keyedContract(seed: bigint): Promise<{ address: string; instance: Record<string, unknown>; secretKey: string }> {
	const contract = (await NuloAccount.new(new Fr(seed), noopLogger, "keyed")) as unknown as {
		instance: ContractInstanceWithAddress
		secretKey: Fr
	}
	return {
		address: contract.instance.address.toString(),
		instance: JSON.parse(jsonStringify(contract.instance)),
		secretKey: contract.secretKey.toString(),
	}
}

async function makeHarness() {
	const api = new FakeBrowserApi()
	api.reset()
	const logger = new LoggerStore(new ConfigStore())
	const deletionState = new ProfileDeletionState()
	const captureExecutionFence = async (): Promise<ExecutionFence> => ({ profileId: "p1", epoch: deletionState.capture("p1"), session: 1 })
	const macKey = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"])
	const registered: Array<{ kind: string; chainId: number; secretKey?: string }> = []
	const pxeClient = {
		getContractArtifact: async () => FrozenSchnorrAccountArtifact,
		registerAccount: async (network: { chainId: number }, secretKey: unknown) => {
			registered.push({ kind: "account", chainId: network.chainId, secretKey: String(secretKey) })
		},
		registerContract: async (network: { chainId: number }) => {
			registered.push({ kind: "contract", chainId: network.chainId })
		},
		onProvePhase: { add: () => {} },
	} as unknown as PxeServiceClient

	const collection = new ServiceCollection()
	collection.add(
		svc(ProfileService.name, {
			getActiveProfile: async () => ({ id: "p1" }),
			getProfiles: async () => [{ id: "p1" }],
			getDeletionState: () => deletionState,
			captureExecutionFence,
			deriveDappSessionMacKey: async () => macKey,
			setExpiryDeferral: () => {},
			onActiveProfileChanged: new EventHandler<unknown>(),
			...(await rowKeysForEveryProfile()),
		}),
	)
	collection.add(svc(NetworkService.name, { getNetwork: async () => NETWORK }))
	collection.add(svc(AccountService.name, {}))
	collection.add(svc(TransactionService.name, { onTransactionUpdated: { add: () => {} } }))
	collection.add(svc(TokenService.name, {}))
	collection.add(svc(FpcService.name, { onFpcUpdated: { add: () => {} }, onFpcDeleted: { add: () => {} } }))
	collection.add(svc(ContactService.name, {}))
	collection.add(svc(AuthRegistryService.name, {}))
	collection.add(svc(LegalAcceptanceService.name, { assertCurrent: async () => {} }))
	collection.add(new OperationJournalService(logger, api))
	collection.add(svc(TaskService.name, { startNewTask: () => ({ complete: vi.fn(), fail: vi.fn(), cancel: vi.fn() }) }))
	collection.add(svc(PriceService.name, {}))
	const sessions = new DappSessionService(logger, api)
	collection.add(sessions)
	const execution = new ExecutionService(logger, NOOP_PROOF_GATE, () => pxeClient)
	collection.add(execution)
	await collection.start()

	/** The `additionalScopes` of each send that reached the approval window. */
	const reachedApproval: unknown[] = []
	const approvals: Partial<IDappInteractionRunner> = {
		execute: async (params) => {
			reachedApproval.push((params.operations[0] as { opts: { additionalScopes: unknown } }).opts.additionalScopes)
			return [{ status: "ok", result: "0xtx" }] as never
		},
	}
	const dispatcher = new WalletSdkDispatcher(
		{ getNetworksRaw: async () => [NETWORK] } as never,
		{
			provisionDefaultAccount: async () => {},
			getAccounts: async () =>
				[APPROVED, UNAPPROVED].map((address, i) => ({ address, name: `Account ${i}`, chainId: NETWORK.chainId })),
		},
		execution,
		approvals as IDappInteractionRunner,
		sessions,
		noopLogger,
	)

	/** An app with `APPROVED` as its only account, allowed to register `registrable` and to call `CLAIM`
	 *  with `listed` as the pattern's additional scopes, as aztec.js's capability pattern carries them. */
	const connect = async (origin: string, registrable: string, listed: string[]) => {
		const row = await sessions.addDappSession(
			{ url: origin },
			[],
			[`aztec:${NETWORK.chainId}:${APPROVED}`],
			AccessLevel.Transactions,
			String(NETWORK.chainId),
			"p1",
		)
		await sessions.setCapabilityGrants(row.id, [
			{ capability: { type: "accounts", canGet: true }, grantedAt: 1 },
			{ capability: { type: "contracts", contracts: [registrable], canRegister: true }, grantedAt: 1 },
			{
				capability: { type: "transaction", scope: [{ contract: CALLED, function: CLAIM, additionalScopes: listed }] },
				grantedAt: 1,
			},
		] as unknown as GrantedCapabilityRecord[])
		const ctx = { chainId: NETWORK.chainId, profileId: "p1", origin, sessionId: `wire-${origin}`, fence: await captureExecutionFence() }
		return {
			register: (contract: { instance: Record<string, unknown>; secretKey: string }) =>
				dispatcher.dispatch("registerContract", [contract.instance, undefined, contract.secretKey], ctx),
			send: (additionalScopes: string[]) =>
				dispatcher.dispatch("sendTx", [wirePayload([wireCall(CALLED, CLAIM)]), { from: APPROVED, additionalScopes }], ctx),
		}
	}
	return { connect, registered, reachedApproval }
}

const refusalOf = (call: Promise<unknown>) =>
	call.then(
		() => undefined,
		(error: unknown) => toWalletResponseError(error),
	)

describe("a dApp send's additionalScopes", () => {
	test("an account approved for the app reaches the approval window", async () => {
		const { connect, reachedApproval } = await makeHarness()
		const a = await connect(APP_A, (await keyedContract(2n)).address, [])

		await expect(a.send([APPROVED])).resolves.toBe("0xtx")

		expect(reachedApproval).toEqual([[APPROVED]])
	})

	test("a contract the app registered with its own secret key reaches the approval window", async () => {
		const { connect, registered, reachedApproval } = await makeHarness()
		const escrow = await keyedContract(2n)
		const a = await connect(APP_A, escrow.address, [escrow.address])
		await a.register(escrow)
		expect(registered).toEqual([
			{ kind: "account", chainId: NETWORK.chainId, secretKey: escrow.secretKey },
			{ kind: "contract", chainId: NETWORK.chainId },
		])

		await expect(a.send([escrow.address])).resolves.toBe("0xtx")

		expect(reachedApproval).toEqual([[escrow.address]])
	})

	describe("is refused, and nothing reaches the approval window, even when the app's grant lists it", () => {
		test("another account of the person", async () => {
			const { connect, reachedApproval } = await makeHarness()
			const a = await connect(APP_A, (await keyedContract(2n)).address, [UNAPPROVED])

			expect(await refusalOf(a.send([UNAPPROVED]))).toEqual(SCOPE_ENVELOPE)

			expect(reachedApproval).toEqual([])
		})

		test("a contract another app registered with its secret key", async () => {
			const { connect, registered, reachedApproval } = await makeHarness()
			const own = await keyedContract(2n)
			const others = await keyedContract(3n)
			const a = await connect(APP_A, own.address, [own.address, others.address])
			const b = await connect(APP_B, others.address, [others.address])
			await b.register(others)
			expect(registered[0]).toEqual({ kind: "account", chainId: NETWORK.chainId, secretKey: others.secretKey })

			expect(await refusalOf(a.send([others.address]))).toEqual(SCOPE_ENVELOPE)

			expect(reachedApproval).toEqual([])
		})

		test("a contract the app registered with its key that its grant does not list", async () => {
			const { connect, registered, reachedApproval } = await makeHarness()
			const escrow = await keyedContract(2n)
			const a = await connect(APP_A, escrow.address, [])
			await a.register(escrow)
			expect(registered).toHaveLength(2)

			expect(await refusalOf(a.send([escrow.address]))).toEqual(SCOPE_ENVELOPE)

			expect(reachedApproval).toEqual([])
		})

		test("a contract the app may register but never registered with a key", async () => {
			const { connect, registered, reachedApproval } = await makeHarness()
			const escrow = await keyedContract(2n)
			const a = await connect(APP_A, escrow.address, [escrow.address])

			expect(await refusalOf(a.send([escrow.address]))).toEqual(SCOPE_ENVELOPE)

			expect(registered).toEqual([])
			expect(reachedApproval).toEqual([])
		})
	})
})
