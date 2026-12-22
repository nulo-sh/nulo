// Modified from Azguard Wallet (https://github.com/AzguardWallet/azguard-wallet), Copyright 2026 BB Strategy Pte. Ltd., Apache-2.0.
import type { PrivateEventFilter } from "@aztec-labs/aztec.js/wallet"
import type { Fr } from "@aztec-labs/foundation/curves/bn254"
import type { PackedPrivateEvent, NotesFilter } from "@aztec-labs/pxe/client/bundle"
export type { NotesFilter }
import type { SimulateTxOpts, ExecuteUtilityOpts, ProfileTxOpts } from "@aztec-labs/pxe/client/bundle"
import type { ContractArtifact, EventSelector, FunctionCall } from "@aztec-labs/stdlib/abi"
import type { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import type { CompleteAddress, ContractInstanceWithAddress, PartialAddress } from "@aztec-labs/stdlib/contract"
import type { NoteSchema } from "./note-schemas"
export type { NoteSchema, NoteFieldSchema, NoteFieldType } from "./note-schemas"
import type { NoteDao } from "@aztec-labs/stdlib/note"
import type {
	BlockHeader,
	TxExecutionRequest,
	TxProfileResult,
	TxProvingResult,
	TxSimulationResult,
	UtilityExecutionResult,
} from "@aztec-labs/stdlib/tx"
import type { EndpointState } from "../routing/endpoint-health"
import type { TransportFailure } from "../utils/fetch"
import type { NetworkInfo, ProvePhaseEvent } from "./chain-runtime"
import type { ListedClassSet, ListedClassState } from "./listed-artifacts"
import type { PublicScanTips, PublicTokenClassStatus, PublicTransferFetchArgs, PublicTransferPage } from "./public-events"
export type {
	PublicEventCursor,
	PublicScanTips,
	PublicTokenClassStatus,
	PublicTransferEvent,
	PublicTransferFetchArgs,
	PublicTransferPage,
} from "./public-events"

export const PXE_SERVICE_NAME = "pxe"

/** Offscreen → SW events. `onProvePhase`: the phase stream of the prove attempt identified by
 *  `proveId`; `seq` and `backend` are stamped at the source (chain-runtime). `onRouteChanged`: what
 *  `getRouteSnapshot` answers for the pair may have changed; a lost one leaves a stale view, nothing more. */
export type PxeEvents = {
	onProvePhase: ProvePhaseEvent
	onRouteChanged: { profileId: string; chainId: number }
}

/** The account engine's route as the endpoint list shows it: endpoint ids, never URLs. */
export interface RouteSnapshot {
	activeId: string | null
	endpoints: { id: string; state: EndpointState; since: number; failure?: TransportFailure }[]
}

export type Methods = {
	/**
	 * `pxeOnly`: stop at the PXE-local index (no node lookup, no known-bundle fallback).
	 * `nodeBestEffort`: if the node leg throws, treat it as "not found" and continue
	 *   the cascade to the known-bundle fallback instead of propagating the error.
	 *   Pairs with `pxeOnly: true` as a no-op — `pxeOnly` short-circuits before the
	 *   node leg, so `nodeBestEffort` has nothing to soften.
	 */
	getContractInstance(
		network: NetworkInfo,
		address: AztecAddress,
		opts?: { pxeOnly?: boolean; nodeBestEffort?: boolean },
	): ContractInstanceWithAddress | undefined
	getContractArtifact(network: NetworkInfo, id: Fr, opts?: { pxeOnly?: boolean }): ContractArtifact | undefined
	/** Returns the wallet's static map of `classId → storageSlotHex → NoteSchema`,
	 *  used by note-rendering callers to label fields. Only the bundled
	 *  standards have entries; absent entries fall back to raw rendering. */
	getNoteSchemas(): Record<string, Record<string, NoteSchema>>
	registerAccount(network: NetworkInfo, secretKey: Fr, partialAddress: PartialAddress): CompleteAddress
	registerSender(network: NetworkInfo, address: AztecAddress): AztecAddress
	getSenders(network: NetworkInfo): AztecAddress[]
	removeSender(network: NetworkInfo, address: AztecAddress): void
	getRegisteredAccounts(network: NetworkInfo): CompleteAddress[]
	registerContractClass(network: NetworkInfo, artifact: ContractArtifact): void
	registerContract(network: NetworkInfo, contract: { instance: ContractInstanceWithAddress; artifact?: ContractArtifact }): void
	getContracts(network: NetworkInfo): AztecAddress[]
	getNotes(network: NetworkInfo, filter: NotesFilter): NoteDao[]
	/** `proveId` correlates this attempt's prove-phase events (`PxeEvents.onProvePhase`)
	 *  with the caller's journal row; omitted → the attempt emits nothing attributable. */
	proveTx(network: NetworkInfo, txRequest: TxExecutionRequest, scopes: AztecAddress[], proveId?: string): TxProvingResult
	profileTx(network: NetworkInfo, txRequest: TxExecutionRequest, opts: ProfileTxOpts): TxProfileResult
	simulateTx(
		network: NetworkInfo,
		txRequest: TxExecutionRequest,
		opts: SimulateTxOpts,
		stubAccountAddresses?: string[],
	): TxSimulationResult
	executeUtility(network: NetworkInfo, call: FunctionCall, opts: ExecuteUtilityOpts): UtilityExecutionResult
	getPrivateEvents<_T>(network: NetworkInfo, eventSelector: EventSelector, filter: PrivateEventFilter): PackedPrivateEvent[]
	/** PXE's latest synchronized block header. Used as the fast-path anchor
	 *  for the tx-construction fast path. */
	getSyncedBlockHeader(network: NetworkInfo): BlockHeader
	/**
	 * Chain-derived UTC seconds timestamp for an L2 block. Returns
	 * `undefined` when the node can't resolve the block (network error,
	 * unknown block number, etc.) — caller treats undefined as "fall back
	 * to wall-clock." Stable across PXE re-syncs; used by activity-feed
	 * consumers that need chronological order to survive token remove +
	 * re-add (the records get re-indexed from PXE but `Date.now()` would
	 * jump forward; this stays correct).
	 */
	getBlockTimestamp(network: NetworkInfo, blockNumber: number): number | undefined
	/**
	 * Fetch one page of decoded public `Transfer` events for `(network, contract)`, bounded to the
	 * checkpointed tip. `args.afterCursor` resumes pagination; `args.referenceBlock` is the reorg
	 * anchor (the node THROWS if that block was reorged out). Returns the decoded+validated events,
	 * the `scannedThrough` cursor (last log of the page, full or partial; `null` when empty), and
	 * `hasMore` (the node page was exactly full). Node-only read; no PXE store mutation.
	 */
	getPublicTokenTransferEvents(network: NetworkInfo, contract: string, args: PublicTransferFetchArgs): PublicTransferPage
	/** Resolve the checkpointed (index bound) + finalized (rewind floor) tips in one probe. */
	getPublicScanTips(network: NetworkInfo): PublicScanTips
	/** The latest proposed block number. Ahead of the scan tips: a note the PXE already synced can
	 *  sit in a block the checkpointed tip has not reached. */
	getLatestBlockNumber(network: NetworkInfo): number
	/**
	 * Node-direct contract-class gate: is `contract`'s CURRENT class (at the finalized anchor)
	 * the bundled aztec-standards Token? `unresolved` = transient (fail closed, do not cache);
	 * `non-standard` = a resolved non-Token / upgraded class (fail closed, cacheable).
	 */
	getPublicTokenClassStatus(network: NetworkInfo, contract: string, checkpointHash: string): PublicTokenClassStatus
	/**
	 * The endpoint to submit `tx` through, pinned to its hash so its receipts are read there alone:
	 * the route's active endpoint while it serves, else the first that serves the chain and knows
	 * the tx's anchor block. Never waits on the chain guard and never builds a runtime.
	 */
	pickSendEndpoint(network: NetworkInfo, tx: { txHash: string; anchorHash: string }): { rpcUrl: string }
	/** The route of the runtime built for `network`'s endpoint list, or `null` with none. Builds
	 *  nothing and asks no endpoint. */
	getRouteSnapshot(network: NetworkInfo): RouteSnapshot | null
	/** Rebinds the chain's runtime to `network`'s endpoint list when it was built for another, as the
	 *  chain's next operation would, only if no operation holds or awaits the chain; never queues.
	 *  Builds none for a chain with no runtime. */
	rebuildRoute(network: NetworkInfo): void
	/**
	 * Dispose any active runtime for `(profileId, chainId)` and remove its
	 * OPFS store at `pxe/${profileId}/${chainId}`. Called by the SW-side
	 * NetworkService.purgeChain coordinator when a chain is removed.
	 */
	clearChainState(profileId: string, chainId: number): void
	/** Profile-wide PXE erase: removes the profile's whole OPFS tree (catches
	 *  orphan/network-less stores a per-chain clear misses) and touches no
	 *  IndexedDB, so bb.js's device-wide CRS cache (`keyval-store`) survives.
	 *  Awaited + failure-propagating — the deletion coordinator treats a
	 *  rejection as a critical, retryable erasure failure. `generation` is the incarnation
	 *  being erased (from the tombstone carry): a late clear carrying a
	 *  superseded generation can never erase a live successor. */
	clearProfileState(profileId: string, generation: string): void
	/** Provision the per-profile 32-byte PXE store encryption key (base64). Derived SW-side
	 *  from the profile master; in-memory only offscreen-side; a chain runtime fail-closes
	 *  without it. Idempotent — re-provisioned after an offscreen restart. `generation` is
	 *  the profile row's incarnation generation, derived FRESH under the facade lock at
	 *  send time; the offscreen lifecycle fence rejects it for deleting/erased
	 *  incarnations. */
	provisionChainStoreKey(profileId: string, storeKeyBase64: string, generation: string): void
	/** The current list's classes, pushed by the service worker on every list change; the host pulls
	 *  them itself when it starts. */
	setListedClasses(set: ListedClassSet): void
	getListedClassState(classId: string): ListedClassState
	/** Downloads a failed class's file again now; false when there is nothing to retry. */
	retryListedClass(classId: string): boolean
	getSignedListedClasses(network: NetworkInfo): string[]
}
