/**
 * Composition test: an approved later `requestCapabilities` adds to what the app holds. The REAL
 * wallet-sdk dispatcher and DappSessionService (the writer that joins each decision into the
 * stored row) run over FakeBrowserApi storage, and the permission window's own row and answer
 * builders press Allow. The approval runner records each send that reaches it. The execution
 * runner stands in for the registration executor, whose check that a key derives its instance
 * needs bb: it records each registration and admits its key as the executor does past that check.
 * No PXE, no bb, no browser. See `apps/extension/tests/COMPOSITION-TESTS.md`.
 */
import { describe, expect, test } from "vitest"
import {
	type Capability,
	type CapabilityParams,
	type CapabilityResult,
	formatCaipAccount,
	type IDappInteractionRunner,
	type IExecutionRunner,
	WalletSdkDispatcher,
} from "@nulo/wallet-bridge"
import { wireAddress, wireArtifact, wireCall, wireInstance, wirePayload, withHeader } from "@nulo/wallet-bridge/testing"
import { FakeBrowserApi } from "@nulo/wallet-core/testing"
import { EventHandler } from "@nulo/wallet-core/utils"
import { buildCapabilityItems, buildGrant, type CapabilityWindowParams } from "@/popup/windows/capabilities/build-items"
import { ServiceCollection } from "@/wallet/base"
import type { ILogger } from "@/wallet/logger"
import { svc } from "@/wallet/services/composition-harness"
import { DappSessionService } from "@/wallet/services/dapp-session/service"
import { AccessLevel } from "@/wallet/services/dapp-session/spec"
import { type ExecutionFence, ProfileDeletionState } from "@/wallet/services/profile/profile-deletion-state"
import { PROFILE_SERVICE_NAME } from "@/wallet/services/profile/spec"
import { rowKeysForEveryProfile } from "@/wallet/storage/sealed-entity-storage.testing"

const CHAIN_ID = 1
const NETWORK = { id: "net1", chainId: CHAIN_ID }
const ORIGIN = "https://auction.example"
const BIDDER = { address: wireAddress("0a"), name: "Bidder", chainId: CHAIN_ID }
const AUCTION = wireAddress("0c")
const TOKEN = wireAddress("0d")
/** Each bid derives an escrow of its own and registers it with its secret key. */
const FIRST_ESCROW = wireAddress("1e")
const SECOND_ESCROW = wireAddress("2e")
const ESCROW_KEY = wireAddress("05")
const TX_HASH = wireAddress("1a")
const logger: ILogger = { log: () => {} }

/** What the app asks for when it connects: any contract to register, so every escrow it will derive,
 *  and the bid's commit with any escrow's keys in scope. */
const FULL_MANIFEST = withHeader({
	capabilities: [
		{ type: "accounts", canGet: true, canCreateAuthWit: true },
		{ type: "contracts", contracts: "*", canRegister: true, canGetMetadata: true },
		{ type: "data", privateEvents: { contracts: [AUCTION] } },
		{
			type: "simulation",
			transactions: { scope: [{ contract: AUCTION, function: "*", additionalScopes: "*" }] },
			utilities: { scope: [{ contract: AUCTION, function: "*" }] },
		},
		{
			type: "transaction",
			scope: [
				{ contract: AUCTION, function: "commit_bid", additionalScopes: "*" },
				{ contract: TOKEN, function: "transfer_to_private" },
			],
		},
	],
})

/** The claim step asks for its one call, using the winning bid's escrow. */
const CLAIM_PATTERN = { contract: AUCTION, function: "claim", additionalScopes: [FIRST_ESCROW] }
const CLAIM_MANIFEST = withHeader({ capabilities: [{ type: "transaction", scope: [CLAIM_PATTERN] }] })

/** The window over what the dispatcher asked, answered as Allow with every row as it opens; the
 *  picker starts with the one account it offers selected. */
function allowAsShown(params: CapabilityParams): CapabilityResult {
	const shown: CapabilityWindowParams = {
		delta: params.delta as Capability[],
		existingGrants: params.existingGrants as Capability[],
		heldGrants: (params.heldGrants ?? params.existingGrants) as Capability[],
		reRequested: new Set(params.reRequested ?? []),
		accountsMembershipOnly: params.accountsMembershipOnly === true,
		consent: params.authorizationsWithoutAsking,
		networkName: "Testnet",
		knownContracts: params.knownContracts ?? [],
	}
	const rows = buildCapabilityItems(shown)
	const account = params.availableAccounts?.length === 1 ? params.availableAccounts[0] : undefined
	const caip = account && formatCaipAccount(account.chainId, account.address)
	const { granted, authorizationsWithoutAsking } = buildGrant({ ...shown, rows, accountsSelected: caip !== undefined })
	return {
		granted,
		...(account && caip ? { selectedAccounts: [caip], accountAliases: { [caip]: account.name } } : {}),
		...(authorizationsWithoutAsking !== undefined ? { authorizationsWithoutAsking } : {}),
	}
}

async function harness() {
	const api = new FakeBrowserApi()
	api.reset()
	const deletionState = new ProfileDeletionState()
	const captureExecutionFence = async (): Promise<ExecutionFence> => ({ profileId: "p1", epoch: deletionState.capture("p1"), session: 1 })
	const macKey = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"])
	const collection = new ServiceCollection()
	collection.add(
		svc(PROFILE_SERVICE_NAME, {
			getActiveProfile: async () => ({ id: "p1" }),
			onProfileDeleted: new EventHandler(),
			deriveDappSessionMacKey: async () => macKey,
			...(await rowKeysForEveryProfile()),
			getDeletionState: () => deletionState,
			captureExecutionFence,
		}),
	)
	const sessions = new DappSessionService(logger, api)
	collection.add(sessions)
	await collection.start()

	const windows: CapabilityParams[] = []
	/** The `additionalScopes` of each send that reached its approval window. */
	const sent: unknown[] = []
	const approvals: IDappInteractionRunner = {
		requestCapabilities: async (params) => {
			windows.push(params)
			return allowAsShown(params)
		},
		execute: async (params) => {
			sent.push((params.operations[0] as { opts: { additionalScopes?: unknown } }).opts.additionalScopes)
			return [{ status: "ok", result: TX_HASH }]
		},
	}
	/** The contracts whose registration reached execution. */
	const registered: string[] = []
	const execution: IExecutionRunner = {
		executeOperations: async (operations, origin, _task, _hooks, _approvals, fence) => {
			for (const op of operations) {
				if (op.kind !== "aztec_registerContract") throw new Error(`unexpected ${op.kind}`)
				const address = String((op.instance as { address: unknown }).address)
				registered.push(address)
				if (op.secretKey !== undefined) {
					await sessions.admitDappRegistration(String(origin.name), fence ?? (await captureExecutionFence()), CHAIN_ID, address)
				}
			}
			return operations.map(() => ({ status: "ok" as const, result: undefined }))
		},
	}
	const dispatcher = new WalletSdkDispatcher(
		{ getNetworksRaw: async () => [NETWORK] },
		{ provisionDefaultAccount: async () => {}, getAccounts: async () => [BIDDER] },
		execution,
		approvals,
		sessions,
		logger,
	)

	const row = await sessions.addDappSession({ url: ORIGIN }, [], [], AccessLevel.Transactions, String(CHAIN_ID), "p1")
	const ctx = { chainId: CHAIN_ID, profileId: "p1", origin: ORIGIN, sessionId: "wire-1", fence: await captureExecutionFence() }
	return {
		windows,
		sent,
		registered,
		request: (manifest: unknown) => dispatcher.dispatch("requestCapabilities", [manifest], ctx),
		register: (escrow: string) => dispatcher.dispatch("registerContract", [wireInstance(escrow), wireArtifact(), ESCROW_KEY], ctx),
		/** The bid's commit, run with the escrow's keys in scope. */
		commit: (escrow: string) =>
			dispatcher.dispatch(
				"sendTx",
				[wirePayload([wireCall(AUCTION, "commit_bid")]), { from: BIDDER.address, additionalScopes: [escrow] }],
				ctx,
			),
		storedGrants: async () => (await sessions.getDappSession(row.id)).capabilityGrants ?? [],
	}
}

describe("an approved later permission request adds to what the app holds", () => {
	test("after a narrower claim request is approved, the next bid registers its escrow with its key and commits with it in scope", async () => {
		const h = await harness()
		await h.request(FULL_MANIFEST)
		await expect(h.register(FIRST_ESCROW)).resolves.toBeUndefined()
		await expect(h.commit(FIRST_ESCROW)).resolves.toBe(TX_HASH)

		await h.request(CLAIM_MANIFEST)
		expect(h.windows.map((params) => params.delta.map((cap) => (cap as Capability).type))).toEqual([
			["accounts", "contracts", "data", "simulation", "transaction"],
			["transaction"],
		])

		await expect(h.register(SECOND_ESCROW)).resolves.toBeUndefined()
		await expect(h.commit(SECOND_ESCROW)).resolves.toBe(TX_HASH)
		expect(h.registered).toEqual([FIRST_ESCROW, SECOND_ESCROW])
		expect(h.sent).toEqual([[FIRST_ESCROW], [SECOND_ESCROW]])

		const transactionScopes = (await h.storedGrants())
			.filter((record) => record.capability.type === "transaction")
			.map((record) => (record.capability as { scope: unknown }).scope)
		expect(transactionScopes).toHaveLength(2)
		expect(transactionScopes).toContainEqual([CLAIM_PATTERN])
		expect(transactionScopes.flat()).toContainEqual({ contract: AUCTION, function: "commit_bid", additionalScopes: "*" })
	})
})
