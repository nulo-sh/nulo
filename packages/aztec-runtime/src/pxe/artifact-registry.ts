import { memoizeAsync } from "./async-memo"
import type { Fr } from "@aztec-labs/foundation/curves/bn254"
import type { ContractArtifact } from "@aztec-labs/stdlib/abi"
import type { ContractInstanceWithAddress } from "@aztec-labs/stdlib/contract"
import type { ILogger } from "@nulo/wallet-core/logger"
import { LogLevel } from "@nulo/wallet-core/logger"
import { type ArtifactClassIdVerifier, type ClassIdVerifyLogger, DefaultArtifactClassIdVerifier } from "./artifact-class-id"
import type { KnownArtifacts, KnownArtifactsLoader } from "./known-artifacts"
import { type ListedClassState, sameExecutedCode } from "./listed-artifacts"
import { PXE_SERVICE_NAME } from "./spec"

export type ArtifactSource = "pxe-local" | "listed" | "known"

/** The compiled-in copy of a class wins over this PXE's: a store can hold another byte form of a class
 *  the wallet ships. A class the current list names resolves to its verified file or to nothing. */
const RESOLUTION_ORDER: readonly ArtifactSource[] = ["known", "listed", "pxe-local"]

/** The current list's classes, as the host verified them. */
export interface ListedArtifactSource {
	state(classId: string): ListedClassState
	artifact(classId: string): ContractArtifact | undefined
}

/** Ends resolution with no artifact: a listed class with no verified file, or held in another copy. */
const STOP = null

/**
 * Artifact resolution: the compiled-in bundle first, then this PXE.
 *
 * Holds the compiled-in "known" artifacts + the SponsoredFPC instance,
 * loaded lazily via the injected `KnownArtifactsLoader`.
 *
 * Resolution sources are bounded to what the wallet ships with or has
 * already registered for this profile — `pxe-local` (already in this
 * PXE) and `known` (compiled-in standards bundle). The HTTP artifact
 * registry was removed; dApps must pass artifacts for non-bundled
 * contracts via `aztec_registerContract({ artifact })`.
 */
export class ArtifactRegistry {
	private known: KnownArtifacts | null = null
	// `known` stays the synchronous resolved-value store (read directly by
	// getKnownInstance and friends); the memo only guards the one-shot load.
	private readonly knownMemo = memoizeAsync<void>(() =>
		this.loader().then((known) => {
			this.known = known
		}),
	)
	/** Each verified artifact object, mapped to the class id it matched. A skip requires that very
	 *  object, because one registry serves every runtime's store: a class id verified in one store
	 *  says nothing about the object another store returns for it. */
	private readonly verified = new WeakMap<ContractArtifact, string>()

	private readonly verifier: ArtifactClassIdVerifier
	private readonly logger?: ILogger
	private readonly listed?: ListedArtifactSource

	public constructor(
		private readonly loader: KnownArtifactsLoader,
		opts?: {
			logger?: ILogger
			/** DI seam for class-id verification. Tests pass a fake that
			 *  bypasses Poseidon recompute (faster + works with fixture
			 *  artifacts that lack the structure upstream
			 *  `getContractClassFromArtifact` requires). */
			verifier?: ArtifactClassIdVerifier
			listed?: ListedArtifactSource
		},
	) {
		this.verifier = opts?.verifier ?? new DefaultArtifactClassIdVerifier()
		this.logger = opts?.logger
		this.listed = opts?.listed
	}

	/** Lazy-load the compiled-in known artifacts + instances. First
	 *  caller pays the cost; subsequent calls are no-ops. Safe across
	 *  concurrent calls (shared promise). */
	public async ensureKnown(): Promise<void> {
		if (this.known) return
		await this.knownMemo.get()
	}

	public getKnownInstance(address: string): ContractInstanceWithAddress | undefined {
		return this.known?.instances.get(address)
	}

	/** Resolve an artifact by class id: "known" unless `pxeOnly`, then
	 *  "pxe-local". The `pxeLookup` callback is invoked at most once, and
	 *  not when the compiled-in bundle has the class — callers pass the
	 *  chain's PXE so the registry stays PXE-agnostic.
	 *
	 *  ## Trust enforcement
	 *
	 *  Every artifact returned to the caller has its class id
	 *  recomputed and compared to `classId`. Mismatches cause the
	 *  source to be skipped (resolution falls through to the next).
	 *
	 *  - **"pxe-local"** branch: PXE database is trusted-to-degree
	 *    (chain-data store) but a misconfigured PXE could feed a
	 *    wrong artifact. Always recomputes; cached.
	 *  - **"known"** branch: SKIPS recompute. The compiled-in
	 *    `KnownArtifacts.artifacts` map is keyed by class-id-from-load-
	 *    time computation (see `loadProductionKnownArtifacts` in
	 *    `known-artifacts.ts`); the `Map.get(classId.toString())`
	 *    lookup is by definition a class-id match. Recomputing would
	 *    be the same Poseidon hash twice.
	 *
	 *  Cache: `verified` skips the recompute only for the same artifact
	 *  object under the same class id. */
	public async resolve(
		classId: Fr,
		pxeLookup: (id: Fr) => Promise<ContractArtifact | undefined>,
		opts?: { pxeOnly?: boolean },
	): Promise<ContractArtifact | undefined> {
		const pxeOnly = opts?.pxeOnly === true

		for (const source of RESOLUTION_ORDER) {
			if (pxeOnly && source !== "pxe-local") continue
			const found = await this.resolveFromSource(source, classId, pxeLookup)
			if (found === STOP) return undefined
			if (found) return found
		}
		return undefined
	}

	private async resolveFromSource(
		source: ArtifactSource,
		classId: Fr,
		pxeLookup: (id: Fr) => Promise<ContractArtifact | undefined>,
	): Promise<ContractArtifact | undefined | typeof STOP> {
		switch (source) {
			case "listed": {
				// Verified when its file was, against the signed entry's class id: no recompute.
				const id = classId.toString()
				if (!this.listed || this.listed.state(id) === "unlisted") return undefined
				const signed = this.listed.artifact(id)
				if (!signed) return STOP
				const stored = await pxeLookup(classId)
				return !stored || sameExecutedCode(stored, signed) ? signed : STOP
			}
			case "pxe-local": {
				const found = await pxeLookup(classId)
				return found ? await this.verifyAndCache(classId, found) : undefined
			}
			case "known": {
				await this.ensureKnown()
				// "known" branch is keyed by load-time-computed class-id;
				// `Map.get(classId.toString())` is itself the class-id
				// equality check. Skip recompute.
				return this.known?.artifacts.get(classId.toString())
			}
		}
	}

	/** Returns the artifact on a class-id match, undefined on a mismatch. */
	private async verifyAndCache(classId: Fr, artifact: ContractArtifact): Promise<ContractArtifact | undefined> {
		const key = classId.toString()
		if (this.verified.get(artifact) === key) return artifact

		const verifyLogger: ClassIdVerifyLogger | undefined = this.logger
			? (level, msg, ...rest) => this.logger?.log(PXE_SERVICE_NAME, level === "warn" ? LogLevel.Warn : LogLevel.Debug, msg, ...rest)
			: undefined
		const verified = await this.verifier.verify(artifact, classId, verifyLogger)
		if (verified === artifact) this.verified.set(artifact, key)
		return verified
	}
}
