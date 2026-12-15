/**
 * Content-script message envelope validator.
 *
 * Defense-in-depth at the SW seam where `chrome.runtime.onMessage`
 * delivers content-script-originated messages to the upstream
 * `@aztec-labs/wallet-sdk` `BackgroundConnectionHandler`. The upstream
 * handler does its own type-switching, but adding a zod boundary
 * here drops adversarial / malformed envelopes early with a
 * structured debug log.
 *
 * Filter contract:
 *   - Messages with `origin: "content-script"` must match the
 *     `ContentScriptMessageSchema` shape (well-formed envelope,
 *     `type` is one of the upstream `InternalMessageType` values
 *     that content scripts are expected to send).
 *   - Messages with any other origin (e.g. ServiceClient responses,
 *     offscreen pings) are passed through untouched — the listener's
 *     receiver does its own filter on `origin === "background"` etc.
 *
 * It holds two invariants of its own: a secure message's ciphertext is
 * bounded (an otherwise well-formed one past the bound is `oversized`, for
 * the caller to refuse), and a discovery request carries only the SDK's
 * fields, each bounded. Beyond them it is noise reduction (the upstream
 * handler also filters), catching malformed dispatches before they reach
 * upstream code.
 *
 * Pure function — no chrome.*, no globals. Tested directly with
 * synthetic payloads.
 */

import { WalletMessageType } from "@aztec-labs/wallet-sdk/types"
import { isObjectLike } from "@nulo/wallet-core/guards"
import { z } from "zod"
import { boundedString } from "@/utils/bounded-string"

/**
 * Content-script-originated message shapes the SW expects to receive.
 *
 * Mirrors `@aztec-labs/wallet-sdk/extension/handlers.InternalMessageType`'s
 * content-script-to-background subset (DISCOVERY_REQUEST,
 * KEY_EXCHANGE_REQUEST, SECURE_MESSAGE, DISCONNECT_REQUEST, PING). If
 * the upstream enum gains a new content-script→background message
 * type, extend this set.
 *
 * PING is the dApp's unencrypted in-flight liveness probe; the upstream
 * handler answers PONG. Omitting it here silently degraded the dApp to
 * its legacy-peer path (dead-wallet detection waits for the full dead
 * window instead of a heartbeat round-trip).
 *
 * Background-to-content-script types (DISCOVERY_APPROVED,
 * KEY_EXCHANGE_RESPONSE, etc.) are NOT in this set — they appear with
 * `origin: "background"` and are filtered out by the origin check
 * before reaching the type validator.
 */
const CONTENT_SCRIPT_MESSAGE_TYPES = ["discovery-request", "key-exchange-request", "secure-message", "disconnect-request", "ping"] as const

/**
 * The longest secure-message ciphertext admitted, in base64 characters (one byte each), per
 * message, a batch included. A connected page's call is decrypted, queued and possibly held
 * whole, so each admitted message is a share of the worker's memory. Twice the largest call the
 * bundled artifacts produce (a `registerContract` carrying the artifact), which a test re-measures.
 */
export const MAX_SECURE_MESSAGE_CIPHERTEXT_CHARS = 16 * 1024 * 1024

/**
 * The bound while Developer Mode is on, for every site: room for an artifact that keeps its debug
 * data. Under the largest message both browsers carry from a page to the worker, with a margin.
 */
export const DEVELOPER_MAX_SECURE_MESSAGE_CIPHERTEXT_CHARS = 48 * 1024 * 1024

export const secureMessageCiphertextBound = (developerMode: boolean): number =>
	developerMode ? DEVELOPER_MAX_SECURE_MESSAGE_CIPHERTEXT_CHARS : MAX_SECURE_MESSAGE_CIPHERTEXT_CHARS

/** Twice AES-GCM's 12-byte IV, which is 16 base64 characters. */
const MAX_SECURE_MESSAGE_IV_CHARS = 32

const SECURE_MESSAGE_CONTENT_KEYS: ReadonlySet<string> = new Set(["iv", "ciphertext"])
const DISCOVERY_CONTENT_KEYS: ReadonlySet<string> = new Set(["type", "requestId", "appId", "chainInfo"])
const CHAIN_INFO_KEYS: ReadonlySet<string> = new Set(["chainId", "version"])

/** Keys are read from the raw value: a page's `JSON.parse` makes `__proto__` an own key, and the
 *  object schema below drops it, as it drops every key it does not declare. */
const onlyOwnKeys =
	(keys: ReadonlySet<string>) =>
	(value: unknown): boolean =>
		isObjectLike(value) && Object.keys(value).every((key) => keys.has(key))

/** A discovery's request id becomes its session id. */
const MAX_REQUEST_ID_CHARS = 128

const EnvelopeSchema = z.object({
	origin: z.literal("content-script"),
	sessionId: boundedString(MAX_REQUEST_ID_CHARS).optional(),
})

const ContentScriptMessageSchema = z.discriminatedUnion("type", [
	EnvelopeSchema.extend({
		type: z.literal("secure-message"),
		// Upstream queues the whole `content` for the session's decrypt, so any other key would carry
		// data past the bound.
		content: z.custom<object>(onlyOwnKeys(SECURE_MESSAGE_CONTENT_KEYS)).pipe(
			// The ciphertext's bound depends on the caller, so it is checked after the parse.
			z.object({
				iv: boundedString(MAX_SECURE_MESSAGE_IV_CHARS),
				ciphertext: z.string(),
			}),
		),
	}),
	EnvelopeSchema.extend({
		type: z.literal("discovery-request"),
		// The page writes `content` whole and upstream keeps its fields on the pending discovery, so it
		// passes only in the SDK's shape: the fields `ExtensionProvider.discoverWallets` posts, each
		// string bounded (a chain field is a 66-character `Fr`).
		content: z.custom<object>(onlyOwnKeys(DISCOVERY_CONTENT_KEYS)).pipe(
			z.object({
				type: z.literal(WalletMessageType.DISCOVERY),
				requestId: boundedString(MAX_REQUEST_ID_CHARS),
				appId: boundedString(256),
				chainInfo: z
					.custom<object>(onlyOwnKeys(CHAIN_INFO_KEYS))
					.pipe(z.object({ chainId: boundedString(80), version: boundedString(80) })),
			}),
		),
	}),
	EnvelopeSchema.extend({
		type: z.enum(CONTENT_SCRIPT_MESSAGE_TYPES).exclude(["secure-message", "discovery-request"]),
		// Its shape varies by `type` and the upstream handler validates it per type.
		content: z.unknown().optional(),
	}),
])

export type ContentScriptMessageEnvelope = z.infer<typeof ContentScriptMessageSchema>

/** A well-formed secure message whose ciphertext, `ciphertextChars` UTF-16 units, is past `boundChars`. */
export type OversizedSecureMessage = { kind: "oversized"; sessionId: string | undefined; ciphertextChars: number; boundChars: number }

export type ValidationResult =
	| { kind: "passthrough" } // not a content-script message; let other listeners handle
	| { kind: "valid"; message: ContentScriptMessageEnvelope }
	| OversizedSecureMessage
	| { kind: "invalid"; reason: string; details?: unknown }

/**
 * Classify a `chrome.runtime.MessageSender` as top-frame
 * or subframe.
 *
 * Returns `true` if the sender is a subframe (iframe / sub-document) and the
 * wrapper should reject the message under the default policy. Returns `false`
 * for top-frame messages, non-tab senders (extension internals), and any case
 * where `frameId` is undefined.
 *
 * Background: upstream `BackgroundConnectionHandler` attributes origin via
 * `sender.tab?.url` (the TOP-frame URL), not `sender.url` (the actual frame
 * URL). An iframe at `https://evil.com/x.html` embedded in
 * `https://app.example.com` would be credited to the top-frame's origin —
 * inheriting whatever grants the user gave the parent page. The fix is to
 * refuse forwarding at the Nulo wrapper before the upstream handler sees it.
 */
export function isSubframeSender(sender: { tab?: unknown; frameId?: number }): boolean {
	return sender.tab !== undefined && sender.frameId !== undefined && sender.frameId !== 0
}

/**
 * Inspect an arbitrary chrome.runtime message and return one of:
 *   - `passthrough`: the message is NOT a content-script-originated
 *     envelope (it might be a ServiceClient response, offscreen ping,
 *     etc.). The caller should still forward it to other listeners.
 *   - `valid`: the message is a well-formed content-script envelope.
 *   - `oversized`: a well-formed secure message whose ciphertext is past
 *     `maxCiphertextChars`. Nothing of it is decrypted or kept.
 *   - `invalid`: the message claims to be from content-script but
 *     fails the shape check. The caller should drop it.
 */
export function validateContentScriptMessage(
	message: unknown,
	maxCiphertextChars: number = MAX_SECURE_MESSAGE_CIPHERTEXT_CHARS,
): ValidationResult {
	if (!isObjectLike(message)) {
		return { kind: "passthrough" }
	}
	const origin = message.origin
	if (origin !== "content-script") {
		return { kind: "passthrough" }
	}
	const parsed = ContentScriptMessageSchema.safeParse(message)
	if (!parsed.success) {
		return {
			kind: "invalid",
			reason: "ContentScriptMessage envelope failed schema check",
			details: parsed.error.issues,
		}
	}
	const envelope = parsed.data
	if (envelope.type === "secure-message" && envelope.content.ciphertext.length > maxCiphertextChars) {
		const ciphertextChars = envelope.content.ciphertext.length
		return { kind: "oversized", sessionId: envelope.sessionId, ciphertextChars, boundChars: maxCiphertextChars }
	}
	return { kind: "valid", message: envelope }
}
