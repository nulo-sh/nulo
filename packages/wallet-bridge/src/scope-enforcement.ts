/**
 * Per-operation scope enforcement for wallet-sdk method calls.
 *
 * Checks that the specific contracts/functions targeted by a dApp operation
 * fall within the scope of the dApp's granted capabilities. This runs AFTER
 * type-level enforcement (enforceCapability) which ensures the capability
 * type itself is granted.
 *
 * The per-method checker BODIES + their helpers live in
 * `./method-scope-checkers` (the leaf the method-descriptors registry also
 * references — that split breaks the registry↔scope-enforcement cycle). This
 * file owns the method→checker map and the session-account-scope wrapper.
 */

import type { GrantedCapabilityRecord, Scope } from "./capabilities"
import { sameFieldAddress } from "./field-address"
// The method→checker map is DERIVED from the method-descriptors registry (the
// single source of truth) — no longer a hand-maintained literal here.
import { METHOD_SCOPE_CHECKER, type MethodName } from "./method-descriptors"
import { everyCallListsScopes, grantsOfType, type WireCall } from "./method-scope-checkers"
import { type AccountScopeField, scopeViolation } from "./scope-violation"

// ── Session-account-scope helper ──────────────────────────────────────

/** The one scope field per method that may also name a contract the app registered with its own
 *  key, the calls it serves, and the granted scopes whose patterns must list it. */
type KeyedScopeRule = {
	option: "additionalScopes" | "scopes"
	calls: (args: unknown[]) => WireCall[]
	scopes: (grants: GrantedCapabilityRecord[]) => Scope[]
}

const execCalls = (args: unknown[]): WireCall[] => ((args[0] as { calls?: WireCall[] } | undefined)?.calls ?? []) as WireCall[]
const simulationScopes = (grants: GrantedCapabilityRecord[], sub: "transactions" | "utilities"): Scope[] =>
	grantsOfType(grants, "simulation").flatMap((c) => (c[sub]?.scope !== undefined ? [c[sub].scope] : []))

const KEYED_SCOPE_RULES: Partial<Record<MethodName, KeyedScopeRule>> = {
	sendTx: {
		option: "additionalScopes",
		calls: execCalls,
		scopes: (grants) => grantsOfType(grants, "transaction").map((c) => c.scope),
	},
	simulateTx: { option: "additionalScopes", calls: execCalls, scopes: (grants) => simulationScopes(grants, "transactions") },
	executeUtility: { option: "scopes", calls: (args) => [args[0] as WireCall], scopes: (grants) => simulationScopes(grants, "utilities") },
}

/**
 * Every entry of a dApp-supplied account list must be one of the session's approved accounts, or
 * among the entries `admitsKeyed` admits together: PXE exposes private state for each, so an
 * unchecked list widens one granted account into many. A field that is absent or not an array passes.
 */
function validateAccountScopes(
	scopeField: unknown,
	sessionAccounts: Set<string>,
	method: MethodName,
	field: AccountScopeField,
	admitsKeyed: (entries: string[]) => boolean = () => false,
): void {
	if (!Array.isArray(scopeField)) return
	const outside = scopeField.map(String).filter((entry) => !sessionAccounts.has(entry))
	if (outside.length > 0 && !admitsKeyed(outside)) {
		throw scopeViolation(`Scope violation: ${method}.${field} entry not in session's approved accounts`)
	}
}

/** Whether the method's keyed scope field names an entry outside the session: only then does the
 *  dispatcher read the app's keyed contracts. */
export function namesNonSessionScope(methodName: MethodName, args: unknown[], sessionAccounts: Set<string>): boolean {
	const rule = Object.hasOwn(KEYED_SCOPE_RULES, methodName) ? KEYED_SCOPE_RULES[methodName] : undefined
	if (!rule) return false
	const value = (args[1] as Record<string, unknown> | undefined)?.[rule.option]
	return Array.isArray(value) && value.some((entry) => !sessionAccounts.has(String(entry)))
}

// ── Main entry point ──────────────────────────────────────────────────

/**
 * Enforce per-operation scope against granted capabilities.
 *
 * Call this after enforceCapability() (type-level check). This function
 * checks that the specific contracts/functions targeted by the operation
 * fall within the scope of at least one matching grant.
 *
 * Methods without a scope dimension (getChainInfo, registerSender, etc.)
 * are silently skipped.
 */
export function enforceScope(methodName: string, args: unknown[], grants: GrantedCapabilityRecord[]): void {
	// `Object.hasOwn` so prototype names can't resolve to a truthy prototype member
	// (which would be invoked as a "checker") on the derived plain object.
	const checker = Object.hasOwn(METHOD_SCOPE_CHECKER, methodName) ? METHOD_SCOPE_CHECKER[methodName] : undefined
	if (!checker) return
	checker(args, grants)
}

/**
 * `enforceScope`, then every dApp-supplied account list against the session's approved accounts.
 * The account lists are checked even when `exec.calls` is empty, where the call checkers pass
 * vacuously.
 *
 * `sessionAccounts` is the set of CAIP-10 account identifiers approved
 * for this session. Pass an empty set if no session — the caller (the
 * dispatcher) decides how to handle missing sessions; this function just
 * fails closed.
 *
 * `keyed` holds the contracts the app registered with their own secret key on this chain. Such
 * contracts pass in the method's one keyed scope field only when a single granted scope, one
 * window's approval, gives every call a pattern listing each of them: the person approved those
 * patterns together, and the app supplied the keys, so neither another app's keys, the person's
 * other accounts nor two windows' lists combined pass.
 */
export function enforceScopeWithSession(
	methodName: MethodName,
	args: unknown[],
	grants: GrantedCapabilityRecord[],
	sessionAccounts: Set<string>,
	keyed: readonly string[] = [],
): void {
	enforceScope(methodName, args, grants)

	const exec = args[0] as Record<string, unknown> | undefined
	const opts = args[1] as Record<string, unknown> | undefined
	const rule = Object.hasOwn(KEYED_SCOPE_RULES, methodName) ? KEYED_SCOPE_RULES[methodName] : undefined
	const admitsKeyed = (field: AccountScopeField) =>
		rule !== undefined && `opts.${rule.option}` === field
			? (entries: string[]) =>
					entries.every((entry) => keyed.some((address) => sameFieldAddress(address, entry))) &&
					everyCallListsScopes(rule.calls(args), rule.scopes(grants), entries)
			: undefined

	validateAccountScopes(exec?.scopes, sessionAccounts, methodName, "exec.scopes")
	validateAccountScopes(opts?.scopes, sessionAccounts, methodName, "opts.scopes", admitsKeyed("opts.scopes"))
	validateAccountScopes(
		opts?.additionalScopes,
		sessionAccounts,
		methodName,
		"opts.additionalScopes",
		admitsKeyed("opts.additionalScopes"),
	)

	// getPrivateEvents takes `(eventMetadata, eventFilter)` where eventFilter
	// can also include a `scopes` array.
	if (methodName === "getPrivateEvents") {
		const eventFilter = args[1] as Record<string, unknown> | undefined
		validateAccountScopes(eventFilter?.scopes, sessionAccounts, methodName, "eventFilter.scopes")
	}
}
