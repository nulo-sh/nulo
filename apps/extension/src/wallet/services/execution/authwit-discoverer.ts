// Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0.
/**
 * `AuthwitDiscoverer` — owns the authwit-related logic that would
 * otherwise be tangled inside `ExecutionService`:
 *
 *   - `discoverPrivateAuthwits` — runs a `SKIP_TX_VALIDATION` simulation
 *     and turns the resulting `CallAuthorizationRequest` offchain
 *     effects into `AddPrivateAuthwitAction` entries the caller splices
 *     into the operation's action list.
 *   - `computeCallMessageHash` / `computeEncodedCallMessageHash` /
 *     `computeIntentMessageHash` — the three authwit message-hash
 *     helpers called by `buildTxRequest` when adding public/private
 *     authwits to the action list. Pure functions of
 *     `content + nodeInfo + pre-resolved instances/artifacts` maps.
 *
 * `discoverPrivateAuthwits` takes `buildTxRequest` as a callback rather
 * than depending on `TxRequestBuilder` directly, because callers may
 * choose between the legacy facade `buildTxRequest` and
 * `TxRequestBuilder.buildStandard` without changing this discoverer's
 * signature.
 *
 * `AuthwitDiscoverer` does NOT write to the auth registry — it only
 * computes hashes and emits action shapes. `trackAuthwit` (registry
 * write) lives at the call site for now; moving it to after-send
 * requires the executor coordinator to own that flush point.
 */

import { Fr } from "@aztec-labs/foundation/curves/bn254"
import {
	type FunctionAbi,
	FunctionSelector,
	type FunctionType,
	FunctionCall,
	encodeArguments,
	getFunctionReturnType,
} from "@aztec-labs/stdlib/abi"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import { computeAuthWitMessageHash, computeInnerAuthWitHash } from "@aztec-labs/aztec.js/authorization"
import type { ContractArtifact } from "@aztec-labs/stdlib/abi"
import type { NodeInfo, ContractInstanceWithAddress } from "@aztec-labs/stdlib/contract"
import type { AztecNode } from "@aztec-labs/stdlib/interfaces/client"
import { collectOffchainEffects, type TxExecutionRequest } from "@aztec-labs/stdlib/tx"
import type { ILogger } from "@/wallet/logger"
import { AccountFeePaymentMethodOptions } from "@aztec-labs/entrypoints/account"
import type { IAccountContract } from "@nulo/aztec-runtime/account"
import {
	AUTHWIT_CALL_BINDING,
	assertSelectorBinding,
	findFunctionByName,
	findFunctionBySelector,
	requireArtifact,
} from "./contract-resolver"
import type { IPXE } from "@nulo/aztec-runtime/pxe"
import { chainInfoFrom, liveChainInfo, type SelectedNetworkChainInfo } from "@nulo/aztec-runtime/utils"
import type { Action, AddPrivateAuthwitAction, CallAuthwitContent, EncodedCallAuthwitContent, IntentAuthwitContent } from "./spec"
import type { DiscoveredAuthwit } from "@nulo/wallet-bridge"
import { carriedHashes, decodeAuthwitEffects } from "./decode-authwit-effects"

/** What one discovery simulation found: the wire actions to splice into the
 *  build, and the decoded authorization behind each (same order), then each
 *  one another account of the send already gave, which no action signs. */
export type DiscoveredPrivateAuthwits = {
	actions: AddPrivateAuthwitAction[]
	discovered: DiscoveredAuthwit[]
}

/** Minimal build-context the discoverer needs from `buildTxRequest`.
 *  Callers produce this by calling either the facade's legacy
 *  `buildTxRequest` method or `TxRequestBuilder.buildStandard`. */
export type DiscoverContext = {
	txRequest: TxExecutionRequest
	node: AztecNode
	pxe: IPXE
	account: IAccountContract
	scopes: AztecAddress[]
	/** The wallet's accounts among `scopes`: the run stubs these and no other scope. */
	accountScopes: AztecAddress[]
	/** Stored chain identity for the user-selected network. Used to rebind
	 *  the live node's `getNodeInfo()` before deriving the authwit
	 *  `chainInfo`. */
	network: SelectedNetworkChainInfo
}

/** Callback provided by the caller so the discoverer can run its
 *  kernelless simulation without reaching into facade state. */
export type BuildTxRequestFn = (
	op: { networkId: string; accountAddress: string; actions: Action[]; opts?: { additionalScopes?: unknown } },
	paymentMethod: AccountFeePaymentMethodOptions,
) => Promise<DiscoverContext>

/** A `call`-kind authwit's call as its message hash commits to it: `fn`'s selector and `args` as
 *  fields. Throws when the arguments do not fit `fn`. Every reading of such an authwit encodes
 *  through here, so none can differ from the fields it signs. */
export async function encodeAuthwitCall(fn: FunctionAbi, args: unknown[]): Promise<{ selector: FunctionSelector; fields: Fr[] }> {
	return { selector: await FunctionSelector.fromNameAndParameters(fn.name, fn.parameters), fields: encodeArguments(fn, args) }
}

/** The `compute*MessageHash` methods hash over the `nodeInfo` they are given and do not validate chain identity:
 *  a signing caller passes one already checked against the selected network. */
export class AuthwitDiscoverer {
	public constructor(readonly _logger: ILogger) {}

	/** One `message_hash` action per authorization request on behalf of the build's account that a
	 *  simulation stubbing every account of the build's scopes emits, and a listed record per request
	 *  another of those accounts' carried witness covers; the validated simulation verifies the
	 *  witnesses. */
	public async discoverPrivateAuthwits(
		op: Parameters<BuildTxRequestFn>[0],
		buildTxRequest: BuildTxRequestFn,
	): Promise<DiscoveredPrivateAuthwits> {
		const { txRequest, node, pxe, account, scopes, accountScopes, network } = await buildTxRequest(
			op,
			AccountFeePaymentMethodOptions.PREEXISTING_FEE_JUICE,
		)

		// Kernelless simulation: stub every scope account's contract so its
		// `verify_private_authwit` returns true unconditionally. Otherwise any
		// tx that requires an authwit (e.g., an AMM swap where the Token
		// transfer macro emits a CallAuthorizationRequest) aborts the
		// simulation inside SchnorrAccount.verify_private_authwit — the
		// offchain effects never reach us and discovery can't produce any
		// authwit actions. `SimulatedSchnorrAccountContractArtifact`
		// (bundled by @aztec-labs/noir-contracts.js) is the canonical stub;
		// PxeService.simulateTx wraps it into a `SimulationOverrides` when
		// `stubAccountAddresses` is passed. Mirrors the demo-wallet's
		// kernelless-sim pattern. Stubbing another account lets its request reach the decoder whether or
		// not the dApp attached its witness; the build registered each one's contract for the stub.
		const simulationResult = await pxe.simulateTx(
			txRequest,
			{
				simulatePublic: true,
				skipTxValidation: true,
				skipFeeEnforcement: true,
				scopes,
			},
			accountScopes.map((scope) => scope.toString()),
		)

		const effects = collectOffchainEffects(simulationResult.privateExecutionResult)
		if (!effects.length) {
			return { actions: [], discovered: [] }
		}

		const nodeInfo = await node.getNodeInfo()
		// Refuse to derive a hash from a drifted node.
		const { signable, consumed } = await decodeAuthwitEffects(effects, liveChainInfo(network, nodeInfo), {
			signer: account.address,
			scopes,
			carried: carriedHashes(txRequest),
		})
		return {
			actions: signable.map(({ record }) => ({
				kind: "add_private_authwit",
				content: { kind: "message_hash", messageHash: record.messageHash },
			})),
			discovered: [...signable.map(({ record }) => record), ...consumed],
		}
	}

	/** Compute the authwit message hash for a `call`-kind content.
	 *  Resolves the function from the pre-fetched artifact by name;
	 *  throws `"Contract not found"` / `"Contract artifact not found"`
	 *  / `"Method not found"`. */
	public async computeCallMessageHash(
		content: CallAuthwitContent,
		nodeInfo: NodeInfo,
		instances: Map<string, ContractInstanceWithAddress>,
		artifacts: Map<string, ContractArtifact>,
	): Promise<Fr> {
		const fn = findFunctionByName(requireArtifact(instances, artifacts, content.contract), content.method)
		if (!fn) {
			throw new Error("Method not found")
		}
		const { selector, fields } = await encodeAuthwitCall(fn, content.args)
		return await computeAuthWitMessageHash(
			{
				caller: AztecAddress.fromStringUnsafe(content.caller),
				call: new FunctionCall(
					fn.name,
					AztecAddress.fromStringUnsafe(content.contract),
					selector,
					fn.functionType,
					content.hideSender === true,
					fn.isStatic,
					fields,
					getFunctionReturnType(fn),
				),
			},
			chainInfoFrom(nodeInfo),
		)
	}

	/** Compute the authwit message hash for an `encoded_call`-kind content. Resolves the function
	 *  by `content.selector`, rejects a mismatched `content.name`, and overwrites
	 *  `name/type/isStatic/returnType` on `content` with the ABI's values (mutating). */
	public async computeEncodedCallMessageHash(
		content: EncodedCallAuthwitContent,
		nodeInfo: NodeInfo,
		instances: Map<string, ContractInstanceWithAddress>,
		artifacts: Map<string, ContractArtifact>,
	): Promise<Fr> {
		// Resolve the ABI UNCONDITIONALLY and bind `content.name` to the selector's
		// real function before hashing. Reading the ABI only when fields were absent
		// let a dApp supply name/type/isStatic/returnType to skip the lookup and
		// obtain an authwit over a selector that did not match the claimed name. The
		// fields set below are ABI truth; any dApp-supplied values are overwritten.
		const artifact = requireArtifact(instances, artifacts, content.to)
		const fn = assertSelectorBinding(await findFunctionBySelector(artifact, content.selector), content, AUTHWIT_CALL_BINDING)
		content.name = fn.name
		content.type = fn.functionType
		content.isStatic = fn.isStatic
		content.returnType = getFunctionReturnType(fn)
		return await computeAuthWitMessageHash(
			{
				caller: AztecAddress.fromStringUnsafe(content.caller),
				call: new FunctionCall(
					content.name,
					AztecAddress.fromStringUnsafe(content.to),
					FunctionSelector.fromString(content.selector),
					content.type as FunctionType,
					content.hideMsgSender === true,
					content.isStatic,
					content.args.map((x) => Fr.fromString(x)),
					getFunctionReturnType(fn),
				),
			},
			chainInfoFrom(nodeInfo),
		)
	}

	/** Compute the authwit message hash for an `intent`-kind content. */
	public async computeIntentMessageHash(content: IntentAuthwitContent, nodeInfo: NodeInfo): Promise<Fr> {
		return await computeAuthWitMessageHash(
			{
				consumer: AztecAddress.fromStringUnsafe(content.consumer),
				innerHash: await computeInnerAuthWitHash(content.intent.map((x) => Fr.fromString(x))),
			},
			chainInfoFrom(nodeInfo),
		)
	}
}
