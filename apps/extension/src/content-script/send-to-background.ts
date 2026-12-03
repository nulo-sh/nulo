/**
 * A secure message the browser refuses to carry never reaches the wallet's size check: Chrome
 * throws at the send for a message past 64 MiB, and the page's call would wait on a background
 * that never saw it. Its session is ended instead, with the SDK's own disconnect request, which the
 * background honours only from the tab that holds the session. Any other refusal is rethrown.
 */

/** `InternalMessageType` values; the SDK's package entry does not export the enum. */
const SECURE_MESSAGE = "secure-message"
const DISCONNECT_REQUEST = "disconnect-request"

export function sendOrEndSession<T>(message: unknown, send: (message: unknown) => T): T {
	try {
		return send(message)
	} catch (error) {
		const sessionId = secureMessageSession(message)
		if (sessionId === undefined) throw error
		return send({ origin: "content-script", type: DISCONNECT_REQUEST, sessionId })
	}
}

function secureMessageSession(message: unknown): string | undefined {
	if (typeof message !== "object" || message === null) return undefined
	const { type, sessionId } = message as Record<string, unknown>
	return type === SECURE_MESSAGE && typeof sessionId === "string" ? sessionId : undefined
}
