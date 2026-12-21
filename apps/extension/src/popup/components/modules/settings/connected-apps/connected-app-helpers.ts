// @ts-expect-error — luxon ships no .d.ts; behavior is identical to the
// .vue call sites that already import it without types.
import { DateTime } from "luxon"
import type { RegistrationUse } from "@/wallet/services/dapp-session/spec"

export function formatSessionExpiry(expiryMs: number | undefined): string {
	if (!expiryMs) return ""
	return DateTime.fromMillis(expiryMs).toFormat("LLL dd 'at' HH:mm")
}

export interface SessionPermission {
	methods?: string[]
	events?: string[]
}

export interface SessionParams {
	methods: string[]
	events: string[]
}

/**
 * Flatten permission scopes into a deduplicated methods/events pair.
 * Used for the "Session allowances" section. Chain scoping lives on the
 * parent `DappSession.chainId` (sessions are per
 * `(origin, chainId, profileId)`), so the page reads the single
 * `session.chainId` directly instead of flattening per-permission
 * `chains` arrays.
 */
export function parseSessionParams(permissions: SessionPermission[] | undefined): SessionParams {
	const methods: string[] = []
	const events: string[] = []
	for (const p of permissions ?? []) {
		if (p.methods) methods.push(...p.methods)
		if (p.events) events.push(...p.events)
	}
	return {
		methods: [...new Set(methods)],
		events: [...new Set(events)],
	}
}

/** What one registrations meter shows: a bar of `value` out of `max`, `blocked` of its rest hatched. */
export type RegistrationMeter = { value: number; max: number; blocked: number; status: string; valueText: string }

/**
 * The app's meter and all apps' meter. The app's status counts only what the network still has
 * room for, and the rest of its limit the network cannot give is its hatched part; an app past a
 * lowered limit keeps its true figures and reads used up.
 */
export function registrationMeters(use: RegistrationUse): { app: RegistrationMeter; network: RegistrationMeter } {
	const { used, limit, networkUsed, networkTotal } = use
	const networkLeft = Math.max(0, networkTotal - networkUsed)
	const appRoom = Math.max(0, limit - used)
	const appLeft = Math.min(appRoom, networkLeft)
	const appShown = `${used} of ${limit} used`
	const networkShown = `${networkUsed} of ${networkTotal} used`
	let appText = `${appShown}, ${appLeft} left`
	if (appRoom === 0) appText = `${appShown}, used up`
	else if (appLeft === 0) appText = `${appShown}, none left while the network's ${networkTotal} are used`
	return {
		app: {
			value: used,
			max: limit,
			blocked: appRoom - appLeft,
			status: appRoom === 0 ? "Used up" : `${appLeft} left`,
			valueText: appText,
		},
		network: {
			value: networkUsed,
			max: networkTotal,
			blocked: 0,
			status: networkLeft === 0 ? "Used up" : `${networkLeft} left`,
			valueText: `${networkShown}, ${networkLeft === 0 ? "used up" : `${networkLeft} left`}`,
		},
	}
}
