import type { AbiType } from "@aztec-labs/stdlib/abi"

/** Past this many leaves a type is no call or event the wallet decodes. */
export const MAX_DECODED_NODES = 1024
const MAX_TYPE_DEPTH = 32

/** How many leaves a value of `type` decodes into, one per array slot. The ABI, not the field count,
 *  sets what the decoder allocates (an array of empty structs needs zero fields), so the bound is
 *  taken on the type before decoding. A type nested past the depth bound counts as unbounded. */
export function abiNodes(type: AbiType, depth = 0): number {
	if (depth > MAX_TYPE_DEPTH) return Number.POSITIVE_INFINITY
	switch (type.kind) {
		case "array":
			return Math.max(1, type.length) * Math.max(1, abiNodes(type.type, depth + 1))
		case "tuple":
			return type.fields.reduce((n, f) => n + abiNodes(f, depth + 1), 1)
		case "struct":
			return type.fields.reduce((n, f) => n + abiNodes(f.type, depth + 1), 1)
		default:
			return 1
	}
}
