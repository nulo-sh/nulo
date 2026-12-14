import { ContractNotRegisteredError } from "@nulo/extension-messaging/errors"
import type { ScopeRegistrar } from "@nulo/aztec-runtime/pxe"
import type { AccountService } from "@/wallet/services/account/service"
import type { NetworkService } from "@/wallet/services/network/service"

/**
 * Loads the profile's own accounts into the PXE. Only addresses with an account row on that profile
 * and chain register; any other scope must already be held, a contract its app registered with its
 * key, and one the PXE lost is refused, before anything registers, for the app to register again. A
 * chain being deleted refuses on both sides of the registration: its ops would otherwise recreate
 * the store the deletion just erased.
 */
export function createScopeRegistrar(
	accounts: Pick<AccountService, "getAccount" | "getAccountContract">,
	networks: Pick<NetworkService, "isChainLive">,
): ScopeRegistrar {
	const assertLive = async (profileId: string, chainId: number) => {
		if (!(await networks.isChainLive(profileId, chainId))) throw new Error("the network was removed")
	}
	return async (pxe, network, scopes) => {
		await assertLive(network.profileId, network.chainId)
		const own: string[] = []
		let held: Set<string> | undefined
		for (const address of scopes) {
			if (await accounts.getAccount(network.profileId, network.chainId, address)) {
				own.push(address)
				continue
			}
			held ??= new Set((await pxe.getRegisteredAccounts()).map((account) => account.address.toString()))
			if (!held.has(address)) throw new ContractNotRegisteredError("Scope keys not found")
		}
		for (const address of own) {
			const account = await accounts.getAccountContract(network.profileId, network.chainId, address)
			await account.ensureRegistered(pxe)
		}
		await assertLive(network.profileId, network.chainId)
	}
}
