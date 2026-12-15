/**
 * Where `@alejoamiras/private-fee-juice` ships the files the wallet reads. The build's
 * `@private-fpc-artifact` alias and every pin on those bytes resolve through this record, so a
 * release that moves a file changes a path here and never a digest, class id or address.
 */
export const PRIVATE_FPC_FILES = {
	pkg: "@alejoamiras/private-fee-juice",
	/** The artifact the canonical address derives from; every release ships it byte for byte. */
	artifact: "target/private_contract-PrivateFPC.json",
	/** The copy the package's own `PrivateFPCContract` loads, which dApps and the e2e fixtures register. */
	runtimeArtifact: "dist/target/private_contract-PrivateFPC.json",
	deployment: "canonical-deployment.json",
} as const
