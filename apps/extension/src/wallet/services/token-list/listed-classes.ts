/**
 * The device's record of which file each listed contract class had: a pair enters only after the PXE
 * host verified that file against the signed entry, and is never replaced, so a later list cannot
 * move a class to another file. Public data, shared by every profile.
 */
import type { ListedClass } from "@nulo/token-list"
import { isObjectLike } from "@nulo/wallet-core/utils"

/** ValueStorage key of the record. */
export const LISTED_CLASSES_STORAGE_KEY = "nulo:core:listed-classes"

/** The record never evicts: past this many classes a new one is not admitted. */
export const MAX_RECORDED_CLASSES = 256

export type RecordedClass = { sha256: string; bytes: number; keyId: string }
export type ListedClassesRecord = { classes: Record<string, RecordedClass> }

const CLASS_ID = /^0x[0-9a-f]{64}$/
const SHA256 = /^[0-9a-f]{64}$/

function decodeRecorded(value: unknown): RecordedClass | undefined {
	if (!isObjectLike(value)) return undefined
	const { sha256, bytes, keyId } = value
	const ok = typeof sha256 === "string" && SHA256.test(sha256) && Number.isSafeInteger(bytes) && (bytes as number) > 0
	return ok && typeof keyId === "string" && keyId !== "" ? { sha256, bytes: bytes as number, keyId } : undefined
}

/** Storage is writable by every extension page: a malformed pair reads as absent, and past the cap
 *  the first pairs in key order are kept. */
export function decodeListedClassesRecord(raw: unknown): ListedClassesRecord {
	const classes: Record<string, RecordedClass> = {}
	const stored = isObjectLike(raw) && isObjectLike(raw.classes) ? raw.classes : {}
	for (const [classId, value] of Object.entries(stored)) {
		const recorded = decodeRecorded(value)
		if (recorded && CLASS_ID.test(classId) && Object.keys(classes).length < MAX_RECORDED_CLASSES) classes[classId] = recorded
	}
	return { classes }
}

/** The record without the pairs a key no release pins any more introduced. */
export function withoutUnpinned(record: ListedClassesRecord, pinnedKeyIds: readonly string[]): ListedClassesRecord {
	return { classes: Object.fromEntries(Object.entries(record.classes).filter(([, pair]) => pinnedKeyIds.includes(pair.keyId))) }
}

/** The list's classes the wallet acts on: one whose recorded file differs is dropped, as is a class
 *  the full record has no room for. The tokens of a dropped class are skipped with it. */
export function admittedClasses(classes: readonly ListedClass[], record: ListedClassesRecord): ListedClass[] {
	const room = MAX_RECORDED_CLASSES - Object.keys(record.classes).length
	let unrecorded = 0
	return classes.filter((entry) => {
		const recorded = record.classes[entry.classId]
		if (recorded) return recorded.sha256 === entry.sha256 && recorded.bytes === entry.bytes
		return ++unrecorded <= room
	})
}

/** The record with `pair` added, when it is a file the admitted list names under its own key and the
 *  class is not yet recorded; else undefined. */
export function recordingOf(
	record: ListedClassesRecord,
	pair: { classId: string; sha256: string; bytes: number; keyId: string },
	admitted: readonly ListedClass[],
	keyId: string,
): ListedClassesRecord | undefined {
	const named = admitted.some((entry) => entry.classId === pair.classId && entry.sha256 === pair.sha256 && entry.bytes === pair.bytes)
	const full = Object.keys(record.classes).length >= MAX_RECORDED_CLASSES
	if (!named || pair.keyId !== keyId || record.classes[pair.classId] || full) return undefined
	return { classes: { ...record.classes, [pair.classId]: { sha256: pair.sha256, bytes: pair.bytes, keyId } } }
}
