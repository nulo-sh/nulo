/** The content script's bundle carries no workspace code, so it keeps its own object guard. */
export function isObjectLike(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null
}
