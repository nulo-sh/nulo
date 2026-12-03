import { beforeEach, describe, expect, test, vi } from "vitest"

const discovery = { type: "aztec-wallet-discovery", requestId: "mine", appId: "app", chainInfo: { chainId: "1", version: "1" } }
const approval = (sessionId: string) => ({ origin: "background", type: "discovery-approved", sessionId, content: {} })

const stubPostMessage = () => vi.spyOn(window, "postMessage").mockImplementation(() => {})

let deliver: (message: unknown) => void = () => {}
let posted: ReturnType<typeof stubPostMessage>
const sent: unknown[] = []

// The content script wires its listeners when it loads, so it loads once, at collection.
vi.stubGlobal("chrome", {
	runtime: {
		sendMessage: async () => {},
		onMessage: {
			addListener: (listener: (message: unknown) => void) => {
				deliver = listener
			},
		},
	},
})
await import("./content")

beforeEach(() => {
	sent.length = 0
	vi.stubGlobal("chrome", {
		runtime: {
			sendMessage: vi.fn(async (message: unknown) => {
				sent.push(message)
			}),
		},
	})
	vi.stubGlobal(
		"MessageChannel",
		class {
			port1 = { start() {}, postMessage() {}, onmessage: null }
			port2 = {}
		},
	)
	posted = stubPostMessage()
})

test("the page is answered only for the discovery it sent through this content script", () => {
	window.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(discovery), source: window }))
	expect(sent).toEqual([{ origin: "content-script", type: "discovery-request", content: discovery }])

	deliver(approval("theirs"))
	expect(posted).not.toHaveBeenCalled()

	deliver(approval("mine"))
	expect(posted).toHaveBeenCalledTimes(1)
	expect(JSON.parse(posted.mock.calls[0][0] as string)).toMatchObject({ requestId: "mine" })
})

describe("a message on a connected page's channel that the browser refuses to carry", () => {
	/** Chrome's own refusal, thrown at the send, for a message past 64 MiB. */
	const tooLarge = () => {
		throw new Error("Message exceeded maximum allowed size of 64MiB.")
	}
	/** Connects `mine` and hands back the content script's end of the page's channel. */
	function connect(): { onmessage: ((event: { data: unknown }) => void) | null } {
		const channels: Array<{ port1: { onmessage: ((event: { data: unknown }) => void) | null } }> = []
		vi.stubGlobal(
			"MessageChannel",
			class {
				port1 = { start() {}, postMessage() {}, onmessage: null }
				port2 = {}
				constructor() {
					channels.push(this)
				}
			},
		)
		window.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(discovery), source: window }))
		deliver(approval("mine"))
		sent.length = 0
		return channels[0].port1
	}
	const refuse = (type: string) =>
		vi.mocked(chrome.runtime.sendMessage).mockImplementation(((message: { type?: string }) => {
			if (message.type === type) tooLarge()
			sent.push(message)
			return Promise.resolve()
		}) as never)

	test("a secure message ends its own session with the SDK's disconnect request, and nothing else is sent", () => {
		const port = connect()
		refuse("secure-message")
		port.onmessage?.({ data: { iv: "x", ciphertext: "y" } })
		expect(sent).toEqual([{ origin: "content-script", type: "disconnect-request", sessionId: "mine" }])
	})

	test("a secure message the browser carries is sent once, as the SDK built it (control)", () => {
		const port = connect()
		port.onmessage?.({ data: { iv: "x", ciphertext: "y" } })
		expect(sent).toEqual([
			{ origin: "content-script", type: "secure-message", sessionId: "mine", content: { iv: "x", ciphertext: "y" } },
		])
	})

	test("any other refused message is rethrown and ends nothing", () => {
		const port = connect()
		refuse("ping")
		expect(() => port.onmessage?.({ data: { type: "aztec-wallet-ping" } })).toThrow("64MiB")
		expect(sent).toEqual([])
	})
})
