/**
 * Deployed contracts' artifacts at the bytes each instance was deployed from: `noir-contracts.js`
 * recompiles on every release, which would move the derived addresses. Never bumped with the line.
 */
import { type ContractArtifact, loadContractArtifact } from "@aztec-labs/stdlib/abi"
import type { NoirCompiledContract } from "@aztec-labs/stdlib/noir"
import SponsoredFPCJson from "./frozen-samples/6.0.0/sponsored_fpc_contract-SponsoredFPC.json" with { type: "json" }

/** The SponsoredFPC whose salt-0 instance is the wallet's default fee sponsor. */
export const FrozenSponsoredFPCArtifact: ContractArtifact = loadContractArtifact(SponsoredFPCJson as unknown as NoirCompiledContract)
