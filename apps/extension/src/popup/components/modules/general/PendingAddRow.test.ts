import { mount } from "@vue/test-utils"
import { describe, expect, test } from "vitest"
import PendingAddRow from "./PendingAddRow.vue"

const ADDRESS = "0x04d7bb8a4a0239077d7d246279076fdab66f5ed6167bd01882fad6131199457a"
const row = (state: string) => mount(PendingAddRow, { props: { address: ADDRESS, state } })
const find = (w: ReturnType<typeof row>, id: string) => w.find(`[data-testid="${id}"]`)

describe("PendingAddRow", () => {
	test("waiting: the address entered and the download line, no control and no reason", () => {
		const w = row("waiting")
		expect(find(w, "parked-add-row").attributes("data-state")).toBe("waiting")
		expect(find(w, "parked-add-address").text()).toBe("0x04d7…457a")
		expect(w.get('[role="status"]').text()).toBe("Downloading its contract…")
		for (const id of ["parked-add-retry", "parked-add-remove", "parked-add-dismiss", "parked-add-reason"]) {
			expect(find(w, id).exists()).toBe(false)
		}
	})

	test("failed: the reason, RETRY described by it, and × to remove", async () => {
		const w = row("failed")
		const reason = w.get('[role="alert"]')
		expect(reason.text()).toBe("Couldn't download this token's contract. Check your connection and try again.")
		expect(find(w, "parked-add-retry").attributes("aria-describedby")).toBe(reason.attributes("id"))
		expect(find(w, "parked-add-dismiss").exists()).toBe(false)
		await find(w, "parked-add-retry").trigger("click")
		await find(w, "parked-add-remove").trigger("click")
		expect(Object.keys(w.emitted())).toEqual(expect.arrayContaining(["retry", "remove"]))
	})

	test.each([
		["newer", "This token needs a newer version of Nulo."],
		["unsupported", "Nulo doesn't support this token's contract version yet."],
	])("%s: the reason and REMOVE alone", async (state, text) => {
		const w = row(state)
		expect(w.get('[role="alert"]').text()).toBe(text)
		expect(find(w, "parked-add-retry").exists()).toBe(false)
		expect(find(w, "parked-add-remove").exists()).toBe(false)
		await find(w, "parked-add-dismiss").trigger("click")
		expect(w.emitted("remove")).toHaveLength(1)
		expect(w.emitted("retry")).toBeUndefined()
	})
})
