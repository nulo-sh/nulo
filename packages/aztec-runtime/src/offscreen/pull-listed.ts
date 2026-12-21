import { type ILogger, LogLevel } from "@nulo/wallet-core/logger"
import { type ListedArtifacts, type ListedClassSet, ListedClassSetSchema } from "../pxe/listed-artifacts"
import { PXE_SERVICE_NAME } from "../pxe/spec"

/** Delay before the n-th retry of the first read, n from 1; the last applies after. */
const PULL_RETRY_MS = [1_000, 5_000, 30_000] as const

/** Retried until a set arrives, read or pushed: until then the host refuses every class it cannot
 *  tell apart from a listed one. */
export async function pullListed(
	listed: { artifacts: ListedArtifacts; pull: () => Promise<ListedClassSet | undefined> },
	logger: ILogger,
): Promise<void> {
	for (let failures = 0; !listed.artifacts.hasSet(); failures++) {
		try {
			const set = await listed.pull()
			return listed.artifacts.adopt(set && (await ListedClassSetSchema.parseAsync(set)))
		} catch (error) {
			logger.log(PXE_SERVICE_NAME, LogLevel.Warn, "The listed classes could not be read", { error })
			await new Promise((resolve) => setTimeout(resolve, PULL_RETRY_MS[Math.min(failures, PULL_RETRY_MS.length - 1)]))
		}
	}
}
