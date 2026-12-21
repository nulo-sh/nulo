/**
 * The permission window's rows and the grant it sends back. Pure, so the defaults, the data rows,
 * the fold and what a decision grants are unit-testable without the popup runtime.
 *
 * A new row with a `switchLabel` has a switch; every other new row is granted as requested. The
 * authorizations row is derived from the accounts capability's `canCreateAuthWit`, never looked up
 * by a dApp-sent type, so a dApp cannot paint a recognized row.
 */
import {
	type AccountsCapability,
	addsCallsOrSigners,
	authorizationsEffective,
	type Capability,
	type CapabilityParams,
	type CapabilitySelection,
	coversAnyContract,
	type DataCapability,
	dataFieldsCovered,
	foldForDisplay,
	joinGrants,
} from "@nulo/wallet-bridge"
import { isKnownCapability } from "@/wallet/services/dapp-session/capability-meta"
import {
	accountAddressRow,
	addressBookRow,
	authorizationsDefault,
	authorizationsRow,
	contractClassesRow,
	contractsRow,
	holdsCallScope,
	holdsCanCreateAuthWit,
	isBroadRequest,
	type KnownName,
	type PermissionRowEntry,
	privateEventsDefault,
	privateEventsRow,
	ROW_ORDER,
	type RowKey,
	type SubSegment,
	simulationRow,
	transactionRow,
	unknownRow,
} from "./permission-rows"

export type WindowRow = {
	entry: PermissionRowEntry
	/** `data-cap-id`; absent on the unknown row, which stands for several types. */
	capId?: string
	/** A new row sits in its group; a held one folds into "Already allowed", read-only. */
	isNew: boolean
	/** The switch's state; a row without a switch is granted as requested. */
	selected: boolean
	reRequested: boolean
}

export type CapabilityWindowParams = {
	delta: Capability[]
	existingGrants: Capability[]
	heldGrants: Capability[]
	reRequested: ReadonlySet<string>
	accountsMembershipOnly: boolean
	/** The picker offers an account the session does not hold, so Allow may share one. */
	offersAccount: boolean
	consent: unknown
	/** The dApp chain's name, which the contract-classes row names. */
	networkName: string
	/** The contracts the wallet names; a row never takes a name from the request. */
	knownContracts: readonly KnownName[]
}

/** The window's inputs, from the dispatch snapshot only: the session the payload re-reads may
 *  already hold a later Settings write. */
export function windowParamsOf(params: CapabilityParams, networkName: string): CapabilityWindowParams {
	const existingGrants = params.existingGrants as Capability[]
	const granted = new Set((params.grantedAccounts ?? []).map((address) => address.toLowerCase()))
	return {
		delta: params.delta as Capability[],
		existingGrants,
		heldGrants: (params.heldGrants ?? existingGrants) as Capability[],
		reRequested: new Set(params.reRequested ?? []),
		accountsMembershipOnly: params.accountsMembershipOnly === true,
		offersAccount: (params.availableAccounts ?? []).some((account) => !granted.has(account.address.toLowerCase())),
		consent: params.authorizationsWithoutAsking,
		networkName,
		knownContracts: params.knownContracts ?? [],
	}
}

export function currentLine(row: WindowRow): SubSegment[] {
	const { entry } = row
	return (entry.switchLabel !== undefined && !row.selected ? (entry.subOff ?? entry.subOn) : entry.subOn) ?? []
}

/** What the app holds after Allow with every row On: the held grants with the request joined in,
 *  as the session writer joins them. */
export function grantsAfterAllow(held: readonly Capability[], delta: readonly Capability[]): Capability[] {
	return joinGrants(
		held.map((capability) => ({ capability, grantedAt: 0 })),
		delta,
		0,
	).map((record) => record.capability)
}

/** The new rows, then the held ones, each in the row list's order. */
export function buildCapabilityItems(params: CapabilityWindowParams): WindowRow[] {
	const resulting = grantsAfterAllow(params.heldGrants, params.delta)
	const fresh = newRows(params, resulting)
	// A consent row back among the new rows On, as left, is the held row asking again, so the fold
	// does not list it twice; one a widening switched Off keeps the held row, which says what it was.
	const returnedOn = fresh.some((row) => row.entry.key === "authorizations" && row.selected)
	const held = heldRows(params).filter((row) => !(returnedOn && row.entry.key === "authorizations"))
	return [...byRowOrder(fresh), ...byRowOrder(held)]
}

function byRowOrder(rows: WindowRow[]): WindowRow[] {
	return [...rows].sort((a, b) => ROW_ORDER.indexOf(a.entry.key) - ROW_ORDER.indexOf(b.entry.key))
}

function newRows(params: CapabilityWindowParams, resulting: Capability[]): WindowRow[] {
	const broad = isBroadRequest(resulting)
	const rows: WindowRow[] = []
	const unknowns: Capability[] = []
	for (const cap of params.delta) {
		if (!isKnownCapability(cap.type)) {
			unknowns.push(cap)
			continue
		}
		const fresh = { isNew: true, selected: true, reRequested: params.reRequested.has(cap.type) }
		if (cap.type === "accounts") rows.push(...newAccountsRows(cap, params, resulting))
		else if (cap.type === "data") rows.push(...newDataRows(cap, params, broad, resulting))
		else rows.push(...plainRows(cap, params).map((entry) => ({ entry, capId: cap.type, ...fresh })))
	}
	if (unknowns.length > 0) {
		const reRequested = unknowns.some((cap) => params.reRequested.has(String(cap.type)))
		rows.push({ entry: unknownRow(unknowns.length, { broadRequest: broad }), isNew: true, selected: false, reRequested })
	}
	const consent = consentRow(params, resulting, rows)
	return consent ? [...rows, consent] : rows
}

/** The row a capability of a switchless type shows, whether new or held. */
function plainRows(cap: Capability, params: CapabilityWindowParams): PermissionRowEntry[] {
	switch (cap.type) {
		case "contracts": {
			const entry = contractsRow(cap, params.knownContracts)
			return entry ? [entry] : []
		}
		case "contractClasses":
			return [contractClassesRow(params.networkName, cap.classes)]
		case "simulation":
			return [simulationRow(cap)]
		case "transaction":
			return [transactionRow(cap, params.knownContracts)]
		default:
			return []
	}
}

/** On a membership-only widening the flag is already granted: its row is the held one, and the
 *  decision never touches the consent. */
function newAccountsRows(cap: AccountsCapability, params: CapabilityWindowParams, resulting: Capability[]): WindowRow[] {
	const reRequested = params.reRequested.has("accounts")
	const rows: WindowRow[] = []
	if (cap.canGet === true) rows.push({ entry: accountAddressRow(), capId: "accounts", isNew: true, selected: true, reRequested })
	if (cap.canCreateAuthWit !== true || params.accountsMembershipOnly) return rows
	const entry = authorizationsRow({ broad: coversAnyContract(resulting), noScope: !holdsCallScope(resulting) })
	const firstGrant = !holdsCanCreateAuthWit(params.heldGrants)
	const selected = entry.switchLabel !== undefined && authorizationsDefault({ firstGrant, consent: params.consent, resulting })
	return [...rows, { entry, capId: "accounts", isNew: true, selected, reRequested }]
}

/**
 * A consent that signs silently today would reach the calls, signers or accounts the request adds,
 * so its row comes back among the new ones whenever no new row already shows it: On as the person
 * left it, or Off when the request widens a narrow consent to any contract. Allow stores what the
 * switch shows; a window that never showed it returns the app to asking.
 */
function consentRow(params: CapabilityWindowParams, resulting: Capability[], rows: readonly WindowRow[]): WindowRow | undefined {
	if (rows.some((row) => row.entry.key === "authorizations")) return undefined
	if (!holdsCanCreateAuthWit(params.heldGrants) || !authorizationsEffective(params.consent, params.heldGrants)) return undefined
	const sharesAccount = params.offersAccount && params.delta.some((cap) => cap.type === "accounts")
	if (!sharesAccount && !addsCallsOrSigners(params.heldGrants, resulting)) return undefined
	const entry = authorizationsRow({ broad: coversAnyContract(resulting), noScope: !holdsCallScope(resulting) })
	if (entry.switchLabel === undefined) return undefined
	const selected = authorizationsDefault({ firstGrant: false, consent: params.consent, resulting })
	return { entry, capId: "accounts", isNew: true, selected, reRequested: false }
}

function heldData(params: CapabilityWindowParams): DataCapability | undefined {
	return params.heldGrants.find((cap): cap is DataCapability => cap.type === "data")
}

/** A data row is new only when the held record does not already give its field. */
function newDataFields(cap: DataCapability, held: DataCapability | undefined): { addressBook: boolean; privateEvents: boolean } {
	const covered = dataFieldsCovered(held ? [held] : [], cap)
	return {
		addressBook: cap.addressBook === true && !covered.addressBook,
		privateEvents: cap.privateEvents !== undefined && !covered.privateEvents,
	}
}

function newDataRows(cap: DataCapability, params: CapabilityWindowParams, broad: boolean, resulting: Capability[]): WindowRow[] {
	const fresh = newDataFields(cap, heldData(params))
	const base = { capId: "data", isNew: true, reRequested: params.reRequested.has("data") }
	const rows: WindowRow[] = []
	if (fresh.addressBook) rows.push({ ...base, entry: addressBookRow({ broadRequest: broad }), selected: true })
	if (fresh.privateEvents && cap.privateEvents) {
		const { contracts } = cap.privateEvents
		rows.push({
			...base,
			entry: privateEventsRow(contracts, params.knownContracts),
			selected: privateEventsDefault(contracts, resulting),
		})
	}
	return rows
}

/**
 * Every grant the app holds, from the snapshot's stored grants, so a grant whose widening was
 * declined still shows. Read-only: each switch row reads the line of its stored state.
 */
function heldRows(params: CapabilityWindowParams): WindowRow[] {
	const broad = isBroadRequest(params.heldGrants)
	const entries = foldForDisplay(params.heldGrants).flatMap((cap) =>
		heldEntries(cap, params, broad).map((entry) => ({ entry, capId: cap.type })),
	)
	const rows: WindowRow[] = entries.map(({ entry, capId }) => ({
		entry: readOnly(entry),
		capId,
		isNew: false,
		selected: true,
		reRequested: false,
	}))
	const unknowns = params.heldGrants.filter((cap) => !isKnownCapability(cap.type))
	if (unknowns.length === 0) return rows
	const entry = readOnly(unknownRow(unknowns.length, { broadRequest: broad }))
	return [...rows, { entry, isNew: false, selected: true, reRequested: false }]
}

function heldEntries(cap: Capability, params: CapabilityWindowParams, broad: boolean): PermissionRowEntry[] {
	if (cap.type === "accounts") {
		return [
			...(cap.canGet === true ? [accountAddressRow()] : []),
			...(cap.canCreateAuthWit === true ? [heldAuthorizationsEntry(params)] : []),
		]
	}
	if (cap.type === "data") {
		return [
			...(cap.addressBook === true ? [addressBookRow({ broadRequest: broad })] : []),
			...(cap.privateEvents ? [privateEventsRow(cap.privateEvents.contracts, params.knownContracts)] : []),
		]
	}
	return plainRows(cap, params)
}

function heldAuthorizationsEntry(params: CapabilityWindowParams): PermissionRowEntry {
	const held = params.heldGrants
	const entry = authorizationsRow({ broad: coversAnyContract(held), noScope: !holdsCallScope(held) })
	const on = entry.switchLabel === undefined || authorizationsEffective(params.consent, held)
	return { ...entry, subOn: on ? entry.subOn : entry.subOff }
}

/** Read-only: no switch, and the one line the entry chose for the stored state. */
function readOnly(entry: PermissionRowEntry): PermissionRowEntry {
	const { switchLabel: _switch, subOff: _off, ...rest } = entry
	return rest
}

export type GrantInput = {
	rows: readonly WindowRow[]
	delta: readonly Capability[]
	/** The picker ran and at least one account is selected. */
	accountsSelected: boolean
}

export type GrantDecision = {
	/** The delta types left On, and the data fields switched On: a selection the dispatcher reads
	 *  against its own delta, never content. */
	granted: CapabilitySelection[]
	rejected: string[]
	/** Present only when the authorizations row showed its switch. */
	authorizationsWithoutAsking?: boolean
}

/**
 * What the window approves: a switchless row as requested, `canCreateAuthWit` as requested (Off
 * means ask, not remove), `data` field by field, unknown types all or none. Only the selection
 * leaves the window: the dispatcher builds what Allow adds from its own delta.
 */
export function buildGrant(input: GrantInput): GrantDecision {
	const unknownOn = input.rows.some((row) => row.entry.key === "unknown" && row.isNew && row.selected)
	const granted: CapabilitySelection[] = []
	for (const cap of input.delta) {
		const decided = decideDeltaCap(cap, input, unknownOn)
		if (decided) granted.push(decided)
	}
	const grantedTypes = new Set(granted.map((entry) => entry.type))
	const authorizations = input.rows.find((row) => row.isNew && row.entry.key === "authorizations" && row.entry.switchLabel !== undefined)
	return {
		granted,
		rejected: [...new Set(input.delta.map((cap) => String(cap.type)))].filter((type) => !grantedTypes.has(type)),
		...(authorizations ? { authorizationsWithoutAsking: authorizations.selected } : {}),
	}
}

function decideDeltaCap(cap: Capability, input: GrantInput, unknownOn: boolean): CapabilitySelection | undefined {
	const type = String(cap.type)
	if (!isKnownCapability(type)) return unknownOn ? { type } : undefined
	if (cap.type === "accounts") return input.accountsSelected ? { type } : undefined
	if (cap.type === "data") return dataSelection(input)
	return { type }
}

/** The new data rows switched On; with none On the type is rejected, which keeps the whole held
 *  record. A row the held record already gives is not new and adds nothing. */
function dataSelection(input: GrantInput): CapabilitySelection | undefined {
	const on = (key: RowKey) => input.rows.some((row) => row.entry.key === key && row.isNew && row.selected)
	const addressBook = on("address-book")
	const privateEvents = on("private-events")
	if (!addressBook && !privateEvents) return undefined
	return { type: "data", ...(addressBook ? { addressBook: true } : {}), ...(privateEvents ? { privateEvents: true } : {}) }
}
