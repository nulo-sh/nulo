/**
 * Facts read from a raw contract artifact, the compiler's JSON as its npm release ships it, before any
 * loader or debug-info strip runs. No class id: that needs the Aztec hashes, which this leaf package
 * does not carry. Each reader returns `undefined` for a file it cannot read, never a guess.
 */

type Fields = Record<string, unknown>

const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value)

const ORACLE_VERSION_PATH = "/aztec/src/oracle/version.nr"
const ORACLE_MAJOR = /\bORACLE_VERSION_MAJOR: Field = (\d{1,5});/
const SLOT_HEX = /^[0-9a-f]{1,64}$/

/**
 * The oracle major the file's aztec-nr was compiled for, from the one `version.nr` in its `file_map`.
 * The PXE refuses a contract compiled for another major on its first execution, not at registration.
 */
export function artifactOracleMajor(raw: unknown): number | undefined {
	if (!isRecord(raw) || !isRecord(raw.file_map)) return undefined
	const sources = Object.values(raw.file_map).filter(
		(file): file is { path: string; source: string } =>
			isRecord(file) && typeof file.path === "string" && file.path.endsWith(ORACLE_VERSION_PATH) && typeof file.source === "string",
	)
	if (sources.length !== 1) return undefined
	const major = sources[0].source.match(ORACLE_MAJOR)?.[1]
	return major === undefined ? undefined : Number(major)
}

/** `{ fields: [{ name, value }] }`, a struct as the compiler's `outputs.globals` encodes it, by field name. */
function structFields(value: unknown): Map<string, unknown> | undefined {
	if (!isRecord(value) || !Array.isArray(value.fields)) return undefined
	const fields = new Map<string, unknown>()
	for (const field of value.fields) if (isRecord(field) && typeof field.name === "string") fields.set(field.name, field.value)
	return fields
}

/**
 * The storage slot of each state variable of the artifact's own contract (`name`), from the
 * `STORAGE_LAYOUT_<name>` global the compiler emits; a file carries the layouts of the contracts it
 * imports beside it.
 */
export function artifactStorageSlots(raw: unknown): Map<string, number> | undefined {
	if (!isRecord(raw) || typeof raw.name !== "string" || !isRecord(raw.outputs) || !isRecord(raw.outputs.globals)) return undefined
	const storage = raw.outputs.globals.storage
	if (!Array.isArray(storage)) return undefined
	const layouts = storage.filter((item) => isRecord(item) && item.name === `STORAGE_LAYOUT_${raw.name}`)
	if (layouts.length !== 1) return undefined
	const variables = structFields(structFields(layouts[0].value)?.get("fields"))
	if (!variables) return undefined
	const slots = new Map<string, number>()
	for (const [name, variable] of variables) {
		const slot = structFields(variable)?.get("slot")
		if (!isRecord(slot) || slot.kind !== "integer" || typeof slot.value !== "string" || !SLOT_HEX.test(slot.value)) return undefined
		const value = Number.parseInt(slot.value, 16)
		if (!Number.isSafeInteger(value)) return undefined
		slots.set(name, value)
	}
	return slots
}
