/**
 * Content script — relay between page (postMessage/MessagePort) and
 * background (chrome.runtime.sendMessage).
 *
 * Uses the standardized @aztec-labs/wallet-sdk ContentScriptConnectionHandler
 * which handles discovery, MessageChannel creation, key exchange relay,
 * and encrypted message relay; `approval-filter.ts` narrows which discovery
 * approvals reach it, and `send-to-background.ts` ends a session whose message
 * the browser refuses to carry. No private keys or secrets touch this script.
 */
import { ContentScriptConnectionHandler } from "@aztec-labs/wallet-sdk/extension/handlers"
import { createApprovalFilter } from "./approval-filter"
import { sendOrEndSession } from "./send-to-background"

const approvals = createApprovalFilter()

const handler = new ContentScriptConnectionHandler({
	sendToBackground: (message) => {
		approvals.sent(message)
		return sendOrEndSession(message, (m) => chrome.runtime.sendMessage(m))
	},
	addBackgroundListener: (listener) => {
		// biome-ignore lint/suspicious/noExplicitAny: Chrome message listener provides untyped messages
		chrome.runtime.onMessage.addListener((message: any) => {
			if (approvals.admits(message)) listener(message)
			return undefined
		})
	},
})

handler.start()
