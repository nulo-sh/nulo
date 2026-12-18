import { BUNDLED_TOKEN_CLASS_IDS } from "@nulo/token-list"
import { describe, expect, test } from "vitest"
import { isValidatedTokenClass } from "./token-class"

describe("isValidatedTokenClass", () => {
	const bundled = BUNDLED_TOKEN_CLASS_IDS[0] ?? ""

	test("a bundled class is in, in either case", () => {
		expect(isValidatedTokenClass(bundled)).toBe(true)
		expect(isValidatedTokenClass(`0x${bundled.slice(2).toUpperCase()}`)).toBe(true)
	})

	test("a listed class the active store runs from its signed file is in; outside that set it is out", () => {
		const listed = `0x${"2a".repeat(32)}`
		expect(isValidatedTokenClass(listed, [listed])).toBe(true)
		expect(isValidatedTokenClass(`0x${listed.slice(2).toUpperCase()}`, [listed])).toBe(true)
		expect(isValidatedTokenClass(listed, [])).toBe(false)
		expect(isValidatedTokenClass(undefined, [listed])).toBe(false)
	})

	test("another class, and a row with none, are out", () => {
		expect(isValidatedTokenClass(`0x${"1".repeat(64)}`)).toBe(false)
		expect(isValidatedTokenClass(undefined)).toBe(false)
	})
})
