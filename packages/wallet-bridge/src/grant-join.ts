/**
 * The one rule by which an approved request adds to what an app holds: per type, when held rights
 * admit a request (`admits`, `coversRequest`), the join of approvals into one normal form
 * (`joinGrants`), the stored size the ceiling bounds, and the fingerprint the consent to sign
 * without asking is written against. Pure; the session writer, the dispatcher's coverage and
 * ceiling check, the consent decision and the window all read it, so none can drift from another.
 *
 * Every checker reads several records of a type, so the normal form keeps whatever records the
 * checkers need apart: one record per approved window for call scopes (a send must be admitted by
 * ONE record, so a mix of two windows' patterns is never admitted), one address set per contracts
 * flag, and one record for every other known type, whose checkers read one item at a time.
 */
import type {
	AccountsCapability,
	Capability,
	ContractClassesCapability,
	ContractsCapability,
	DataCapability,
	GrantedCapabilityRecord,
	Scope,
	ScopePattern,
	SimulationCapability,
	TransactionCapability,
} from "./capabilities"
import { fieldAddressKey } from "./field-address"
import { isRecord } from "@nulo/wallet-core/utils"

/** The most UTF-8 bytes of grants and rejection marks one app session keeps: every dApp call opens
 *  every stored session row, and its read cost grows with its bytes. */
export const GRANTS_CEILING_BYTES = 64 * 1024

/** Known types in the order a joined row stores them. */
const TYPE_ORDER = ["accounts", "contracts", "contractClasses", "data", "simulation", "transaction"] as const
type KnownType = (typeof TYPE_ORDER)[number]

const isKnownType = (type: unknown): type is KnownType => typeof type === "string" && (TYPE_ORDER as readonly string[]).includes(type)

const typeOf = (cap: unknown): string | undefined => (isRecord(cap) && typeof cap.type === "string" ? cap.type : undefined)

const json = (value: unknown): string => JSON.stringify(value)

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

// ── Address lists ─────────────────────────────────────────────────────

type List = "*" | readonly string[]

const keyOf = (address: string): string => fieldAddressKey(address) ?? address

function normalList(list: List): "*" | string[] {
	if (list === "*") return "*"
	return [...new Set(list.map(keyOf))].sort(byCodeUnit)
}

function unionLists(lists: readonly List[]): "*" | string[] {
	if (lists.some((list) => list === "*")) return "*"
	return normalList(lists.flat() as string[])
}

/** Whether `held` names every address `requested` names; only `"*"` holds `"*"`. */
function listHolds(held: List | undefined, requested: List): boolean {
	if (held === undefined) return false
	if (held === "*") return true
	if (requested === "*") return false
	const keys = new Set(held.map(keyOf))
	return requested.every((address) => keys.has(keyOf(address)))
}

/** A list that asks for nothing: absent or empty. */
const asksNothing = (list: List | undefined): boolean => list === undefined || (list !== "*" && list.length === 0)

// ── Call scopes ───────────────────────────────────────────────────────

/** Patterns keyed `contract \0 function`, each key with the union of its patterns' listed scopes. */
type ScopeIndex = Map<string, { all: boolean; keys: Set<string> }>

const patternKey = (contract: string, fn: string): string => `${contract}\u0000${fn}`

/** Keyed by the scope array: a projected or joined scope is never mutated once built. */
const indexCache = new WeakMap<object, ScopeIndex>()

/** A `"*"` scope matches every call and lists nothing, as `{*, *}` with no scopes does. */
function indexOf(scope: Scope): ScopeIndex {
	const cacheKey = scope === "*" ? undefined : scope
	const cached = cacheKey ? indexCache.get(cacheKey) : undefined
	if (cached) return cached
	const index: ScopeIndex = new Map()
	const patterns: readonly ScopePattern[] = scope === "*" ? [{ contract: "*", function: "*" }] : scope
	for (const pattern of patterns) indexPattern(index, pattern)
	if (cacheKey) indexCache.set(cacheKey, index)
	return index
}

function indexPattern(index: ScopeIndex, pattern: ScopePattern): void {
	const contract = pattern.contract === "*" ? "*" : keyOf(pattern.contract)
	const key = patternKey(contract, pattern.function)
	const entry = index.get(key) ?? { all: false, keys: new Set<string>() }
	const listed = pattern.additionalScopes
	if (listed === "*") entry.all = true
	else for (const address of listed ?? []) entry.keys.add(keyOf(address))
	index.set(key, entry)
}

/** The pattern keys a call region is always matched by: for a wildcard part, a call naming a
 *  contract or function no pattern names is matched only by the wildcard keys. */
function regionKeys(contract: string, fn: string): string[] {
	const contracts = contract === "*" ? ["*"] : [contract, "*"]
	const fns = fn === "*" ? ["*"] : [fn, "*"]
	return contracts.flatMap((c) => fns.map((f) => patternKey(c, f)))
}

/**
 * Whether every send, simulation or utility call `requested` admits, `held` admits: every call
 * `requested` matches, `held` matches, and every scope a `requested` pattern lists for a call,
 * `held` lists for that call. Exact: over the calls of a pattern's region, `held` matches least
 * and lists least at a call naming a contract or function no pattern names, so that call decides.
 */
export function scopeAdmits(held: Scope, requested: Scope): boolean {
	const index = indexOf(held)
	const patterns: readonly ScopePattern[] = requested === "*" ? [{ contract: "*", function: "*" }] : requested
	return patterns.every((pattern) => {
		const contract = pattern.contract === "*" ? "*" : keyOf(pattern.contract)
		const keys = regionKeys(contract, pattern.function).filter((key) => index.has(key))
		if (keys.length === 0) return false
		const listed = pattern.additionalScopes
		if (asksNothing(listed)) return true
		const all = keys.some((key) => index.get(key)?.all === true)
		if (all) return true
		if (listed === "*") return false
		const union = new Set(keys.flatMap((key) => [...(index.get(key)?.keys ?? [])]))
		return (listed as string[]).every((address) => union.has(keyOf(address)))
	})
}

function normalPattern(pattern: ScopePattern): ScopePattern {
	return {
		contract: pattern.contract === "*" ? "*" : keyOf(pattern.contract),
		function: pattern.function,
		...(pattern.additionalScopes !== undefined ? { additionalScopes: normalList(pattern.additionalScopes) } : {}),
	}
}

/** Spelling, order and duplicates only: an empty scope stays, as it narrows `createAuthWit`. */
function normalScope(scope: Scope): Scope {
	if (scope === "*") return "*"
	const unique = new Map(
		scope.map((pattern) => {
			const normal = normalPattern(pattern)
			return [json(normal), normal] as const
		}),
	)
	return [...unique.entries()].sort(([a], [b]) => byCodeUnit(a, b)).map(([, pattern]) => pattern)
}

// ── Per type: admission ───────────────────────────────────────────────

function accountsAdmits(held: AccountsCapability, requested: AccountsCapability): boolean {
	return (requested.canGet !== true || held.canGet === true) && signersAdmit(held, requested)
}

/** `createAuthWit` and the signer list beside it, contained; an empty list allows no signer. */
function signersAdmit(held: AccountsCapability, requested: AccountsCapability): boolean {
	if (requested.canCreateAuthWit !== true || (Array.isArray(requested.accounts) && requested.accounts.length === 0)) return true
	if (held.canCreateAuthWit !== true) return false
	if (!Array.isArray(held.accounts)) return true
	if (!Array.isArray(requested.accounts)) return false
	const signers = new Set(held.accounts.map((entry) => String(entry.item)))
	return requested.accounts.every((entry) => signers.has(String(entry.item)))
}

/** A flag over an empty list asks for no address. */
function contractsAdmits(held: ContractsCapability, requested: ContractsCapability): boolean {
	return (["canRegister", "canGetMetadata"] as const).every(
		(flag) =>
			requested[flag] !== true ||
			asksNothing(requested.contracts) ||
			(held[flag] === true && listHolds(held.contracts, requested.contracts)),
	)
}

function classesAdmits(held: ContractClassesCapability, requested: ContractClassesCapability): boolean {
	return (
		requested.canGetMetadata !== true ||
		asksNothing(requested.classes) ||
		(held.canGetMetadata === true && listHolds(held.classes, requested.classes))
	)
}

function dataAdmits(held: DataCapability, requested: DataCapability): boolean {
	if (requested.addressBook === true && held.addressBook !== true) return false
	const events = requested.privateEvents?.contracts
	return asksNothing(events) || listHolds(held.privateEvents?.contracts, events as List)
}

function simulationAdmits(held: SimulationCapability, requested: SimulationCapability): boolean {
	return (["transactions", "utilities"] as const).every((branch) => {
		const asked = requested[branch]
		if (asked === undefined) return true
		const holder = held[branch]
		// A transactions branch, an empty one included, narrows `createAuthWit` to the call scopes held:
		// a record without one cannot stand in for it.
		if (branch === "transactions" && holder === undefined) return false
		if (Array.isArray(asked.scope) && asked.scope.length === 0) return true
		return holder !== undefined && scopeAdmits(holder.scope, asked.scope)
	})
}

/**
 * Whether the rights `held` gives admit every right `requested` asks, as the type's checkers read
 * them; records of different types never admit each other. Unknown types are never admitted.
 */
export function admits(held: unknown, requested: unknown): boolean {
	const type = typeOf(requested)
	if (!isKnownType(type) || typeOf(held) !== type) return false
	const h = held as Capability
	const r = requested as Capability
	switch (type) {
		case "accounts":
			return accountsAdmits(h as AccountsCapability, r as AccountsCapability)
		case "contracts":
			return contractsAdmits(h as ContractsCapability, r as ContractsCapability)
		case "contractClasses":
			return classesAdmits(h as ContractClassesCapability, r as ContractClassesCapability)
		case "data":
			return dataAdmits(h as DataCapability, r as DataCapability)
		case "simulation":
			return simulationAdmits(h as SimulationCapability, r as SimulationCapability)
		case "transaction":
			return scopeAdmits((h as TransactionCapability).scope, (r as TransactionCapability).scope)
	}
}

// ── Per type: the normal form ─────────────────────────────────────────

type Stamped = { capability: Capability; grantedAt: number }

function joinAccounts(records: readonly AccountsCapability[]): AccountsCapability {
	const out: Record<string, unknown> = { type: "accounts" }
	for (const flag of ["canGet", "canCreateAuthWit"] as const) {
		if (records.some((record) => record[flag] !== undefined)) out[flag] = records.some((record) => record[flag] === true)
	}
	// Only `createAuthWit` reads the list, and only beside the flag: a list beside no flag is inert,
	// and an empty list, which allows no signer, is kept apart from an absent one, which allows any.
	const signers = records.filter((record) => record.canCreateAuthWit === true)
	if (signers.length > 0 && signers.every((record) => Array.isArray(record.accounts))) {
		const items = [...new Set(signers.flatMap((record) => record.accounts.map((entry) => String(entry.item))))].sort(byCodeUnit)
		out.accounts = items.map((item) => ({ item }))
	}
	return out as AccountsCapability
}

function joinContracts(records: readonly ContractsCapability[]): ContractsCapability[] {
	const setOf = (flag: "canRegister" | "canGetMetadata") => {
		const lists = records.filter((record) => record[flag] === true).map((record) => record.contracts)
		return lists.length > 0 ? unionLists(lists) : undefined
	}
	const register = setOf("canRegister")
	const metadata = setOf("canGetMetadata")
	if (register !== undefined && metadata !== undefined && json(register) === json(metadata)) {
		return [{ type: "contracts", contracts: register, canRegister: true, canGetMetadata: true }]
	}
	return [
		...(register !== undefined ? [{ type: "contracts" as const, contracts: register, canRegister: true }] : []),
		...(metadata !== undefined ? [{ type: "contracts" as const, contracts: metadata, canGetMetadata: true }] : []),
	]
}

/** The SDK's answer requires the flag, so a type with no class to read keeps one inert record. */
function joinClasses(records: readonly ContractClassesCapability[]): ContractClassesCapability {
	const holders = records.filter((record) => record.canGetMetadata === true)
	if (holders.length === 0) return { type: "contractClasses", classes: [], canGetMetadata: false }
	return { type: "contractClasses", classes: unionLists(holders.map((record) => record.classes)), canGetMetadata: true }
}

function joinData(records: readonly DataCapability[]): DataCapability {
	const out: Record<string, unknown> = { type: "data" }
	if (records.some((record) => record.addressBook !== undefined)) out.addressBook = records.some((record) => record.addressBook === true)
	const lists = records.flatMap((record) => {
		const list = record.privateEvents?.contracts
		return asksNothing(list) ? [] : [list as List]
	})
	if (lists.length > 0) out.privateEvents = { contracts: unionLists(lists) }
	return out as DataCapability
}

/** One call-scope record per simulation branch, since no checker reads the two together; a record
 *  naming neither branch stays bare. */
function callAtoms(capability: Capability): Capability[] {
	if (capability.type === "transaction") return [{ type: "transaction", scope: normalScope(capability.scope) }]
	if (capability.type !== "simulation") return []
	const branches = (["transactions", "utilities"] as const).flatMap((branch) => {
		const holder = capability[branch]
		return holder === undefined ? [] : [{ type: "simulation" as const, [branch]: { scope: normalScope(holder.scope) } }]
	})
	return branches.length > 0 ? branches : [{ type: "simulation" }]
}

/** The call scope of a call-scope atom, `undefined` for a bare simulation record. */
function atomScope(capability: Capability): Scope | undefined {
	if (capability.type === "transaction") return capability.scope
	if (capability.type !== "simulation") return undefined
	return capability.transactions?.scope ?? capability.utilities?.scope
}

/** The pattern keys a record must hold to admit `capability`'s first pattern, or `undefined` when
 *  any record might admit it (a bare record, an empty scope). */
function admitterKeys(capability: Capability): string[] | undefined {
	const scope = atomScope(capability)
	const first = scope === "*" ? { contract: "*", function: "*" } : scope?.[0]
	if (first === undefined) return undefined
	return regionKeys(first.contract === "*" ? "*" : keyOf(first.contract), first.function)
}

/**
 * The records no other record admits, one per set of records that admit each other (the one whose
 * JSON sorts first), sorted by JSON: a function of the set, so the order approvals land in never
 * changes what is stored. Only records holding a key a record's first pattern needs are compared
 * with it, so one record per window stays near linear at the ceiling.
 */
function maximalRecords(records: readonly Stamped[]): Stamped[] {
	const unique = new Map<string, Stamped>()
	for (const record of records) {
		const text = json(record.capability)
		const seen = unique.get(text)
		if (!seen || record.grantedAt < seen.grantedAt) unique.set(text, record)
	}
	const entries = [...unique.entries()]
	const byKey = new Map<string, Array<[string, Stamped]>>()
	for (const entry of entries) {
		const scope = atomScope(entry[1].capability)
		for (const key of scope === undefined ? [] : indexOf(scope).keys()) byKey.set(key, [...(byKey.get(key) ?? []), entry])
	}
	const candidatesFor = (capability: Capability) => {
		const keys = admitterKeys(capability)
		return keys === undefined ? entries : [...new Set(keys.flatMap((key) => byKey.get(key) ?? []))]
	}
	return entries
		.filter(
			([text, record]) =>
				!candidatesFor(record.capability).some(
					([other, candidate]) =>
						other !== text &&
						admits(candidate.capability, record.capability) &&
						(!admits(record.capability, candidate.capability) || byCodeUnit(other, text) < 0),
				),
		)
		.sort(([a], [b]) => byCodeUnit(a, b))
		.map(([, record]) => record)
}

/** A merged record keeps the held stamp while it equals what was held, so a join that adds
 *  nothing writes nothing new. */
function stampMerged(
	capabilities: readonly Capability[],
	held: readonly Stamped[],
	heldForm: readonly Capability[],
	now: number,
): Stamped[] {
	const heldTexts = new Set(heldForm.map(json))
	const heldAt = held.length > 0 ? Math.max(...held.map((record) => record.grantedAt)) : now
	return capabilities.map((capability) => ({ capability, grantedAt: heldTexts.has(json(capability)) ? heldAt : now }))
}

function joinType(type: KnownType, held: readonly Stamped[], added: readonly Stamped[], now: number): Stamped[] {
	const all = [...held, ...added]
	const caps = <T extends Capability>(list: readonly Stamped[]) => list.map((record) => record.capability as T)
	switch (type) {
		case "accounts":
			return stampMerged([joinAccounts(caps(all))], held, held.length ? [joinAccounts(caps(held))] : [], now)
		case "contracts":
			return stampMerged(joinContracts(caps(all)), held, joinContracts(caps(held)), now)
		case "contractClasses":
			return stampMerged([joinClasses(caps(all))], held, held.length ? [joinClasses(caps(held))] : [], now)
		case "data":
			return stampMerged([joinData(caps(all))], held, held.length ? [joinData(caps(held))] : [], now)
		case "simulation":
		case "transaction":
			return maximalRecords(
				all.flatMap((record) => callAtoms(record.capability).map((capability) => ({ capability, grantedAt: record.grantedAt }))),
			)
	}
}

/**
 * `held` with `additions` joined in, in normal form: per known type, what the held records admit,
 * the joined records admit (nothing is taken away), and every right the joined records admit was
 * admitted by a held record or an addition (nothing unshown is added). For known types the join is
 * commutative, associative and idempotent up to `grantedAt`. An unknown type is stored as asked,
 * replacing a held record of the same type string.
 */
export function joinGrants(
	held: readonly GrantedCapabilityRecord[],
	additions: readonly unknown[],
	now: number,
): GrantedCapabilityRecord[] {
	const heldByType = new Map<string, Stamped[]>()
	const addedByType = new Map<string, Stamped[]>()
	const unknownHeld: GrantedCapabilityRecord[] = []
	const unknownAdded: GrantedCapabilityRecord[] = []
	for (const record of held) {
		const type = typeOf(record.capability)
		if (isKnownType(type)) heldByType.set(type, [...(heldByType.get(type) ?? []), record])
		else unknownHeld.push(record)
	}
	for (const capability of additions) {
		const type = typeOf(capability)
		const record = { capability: capability as Capability, grantedAt: now }
		if (isKnownType(type)) addedByType.set(type, [...(addedByType.get(type) ?? []), record])
		else unknownAdded.push(record)
	}
	const replaced = new Set(unknownAdded.map((record) => typeOf(record.capability)))
	const known = TYPE_ORDER.flatMap((type) => {
		const h = heldByType.get(type) ?? []
		const a = addedByType.get(type) ?? []
		if (h.length === 0 && a.length === 0) return []
		const joined = joinType(type, h, a, now)
		return [...joined].sort((x, y) => byCodeUnit(json(x.capability), json(y.capability)))
	})
	return [...known, ...unknownHeld.filter((record) => !replaced.has(typeOf(record.capability))), ...unknownAdded]
}

/** Whether `after` holds any right `before` does not, compared in normal form, stamps aside. */
export function grantsChanged(before: readonly GrantedCapabilityRecord[], after: readonly GrantedCapabilityRecord[]): boolean {
	const texts = (records: readonly GrantedCapabilityRecord[]) => joinGrants(records, [], 0).map((record) => json(record.capability))
	return json(texts(before)) !== json(texts(after))
}

// ── Coverage ──────────────────────────────────────────────────────────

/** The units the checkers admit one at a time: a contracts record per flag, a simulation record
 *  per branch; every other record is one unit. */
function unitsOf(capability: Capability): Capability[] {
	if (capability.type === "contracts") {
		return (["canRegister", "canGetMetadata"] as const)
			.filter((flag) => capability[flag] === true)
			.map((flag) => ({ type: "contracts", contracts: capability.contracts, [flag]: true }))
	}
	if (capability.type === "simulation") return callAtoms(capability)
	return [capability]
}

/**
 * Whether the held grants already give every right a known-type request asks, so no window opens:
 * each of its units (a contracts flag, a simulation branch, the record) is admitted by ONE held
 * record in normal form. Several held records that admit a request only together do not cover it.
 */
export function coversRequest(held: readonly Capability[], requested: Capability): boolean {
	const normal = joinGrants(
		held.filter((capability) => typeOf(capability) === requested.type).map((capability) => ({ capability, grantedAt: 0 })),
		[],
		0,
	).map((record) => record.capability)
	if (normal.length === 0) return false
	return unitsOf(requested).every((unit) => normal.some((record) => admits(record, unit)))
}

// ── Size ──────────────────────────────────────────────────────────────

const encoder = new TextEncoder()

/** The UTF-8 bytes of the grants and rejection marks as the row stores them, stamps included. */
export function grantsBytes(grants: readonly unknown[] | undefined, rejections: readonly unknown[] | undefined): number {
	return encoder.encode(json(grants ?? [])).length + encoder.encode(json(rejections ?? [])).length
}

// ── The consent to sign without asking ────────────────────────────────

function isCallRecord(capability: Capability): boolean {
	return capability.type === "transaction" || (capability.type === "simulation" && capability.transactions !== undefined)
}

/**
 * What a consent decision was made against: the call-scope records, the accounts record, the
 * session's accounts and the consent, read in normal form so a write that only normalises a row
 * moves nothing. A consent switched On is stored only while the latest row's fingerprint equals
 * the one the window or Settings showed.
 */
export function consentFingerprint(input: {
	grants: readonly GrantedCapabilityRecord[]
	accounts: readonly string[]
	consent: unknown
}): string {
	const normal = joinGrants(input.grants, [], 0).map((record) => record.capability)
	const consent = isRecord(input.consent) && typeof input.consent.broad === "boolean" ? { broad: input.consent.broad } : null
	return json({
		calls: normal.filter(isCallRecord),
		accounts: normal.find((capability) => capability.type === "accounts") ?? null,
		sessionAccounts: [...new Set(input.accounts)].sort(byCodeUnit),
		consent,
	})
}

/** Whether `after` adds a call-scope record, `canCreateAuthWit` or a signer to what `before` holds:
 *  the rights the consent to sign without asking would newly reach. */
export function addsCallsOrSigners(before: readonly Capability[], after: readonly Capability[]): boolean {
	const normal = (caps: readonly Capability[]) =>
		joinGrants(
			caps.map((capability) => ({ capability, grantedAt: 0 })),
			[],
			0,
		).map((record) => record.capability)
	const held = normal(before)
	const next = normal(after)
	const heldCalls = new Set(held.filter(isCallRecord).map(json))
	if (next.filter(isCallRecord).some((capability) => !heldCalls.has(json(capability)))) return true
	const accountsOf = (caps: readonly Capability[]) =>
		caps.find((capability): capability is AccountsCapability => capability.type === "accounts")
	const nextAccounts = accountsOf(next)
	if (nextAccounts?.canCreateAuthWit !== true) return false
	const heldAccounts = accountsOf(held)
	return heldAccounts === undefined || !signersAdmit(heldAccounts, nextAccounts)
}

// ── Display ───────────────────────────────────────────────────────────

const asPatterns = (scope: Scope): ScopePattern[] => (scope === "*" ? [{ contract: "*", function: "*" }] : [...scope])

/**
 * The held records as the window and Settings show them, one per type: call-scope records
 * concatenate their patterns (`"*"` as `{*, *}`, so a pattern's listed scopes still show), and the
 * two contracts records keep their two rows.
 */
export function foldForDisplay(caps: readonly Capability[]): Capability[] {
	const out: Capability[] = []
	const transaction: { type: "transaction"; scope: ScopePattern[] } = { type: "transaction", scope: [] }
	const simulation: SimulationFold = { type: "simulation" }
	for (const capability of caps) {
		if (capability.type === "transaction") {
			if (!out.includes(transaction)) out.push(transaction)
			transaction.scope = [...transaction.scope, ...asPatterns(capability.scope)]
		} else if (capability.type === "simulation") {
			if (!out.includes(simulation)) out.push(simulation)
			foldSimulation(simulation, capability)
		} else out.push(capability)
	}
	return out
}

type SimulationFold = { type: "simulation"; transactions?: { scope: ScopePattern[] }; utilities?: { scope: ScopePattern[] } }

function foldSimulation(into: SimulationFold, capability: Extract<Capability, { type: "simulation" }>): void {
	for (const branch of ["transactions", "utilities"] as const) {
		const holder = capability[branch]
		if (holder) into[branch] = { scope: [...(into[branch]?.scope ?? []), ...asPatterns(holder.scope)] }
	}
}
