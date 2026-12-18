import { BUNDLED_TOKEN_CLASS_IDS } from "@nulo/token-list"
import { sameFieldAddress } from "@nulo/wallet-bridge"

/**
 * Whether the token's class is one whose code the wallet knows and whose sends it checks: a class whose
 * artifact it bundles, or one of `listed`, the listed classes the active store runs from their signed
 * files. A row with no class (added before classes were recorded, or restored and not yet read from the
 * chain) is outside.
 */
export function isValidatedTokenClass(classId?: string, listed: readonly string[] = []): boolean {
	return classId !== undefined && [...BUNDLED_TOKEN_CLASS_IDS, ...listed].some((id) => sameFieldAddress(id, classId))
}
