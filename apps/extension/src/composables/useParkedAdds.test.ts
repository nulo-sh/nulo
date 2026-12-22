import { EventHandler } from "@nulo/wallet-core/utils"
import { flushPromises } from "@vue/test-utils"
import { afterEach, describe, expect, test, vi } from "vitest"
import { effectScope, ref } from "vue"
import type { OperationRecord } from "@/wallet/services/operation-journal/spec"
import { useParkedAdds } from "./useParkedAdds"

const CLASS_A = `0x${"a".repeat(64)}`
const CLASS_B = `0x${"b".repeat(64)}`
const SCOPE = { profileId: "p1", networkId: "n1", accountAddress: "0xacct" }

const parked = (id: string, over: Partial<OperationRecord> & { classId?: string } = {}) =>
	({
		id,
		kind: "token_import",
		origin: "popup",
		...SCOPE,
		contractAddress: `0x${id.padStart(64, "0")}`,
		createdAt: 1,
		terminalAt: null,
		progress: { stage: "awaiting_contract", classId: over.classId ?? CLASS_A },
		...over,
	}) as OperationRecord

function setup(records: OperationRecord[], states: Record<string, string> = {}) {
	const rows = ref(records)
	const scope = ref({ ...SCOPE })
	const client = {
		getListedClassStates: vi.fn(async () => states),
		removeParkedAdd: vi.fn(async () => true),
		retryListedDownload: vi.fn(async () => true),
		onListedStatesChanged: new EventHandler<number>(),
		onConnected: new EventHandler<void>(),
	}
	const effects = effectScope()
	const adds = effects.run(() => useParkedAdds({ client: client as never, records: () => rows.value, scope: () => scope.value }))
	if (!adds) throw new Error("no scope")
	stop = () => effects.stop()
	return { rows, scope, client, adds }
}

let stop: (() => void) | undefined
afterEach(() => stop?.())

const ids = (adds: ReturnType<typeof useParkedAdds>) => adds.rows.value.map((row) => row.op.id)
const statesOf = (adds: ReturnType<typeof useParkedAdds>) => adds.rows.value.map((row) => row.state)

describe("useParkedAdds", () => {
	test("only this scope's waiting token adds are rows, newest first", async () => {
		const { adds } = setup([
			parked("a", { createdAt: 1 }),
			parked("b", { createdAt: 3 }),
			parked("c", { progress: { stage: "simulating" } }),
			parked("d", { kind: "transfer" }),
		])
		await flushPromises()
		expect(ids(adds)).toEqual(["b", "a"])
	})

	test("an add its verified file refused stays a row with its reason, read from no class state, until removed", async () => {
		const refused = (id: string, kind: string) =>
			parked(id, {
				progress: { stage: "failed", from: "simulating" },
				terminalAt: 2,
				error: { kind, message: "x", normalizedRaw: null },
			})
		const { adds, client } = setup([
			refused("a", "contract_unrunnable"),
			refused("b", "contract_unsupported"),
			refused("c", "stale_on_resume"),
		])
		await flushPromises()
		expect(ids(adds)).toEqual(["a", "b"])
		expect(statesOf(adds)).toEqual(["newer", "unsupported"])
		expect(client.getListedClassStates).not.toHaveBeenCalled()
	})

	test("another profile's, account's or network's add is never a row; one with no network is", async () => {
		const { adds } = setup([
			parked("p", { profileId: "p2" }),
			parked("acc", { accountAddress: "0xother" }),
			parked("net", { networkId: "n2" }),
			parked("any", { networkId: undefined }),
		])
		await flushPromises()
		expect(ids(adds)).toEqual(["any"])
	})

	test("a row waits until its file's state says otherwise, and while it is verified", async () => {
		const { adds } = setup([parked("a"), parked("b", { classId: CLASS_B })], { [CLASS_B]: "verified" })
		expect(statesOf(adds)).toEqual(["waiting", "waiting"])
		await flushPromises()
		expect(statesOf(adds)).toEqual(["waiting", "waiting"])
	})

	test.each([
		["failed", "failed"],
		["unrunnable", "newer"],
		["unlisted", "unsupported"],
	])("a file %s reads as %s", async (state, shown) => {
		const { adds } = setup([parked("a")], { [CLASS_A]: state })
		await flushPromises()
		expect(statesOf(adds)).toEqual([shown])
	})

	test("an add that moved on leaves the rows", async () => {
		const { rows, adds } = setup([parked("a")])
		await flushPromises()
		rows.value = [parked("a", { progress: { stage: "simulating" } })]
		expect(ids(adds)).toEqual([])
	})

	test("a scope change shows the new scope's adds only", async () => {
		const { scope, adds } = setup([parked("a"), parked("b", { networkId: "n2" })])
		scope.value = { ...SCOPE, networkId: "n2" }
		await flushPromises()
		expect(ids(adds)).toEqual(["b"])
	})

	test("remove asks the worker by the add's own id, and a refusal throws nothing", async () => {
		const { client, adds } = setup([parked("a")])
		await adds.remove(adds.rows.value[0])
		client.removeParkedAdd.mockRejectedValueOnce(new Error("claimed"))
		await expect(adds.remove(adds.rows.value[0])).resolves.toBeUndefined()
		expect(client.removeParkedAdd).toHaveBeenCalledWith("a")
	})

	test("retry downloads the add's class again, then reads its state", async () => {
		const { client, adds } = setup([parked("a")])
		await flushPromises()
		client.getListedClassStates.mockResolvedValueOnce({ [CLASS_A]: "pending" })
		await adds.retry(adds.rows.value[0])
		expect(client.retryListedDownload).toHaveBeenCalledWith(CLASS_A)
		expect(client.getListedClassStates).toHaveBeenCalledTimes(2)
	})

	test("a refused retry still reads the state the worker holds", async () => {
		const { client, adds } = setup([parked("a")], { [CLASS_A]: "failed" })
		await flushPromises()
		client.retryListedDownload.mockRejectedValueOnce(new Error("port closed"))
		await adds.retry(adds.rows.value[0])
		expect(client.getListedClassStates).toHaveBeenCalledTimes(2)
		expect(statesOf(adds)).toEqual(["failed"])
	})

	test("dispose stops every read of the states", async () => {
		const { client, adds } = setup([parked("a")])
		await flushPromises()
		adds.dispose()
		client.onListedStatesChanged.invoke(1)
		await flushPromises()
		expect(client.getListedClassStates).toHaveBeenCalledOnce()
	})
})
