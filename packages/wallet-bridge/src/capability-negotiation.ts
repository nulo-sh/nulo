/**
 * Consent planning for `requestCapabilities`: request projection, coverage of a request by the
 * stored grants, and the one decision a window's answer folds into. Pure: the dispatcher owns every
 * service call around it.
 */
import { formatCaipAccount, parseCaipAccount } from "./caip"
import type {
	AccountsCapability,
	Capability,
	DataCapability,
	GrantedCapabilityRecord,
	Scope,
	ScopePattern,
	SimulationCapability,
} from "./capabilities"
import type { CapabilityResult } from "./dapp-interaction-protocol"
import { isFieldAddress } from "./field-address"
import { admits, consentFingerprint, coversRequest, GRANTS_CEILING_BYTES, grantsBytes, grantsChanged, joinGrants } from "./grant-join"
import { coversAnyContract, grantsOfType } from "./method-scope-checkers"
import type { CapabilityDecision } from "./services-contract"
import type { IDappSessionRef } from "./session-types"
import { ValidationError } from "@nulo/extension-messaging/errors"
import { isRecord } from "@nulo/wallet-core/utils"

/** Which of a `data` request's fields the held grants already give; a field the request does
 *  not ask for counts as given. */
export function dataFieldsCovered(held: DataCapability[], requested: DataCapability): { addressBook: boolean; privateEvents: boolean } {
	return {
		addressBook: requested.addressBook !== true || coversRequest(held, { type: "data", addressBook: true }),
		privateEvents: !asksPrivateEvents(requested) || coversRequest(held, { type: "data", privateEvents: requested.privateEvents }),
	}
}

/** An empty contract list asks for no private events. */
function asksPrivateEvents(data: Pick<DataCapability, "privateEvents">): boolean {
	const contracts = data.privateEvents?.contracts
	return contracts === "*" || (Array.isArray(contracts) && contracts.length > 0)
}

/** The known `Capability` discriminants, as an exhaustive record so adding a
 *  `Capability` variant is a compile error until it's classified here (and in
 *  `coversRequest`). A wire capability whose `type` is NOT in this set
 *  is an UNKNOWN-type cap: it flows through untouched to the popup, where it renders
 *  default-off — do NOT drop or coerce it (that would hide the warning path). */
const KNOWN_CAPABILITY_TYPES: Record<Capability["type"], true> = {
	accounts: true,
	contracts: true,
	contractClasses: true,
	simulation: true,
	transaction: true,
	data: true,
}

function isKnownCapabilityType(type: string): type is Capability["type"] {
	return Object.hasOwn(KNOWN_CAPABILITY_TYPES, type)
}

function knownTypeOf(cap: unknown): Capability["type"] | undefined {
	return isRecord(cap) && typeof cap.type === "string" && isKnownCapabilityType(cap.type) ? cap.type : undefined
}

function malformed(): never {
	throw new Error("malformed capability")
}

function flagOf(cap: Record<string, unknown>, key: string): Record<string, boolean> {
	const value = cap[key]
	if (value === undefined) return {}
	if (typeof value !== "boolean") malformed()
	return { [key]: value }
}

function patternOf(pattern: unknown): ScopePattern {
	if (!isRecord(pattern)) malformed()
	const { contract, function: fn } = pattern
	if (!(contract === "*" || isFieldAddress(contract)) || typeof fn !== "string" || fn === "") malformed()
	return { contract, function: fn, ...optional(pattern, "additionalScopes", addressListOf) }
}

function scopeOf(scope: unknown): Scope {
	if (scope === "*") return "*"
	if (!Array.isArray(scope)) malformed()
	return scope.map(patternOf)
}

function scopeHolderOf(holder: unknown): { scope: Scope } {
	if (!isRecord(holder)) malformed()
	return { scope: scopeOf(holder.scope) }
}

function addressListOf(list: unknown): "*" | string[] {
	if (list === "*") return "*"
	if (!Array.isArray(list) || !list.every(isFieldAddress)) malformed()
	return [...list]
}

function accountListOf(list: unknown): Record<string, unknown>[] {
	if (!Array.isArray(list)) malformed()
	return list.map((entry) => {
		if (!isRecord(entry) || typeof entry.item !== "string") malformed()
		return { ...(typeof entry.alias === "string" ? { alias: entry.alias } : {}), item: entry.item }
	})
}

function optional<T>(cap: Record<string, unknown>, key: string, project: (value: unknown) => T): Record<string, T> {
	return cap[key] === undefined ? {} : { [key]: project(cap[key]) }
}

function projectData(cap: Record<string, unknown>): Record<string, unknown> {
	const addressBook = flagOf(cap, "addressBook")
	const privateEvents = optional(cap, "privateEvents", (holder) => {
		if (!isRecord(holder)) malformed()
		return { contracts: addressListOf(holder.contracts) }
	})
	// Asking for neither would open a window with no data row and record a rejection nobody chose.
	const asksEvents = asksPrivateEvents(privateEvents)
	if (addressBook.addressBook !== true && !asksEvents) malformed()
	// An empty list asks for nothing, so no request, addition or held record carries one.
	return { type: "data", ...addressBook, ...(asksEvents ? privateEvents : {}) }
}

/** Copies only the fields the window, the predicates and the checkers read, validated and kept
 *  wire-shaped so the row MAC signs exactly what enforcement reads. */
const CAPABILITY_PROJECTORS: Record<Capability["type"], (cap: Record<string, unknown>) => Record<string, unknown>> = {
	accounts: (cap) => ({
		type: "accounts",
		...flagOf(cap, "canGet"),
		...flagOf(cap, "canCreateAuthWit"),
		...optional(cap, "accounts", accountListOf),
	}),
	contracts: (cap) => ({
		type: "contracts",
		contracts: addressListOf(cap.contracts),
		...flagOf(cap, "canRegister"),
		...flagOf(cap, "canGetMetadata"),
	}),
	contractClasses: (cap) => ({ type: "contractClasses", classes: addressListOf(cap.classes), ...flagOf(cap, "canGetMetadata") }),
	simulation: (cap) => ({
		type: "simulation",
		...optional(cap, "transactions", scopeHolderOf),
		...optional(cap, "utilities", scopeHolderOf),
	}),
	transaction: (cap) => ({ type: "transaction", scope: scopeOf(cap.scope) }),
	data: projectData,
}

/** A contracts permission with neither flag grants nothing the checkers honour, and wallet-sdk
 *  requires neither, so it is answered as asked and never negotiated or stored. */
export function grantsNothing(cap: Record<string, unknown>): boolean {
	return cap.type === "contracts" && cap.canRegister !== true && cap.canGetMetadata !== true
}

/** Validates a known capability and copies only its known fields; unknown types pass untouched.
 *  Every failure, a throw on a hostile value included, becomes one error naming only the type, so
 *  no request value reaches a log line. */
export function projectKnownCapability(cap: unknown): unknown {
	const type = knownTypeOf(cap)
	if (type === undefined) return cap
	try {
		return CAPABILITY_PROJECTORS[type](cap as Record<string, unknown>)
	} catch {
		throw new ValidationError(`Malformed ${type} capability`, { capabilityType: type })
	}
}

/** The stored grants re-projected through `projectKnownCapability`, so coverage and enforcement
 *  read only the canonical shape. A record that is not an object, holds no capability, or holds a
 *  known type that fails projection refuses the whole read with a fixed `ValidationError`: a
 *  malformed grant must never narrow into a smaller one, because consent reads the full set. A
 *  capability of no known type passes untouched, as the window's unknown row stores one as asked. */
export function projectStoredGrants(records: readonly unknown[] | undefined): GrantedCapabilityRecord[] {
	return (records ?? []).map((record) => {
		if (!isRecord(record) || record.capability == null) throw new ValidationError("Malformed capability")
		return { ...record, capability: projectKnownCapability(record.capability) } as GrantedCapabilityRecord
	})
}

/** A known type named twice is refused: the grant would keep only one of them, so what the
 *  window shows and what is granted could differ. */
export function projectRequestedCapabilities(caps: readonly unknown[]): Record<string, unknown>[] {
	const seen = new Set<string>()
	return caps.map((cap) => {
		const projected = projectKnownCapability(cap)
		const type = knownTypeOf(projected)
		if (type !== undefined && seen.has(type)) {
			throw new ValidationError(`Duplicate ${type} capability`, { capabilityType: type })
		}
		if (type !== undefined) seen.add(type)
		return projected as Record<string, unknown>
	})
}

/** The session stores CAIP-10 identifiers ("aztec:<chainId>:0x…") but dApps send RAW
 *  hex addresses in scope arrays (the wallet-sdk serializes AztecAddress as hex), so
 *  the set carries BOTH representations. Without this, every fresh session failed
 *  account-scope validation deterministically; pre-CAIP sessions masked the mismatch. */
export function sessionAccountsOf(dappSession: IDappSessionRef): Set<string> {
	const sessionAccounts = new Set<string>()
	for (const entry of dappSession.accounts ?? []) {
		sessionAccounts.add(entry)
		try {
			sessionAccounts.add(parseCaipAccount(entry).address)
		} catch {
			// A raw (pre-CAIP) entry: keep it as-is; nothing extra to add.
		}
	}
	return sessionAccounts
}

export type CapabilityPlan = {
	existingGrants: GrantedCapabilityRecord[]
	grantedTypes: Set<string>
	rejectedTypes: Set<string>
	/** Capabilities the stored grants do not cover, plus rejected types whose coverage cannot be
	 *  read from their fields. */
	delta: Record<string, unknown>[]
	/** Existing grants shown to the popup — re-requested types are not "existing". */
	existingCaps: Capability[]
	/** The session's stored accounts, CAIP-10 and raw hex alike (`sessionAccountsOf`). */
	sessionAccounts: Set<string>
	/** `consentFingerprint` of the snapshot every window decision is made against. */
	fingerprint: string
	/** The rows the picker was given (wallet-derived): the only accounts a decision may add. */
	availableAccounts?: Array<{ address: string; chainId: number }>
	/** Set when the popup's picker opens for a session that already holds an accounts grant: the
	 *  held rows are locked. A membership-only request (the held grant admits the whole capability)
	 *  only ever ADDS accounts and joins no accounts record. */
	accountsWidening?: { granted: string[]; membershipOnly: boolean }
}

/** Profile accounts (raw hex) the session does not hold on this chain; hex compared case-blind. */
export function ungrantedAccounts(profileAddresses: readonly string[], sessionAddresses: ReadonlySet<string>): string[] {
	const held = new Set([...sessionAddresses].map((a) => a.toLowerCase()))
	return profileAddresses.filter((a) => !held.has(a.toLowerCase()))
}

/** Widening classification for a session that already holds an accounts grant. Membership-only
 *  (the held grant admits the whole capability) is covered, so it joins the delta only with an
 *  account left to add; any other request is already in the delta, and Allow adds its rights. */
export function planAccountsWidening(
	plan: CapabilityPlan,
	requested: AccountsCapability,
	held: ReadonlySet<string>,
	ungranted: readonly string[],
): void {
	const stored = grantsOfType(plan.existingGrants, "accounts")
	if (stored.length === 0) return
	const membershipOnly = coversRequest(stored, requested)
	const inDelta = plan.delta.some((cap) => cap.type === "accounts")
	if (membershipOnly && ungranted.length > 0 && !inDelta) plan.delta.push(requested as unknown as Record<string, unknown>)
	if (plan.delta.some((cap) => cap.type === "accounts")) plan.accountsWidening = { granted: [...held], membershipOnly }
}

/** Delta types with a stored rejection, read once the accounts widening is planned, so a type that
 *  left the delta carries no badge. */
export function reRequestedTypes(plan: CapabilityPlan): string[] {
	return plan.delta.map((cap) => cap.type as string).filter((type) => plan.rejectedTypes.has(type))
}

export function computeCapabilityDelta(requestedCapabilities: Record<string, unknown>[], dappSession: IDappSessionRef): CapabilityPlan {
	const existingGrants = projectStoredGrants(dappSession.capabilityGrants)
	const existingRejections = dappSession.capabilityRejections ?? []
	const grantedTypes = new Set<string>(existingGrants.map((g) => g.capability.type))
	const rejectedTypes = new Set(existingRejections.map((r) => r.capabilityType))
	const heldCaps = existingGrants.map((g) => g.capability)

	// Unknown wire types keep the type-only rule: they flow through to the popup and render
	// default-off, so they are never dropped or coerced. Known types are projected by now and
	// checked by what the held records admit, so a flag upgrade on a held type still opens the window.
	const delta = requestedCapabilities.filter((cap) => {
		const type = cap.type as string
		if (!isKnownCapabilityType(type)) return rejectedTypes.has(type) || !grantedTypes.has(type)
		// A declined widening left the held grant in force, so a request inside it needs no window.
		return !coversRequest(heldCaps, cap as unknown as Capability)
	})
	const existingCaps = existingGrants.filter((g) => !rejectedTypes.has(g.capability.type)).map((g) => g.capability)
	return {
		existingGrants,
		grantedTypes,
		rejectedTypes,
		delta,
		existingCaps,
		sessionAccounts: sessionAccountsOf(dappSession),
		fingerprint: consentFingerprint({
			grants: existingGrants,
			accounts: dappSession.accounts ?? [],
			consent: dappSession.authorizationsWithoutAsking,
		}),
	}
}

/** The delta's capabilities as asked, but a membership-only accounts request, which only shares
 *  accounts and joins no record: what Allow would add with every switch On. */
function additionsAsAsked(plan: CapabilityPlan): Record<string, unknown>[] {
	return plan.delta.filter((cap) => !(cap.type === "accounts" && plan.accountsWidening?.membershipOnly === true))
}

/**
 * Whether approving the whole delta would change the held grants and store more than the ceiling
 * for this app session, with the rejection marks the writer would keep: those of the delta's types
 * are cleared by the decision. Checked before any window opens, so a person is never asked for what
 * the wallet would refuse to keep, nor refused what it would; a request that changes no grant never is.
 */
export function exceedsGrantsCeiling(plan: CapabilityPlan, rejections: readonly unknown[] | undefined, now: number): boolean {
	const joined = joinGrants(plan.existingGrants, additionsAsAsked(plan), now)
	const decided = new Set(plan.delta.map((cap) => cap.type))
	const kept = (rejections ?? []).filter((mark) => !(isRecord(mark) && decided.has(mark.capabilityType)))
	return grantsChanged(plan.existingGrants, joined) && grantsBytes(joined, kept) > GRANTS_CEILING_BYTES
}

/** The selection's entry for `type`, read strictly: the popup's result arrives unvalidated. */
function selectionOf(result: CapabilityResult, type: string): Record<string, unknown> | undefined {
	const entries = Array.isArray(result.granted) ? result.granted : []
	return entries.find((entry): entry is Record<string, unknown> => isRecord(entry) && entry.type === type)
}

/** What the person approved of one delta capability, built from the delta, never from the
 *  popup's content; `undefined` when it was left Off. */
function approvedAddition(cap: Record<string, unknown>, result: CapabilityResult): Record<string, unknown> | undefined {
	const type = cap.type as string
	const selected = selectionOf(result, type)
	if (type === "accounts") return selected || (result.selectedAccounts?.length ?? 0) > 0 ? cap : undefined
	if (type !== "data") return selected ? cap : undefined
	const data = cap as DataCapability
	const addressBook = data.addressBook === true && selected?.addressBook === true
	const privateEvents = asksPrivateEvents(data) && selected?.privateEvents === true
	if (!addressBook && !privateEvents) return undefined
	return { type: "data", ...(addressBook ? { addressBook: true } : {}), ...(privateEvents ? { privateEvents: data.privateEvents } : {}) }
}

/** Folds the popup's selection into the ONE atomic decision the session row takes. */
export function mergeGrantsAndRejections(result: CapabilityResult, plan: CapabilityPlan): CapabilityDecision {
	const additions: Record<string, unknown>[] = []
	const approvedTypes: string[] = []
	const rejectedTypes: string[] = []
	for (const cap of plan.delta) {
		const addition = approvedAddition(cap, result)
		if (addition === undefined) {
			rejectedTypes.push(cap.type as string)
			continue
		}
		approvedTypes.push(cap.type as string)
		// A membership-only widening only shares accounts: the request's flags are already held.
		if (!(cap.type === "accounts" && plan.accountsWidening?.membershipOnly === true)) additions.push(addition)
	}
	return {
		...accountsAdditions(result, plan),
		additions,
		approvedTypes,
		rejectedTypes,
		...requiredGrants(result, plan, new Set(approvedTypes)),
		...consentDecision(result, plan, additions),
	}
}

/** An added account and a consent are both given against the accounts grant the popup showed;
 *  revoked meanwhile, the writer refuses instead of writing to a session that no longer holds it. */
function requiredGrants(
	result: CapabilityResult,
	plan: CapabilityPlan,
	approvedTypes: Set<string>,
): Pick<CapabilityDecision, "requiresGrant"> {
	const widening = plan.accountsWidening !== undefined && approvedTypes.has("accounts")
	const consentOnHeldAccounts = result.authorizationsWithoutAsking === true && !plan.delta.some((cap) => cap.type === "accounts")
	return widening || consentOnHeldAccounts ? { requiresGrant: ["accounts"] } : {}
}

/** The window's switch, read strictly since the popup's result arrives unvalidated: `true` stores a
 *  consent whose `broad` comes from the snapshot's grants joined with the additions, never from the
 *  popup or a later row, and only while the row's fingerprint is the snapshot's; `false` deletes it.
 *  A window that did not show the switch sends no answer, and the writer decides. */
function consentDecision(
	result: CapabilityResult,
	plan: CapabilityPlan,
	additions: readonly unknown[],
): Pick<CapabilityDecision, "authorizations" | "fingerprint"> {
	const fingerprint = { fingerprint: plan.fingerprint }
	if (result.authorizationsWithoutAsking === false) return { authorizations: null, ...fingerprint }
	if (result.authorizationsWithoutAsking !== true) return fingerprint
	const after = joinGrants(plan.existingGrants, additions, 0).map((g) => g.capability)
	return { authorizations: { broad: coversAnyContract(after) }, ...fingerprint }
}

/** Only accounts the picker OFFERED and the session does not already hold are added, and only
 *  their aliases are written. The popup's echo is not trusted for identity: a row the wallet never
 *  showed cannot be added, a held row's stored alias is never overwritten by the picker's default,
 *  and an alias for anything but an accepted addition is dropped. */
function accountsAdditions(result: CapabilityResult, plan: CapabilityPlan): Pick<CapabilityDecision, "addAccounts" | "aliasPatch"> {
	if ((result.selectedAccounts?.length ?? 0) === 0) return { addAccounts: [], aliasPatch: {} }
	// Identities are the wallet's own CAIP spelling, never the echo's: the session stores and
	// projects them case-sensitively, so a re-spelled echo must map back or be dropped.
	const offered = new Map<string, string>(
		(plan.availableAccounts ?? []).map((a) => [
			formatCaipAccount(a.chainId, a.address).toLowerCase(),
			formatCaipAccount(a.chainId, a.address),
		]),
	)
	const held = new Set([...plan.sessionAccounts].map((entry) => entry.toLowerCase()))
	const addAccounts = [
		...new Set(
			(result.selectedAccounts ?? [])
				.map((caip) => offered.get(caip.toLowerCase()))
				.filter((caip): caip is string => caip !== undefined && !held.has(caip.toLowerCase())),
		),
	]
	const accepted = new Map(addAccounts.map((caip) => [caip.toLowerCase(), caip]))
	const aliasPatch: Record<string, string> = {}
	for (const [caip, alias] of Object.entries(result.accountAliases ?? {})) {
		const canonical = accepted.get(caip.toLowerCase())
		if (canonical !== undefined) aliasPatch[canonical] = alias
	}
	return { addAccounts, aliasPatch }
}

/** The `data` answer from the stored grant, so a field left off, or a widening declined, is not
 *  reported as granted. */
export function dataAnswer(grantedCaps: unknown[]): Record<string, unknown> {
	const stored = grantedCaps.find((c) => (c as Record<string, unknown>).type === "data") as DataCapability | undefined
	return {
		type: "data",
		addressBook: stored?.addressBook === true,
		...(stored?.privateEvents !== undefined ? { privateEvents: stored.privateEvents } : {}),
	}
}

/** Held call-scope records, the one admitting the request first. */
function transactionAnswer(records: Record<string, unknown>[], requested: Record<string, unknown>): Record<string, unknown>[] {
	const first = records.find((record) => admits(record, requested))
	return first ? [first, ...records.filter((record) => record !== first)] : records
}

/** The record admitting each branch the request asks, joined into the first entry, the others
 *  after; with none admitting, the held records as they are. */
function simulationAnswer(records: Record<string, unknown>[], requested: Record<string, unknown>): Record<string, unknown>[] {
	if (records.length <= 1) return records
	const first: Record<string, unknown> = { type: "simulation" }
	const used = new Set<Record<string, unknown>>()
	for (const branch of ["transactions", "utilities"] as const) {
		const asked = (requested as SimulationCapability)[branch]
		if (asked === undefined) continue
		const record = records.find(
			(candidate) =>
				(candidate as SimulationCapability)[branch] !== undefined && admits(candidate, { type: "simulation", [branch]: asked }),
		)
		if (record === undefined) continue
		first[branch] = (record as SimulationCapability)[branch]
		used.add(record)
	}
	return used.size > 0 ? [first, ...records.filter((record) => !used.has(record))] : records
}

/** With one record per flag, one entry over the request's list, each flag it asks set to whether
 *  that flag's stored set covers it. */
function contractsAnswer(records: Record<string, unknown>[], requested: Record<string, unknown>): Record<string, unknown>[] {
	if (records.length <= 1) return records
	const held = records as unknown as Capability[]
	const entry: Record<string, unknown> = { type: "contracts", contracts: requested.contracts }
	for (const flag of ["canRegister", "canGetMetadata"] as const) {
		if (requested[flag] === true)
			entry[flag] = coversRequest(held, { type: "contracts", contracts: requested.contracts as string[], [flag]: true })
	}
	return [entry]
}

/** The stored grants of the request's type, as the app may hold several records of a call-scope
 *  type: one record answers as it is stored. Only a request that grants nothing reaches the
 *  answer with none stored, so it answers for itself. */
export function storedGrantAnswer(grantedCaps: unknown[], requested: Record<string, unknown>): Record<string, unknown>[] {
	const records = grantedCaps.filter((c): c is Record<string, unknown> => isRecord(c) && c.type === requested.type)
	if (records.length === 0) return [requested]
	if (requested.type === "transaction") return transactionAnswer(records, requested)
	if (requested.type === "simulation") return simulationAnswer(records, requested)
	if (requested.type === "contracts") return contractsAnswer(records, requested)
	return [records[0] as Record<string, unknown>]
}

/** Shape of the capability manifest sent by the dApp via requestCapabilities(). */
export type CapabilityManifest = {
	capabilities?: unknown[]
	[key: string]: unknown
}
