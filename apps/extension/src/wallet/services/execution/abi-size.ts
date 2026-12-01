import type { AbiType } from "@aztec-labs/stdlib/abi"

const MAX_TYPE_DEPTH = 32
const UNBOUNDED: AbiSize = { nodes: Number.POSITIVE_INFINITY, keyChars: Number.POSITIVE_INFINITY }

/** What a value of a type decodes into, one copy per array slot: its values, containers included,
 *  and the characters its struct keys serialize to, escapes included, which a serialized value
 *  repeats in every slot. */
export type AbiSize = { readonly nodes: number; readonly keyChars: number }

/**
 * The size of what `decodeFromAbi` allocates for `type`, taken on the type before decoding: the ABI,
 * not the field count, sets it (an array of empty structs needs zero fields). A type the decoder
 * cannot hold faithfully measures as unbounded: one nested past the depth bound, an array length
 * that is not a whole number (the decoder's `i < length` loop runs past a fraction), or a struct key
 * `__proto__` (the decoder assigns keys on a plain object, so that one replaces its prototype).
 */
export function abiSize(type: AbiType, depth = 0): AbiSize {
	if (depth > MAX_TYPE_DEPTH) return UNBOUNDED
	switch (type.kind) {
		case "array": {
			if (!Number.isSafeInteger(type.length) || type.length < 0) return UNBOUNDED
			const item = abiSize(type.type, depth + 1)
			return { nodes: 1 + Math.max(1, type.length) * item.nodes, keyChars: Math.max(1, type.length) * item.keyChars }
		}
		case "tuple":
			return sum(type.fields.map((field) => abiSize(field, depth + 1)))
		case "struct": {
			if (type.fields.some((field) => field.name === "__proto__")) return UNBOUNDED
			const values = sum(type.fields.map((field) => abiSize(field.type, depth + 1)))
			return {
				nodes: values.nodes,
				keyChars: values.keyChars + type.fields.reduce((n, field) => n + JSON.stringify(field.name).length, 0),
			}
		}
		default:
			return { nodes: 1, keyChars: 0 }
	}
}

function sum(parts: readonly AbiSize[]): AbiSize {
	return parts.reduce((total, part) => ({ nodes: total.nodes + part.nodes, keyChars: total.keyChars + part.keyChars }), {
		nodes: 1,
		keyChars: 0,
	})
}
