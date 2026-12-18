import { describe, expect, test } from "vitest"
import { artifactOracleMajor, artifactStorageSlots } from "./artifact-facts"

const slot = (n: number) => ({
	fields: [{ name: "slot", value: { kind: "integer", sign: false, value: n.toString(16).padStart(64, "0") } }],
	kind: "struct",
})
const layout = (name: string, slots: Record<string, number>) => ({
	name: `STORAGE_LAYOUT_${name}`,
	value: {
		fields: [
			{ name: "contract_name", value: { kind: "string", value: name } },
			{
				name: "fields",
				value: { fields: Object.entries(slots).map(([field, n]) => ({ name: field, value: slot(n) })), kind: "struct" },
			},
		],
		kind: "struct",
	},
})
const version = (major: string) => ({
	path: "/deps/aztec/src/oracle/version.nr",
	source: `pub global ORACLE_VERSION_MAJOR: Field = ${major};`,
})
const artifact = (over: Record<string, unknown> = {}) => ({
	name: "Token",
	file_map: { "1": version("33"), "2": { path: "/src/main.nr", source: "contract Token {}" } },
	outputs: { globals: { storage: [layout("Imported", { symbol: 1 }), layout("Token", { name: 1, symbol: 3, decimals: 5 })] } },
	...over,
})

describe("artifact facts", () => {
	test("reads the oracle major and the slots of the file's own contract", () => {
		expect(artifactOracleMajor(artifact())).toBe(33)
		expect(Object.fromEntries(artifactStorageSlots(artifact()) ?? [])).toEqual({ name: 1, symbol: 3, decimals: 5 })
	})

	test.each([
		["no version.nr", { file_map: { "2": { path: "/src/main.nr", source: "" } } }],
		["two version.nr", { file_map: { "1": version("33"), "2": { ...version("34"), path: "/x/aztec/src/oracle/version.nr" } } }],
		["a version.nr with no major", { file_map: { "1": { ...version("33"), source: "pub global X: Field = 1;" } } }],
	])("reads no oracle major from a file with %s", (_, over) => {
		expect(artifactOracleMajor(artifact(over))).toBeUndefined()
	})

	test.each([
		["no layout of its own contract", { name: "Other" }],
		[
			"a slot that is not an integer",
			{
				outputs: {
					globals: {
						storage: [layout("Token", {})].map((l) => ({
							...l,
							value: {
								fields: [
									{
										name: "fields",
										value: {
											fields: [
												{
													name: "symbol",
													value: { fields: [{ name: "slot", value: { kind: "string", value: "3" } }] },
												},
											],
										},
									},
								],
							},
						})),
					},
				},
			},
		],
		["no outputs", { outputs: undefined }],
	])("reads no slots from a file with %s", (_, over) => {
		expect(artifactStorageSlots(artifact(over))).toBeUndefined()
	})
})
