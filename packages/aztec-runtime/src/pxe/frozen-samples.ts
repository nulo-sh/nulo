/**
 * Compiled artifacts of deployed contracts the wallet uses, frozen at the bytes each instance was
 * deployed from. `noir-contracts.js` recompiles its contracts on every release, which moves their
 * class ids and so the addresses derived from them; these copies never follow the Aztec line.
 * Provenance and pins: `frozen-samples/<version>/PROVENANCE.md`, `frozen-samples.test.ts`.
 */
import { type ContractArtifact, loadContractArtifact } from "@aztec-labs/stdlib/abi"
import type { NoirCompiledContract } from "@aztec-labs/stdlib/noir"
import SponsoredFPCJson from "./frozen-samples/6.0.0/sponsored_fpc_contract-SponsoredFPC.json" with { type: "json" }

/** The SponsoredFPC whose salt-0 instance is the wallet's default fee sponsor. */
export const FrozenSponsoredFPCArtifact: ContractArtifact = loadContractArtifact(SponsoredFPCJson as unknown as NoirCompiledContract)
