/**
 * The package a module id belongs to and the module's path inside it — split at the last
 * `node_modules/` segment, so the isolated linker's `.bun/<pkg>@<ver>/node_modules/<pkg>` resolves
 * to `<pkg>`.
 */
const PACKAGE = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\/(.+)$/

/** Package-name prefixes of the proving, simulation and contract stack and the L1 client it
 *  depends on: what makes the offscreen page's bundle tens of MB. */
const HEAVY_PREFIXES = ["@aztec-labs/", "@aztec-foundation/", "viem", "@noir-lang/", "@alejoamiras/"]

/**
 * The content script reaches `@aztec-labs/wallet-sdk` and must stay one self-contained file
 * (`content-script-isolation.ts`); a group would move its copy into a chunk it then imports.
 */
const NEVER_GROUPED = new Set(["@aztec-labs/wallet-sdk"])

/** A frozen artifact copy in `@nulo/aztec-runtime`, through the workspace link or its real path. */
const FROZEN_SAMPLE = /\/aztec-runtime\/src\/pxe\/frozen-samples\/([^/]+)\/([^/]+)\.json$/

const slug = (name: string): string => name.replace(/^@/, "").replace(/[^A-Za-z0-9]+/g, "-")

const normalized = (moduleId: string): string => moduleId.split("?")[0].replaceAll("\\", "/")

function heavyModule(moduleId: string): { pkg: string; file: string } | null {
	const [, pkg, file] = PACKAGE.exec(normalized(moduleId)) ?? []
	if (!pkg || NEVER_GROUPED.has(pkg) || !HEAVY_PREFIXES.some((prefix) => pkg.startsWith(prefix))) return null
	return { pkg, file }
}

/**
 * A JSON module imports nothing, so a chunk of its own can never join an import cycle. Named by
 * its whole path inside the package: two artifacts that share a base name must not share a chunk.
 * A frozen copy is named by its version too, so two versions of one contract stay apart.
 */
export function artifactChunkName(moduleId: string): string | null {
	const [, version, base] = FROZEN_SAMPLE.exec(normalized(moduleId)) ?? []
	if (version && base) return `frozen-samples-${slug(version)}-${slug(base)}`
	const found = heavyModule(moduleId)
	if (!found?.file.endsWith(".json")) return null
	return `${slug(found.pkg)}-${slug(found.file.slice(0, -".json".length))}`
}

export function packageChunkName(moduleId: string): string | null {
	const found = heavyModule(moduleId)
	return found && !found.file.endsWith(".json") ? slug(found.pkg) : null
}

/**
 * Chunks are cut along package boundaries, never by size. A size cut slices through the import
 * cycles inside a package, and two chunks that import each other leave one reading the other's
 * bindings as `undefined`. Package boundaries cross far fewer cycles but are no proof of none —
 * packages can depend on each other, and a group takes its modules' dependencies with it —
 * so `chunkCycleGuard` is what holds the line, not this grouping.
 *
 * Compiled circuits and contracts are megabytes apiece, so each JSON module is cut out first
 * (higher priority), before a package group can carry it along. `entriesAware` keeps a module out
 * of entries that never imported it, so nothing DOM-bound reaches the service worker.
 */
export const vendorChunkGroups = [
	{ name: artifactChunkName, test: (id: string) => artifactChunkName(id) !== null, priority: 2, entriesAware: true },
	{ name: packageChunkName, test: (id: string) => packageChunkName(id) !== null, priority: 1, entriesAware: true },
]
