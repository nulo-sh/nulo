import { describe, expect, test } from "vitest"
import { registrationMeters } from "./connected-app-helpers"

const use = (used: number, limit: number, networkUsed: number) => ({ used, limit, networkUsed, networkTotal: 128 })

describe("registrationMeters", () => {
	test("with room: what each has left, nothing hatched", () => {
		expect(registrationMeters(use(30, 32, 41))).toEqual({
			app: { value: 30, max: 32, blocked: 0, status: "2 left", valueText: "30 of 32 used, 2 left" },
			network: { value: 41, max: 128, blocked: 0, status: "87 left", valueText: "41 of 128 used, 87 left" },
		})
	})

	test("the app used up: its status and its reading say so; the network keeps its own", () => {
		const { app, network } = registrationMeters(use(32, 32, 43))
		expect(app).toEqual({ value: 32, max: 32, blocked: 0, status: "Used up", valueText: "32 of 32 used, used up" })
		expect(network.status).toBe("85 left")
	})

	test("the network's 128 used: the app's rest is hatched, none left, and the network reads used up", () => {
		expect(registrationMeters(use(30, 32, 128))).toEqual({
			app: {
				value: 30,
				max: 32,
				blocked: 2,
				status: "0 left",
				valueText: "30 of 32 used, none left while the network's 128 are used",
			},
			network: { value: 128, max: 128, blocked: 0, status: "Used up", valueText: "128 of 128 used, used up" },
		})
	})

	test("less room on the network than in the app: the status counts only what it can use, the rest is hatched", () => {
		const { app } = registrationMeters(use(20, 64, 118))
		expect(app).toEqual({ value: 20, max: 64, blocked: 34, status: "10 left", valueText: "20 of 64 used, 10 left" })
	})

	test("an app past a lowered limit keeps its true figures and reads used up", () => {
		const { app } = registrationMeters(use(45, 32, 60))
		expect(app).toEqual({ value: 45, max: 32, blocked: 0, status: "Used up", valueText: "45 of 32 used, used up" })
	})
})
