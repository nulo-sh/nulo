/**
 * How the session writer applies one capability decision to the LATEST row, pure so the writer
 * and every test of the dispatcher apply the same rule: approvals join the held grants, the
 * ceiling refuses a decision that grows them past it, and the consent to sign without asking is
 * kept only where the person saw what it would cover.
 */
import { CapabilityNotGrantedError, PermissionsFullError, ValidationError } from "@nulo/extension-messaging/errors"
import { isRecord } from "@nulo/wallet-core/utils"
import type { GrantedCapabilityRecord, RejectedCapabilityRecord } from "./capabilities"
import { projectKnownCapability, projectStoredGrants } from "./capability-negotiation"
import { addsCallsOrSigners, consentFingerprint, GRANTS_CEILING_BYTES, grantsBytes, grantsChanged, joinGrants } from "./grant-join"
import { readConsent } from "./method-scope-checkers"
import type { CapabilityDecision } from "./services-contract"

/** The fields of a session row a decision reads. */
export type DecisionRow = {
	readonly accounts?: readonly string[]
	readonly accountAliases?: Record<string, string>
	readonly capabilityGrants?: readonly unknown[]
	readonly capabilityRejections?: readonly RejectedCapabilityRecord[]
	readonly authorizationsWithoutAsking?: unknown
}

/** The fields a decision writes. */
export type DecidedRow = {
	accounts: string[]
	accountAliases?: Record<string, string>
	capabilityGrants: GrantedCapabilityRecord[]
	capabilityRejections: RejectedCapabilityRecord[]
	authorizationsWithoutAsking?: { broad: boolean }
}

export function holdsCanCreateAuthWit(grants: readonly GrantedCapabilityRecord[]): boolean {
	return grants.some((g) => g.capability.type === "accounts" && g.capability.canCreateAuthWit === true)
}

/** Every addition is validated as a manifest capability is: any extension page may send one. */
function projectAdditions(additions: readonly unknown[] | undefined): unknown[] {
	return (additions ?? []).map((capability) => {
		if (!isRecord(capability) || typeof capability.type !== "string") throw new ValidationError("Malformed capability")
		return projectKnownCapability(capability)
	})
}

/**
 * The window's switch, if it showed one: Off deletes the consent, On stores it only while the row
 * still holds the call scopes, accounts and consent the window was built from. With no switch
 * shown, a decision that adds calls or signers returns the app to asking, since nobody saw the
 * consent reach them; any other keeps it.
 */
function consentAfter(
	row: DecisionRow,
	held: readonly GrantedCapabilityRecord[],
	joined: readonly GrantedCapabilityRecord[],
	sharesAccount: boolean,
	decision: CapabilityDecision,
): { broad: boolean } | undefined {
	const current = readConsent(row.authorizationsWithoutAsking)
	if (decision.authorizations === null) return undefined
	if (decision.authorizations !== undefined) {
		const asked = readConsent(decision.authorizations)
		if (asked === undefined) throw new ValidationError("Malformed authorizations consent")
		const latest = consentFingerprint({ grants: held, accounts: row.accounts ?? [], consent: row.authorizationsWithoutAsking })
		return decision.fingerprint === latest ? asked : undefined
	}
	const adds =
		sharesAccount ||
		addsCallsOrSigners(
			held.map((g) => g.capability),
			joined.map((g) => g.capability),
		)
	return adds ? undefined : current
}

/**
 * The row after `decision`, joined into what it holds now. Throws `CapabilityNotGrantedError` when
 * a grant the decision was given against is gone, `PermissionsFullError` when the grants it adds
 * would pass the ceiling, and `ValidationError` on a malformed held grant or addition, which refuse
 * the decision rather than narrow it. A rejection mark that would pass the ceiling is left out:
 * it only badges a later window.
 */
export function applyCapabilityDecisionTo(row: DecisionRow, decision: CapabilityDecision, now: number): DecidedRow {
	const held = projectStoredGrants(row.capabilityGrants as unknown[] | undefined)
	const additions = projectAdditions(decision.additions)
	const heldTypes = new Set<string>(held.map((g) => g.capability.type))
	const revoked = (decision.requiresGrant ?? []).find((type) => !heldTypes.has(type))
	if (revoked !== undefined) throw new CapabilityNotGrantedError(revoked)

	const joined = joinGrants(held, additions, now)
	const touched = new Set<string>([...decision.approvedTypes, ...decision.rejectedTypes])
	const rejections = (row.capabilityRejections ?? []).filter((r) => !touched.has(r.capabilityType))
	const changed = grantsChanged(held, joined)
	if (changed && grantsBytes(joined, rejections) > GRANTS_CEILING_BYTES) throw new PermissionsFullError()
	// A decision that changes no grant keeps the row's records as stored: normalising an older row can
	// grow it, and such a decision is never refused.
	const grants = changed ? joined : held
	for (const capabilityType of new Set(decision.rejectedTypes)) {
		const mark = { capabilityType, rejectedAt: now }
		if (grantsBytes(grants, [...rejections, mark]) <= GRANTS_CEILING_BYTES) rejections.push(mark)
	}

	const accounts = [...(row.accounts ?? [])]
	const added = decision.addAccounts.filter((account) => !accounts.includes(account))
	const aliasPatch =
		Object.keys(decision.aliasPatch).length > 0 ? { accountAliases: { ...row.accountAliases, ...decision.aliasPatch } } : {}
	const consent = consentAfter(row, held, joined, added.length > 0, decision)
	return {
		accounts: [...new Set([...accounts, ...added])],
		...(row.accountAliases !== undefined ? { accountAliases: row.accountAliases } : {}),
		...aliasPatch,
		capabilityGrants: grants,
		capabilityRejections: rejections,
		...(consent !== undefined && holdsCanCreateAuthWit(grants) ? { authorizationsWithoutAsking: consent } : {}),
	}
}
