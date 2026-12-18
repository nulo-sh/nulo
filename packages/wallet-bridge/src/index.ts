/**
 * @nulo/wallet-bridge — wallet-sdk protocol layer.
 *
 * Hosts the dispatch-adjacent pieces that adapt the `@aztec-labs/wallet-sdk`
 * encrypted-channel protocol onto Nulo's internal service graph. The
 * dispatcher itself + `initWalletSdkHandler` wiring stay in
 * `@nulo/extension` because they reference concrete service classes
 * that live there.
 */

export * from "./account-resolution"
export * from "./action"
export * from "./authwit-content"
export * from "./caip"
export { isAuthRegistry } from "./auth-registry"
export * from "./capabilities"
export * from "./capability-map"
export { applyCapabilityDecisionTo, type DecidedRow, type DecisionRow, holdsCanCreateAuthWit } from "./capability-decision"
export * from "./dapp-interaction-protocol"
export * from "./decoded-call"
export * from "./discovery-queue"
export * from "./dispatcher"
export * from "./external-id"
export * from "./fee"
export * from "./fee-payer"
export * from "./field-address"
export {
	addsCallsOrSigners,
	admits,
	consentFingerprint,
	coversRequest,
	foldForDisplay,
	GRANTS_CEILING_BYTES,
	grantsBytes,
	grantsChanged,
	joinGrants,
} from "./grant-join"
export {
	authorizationsEffective,
	coversAnyContract,
	isAnyContractScope,
	readConsent,
} from "./method-scope-checkers"
export * from "./operation"
export * from "./operation-traits"
export * from "./operation-validation"
export * from "./operation-result"
export * from "./scope-enforcement"
export * from "./services-contract"
export * from "./session-types"
export * from "./transaction-origin"
export * from "./wallet-features"
export * from "./types"
