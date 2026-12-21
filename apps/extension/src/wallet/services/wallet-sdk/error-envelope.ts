/**
 * Convert an internal exception into the `WalletResponse.error` shape expected
 * by `@aztec-labs/wallet-sdk`. Structured errors get EIP-1193 codes plus a
 * `walletErrorCode` discriminator; everything else collapses to one constant
 * -32603 object. Every envelope is an object, so the request's
 * `data.walletTraceId` has somewhere to ride.
 *
 * Pure — no I/O, no logger, no service dependencies. Lives next to
 * `background.ts` because the EIP-1193 mapping is a wallet-sdk transport
 * concern, not a wallet-bridge domain concern. Unit-testable via the
 * sibling `error-envelope.test.ts`.
 *
 * Wire reality: the dApp-side `@aztec-labs/wallet-sdk` wrapper at
 * `extension_wallet.ts:181` wraps `response.error` in
 * `new Error(JSON.stringify(error))`. dApps that want to discriminate must
 * `JSON.parse(err.message).code` (see wallet-bridge README for the recipe).
 */

import {
	AccountAddressInconsistencyError,
	AuthRegistryRefusalError,
	CapabilityNotGrantedError,
	ChainNotSupportedError,
	ContractNotRegisteredError,
	InvalidWalletArgumentsError,
	JobCancelledError,
	OwnAccountIntentRefusalError,
	PermissionsFullError,
	PxeScopeUnregisteredError,
	PxeStaleAnchorError,
	RegistrationsUsedUpError,
	RpcDisconnectedError,
	RpcTimeoutError,
	ScopeViolationError,
	SessionEndedError,
	TermsAcceptanceRequiredError,
	TooManyPendingError,
	DuplicateInitializationError,
	UnattachedAuthorizationRefusalError,
	UnsupportedMethodError,
	UserRejectedError,
} from "@nulo/extension-messaging/errors"
import { WalletLockedError } from "@/wallet/services/profile/wallet-locked-error"

/** What a dApp receives as `WalletResponse.error`. */
export type WalletErrorEnvelope = {
	readonly code: number
	readonly message: string
	readonly data?: Readonly<Record<string, unknown>>
}

/** Every schema refusal's dApp text: one sentence that names no method and no argument value. */
export const INVALID_PARAMS_MESSAGE = "The request's arguments do not match the wallet API."

/** A locked wallet's dApp text: safe to show the person verbatim, carrying no request or profile data. */
export const WALLET_LOCKED_MESSAGE = "The wallet is locked. Unlock it to continue."

/**
 * Classified errors whose dApp message is a wallet constant, so no node text, class id, address or
 * argument value crosses.
 * - -32603, transient from the dApp's side, the same shape as DuplicateInitializationError: PXE
 *   failures one in-wallet retry did not clear. A stale anchor fell out of the node's view (a reorg,
 *   or nodes behind one endpoint disagreeing); an unregistered scope could not be loaded into the PXE.
 * - -32602 (JSON-RPC "Invalid params"), the dApp's to fix, raised before proving or any broadcast:
 *   a contract the wallet was never given, which the dApp may register and retry ("not registered"
 *   is the phrase dApp-side classifiers key on; no class id, since instance lookup can be served
 *   from wallet-local data), and arguments the wallet API's schema refuses, whose own errors quote
 *   the values.
 * - 4900, a request on a connected session while the wallet is locked: as with SESSION_ENDED, the
 *   dApp may retry once the person unlocks. It discloses one bit, locked or not, to an origin the
 *   person connected.
 * - -32005 (JSON-RPC "Limit exceeded"), each told apart by `data.walletErrorCode`, none of them
 *   backpressure as TOO_MANY_PENDING is. REGISTRATIONS_USED_UP, not 4100: the person granted the
 *   permission, and a dApp that asks again on 4100 would loop; it stays until a count comes back.
 *   PERMISSIONS_FULL: a capability request would store more for the app than the wallet keeps; a
 *   retry fails until the person disconnects the app.
 */
const CONSTANT_ENVELOPES = [
	[PxeStaleAnchorError, -32603, "The wallet's view of the chain was behind the node. Retry the request."],
	[PxeScopeUnregisteredError, -32603, PxeScopeUnregisteredError.MESSAGE],
	[ContractNotRegisteredError, -32602, "Contract not registered with the wallet. Register it and retry."],
	[InvalidWalletArgumentsError, -32602, INVALID_PARAMS_MESSAGE],
	[WalletLockedError, 4900, WALLET_LOCKED_MESSAGE],
	[PermissionsFullError, -32005, PermissionsFullError.MESSAGE],
	[RegistrationsUsedUpError, -32005, RegistrationsUsedUpError.MESSAGE],
] as const

export function toWalletResponseError(error: unknown): WalletErrorEnvelope {
	if (error instanceof JobCancelledError) {
		return {
			code: 4001,
			message: error.message,
			data: {
				walletErrorCode: JobCancelledError.CODE,
				jobId: (error.details as { jobId?: string } | undefined)?.jobId,
			},
		}
	}
	if (error instanceof UserRejectedError) {
		// USER_REJECTED distinguishes the popup's Reject from a journal
		// cancellation (JOB_CANCELLED); same 4001. The message passes through:
		// it is wallet-authored.
		return {
			code: 4001,
			message: error.message,
			data: { walletErrorCode: UserRejectedError.CODE },
		}
	}
	if (error instanceof SessionEndedError) {
		// The wallet session that approved the request ended (lock, auto-lock, another unlock) before
		// the request reached the network, so nothing was sent. 4900: this provider session cannot
		// finish it; unlike SESSION_INVALID no teardown follows, so the dApp may re-request after the
		// user unlocks. A sweep that cancels the same request first answers JOB_CANCELLED instead.
		return {
			code: 4900,
			message: error.message,
			data: { walletErrorCode: SessionEndedError.CODE },
		}
	}
	if (error instanceof ChainNotSupportedError) {
		// EIP-1193 4901: the provider is not connected to the requested chain. The session's chain
		// lost its network in the wallet, which only the dApp's own chain choice can work around.
		// Constant message: it names neither the session's chain nor any chain the wallet serves.
		return {
			code: 4901,
			message: ChainNotSupportedError.MESSAGE,
			data: { walletErrorCode: ChainNotSupportedError.CODE },
		}
	}
	if (error instanceof TermsAcceptanceRequiredError) {
		// 4100 (unauthorized): the wallet will serve this origin again once the user accepts the
		// Terms in the wallet itself — nothing the dApp can do but say so. One bit about the install,
		// disclosed before any method or capability is examined.
		return {
			code: 4100,
			message: error.message,
			data: { walletErrorCode: TermsAcceptanceRequiredError.CODE },
		}
	}
	if (error instanceof CapabilityNotGrantedError) {
		return {
			code: 4100,
			message: error.message,
			data: {
				walletErrorCode: CapabilityNotGrantedError.CODE,
				capabilityType: (error.details as { capabilityType?: string } | undefined)?.capabilityType,
			},
		}
	}
	if (error instanceof ScopeViolationError) {
		// The classification tells a dApp that the call is outside its grant, not that something
		// downstream failed.
		return scopeViolationEnvelope(error)
	}
	if (error instanceof RpcTimeoutError) {
		// An internal RPC (e.g. offscreen prove/simulate) exceeded its timeout.
		// -32603 = JSON-RPC "Internal error". Generic message — never the raw
		// internal "Offscreen request timed out: <method>" detail (no oracle on
		// internal method names). dApps discriminate via data.walletErrorCode.
		return {
			code: -32603,
			message: "The wallet timed out while processing the request.",
			data: { walletErrorCode: RpcTimeoutError.CODE },
		}
	}
	if (error instanceof RpcDisconnectedError) {
		// The wallet's internal transport (popup↔SW / SW↔offscreen) dropped
		// before the request was answered. This is TRANSIENT (the worker
		// reconnects) — deliberately NOT EIP-1193 4900 "Disconnected", which dApp
		// libraries treat as a hard provider disconnect and may use to tear down
		// session state. -32603 (JSON-RPC Internal error) + the walletErrorCode
		// discriminator lets a dApp recognise + retry without nuking the session.
		return {
			code: -32603,
			message: "The wallet was disconnected while processing the request.",
			data: { walletErrorCode: RpcDisconnectedError.CODE },
		}
	}
	if (error instanceof AccountAddressInconsistencyError) {
		// The integrity blocking state is a wallet-UI concern. A dApp gets a fully generic
		// internal failure — no mismatch detail, no discriminator code — so the condition can't
		// be probed or used to fingerprint a wallet install.
		return UNCLASSIFIED_ERROR_ENVELOPE
	}
	if (error instanceof TooManyPendingError) {
		// -32005 = JSON-RPC "Limit exceeded" (closest standard; EIP-1193 has no
		// rate-limit code). Backpressure — the dApp retries after its in-flight
		// sendTx settle, or, for a call held behind an unanswered emoji check,
		// after the check is answered. No origin/profile detail (no oracle).
		return {
			code: -32005,
			message: error.message,
			data: { walletErrorCode: TooManyPendingError.CODE },
		}
	}
	if (error instanceof UnsupportedMethodError) {
		// -32601 = JSON-RPC "Method not found". Purely a statement about THIS wallet's surface, and
		// the only variable part is the method name the dApp itself sent (bounded at the throw
		// site), so the echo tells the caller nothing it did not already know. Classified because
		// falling through would leave a dApp unable to tell "I asked for the wrong thing" from
		// "the wallet broke", the distinction a dApp's fallback to another route depends on.
		return {
			code: -32601,
			message: error.message,
			data: { walletErrorCode: UnsupportedMethodError.CODE },
		}
	}
	if (error instanceof DuplicateInitializationError) {
		// The account's first transaction lost the initialization race (another
		// device or a lagging node). Transient from the dApp's perspective —
		// retry succeeds once the network syncs. -32603 + discriminator so a
		// dApp can retry without treating it as a permanent send failure.
		return {
			code: -32603,
			message: error.message,
			data: { walletErrorCode: DuplicateInitializationError.CODE },
		}
	}
	const constant = CONSTANT_ENVELOPES.find(([ctor]) => error instanceof ctor)
	if (constant) return { code: constant[1], message: constant[2], data: { walletErrorCode: constant[0].CODE } }
	// This value crosses the trust boundary INTO an arbitrary dApp — the one path here that leaves
	// the machine — and by definition we did not recognise the error, so nothing about its text is
	// known to be safe. Scrubbing and capping were tried and are not enough: a cap BOUNDS exposure
	// without sanitizing it, and `new Error("private note: <secret>")` passes through verbatim.
	//
	// An error a dApp is meant to act on has to be classified above and carry a `walletErrorCode`;
	// an unclassified one has no defined meaning to the caller, so a constant loses nothing it
	// could legitimately use. It is the integrity arm's object, so the two generic failures read
	// alike and both can carry the request's trace id.
	//
	// The obligation runs the other way too, and twice already it was not met: a `SESSION_INVALID`
	// and an unsupported-method rejection both reached here as bare `Error`s and were flattened
	// into this constant, leaving the dApp unable to tell an actionable refusal from a wallet
	// fault. Adding an actionable throw means adding its class above, not relying on its text.
	return UNCLASSIFIED_ERROR_ENVELOPE
}

/**
 * The single text handed to a dApp for any error we did not classify.
 *
 * Deliberately constant: it is the only shape that cannot carry internal state outward.
 */
export const UNCLASSIFIED_ERROR_MESSAGE = "The wallet could not process the request."

/** Every unclassified failure's envelope: no discriminator, so the condition cannot be probed. */
export const UNCLASSIFIED_ERROR_ENVELOPE: WalletErrorEnvelope = Object.freeze({ code: -32603, message: UNCLASSIFIED_ERROR_MESSAGE })

/** A copy of `envelope` whose `data` names the request's trace id; a frozen constant stays as it is. */
export function withWalletTraceId(envelope: WalletErrorEnvelope, walletTraceId: string): WalletErrorEnvelope {
	return { ...envelope, data: { ...envelope.data, walletTraceId } }
}

/** Every scope refusal's dApp text, never the refusal's own: dApps may show or match it, so it is a
 *  public contract. */
export const SCOPE_VIOLATION_MESSAGE = "This request is outside the permissions you gave this app."

/** One object answers every scope refusal, so it is frozen: no sink can edit what the next dApp gets. */
export const SCOPE_VIOLATION_ENVELOPE = Object.freeze({
	code: 4100,
	message: SCOPE_VIOLATION_MESSAGE,
	data: Object.freeze({ walletErrorCode: ScopeViolationError.CODE }),
})

/** A refusal that keeps the authorization registry to the wallet's own authorization action: the
 *  scope refusal's code with its own text, a public contract like `SCOPE_VIOLATION_MESSAGE`. */
export const AUTH_REGISTRY_REFUSAL_MESSAGE = "Apps cannot set public authorizations directly. Ask the wallet with grantPublicAuthwit."

export const AUTH_REGISTRY_REFUSAL_ENVELOPE = Object.freeze({
	code: 4100,
	message: AUTH_REGISTRY_REFUSAL_MESSAGE,
	data: Object.freeze({ walletErrorCode: ScopeViolationError.CODE }),
})

/** A `createAuthWit` inner hash whose consumer is the signing account: the scope refusal's code
 *  with its own text, a public contract like `SCOPE_VIOLATION_MESSAGE`; no wider grant admits the
 *  request. */
export const OWN_ACCOUNT_INTENT_REFUSAL_MESSAGE =
	"An authorization's consumer cannot be the account that signs it. Name the contract that consumes it."

export const OWN_ACCOUNT_INTENT_REFUSAL_ENVELOPE = Object.freeze({
	code: 4100,
	message: OWN_ACCOUNT_INTENT_REFUSAL_MESSAGE,
	data: Object.freeze({ walletErrorCode: ScopeViolationError.CODE }),
})

/** A transaction whose authorization request names another approved account and carries no witness
 *  for it: the scope refusal's code with its own text, a public contract like
 *  `SCOPE_VIOLATION_MESSAGE`. It names no account, so the app learns only what it left out. */
export const UNATTACHED_AUTHORIZATION_REFUSAL_MESSAGE =
	"This transaction uses another account's authorization, and the request carries no witness for it. Attach the witness."

export const UNATTACHED_AUTHORIZATION_REFUSAL_ENVELOPE = Object.freeze({
	code: 4100,
	message: UNATTACHED_AUTHORIZATION_REFUSAL_MESSAGE,
	data: Object.freeze({ walletErrorCode: ScopeViolationError.CODE }),
})

function scopeViolationEnvelope(error: ScopeViolationError): WalletErrorEnvelope {
	if (error instanceof AuthRegistryRefusalError) return AUTH_REGISTRY_REFUSAL_ENVELOPE
	if (error instanceof OwnAccountIntentRefusalError) return OWN_ACCOUNT_INTENT_REFUSAL_ENVELOPE
	if (error instanceof UnattachedAuthorizationRefusalError) return UNATTACHED_AUTHORIZATION_REFUSAL_ENVELOPE
	return SCOPE_VIOLATION_ENVELOPE
}

/**
 * The session was invalidated mid-flight (profile switch, revocation) and the dApp must reconnect.
 *
 * Classified rather than thrown as a plain `Error`: this is wallet-authored, ACTIONABLE guidance,
 * and routing it through the unclassified fall-through would replace it with the constant above —
 * privacy preserved, but the dApp left unable to tell "reconnect" from any other failure.
 *
 * EIP-1193 4900 ("Disconnected") is the semantically correct code — the provider genuinely cannot
 * service further requests on this session — and it is the opposite of `RpcDisconnectedError`
 * above, which is transient and deliberately avoids it.
 *
 * What 4900 does NOT do here is drive the dApp's `onDisconnect`: the installed SDK wraps the whole
 * envelope in `new Error(JSON.stringify(error))`, so a generic library never sees `err.code`. The
 * `terminateSession()` call that follows this response is what actually triggers reconnection. The
 * code carries the meaning; the teardown carries the behavior.
 */
export const SESSION_INVALID_ERROR: WalletErrorEnvelope = {
	code: 4900,
	message: "Session no longer valid — reconnect",
	data: { walletErrorCode: "SESSION_INVALID" },
}
