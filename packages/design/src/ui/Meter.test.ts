import { mount } from "@vue/test-utils"
import { describe, expect, test } from "vitest"
import Meter from "./Meter.vue"

const STUBS = { Icon: { template: '<i data-testid="stub-icon" :data-name="name" />', props: ["name", "size", "color"] } }

const mountMeter = (props: Record<string, unknown>) =>
	mount(Meter, {
		props: { label: "This app", status: "2 left", valueText: "30 of 32 used, 2 left", value: 30, max: 32, testid: "m", ...props },
		global: { stubs: STUBS },
	})

const bar = (w: ReturnType<typeof mountMeter>) => w.find('[role="meter"]')
const status = (w: ReturnType<typeof mountMeter>) => w.find('[role="status"]')
const glyph = (w: ReturnType<typeof mountMeter>) => w.find('[data-testid="stub-icon"]')
const fill = (w: ReturnType<typeof mountMeter>) => bar(w).findAll("span")[0]
const hatch = (w: ReturnType<typeof mountMeter>) => bar(w).findAll("span")[1]

describe("Meter", () => {
	test("with room: a meter named by its label, the status in plain text, no glyph and no hatch", () => {
		const w = mountMeter({})
		const id = bar(w).attributes("aria-labelledby")
		expect(w.find(`[id="${id}"]`).text()).toBe("This app")
		expect(bar(w).attributes()).toMatchObject({
			"aria-valuemin": "0",
			"aria-valuemax": "32",
			"aria-valuenow": "30",
			"aria-valuetext": "30 of 32 used, 2 left",
		})
		expect(fill(w).attributes("style")).toContain("width: 93.75%")
		expect(fill(w).classes().join(" ")).not.toMatch(/fill_full/)
		expect(status(w).text()).toBe("2 left")
		expect(status(w).classes().join(" ")).not.toMatch(/danger/)
		expect(glyph(w).exists()).toBe(false)
		expect(hatch(w)).toBeUndefined()
	})

	test("full: a red bar, a crossed square hidden from screen readers, the status in danger text", () => {
		const w = mountMeter({ value: 32, status: "Used up", valueText: "32 of 32 used, used up" })
		expect(fill(w).classes().join(" ")).toMatch(/fill_full/)
		expect(fill(w).attributes("style")).toContain("width: 100%")
		expect(glyph(w).attributes()).toMatchObject({ "data-name": "square-cross", "aria-hidden": "true" })
		expect(status(w).classes().join(" ")).toMatch(/danger/)
		expect(status(w).text()).toBe("Used up")
	})

	test("past its limit: the bar and its value stop at full", () => {
		const w = mountMeter({ value: 45, status: "Used up", valueText: "45 of 32 used, used up" })
		expect(bar(w).attributes("aria-valuenow")).toBe("32")
		expect(fill(w).attributes("style")).toContain("width: 100%")
		expect(glyph(w).attributes("data-name")).toBe("square-cross")
		expect(hatch(w)).toBeUndefined()
	})

	test("a rest that cannot be used is hatched at the end, with a lock and the status in danger text", () => {
		const w = mountMeter({ blocked: 2, status: "0 left" })
		expect(fill(w).classes().join(" ")).not.toMatch(/fill_full/)
		expect(hatch(w).classes().join(" ")).toMatch(/blocked/)
		expect(hatch(w).attributes("style")).toContain("width: 6.25%")
		expect(glyph(w).attributes()).toMatchObject({ "data-name": "lock", "aria-hidden": "true" })
		expect(status(w).classes().join(" ")).toMatch(/danger/)
	})

	test("part of the rest blocked: hatched, but no glyph and plain text while some is left", () => {
		const w = mountMeter({ value: 20, max: 64, blocked: 10, status: "34 left" })
		expect(hatch(w).attributes("style")).toContain("width: 15.625%")
		expect(glyph(w).exists()).toBe(false)
		expect(status(w).classes().join(" ")).not.toMatch(/danger/)
	})

	test("a blocked part larger than the rest is hatched only up to the end", () => {
		const w = mountMeter({ value: 30, max: 32, blocked: 50, status: "0 left" })
		expect(hatch(w).attributes("style")).toContain("width: 6.25%")
	})

	test("the testid names the row, the bar and the status; without one, none is set", () => {
		const w = mountMeter({ testid: "connected-app-registrations-app" })
		expect(w.attributes("data-testid")).toBe("connected-app-registrations-app")
		expect(bar(w).attributes("data-testid")).toBe("connected-app-registrations-app-meter")
		expect(status(w).attributes("data-testid")).toBe("connected-app-registrations-app-status")
		const bare = mountMeter({ testid: undefined })
		expect(bare.find("[data-testid]").exists()).toBe(false)
	})

	test("two meters on a page are each named by their own label", () => {
		const w = mount(
			{
				components: { Meter },
				template: `<div><Meter label="This app" :value="1" :max="32" status="31 left" valueText="a" /><Meter label="All your apps" :value="1" :max="128" status="127 left" valueText="b" /></div>`,
			},
			{ global: { stubs: STUBS } },
		)
		const ids = w.findAll('[role="meter"]').map((m) => m.attributes("aria-labelledby"))
		expect(new Set(ids).size).toBe(2)
		expect(ids.map((id) => w.find(`[id="${id}"]`).text())).toEqual(["This app", "All your apps"])
	})

	test("the status region stays mounted as the word changes, so a change is announced", async () => {
		const w = mountMeter({})
		const region = status(w).element
		await w.setProps({ value: 32, status: "Used up" })
		expect(status(w).element).toBe(region)
		expect(status(w).text()).toBe("Used up")
	})
})
