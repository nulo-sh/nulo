// Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0.
/**
 * `TxRequestBuilder` — owns transaction-request assembly end-to-end:
 *
 *   - `buildStandard` — the 270-LOC `buildTxRequest` path that consumes
 *     a Nulo `SendTransactionOperation`-shaped op + a fee payment method,
 *     resolves contracts, processes every action kind (call, encoded_call,
 *     add_capsule, add_extra_args, add_private_authwit, add_public_authwit),
 *     and asks the account contract to build a `TxExecutionRequest`.
 *
 *   - `buildNoFrom` — the 100-LOC DefaultEntrypoint variant
 *     (`buildNoFromTxRequest`). Handles the `aztec_sendTx` with
 *     `executionMode: "default_entrypoint"` path — inlined
 *     DefaultEntrypoint logic (we cannot import from `@aztec-labs/entrypoints`
 *     in the service worker since upstream references `window`).
 *
 * ## Error contract (frozen by call site)
 *
 * The throws callers depend on:
 *   - `SessionEndedError` — the fence's session has ended (lock, expiry,
 *     another profile, a re-unlock); a begun deletion throws its epoch error
 *   - `"Contract not found"` / `"Contract artifact not found"` /
 *     `"Method not found"` — per-action resolution failures
 *   - `"Invalid authwit content kind"` — unrecognized authwit `content.kind`
 *   - a `DefaultEntrypointRefusal` — a NO_FROM request of no call or more than one, or whose call
 *     is a public or utility function, typed so the request records it as its refusal
 *
 * ## Public authwits: collected here, recorded POST-send
 *
 * `buildStandard` is PURE w.r.t. the authwit index — it does not write to
 * `authRegistryService`. Each `add_public_authwit` action is collected into
 * `pendingPublicAuthwits` (returned on the result) and a per-build cap is
 * enforced. The post-send tail (`dapp-send-executor` → `recordPendingAuthwits`)
 * writes them as pending rows, reconciled by the tx's on-chain outcome. This is
 * what keeps a fee-estimate or a rejected approval from leaking a tracked grant.
 *
 * ## Return shape
 *
 * `buildStandard` returns a `BuiltStandardTx`; `buildNoFrom` returns a
 * `BuiltNoFromTx` (same fields minus `nonce`, since `DefaultEntrypoint`
 * doesn't use one, and minus `scopes`, since that path keeps its own sets). These feed the fee-strategy branches.
 */

import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { encodeArguments, FunctionCall, FunctionSelector, FunctionType, getFunctionReturnType } from "@aztec-labs/stdlib/abi"
import { AuthWitness } from "@aztec-labs/stdlib/auth-witness"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import { Gas, GasFees, GasSettings } from "@aztec-labs/stdlib/gas"
import type { AztecNode } from "@aztec-labs/stdlib/interfaces/client"
import { Capsule, ExecutionPayload, HashedValues, TxContext, TxExecutionRequest } from "@aztec-labs/stdlib/tx"
import {
	DefaultEntrypointMultiCallError,
	DefaultEntrypointNoCallError,
	DefaultEntrypointPublicCallError,
	DefaultEntrypointUtilityCallError,
} from "@nulo/extension-messaging/errors"
import type { ILogger } from "@/wallet/logger"
import { LogLevel } from "@/wallet/logger"
import type { AccountService } from "@/wallet/services/account/service"
import type { AccountFeePaymentMethodOptions } from "@aztec-labs/entrypoints/account"
import type { IAccountContract, PartialGasSettingsRPC } from "@nulo/aztec-runtime/account"
import { assertLiveChainIdentity, chainInfoFrom } from "@nulo/aztec-runtime/utils"
import type { AuthRegistryService } from "@/wallet/services/auth-registry/service"
import type { NetworkService, Network } from "@/wallet/services/network/service"
import { networkInfoFrom } from "@/wallet/services/network/spec"
import type { ExecutionFence } from "@/wallet/services/profile/profile-deletion-state"
import type { ProfileService } from "@/wallet/services/profile/service"
import type { IPXE, PxeServiceClient } from "@/wallet/services/pxe/client"
import type { TaskService, WrappedTask } from "@/wallet/services/task/service"
import { StepContent } from "@/wallet/services/task/spec"
import type { TxCall } from "@/wallet/services/transaction/service"
import { wireTitle } from "@/utils/primary-method"
import { getAuthRegistryAddress, getSetAuthorizedFn, getSetAuthorizedSelector } from "@/wallet/utils/auth-registry"
import type { AuthwitDiscoverer } from "./authwit-discoverer"
import {
	assertSelectorBinding,
	CALL_BINDING,
	type ContractResolver,
	findFunctionByName,
	findFunctionBySelector,
	requireArtifact,
} from "./contract-resolver"
import { fenceChecks } from "./execution-coordinator"
import type { RunReads } from "./run-reads"
import type { Action, AuthwitContent, AztecSendTxOperation } from "./spec"
import { EXECUTION_SERVICE_NAME } from "./spec"

const LOG_SOURCE = EXECUTION_SERVICE_NAME

export interface BuiltStandardTx {
	txRequest: TxExecutionRequest
	node: AztecNode
	pxe: IPXE
	account: IAccountContract
	network: Network
	/** The private-state scopes every simulation and the proof of this build run under (`sendScopes`). */
	scopes: AztecAddress[]
	/** The wallet's accounts among `scopes`, the sender first: the only scopes a discovery run may
	 *  stub, since a stub replaces the scope's own contract code with the account stub. */
	accountScopes: AztecAddress[]
	/** The EXACT chain-identity pair the build asserted and signed under —
	 *  consumers snapshotting chain identity must use THIS, never refetch
	 *  (a refetch after an endpoint flip would bind the snapshot to a chain
	 *  the request was not built for). */
	chainIdentity: { l1ChainId: number; rollupVersion: number }
	nonce: Fr
	txCalls: TxCall[]
	/** Public authwits this build will write on-chain (`set_authorized`). Recording
	 *  is DEFERRED to the post-send tail (pending → reconcile) so a pure build —
	 *  during fee estimate, or a rejected approval — records nothing. NO_FROM builds
	 *  carry an empty array (they emit no `add_public_authwit`). */
	pendingPublicAuthwits: { account: string; hash: string; content: AuthwitContent }[]
	/** Node-advertised per-tx gas admission limit, snapshotted from the SAME
	 *  `getNodeInfo()` the build asserted chain identity against — the
	 *  finalize-time clamp reads THIS, never a live refetch (zero extra RPCs,
	 *  and no chance of clamping against a flipped endpoint). */
	txsLimits: Gas
	/** True iff this build wrapped the account constructor (first-tx
	 *  multicall). Send-path provenance for the existing-nullifier
	 *  classification — the flag lives here because `TxExecutionRequest`
	 *  itself cannot carry it. */
	initializesAccount: boolean
}

/** NO_FROM (DefaultEntrypoint) variant — no account nonce exists on that path. */
export type BuiltNoFromTx = Omit<BuiltStandardTx, "nonce" | "scopes">

/** The account, then each additional scope once. The bridge has admitted each as a session account or
 *  a contract the app registered with its key, so the parse trusts it; discovery, sizing and proving
 *  read this one set, or a note one needs is missing from another. */
export function sendScopes(account: AztecAddress, additionalScopes: unknown): AztecAddress[] {
	const scopes = new Map([[account.toString(), account]])
	for (const scope of Array.isArray(additionalScopes) ? additionalScopes : []) {
		const address = AztecAddress.fromStringUnsafe(String(scope))
		if (!scopes.has(address.toString())) scopes.set(address.toString(), address)
	}
	return [...scopes.values()]
}

/** The default entrypoint runs exactly one call. Refused before any network or PXE work: the count
 *  needs neither, and a request refused for it must not first fail on a contract it names. */
function refuseNoFromCallCount(op: AztecSendTxOperation): void {
	const count = (op.exec.calls ?? []).length
	if (count === 0) throw new DefaultEntrypointNoCallError()
	if (count > 1) throw new DefaultEntrypointMultiCallError()
}

export class TxRequestBuilder {
	public constructor(
		private readonly pxeService: PxeServiceClient,
		private readonly profileService: ProfileService,
		private readonly networkService: NetworkService,
		private readonly accountService: AccountService,
		private readonly authRegistryService: Pick<AuthRegistryService, "assertWithinCap">,
		private readonly taskService: TaskService,
		private readonly resolver: ContractResolver,
		private readonly authwit: AuthwitDiscoverer,
		private readonly logger: ILogger,
	) {}

	/** Standard Nulo path: fence check, resolve contracts, process every
	 *  action (authwit / call / capsule / extraArgs), build via the account
	 *  contract's entrypoint. The account is the fence's profile's, never the
	 *  active one's. */
	public async buildStandard(
		op: { networkId: string; accountAddress: string; actions: Action[]; opts?: { additionalScopes?: unknown } },
		fence: ExecutionFence,
		feePaymentMethod: AccountFeePaymentMethodOptions,
		parentTask?: WrappedTask,
		gasSettings?: PartialGasSettingsRPC,
		reads?: RunReads,
	): Promise<BuiltStandardTx> {
		const step = new StepContent("Processing transaction")
		const task = parentTask ? parentTask.startSubtask(step) : this.taskService.startNewTask(fence.profileId, step)

		try {
			const ctx = await this.resolveBuildContext(op, fence, reads, gasSettings)
			const { account, nodeInfo, instances, artifacts } = ctx
			const collected = newCollectedActions()

			for (const action of op.actions) {
				switch (action.kind) {
					case "add_capsule": {
						this.log("Adding capsule...")
						collected.capsules.push(newCapsule(action))
						this.log("Capsule added.")
						break
					}
					case "add_extra_args": {
						this.log("Adding extra args...")
						collected.extraHashedArgs.push(await HashedValues.fromArgs(action.args.map((x) => Fr.fromString(x))))
						this.log("Extra args added.")
						break
					}
					case "add_private_authwit": {
						this.log("Adding private authwit...")
						assertKnownAuthwitKind(action.content)
						// The `message_hash` kind stays a caller-side ternary — with a
						// PROVIDED witness the whole arm is synchronous today, and the
						// helper hop must not change that.
						const messageHash =
							action.content.kind === "message_hash"
								? Fr.fromString(action.content.messageHash)
								: await this.resolveAuthwitMessageHash(action.content, nodeInfo, instances, artifacts)
						const authwit = action.authwit
							? new AuthWitness(
									messageHash,
									action.authwit.map((x) => Fr.fromString(x)),
								)
							: await account.createAuthWit(messageHash)
						collected.authwits.push(authwit)
						this.log("Private authwit added.")
						break
					}
					case "add_public_authwit": {
						this.log("Adding public authwit...")
						assertKnownAuthwitKind(action.content)
						const messageHash =
							action.content.kind === "message_hash"
								? Fr.fromString(action.content.messageHash)
								: await this.resolveAuthwitMessageHash(action.content, nodeInfo, instances, artifacts)
						collected.pendingPublicAuthwits.push(pendingAuthwitRecord(account, messageHash, action.content))
						const registry = await buildSetAuthorizedCall(messageHash)
						collected.calls.push(registry.functionCall)
						collected.txCalls.push(registry.txCall)
						this.log("Public authwit added.")
						break
					}
					case "call": {
						const fn = resolveCallFn(action, instances, artifacts)
						const fnSelector = await FunctionSelector.fromNameAndParameters(fn.name, fn.parameters)
						collected.calls.push(newCallFunctionCall(action, fn, fnSelector))
						collected.txCalls.push({
							contract: action.contract,
							method: action.method,
							args: action.args,
							classId: await calledClassId(ctx, action.contract),
						})
						this.log("Call enqueued.")
						break
					}
					case "encoded_call": {
						const artifact = requireArtifact(instances, artifacts, action.to)
						const fn = validateEncodedCallFn(action, await findFunctionBySelector(artifact, action.selector))
						collected.calls.push(newEncodedCallFunctionCall(action, fn))
						collected.txCalls.push({
							contract: action.to,
							method: wireTitle(fn.name) ?? action.selector,
							args: action.args,
							classId: await calledClassId(ctx, action.to),
						})
						this.log("EncodedCall enqueued.")
						break
					}
				}
			}

			const scopes = sendScopes(account.address, op.opts?.additionalScopes)
			const accountScopes = await this.registerScopeContracts(fence, ctx.network.chainId, ctx.pxe, account.address, scopes)
			const result = { ...(await this.finalizeStandardBuild(ctx, feePaymentMethod, gasSettings, collected)), scopes, accountScopes }
			task.complete()
			return result
		} catch (error) {
			task.fail(error)
			throw error
		}
	}

	/** Build prelude: fence → network → account → node → PXE, then the live
	 *  chain-identity assert, then contract resolution + registration. The
	 *  drift assert runs BEFORE any resolver/registration/action work — a
	 *  malicious or drifted RPC endpoint must be rejected before it can shape
	 *  the signing context. */
	private async resolveBuildContext(
		op: { networkId: string; accountAddress: string; actions: Action[] },
		fence: ExecutionFence,
		reads?: RunReads,
		gasSettings?: PartialGasSettingsRPC,
	): Promise<BuildContext> {
		await this.profileService.assertFence(fence)
		const network = await this.networkService.getNetwork(op.networkId)
		const account = await this.resolveAccount(fence, network.chainId, op.accountAddress)
		const live = await this.networkService.getNode(network.chainId)
		const pxe = this.pxeService.getPXE(networkInfoFrom(network))

		const nodeInfo = await live.getNodeInfo()
		assertLiveChainIdentity(network, nodeInfo)
		const contracts = this.resolver.extractContracts(op.actions)
		const instances = await this.resolver.resolveInstances(pxe, contracts)
		// After the assert and the instance lookup: an endpoint this build refuses, or a request
		// naming a contract this wallet never registered, causes none of the build's other reads.
		// A caller's own fee cap means the build reads no minimum fee, so none is read ahead.
		const ahead = { account, contracts: calledContracts(op.actions), minFees: !gasSettings?.maxFeesPerGas }
		const node = reads ? reads.forBuild(live, ahead) : live
		const artifacts = await this.resolver.resolveArtifacts(pxe, instances, reads)

		await this.resolver.ensureContractsRegistered(pxe, instances, artifacts, {
			onRegister: () => this.log("Register contract"),
		})
		return { network, account, node, live, pxe, nodeInfo, instances, artifacts }
	}

	/** Discovery stubs every wallet account among the scopes, and a stub runs on the account's
	 *  registered contract instance; the sender's is registered by its own build. A scope with no
	 *  account row is a contract its app registered with its key, which the build leaves as the app
	 *  registered it. Returns the wallet accounts among `scopes`, the sender first. */
	private async registerScopeContracts(
		fence: ExecutionFence,
		chainId: number,
		pxe: IPXE,
		sender: AztecAddress,
		scopes: readonly AztecAddress[],
	): Promise<AztecAddress[]> {
		const accounts = [sender]
		for (const scope of scopes) {
			if (scope.toString() === sender.toString()) continue
			const row = await this.accountService.getAccount(fence.profileId, chainId, scope.toString())
			// A deleted profile's rows read as absent, which must never pass for a keyed contract.
			fenceChecks(this.profileService, fence).assertLive()
			if (!row) continue
			const account = await this.resolveAccount(fence, chainId, scope.toString())
			await account.ensureContractRegistered(pxe)
			accounts.push(scope)
		}
		return accounts
	}

	/** Account lookups read the keys of whichever session is live when they run, so the fence is
	 *  checked again once the lookup returns: a lock and re-unlock of the same profile meanwhile
	 *  would otherwise hand this build the next session's keys. */
	private async resolveAccount(fence: ExecutionFence, chainId: number, accountAddress: string): Promise<IAccountContract> {
		const account = await this.accountService.getAccountContract(fence.profileId, chainId, accountAddress)
		fenceChecks(this.profileService, fence).assertLive()
		return account
	}

	/** The genuinely-awaited authwit hash computations, deduplicated across the
	 *  private/public arms. The sync `message_hash` kind never routes here (the
	 *  caller ternary keeps it synchronous); the invalid-kind throw stays a
	 *  caller-side sync guard (`assertKnownAuthwitKind`). */
	private async resolveAuthwitMessageHash(
		content: Exclude<AuthwitContent, { kind: "message_hash" }>,
		nodeInfo: NodeInfo,
		instances: ResolvedInstances,
		artifacts: ResolvedArtifacts,
	): Promise<Fr> {
		switch (content.kind) {
			case "call":
				return this.authwit.computeCallMessageHash(content, nodeInfo, instances, artifacts)
			case "encoded_call":
				return this.authwit.computeEncodedCallMessageHash(content, nodeInfo, instances, artifacts)
			case "intent":
				return this.authwit.computeIntentMessageHash(content, nodeInfo)
		}
	}

	/** Build tail: the per-build authwit cap gate, then the entrypoint build,
	 *  then result assembly. One contiguous always-awaited span — the payload →
	 *  buildTxExecutionRequest → provenance ordering is preserved verbatim,
	 *  and `chainInfoFrom(nodeInfo)` commits the SAME asserted identity the
	 *  prelude validated. */
	private async finalizeStandardBuild(
		ctx: BuildContext,
		feePaymentMethod: AccountFeePaymentMethodOptions,
		gasSettings: PartialGasSettingsRPC | undefined,
		collected: CollectedActions,
	): Promise<Omit<BuiltStandardTx, "scopes" | "accountScopes">> {
		const { node, pxe, account, network, nodeInfo } = ctx
		const { nonce, txCalls, pendingPublicAuthwits } = collected
		// Per-BUILD cap (pre-send gate): block a grant that would push the account past the
		// tracked-authwit ceiling. Delegated to the auth-registry service so the
		// existing+pending+unique-new ceiling logic is unit-testable in isolation.
		if (pendingPublicAuthwits.length > 0) {
			await this.authRegistryService.assertWithinCap(
				{ profileId: network.profileId, chainId: network.chainId, account: account.address.toString() },
				pendingPublicAuthwits.map((p) => p.hash),
			)
		}

		const payload = new ExecutionPayload(collected.calls, collected.authwits, collected.capsules, collected.extraHashedArgs)
		const buildMeta: { initializesAccount?: boolean } = {}
		const txRequest = await account.buildTxExecutionRequest(
			node,
			pxe,
			payload,
			{
				cancellable: false,
				txNonce: nonce,
				feePaymentMethodOptions: feePaymentMethod,
			},
			chainInfoFrom(nodeInfo),
			gasSettings,
			buildMeta,
		)

		return {
			txRequest,
			initializesAccount: buildMeta.initializesAccount === true,
			node: ctx.live,
			pxe,
			account,
			network,
			chainIdentity: { l1ChainId: nodeInfo.l1ChainId, rollupVersion: nodeInfo.rollupVersion },
			nonce,
			txCalls,
			pendingPublicAuthwits,
			txsLimits: new Gas(nodeInfo.txsLimits.gas.daGas, nodeInfo.txsLimits.gas.l2Gas),
		}
	}

	/**
	 * Parse + validate the single NO_FROM call (`refuseNoFromCallCount` held the count): bind the
	 * dApp-supplied name to the selector's real ABI function, and derive the function type from the
	 * ABI — never trust call.name/type: a dApp could name a benign function while running a
	 * different selector.
	 */
	private async resolveNoFromCall(
		op: AztecSendTxOperation,
		instances: Awaited<ReturnType<TxRequestBuilder["resolver"]["resolveInstances"]>>,
		artifacts: Awaited<ReturnType<TxRequestBuilder["resolver"]["resolveArtifacts"]>>,
	): Promise<FunctionCall> {
		const call = await FunctionCall.schema.parseAsync(op.exec.calls?.[0])
		const noFromArtifact = requireArtifact(instances, artifacts, call.to.toString())
		const noFromFn = assertSelectorBinding(await findFunctionBySelector(noFromArtifact, call.selector.toString()), call, CALL_BINDING)
		if (noFromFn.functionType === FunctionType.PRIVATE) return call
		if (noFromFn.functionType === FunctionType.PUBLIC) throw new DefaultEntrypointPublicCallError()
		if (noFromFn.functionType === FunctionType.UTILITY) throw new DefaultEntrypointUtilityCallError()
		// Fails closed on a function type a later Aztec line adds.
		throw new Error("DefaultEntrypoint only supports private functions")
	}

	/** Parse authwits/capsules/extra args from both exec and opts (same merge as
	 *  processAztecJsPayload) through the Zod schemas — the RPC bridge serializes to
	 *  plain objects. */
	private async parseNoFromExtras(op: AztecSendTxOperation): Promise<{
		parsedAuthWits: AuthWitness[]
		parsedCapsules: Capsule[]
		parsedExtraArgs: HashedValues[]
	}> {
		const parsedAuthWits: AuthWitness[] = []
		for (const raw of (op.exec.authWitnesses ?? []).concat(op.opts.authWitnesses ?? [])) {
			parsedAuthWits.push(await AuthWitness.schema.parseAsync(raw))
		}
		const parsedCapsules: Capsule[] = []
		for (const raw of (op.exec.capsules ?? []).concat(op.opts.capsules ?? [])) {
			parsedCapsules.push(await Capsule.schema.parseAsync(raw))
		}
		const parsedExtraArgs: HashedValues[] = []
		for (const raw of op.exec.extraHashedArgs ?? []) {
			parsedExtraArgs.push(await HashedValues.schema.parseAsync(raw))
		}
		return { parsedAuthWits, parsedCapsules, parsedExtraArgs }
	}

	/** DefaultEntrypoint variant: Aztec.js `aztec_sendTx` with
	 *  `executionMode: "default_entrypoint"`. Single-call, no account
	 *  wrapper, inlined `DefaultEntrypoint` logic. Cannot import
	 *  `@aztec-labs/entrypoints/default` in the service worker (upstream
	 *  references `window`). */
	public async buildNoFrom(op: AztecSendTxOperation, fence: ExecutionFence, parentTask?: WrappedTask): Promise<BuiltNoFromTx> {
		const step = new StepContent("Processing transaction")
		const task = parentTask ? parentTask.startSubtask(step) : this.taskService.startNewTask(fence.profileId, step)

		try {
			this.log(`buildNoFrom: starting, accountAddress=${op.accountAddress}, networkId=${op.networkId}`)
			await this.profileService.assertFence(fence)
			refuseNoFromCallCount(op)

			const network = await this.networkService.getNetwork(op.networkId)
			const node = await this.networkService.getNode(network.chainId)
			const pxe = this.pxeService.getPXE(networkInfoFrom(network))
			const account = await this.resolveAccount(fence, network.chainId, op.accountAddress)
			this.log(`buildNoFrom: account resolved, address=${account.address.toString()}`)

			// Same order as `resolveBuildContext`: refuse a drifted endpoint before any PXE
			// registration or resolver work runs against it.
			const nodeInfo = await node.getNodeInfo()
			assertLiveChainIdentity(network, nodeInfo)

			// Register account in PXE (needed for scopes)
			await account.ensureRegistered(pxe)
			// Discovery stubs this account and each scope account, and the run executes them to check any
			// authorization, each by its registered instance, which otherwise only a standard build registers.
			await account.ensureContractRegistered(pxe)
			const accountScopes = await this.registerScopeContracts(
				fence,
				network.chainId,
				pxe,
				account.address,
				sendScopes(account.address, op.opts?.additionalScopes),
			)
			this.log("buildNoFrom: account registered in PXE")

			// Register contracts referenced in the payload (same pattern as buildStandard)
			const callAddresses = (op.exec.calls ?? []).map((c) => c.to?.toString()).filter(Boolean)
			const uniqueAddresses = [...new Set(callAddresses)]
			this.log(`buildNoFrom: registering contracts, callAddresses=${callAddresses.length}, unique=${uniqueAddresses.length}`)
			const instances = await this.resolver.resolveInstances(pxe, uniqueAddresses)
			this.log(`buildNoFrom: got ${instances.size} instances`)
			const artifacts = await this.resolver.resolveArtifacts(pxe, instances)
			this.log(`buildNoFrom: got ${artifacts.size} artifacts`)
			await this.resolver.ensureContractsRegistered(pxe, instances, artifacts, {
				onRegister: (contract, instance) =>
					this.log(`buildNoFrom: registering contract ${contract} with classId ${instance.currentContractClassId.toString()}`),
				onSkip: (contract) => this.log(`buildNoFrom: contract ${contract} already registered`),
			})

			// Inline DefaultEntrypoint logic — calls the function directly, msg_sender = None.
			// Cannot import @aztec-labs/entrypoints/default in service worker (references `window`).
			const call = await this.resolveNoFromCall(op, instances, artifacts)
			const { parsedAuthWits, parsedCapsules, parsedExtraArgs } = await this.parseNoFromExtras(op)

			const hashedArguments = [await HashedValues.fromArgs(call.args)]
			const currentMinFees = await node.getCurrentMinFees()
			const appPriority = op.opts.fee?.gasSettings?.maxPriorityFeesPerGas
			// 5.0: `fallback` requires explicit gasLimits — fill the network's per-tx admission limit.
			// The cap is a placeholder the embedded cap overwrites; the app's priority fee is committed.
			const gasSettings = GasSettings.fallback({
				maxFeesPerGas: currentMinFees,
				maxPriorityFeesPerGas: appPriority ? GasFees.from(appPriority) : undefined,
				gasLimits: new Gas(nodeInfo.txsLimits.gas.daGas, nodeInfo.txsLimits.gas.l2Gas),
			})
			const txRequest = new TxExecutionRequest(
				call.to,
				call.selector,
				hashedArguments[0].hash,
				new TxContext(nodeInfo.l1ChainId, nodeInfo.rollupVersion, gasSettings),
				[...hashedArguments, ...parsedExtraArgs],
				parsedAuthWits,
				parsedCapsules,
			)

			// Build txCalls for transaction history
			const txCalls: TxCall[] = (op.exec.calls ?? []).map((call) => ({
				contract: call.to?.toString(),
				method: wireTitle(call.name) ?? call.selector?.toString(),
				args: (call.args ?? []).map((a) => a.toString()),
			}))

			task.complete()
			// NO_FROM emits no add_public_authwit, so there is nothing to record.
			// A NO_FROM build never wraps an account ctor (it targets a contract
			// entrypoint directly), so it can never lose an initialization race.
			return {
				initializesAccount: false,
				txRequest,
				node,
				pxe,
				account,
				accountScopes,
				network,
				chainIdentity: { l1ChainId: nodeInfo.l1ChainId, rollupVersion: nodeInfo.rollupVersion },
				txCalls,
				pendingPublicAuthwits: [],
				// NO_FROM gasSettings are ALREADY capped by construction — the
				// `GasSettings.fallback` above uses these limits directly.
				txsLimits: new Gas(nodeInfo.txsLimits.gas.daGas, nodeInfo.txsLimits.gas.l2Gas),
			}
		} catch (error) {
			task.fail(error)
			throw error
		}
	}

	private log(...data: unknown[]): void {
		this.logger.log(LOG_SOURCE, LogLevel.Debug, ...data)
	}
}

// ── Action-processing helpers (module-scope, no service access) ─────────

type NodeInfo = Awaited<ReturnType<AztecNode["getNodeInfo"]>>
type ResolvedInstances = Awaited<ReturnType<ContractResolver["resolveInstances"]>>
type ResolvedArtifacts = Awaited<ReturnType<ContractResolver["resolveArtifacts"]>>

type BuildContext = {
	network: Network
	account: IAccountContract
	/** The node the build itself reads through: under a run, its reads were sent ahead. */
	node: AztecNode
	/** The node the built request carries. Never the build's own view: what reads after the build,
	 *  a cap's minimum fee for one, asks the node then. */
	live: AztecNode
	pxe: IPXE
	nodeInfo: NodeInfo
	instances: ResolvedInstances
	artifacts: ResolvedArtifacts
}

/** Per-build accumulators the action loop fills; the nonce is drawn at the
 *  same pre-loop position it always occupied. */
type CollectedActions = ReturnType<typeof newCollectedActions>

function newCollectedActions() {
	return {
		capsules: [] as Capsule[],
		authwits: [] as AuthWitness[],
		extraHashedArgs: [] as HashedValues[],
		calls: [] as FunctionCall[],
		nonce: Fr.random(),
		txCalls: [] as TxCall[],
		pendingPublicAuthwits: [] as { account: string; hash: string; content: AuthwitContent }[],
	}
}

const AUTHWIT_CONTENT_KINDS: ReadonlySet<string> = new Set(["call", "encoded_call", "intent", "message_hash"])

/** Sync guard — fires BEFORE any hash computation, at the same position the
 *  pre-extraction switch `default` threw. */
function assertKnownAuthwitKind(content: AuthwitContent): void {
	if (!AUTHWIT_CONTENT_KINDS.has(content.kind)) {
		throw new Error("Invalid authwit content kind")
	}
}

function newCapsule(action: Extract<Action, { kind: "add_capsule" }>): Capsule {
	return new Capsule(
		AztecAddress.fromStringUnsafe(action.contract),
		Fr.fromString(action.storageSlot),
		action.capsule.map(Fr.fromString),
		action.scope === undefined ? undefined : AztecAddress.fromStringUnsafe(action.scope),
	)
}

/** Collect for POST-send recording (pending → reconcile). Build stays PURE:
 *  no trackAuthwit side-effect, so a fee-estimate or a rejected approval
 *  records nothing. The post-send tail persists these as pending rows. */
function pendingAuthwitRecord(
	account: IAccountContract,
	messageHash: Fr,
	content: AuthwitContent,
): { account: string; hash: string; content: AuthwitContent } {
	return { account: account.address.toString(), hash: messageHash.toString(), content }
}

/** The `set_authorized` registry call each public authwit enqueues, paired
 *  with its history `txCall`. */
async function buildSetAuthorizedCall(messageHash: Fr): Promise<{ functionCall: FunctionCall; txCall: TxCall }> {
	const fn = getSetAuthorizedFn()
	const functionCall = new FunctionCall(
		fn.name,
		getAuthRegistryAddress(),
		await getSetAuthorizedSelector(),
		fn.functionType,
		false,
		fn.isStatic,
		encodeArguments(fn, [messageHash, true]),
		getFunctionReturnType(fn),
	)
	return {
		functionCall,
		txCall: { contract: getAuthRegistryAddress().toString(), method: fn.name, args: [messageHash, true] },
	}
}

/** The contracts whose current class the action loop reads (`calledClassId`), each once. */
function calledContracts(actions: readonly Action[]): string[] {
	const called = new Set<string>()
	for (const action of actions) {
		if (action.kind === "call") called.add(action.contract)
		else if (action.kind === "encoded_call") called.add(action.to)
	}
	return [...called]
}

/**
 * The node's current class, else the original one `instances` holds, as the PXE resolves a call to
 * run it, read at build time. A failed lookup records none, which only withholds a mint figure.
 */
async function calledClassId(ctx: BuildContext, contract: string): Promise<string | undefined> {
	try {
		const live = await ctx.node.getContract(AztecAddress.fromStringUnsafe(contract))
		return (live ?? ctx.instances.get(contract))?.currentContractClassId.toString()
	} catch {
		return undefined
	}
}

function resolveCallFn(action: Extract<Action, { kind: "call" }>, instances: ResolvedInstances, artifacts: ResolvedArtifacts) {
	const artifact = requireArtifact(instances, artifacts, action.contract)
	const fn = findFunctionByName(artifact, action.method)
	if (!fn) {
		throw new Error("Method not found")
	}
	return fn
}

function newCallFunctionCall(
	action: Extract<Action, { kind: "call" }>,
	fn: NonNullable<ReturnType<typeof findFunctionByName>>,
	fnSelector: FunctionSelector,
): FunctionCall {
	return new FunctionCall(
		fn.name,
		AztecAddress.fromStringUnsafe(action.contract),
		fnSelector,
		fn.functionType,
		action.hideSender === true,
		fn.isStatic,
		encodeArguments(fn, action.args),
		getFunctionReturnType(fn),
	)
}

/** Resolve the ABI UNCONDITIONALLY and bind the dApp-supplied `name` to the
 *  selector's real function. Resolving only when `action.type`/`isStatic`
 *  were absent let a dApp supply them to skip the lookup and execute a
 *  selector that did not match the authorized `name` — scope authorizes the
 *  name, execution ran the selector. Build the call from ABI truth; never
 *  trust dApp-supplied type/isStatic/returnType for execution metadata. */
function validateEncodedCallFn(
	action: Extract<Action, { kind: "encoded_call" }>,
	fn: Awaited<ReturnType<typeof findFunctionBySelector>>,
): NonNullable<Awaited<ReturnType<typeof findFunctionBySelector>>> {
	const bound = assertSelectorBinding(fn, action, CALL_BINDING)
	action.type = bound.functionType
	action.isStatic = bound.isStatic
	return bound
}

function newEncodedCallFunctionCall(
	action: Extract<Action, { kind: "encoded_call" }>,
	fn: NonNullable<Awaited<ReturnType<typeof findFunctionBySelector>>>,
): FunctionCall {
	return new FunctionCall(
		fn.name,
		AztecAddress.fromStringUnsafe(action.to),
		FunctionSelector.fromString(action.selector),
		fn.functionType,
		action.hideMsgSender === true,
		fn.isStatic,
		action.args.map((x) => Fr.fromString(x)),
		getFunctionReturnType(fn),
	)
}
