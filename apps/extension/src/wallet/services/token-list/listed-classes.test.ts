import type { ListedClass } from "@nulo/token-list"
import { describe, expect, test } from "vitest"
import {
	type ListedClassesRecord,
	MAX_RECORDED_CLASSES,
	admittedClasses,
	decodeListedClassesRecord,
	recordingOf,
	withoutUnpinned,
} from "./listed-classes"

const id = (n: number) => `0x${n.toString(16).padStart(64, "0")}`
const klass = (n: number, sha256 = "ab".repeat(32)): ListedClass => ({ classId: id(n), sha256, bytes: 1000, oracleMajor: 33 })
const full = (): ListedClassesRecord => ({
	classes: Object.fromEntries(
		Array.from({ length: MAX_RECORDED_CLASSES }, (_, i) => [id(1000 + i), { sha256: "cd".repeat(32), bytes: 1, keyId: "nulo-ci-1" }]),
	),
})

describe("the listed-class record", () => {
	test("a planted value reads as absent pairs, never as a pin", () => {
		expect(decodeListedClassesRecord("x")).toEqual({ classes: {} })
		const raw = {
			classes: {
				[id(1)]: { sha256: "ab".repeat(32), bytes: 1000, keyId: "nulo-ci-1" },
				[id(2)]: { sha256: "AB".repeat(32), bytes: 1000, keyId: "nulo-ci-1" },
				nope: { sha256: "ab".repeat(32), bytes: 1000, keyId: "nulo-ci-1" },
				[id(3)]: { sha256: "ab".repeat(32), bytes: -1, keyId: "nulo-ci-1" },
			},
		}
		expect(Object.keys(decodeListedClassesRecord(raw).classes)).toEqual([id(1)])
	})

	test("a class recorded with another file is dropped from the list; one with the same file is kept", () => {
		const record = { classes: { [id(1)]: { sha256: "ab".repeat(32), bytes: 1000, keyId: "nulo-ci-1" } } }
		expect(admittedClasses([klass(1, "ef".repeat(32)), klass(2)], record)).toEqual([klass(2)])
		expect(admittedClasses([klass(1)], record)).toEqual([klass(1)])
	})

	test("records only a file the admitted list names under its own key, once, and never past the cap", () => {
		const pair = { classId: id(1), sha256: "ab".repeat(32), bytes: 1000, keyId: "nulo-ci-1" }
		const once = recordingOf({ classes: {} }, pair, [klass(1)], "nulo-ci-1")
		expect(once?.classes[id(1)]).toEqual({ sha256: pair.sha256, bytes: 1000, keyId: "nulo-ci-1" })
		expect(recordingOf(once as ListedClassesRecord, pair, [klass(1)], "nulo-ci-1")).toBeUndefined()
		expect(recordingOf({ classes: {} }, { ...pair, sha256: "ef".repeat(32) }, [klass(1)], "nulo-ci-1")).toBeUndefined()
		expect(recordingOf({ classes: {} }, pair, [klass(1)], "nulo-recovery-1")).toBeUndefined()
		expect(recordingOf(full(), pair, [klass(1)], "nulo-ci-1")).toBeUndefined()
	})

	test("at the cap a new class is not admitted and nothing is evicted; a recorded one still is", () => {
		const record = full()
		expect(admittedClasses([klass(1), klass(1000, "cd".repeat(32))], record).map((c) => c.classId)).toEqual([])
		expect(admittedClasses([{ ...klass(1000, "cd".repeat(32)), bytes: 1 }], record)).toHaveLength(1)
		expect(Object.keys(record.classes)).toHaveLength(MAX_RECORDED_CLASSES)
	})

	test("a key no release pins any more takes its pairs with it", () => {
		const record = {
			classes: {
				[id(1)]: { sha256: "ab".repeat(32), bytes: 1000, keyId: "leaked-1" },
				[id(2)]: { sha256: "ab".repeat(32), bytes: 1000, keyId: "nulo-ci-1" },
			},
		}
		expect(Object.keys(withoutUnpinned(record, ["nulo-ci-1"]).classes)).toEqual([id(2)])
	})
})
