import { EventHandler, deferred } from "@nulo/wallet-core/utils"
import { flushPromises } from "@vue/test-utils"
import { afterEach, describe, expect, test, vi } from "vitest"
import { effectScope, ref } from "vue"
import { MAX_LISTED_STATE_READS } from "@/wallet/services/token/spec"
import { useListedStates } from "./useListedStates"

type States = Record<string, string>

function setup(initial: string[] = ["0xb", "0xa"]) {
	const ids = ref(initial)
	const client = {
		getListedClassStates: vi.fn(
			async (classIds: string[]): Promise<States> => Object.fromEntries(classIds.map((id) => [id, "pending"])),
		),
		onListedStatesChanged: new EventHandler<number>(),
		onConnected: new EventHandler<void>(),
	}
	const scope = effectScope()
	const listed = scope.run(() => useListedStates({ client: client as never, classIds: () => ids.value }))
	if (!listed) throw new Error("no scope")
	return { ids, client, listed, scope }
}

let stopScope: (() => void) | undefined
afterEach(() => stopScope?.())

describe("useListedStates", () => {
	test("reads the shown classes at once, each once and in order", async () => {
		const { client, listed, scope } = setup(["0xb", "0xa", "0xb"])
		stopScope = () => scope.stop()
		await flushPromises()
		expect(client.getListedClassStates).toHaveBeenCalledExactlyOnceWith(["0xa", "0xb"])
		expect(listed.states.value).toEqual({ "0xa": "pending", "0xb": "pending" })
	})

	test("no class shown reads nothing and holds nothing", async () => {
		const { client, listed, scope } = setup([])
		stopScope = () => scope.stop()
		await flushPromises()
		expect(client.getListedClassStates).not.toHaveBeenCalled()
		expect(listed.states.value).toEqual({})
	})

	test("another set of classes reads again; the same set in another order does not", async () => {
		const { ids, client, scope } = setup()
		stopScope = () => scope.stop()
		await flushPromises()
		ids.value = ["0xa", "0xb"]
		await flushPromises()
		expect(client.getListedClassStates).toHaveBeenCalledTimes(1)
		ids.value = ["0xc"]
		await flushPromises()
		expect(client.getListedClassStates).toHaveBeenLastCalledWith(["0xc"])
	})

	test("the last class leaving clears what was shown", async () => {
		const { ids, listed, scope } = setup(["0xa"])
		stopScope = () => scope.stop()
		await flushPromises()
		ids.value = []
		await flushPromises()
		expect(listed.states.value).toEqual({})
	})

	test("a host announcement reads again", async () => {
		const { client, listed, scope } = setup(["0xa"])
		stopScope = () => scope.stop()
		await flushPromises()
		client.getListedClassStates.mockResolvedValueOnce({ "0xa": "failed" })
		client.onListedStatesChanged.invoke(2)
		await flushPromises()
		expect(listed.states.value).toEqual({ "0xa": "failed" })
	})

	test("a reconnect reads again: an announcement sent while the port was down is lost", async () => {
		const { client, scope } = setup(["0xa"])
		stopScope = () => scope.stop()
		await flushPromises()
		client.onConnected.invoke()
		await flushPromises()
		expect(client.getListedClassStates).toHaveBeenCalledTimes(2)
	})

	test("a refused read keeps what was shown", async () => {
		const { client, listed, scope } = setup(["0xa"])
		stopScope = () => scope.stop()
		await flushPromises()
		client.getListedClassStates.mockRejectedValueOnce(new Error("port closed"))
		await listed.refresh()
		expect(listed.states.value).toEqual({ "0xa": "pending" })
	})

	test("a read a later one overtook never lands", async () => {
		const { client, listed, scope } = setup(["0xa"])
		stopScope = () => scope.stop()
		await flushPromises()
		const slow = deferred<States>()
		client.getListedClassStates.mockReturnValueOnce(slow.promise).mockResolvedValueOnce({ "0xa": "verified" })
		const first = listed.refresh()
		await listed.refresh()
		slow.resolve({ "0xa": "failed" })
		await first
		expect(listed.states.value).toEqual({ "0xa": "verified" })
	})

	test("asks for at most the reads the worker answers", async () => {
		const many = Array.from({ length: MAX_LISTED_STATE_READS + 5 }, (_, i) => `0x${i.toString(16).padStart(4, "0")}`)
		const { client, scope } = setup(many)
		stopScope = () => scope.stop()
		await flushPromises()
		expect(client.getListedClassStates.mock.calls[0]?.[0]).toHaveLength(MAX_LISTED_STATE_READS)
	})

	test("dispose: no read after it, a read in flight never lands, and its handlers are gone", async () => {
		const { ids, client, listed } = setup(["0xa"])
		await flushPromises()
		const late = deferred<States>()
		client.getListedClassStates.mockReturnValueOnce(late.promise)
		const read = listed.refresh()
		listed.dispose()
		late.resolve({ "0xa": "failed" })
		await read
		client.onListedStatesChanged.invoke(3)
		client.onConnected.invoke()
		ids.value = ["0xz"]
		await flushPromises()
		expect(listed.states.value).toEqual({ "0xa": "pending" })
		expect(client.getListedClassStates).toHaveBeenCalledTimes(2)
	})
})
