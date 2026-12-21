/**
 * Unit tests for the public `Transfer` event indexer and its class gate.
 *
 * Covers the gate's named scenarios: tag memo; fixture-page decode incl. `from`-sentinel variants;
 * malformed-log skip; NON-monotonic page rejection; cursor-beyond-checkpointed-tip rejection;
 * partial-page `scannedThrough`; empty-page `null`; `fromBlock` honored; cursor zod round-trip;
 * class id and Transfer selector pinned to independent literals; upgraded-class → gate-fails-closed
 * (node-direct).
 */
import { BlockNumber } from "@aztec-labs/foundation/branded-types"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import { AztecAddress } from "@aztec-labs/stdlib/aztec-address"
import { BlockHash } from "@aztec-labs/stdlib/block"
import type { AztecNode } from "@aztec-labs/stdlib/interfaces/client"
import type { LogResult } from "@aztec-labs/stdlib/logs"
import { TxHash } from "@aztec-labs/stdlib/tx"
import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"
import { type ContractArtifact, loadContractArtifact, type StructType } from "@aztec-labs/stdlib/abi"
import type { NoirCompiledContract } from "@aztec-labs/stdlib/noir"
import { resolvePackageAsset } from "@nulo/resolve-asset"
import { STANDARDS_TOKEN_FILES } from "./held-artifacts"
import type { ListedClassState } from "./listed-artifacts"
import {
	_resetPublicEventMemosForTests,
	fetchPublicTokenTransferEvents,
	getBundledTokenClassId,
	getPublicScanTips,
	getTransferEventMetadata,
	getTransferLogTag,
	PRIVATE_ADDRESS_MAGIC_VALUE,
	PublicEventCursorSchema,
	type PublicEventCursor,
	type ListedClassView,
	resolveTokenClassStatus,
} from "./public-events"

const CONTRACT = AztecAddress.fromBigIntUnsafe(0xc0ffeen).toString()
/** A pinned checkpoint hash for the dual-anchor class gate. Small field element. */
const CHECKPOINT_HASH = BlockHash.fromString(`0x${"0".repeat(62)}c1`).toString()

/** A well-formed `Transfer` log at a given position. `logData = [tag, from, to, amount]`. */
function makeLog(opts: {
	from: string
	to: string
	amount: bigint
	blockNumber: number
	txIndexWithinBlock: number
	logIndexWithinTx: number
	logData?: Fr[]
}): LogResult {
	const fromField = AztecAddress.fromStringUnsafe(opts.from).toField()
	const toField = AztecAddress.fromStringUnsafe(opts.to).toField()
	return {
		logData: opts.logData ?? [Fr.random(), fromField, toField, new Fr(opts.amount)],
		blockNumber: BlockNumber(opts.blockNumber),
		blockHash: BlockHash.random(),
		blockTimestamp: BigInt(1_700_000_000 + opts.blockNumber),
		txHash: TxHash.fromBigInt(BigInt(opts.blockNumber * 1000 + opts.txIndexWithinBlock)),
		txIndexWithinBlock: opts.txIndexWithinBlock,
		logIndexWithinTx: opts.logIndexWithinTx,
	} as LogResult
}

type ClassIds = { originalContractClassId: Fr; currentContractClassId: Fr }

const classes = (original: Fr, current: Fr = original): ClassIds => ({
	originalContractClassId: original,
	currentContractClassId: current,
})

/** Fake node serving a single page of logs, with configurable checkpointed tip. */
function makeNode(opts: {
	page?: LogResult[]
	checkpointed?: number
	finalized?: number
	onQuery?: (query: unknown) => void
	throwOnQuery?: Error
	contractInstance?: ClassIds | undefined
	/** Overrides `contractInstance` for the "checkpointed" anchor only (dual-anchor gate). */
	checkpointedInstance?: ClassIds | undefined
	getContractThrows?: boolean
	/** `getBlockHashMembershipWitness` result: truthy = the queried hash IS an archive member
	 *  (ancestor); `undefined` (default when unset & `membershipWitness` omitted) → non-member. */
	membershipWitness?: unknown
	onMembershipQuery?: (referenceBlock: unknown, blockHash: unknown) => void
	chainTips?: unknown
}): AztecNode {
	return {
		getBlockNumber: async (tip?: string) => {
			if (tip === "finalized") return BlockNumber(opts.finalized ?? 100)
			return BlockNumber(opts.checkpointed ?? 100)
		},
		getChainTips: async () => opts.chainTips,
		getBlockHashMembershipWitness: async (referenceBlock: unknown, blockHash: unknown) => {
			opts.onMembershipQuery?.(referenceBlock, blockHash)
			return opts.membershipWitness
		},
		getPublicLogsByTags: async (query: unknown) => {
			opts.onQuery?.(query)
			if (opts.throwOnQuery) throw opts.throwOnQuery
			return [opts.page ?? []]
		},
		getContract: async (_addr: unknown, anchor?: unknown) => {
			if (opts.getContractThrows) throw new Error("node RPC timeout")
			// "finalized" is the symbolic tag; the checkpointed anchor is now the pinned BlockHash object.
			if (anchor !== "finalized" && "checkpointedInstance" in opts) return opts.checkpointedInstance
			return opts.contractInstance
		},
	} as unknown as AztecNode
}

const ADDR_A = AztecAddress.fromBigIntUnsafe(0xa1n).toString()
const ADDR_B = AztecAddress.fromBigIntUnsafe(0xb2n).toString()
const ZERO_ADDR = AztecAddress.ZERO.toString()

// The tag + bundled-Token-class-id memos stay WARM across tests on purpose: each is a heavy bb.js
// Poseidon compute (the class id hashes every function in the Token artifact), and recomputing per
// test multiplied the bb.js load ~10× — which corrupted the shared bb.js WASM (`std::bad_cast`)
// under the concurrent full-suite run. The one reset-behavior test resets inline instead.

describe("getTransferLogTag (memo)", () => {
	test("returns the same memoized promise across calls", () => {
		const a = getTransferLogTag()
		const b = getTransferLogTag()
		expect(a).toBe(b)
	})

	test("resolves to a stable tag; reset yields an equal fresh tag", async () => {
		const first = await getTransferLogTag()
		_resetPublicEventMemosForTests()
		const second = await getTransferLogTag()
		expect(first.equals(second)).toBe(true)
	})
})

describe("PublicEventCursor zod round-trip", () => {
	test("parses a well-formed cursor and rejects negatives", () => {
		const cursor: PublicEventCursor = { blockNumber: 5, txIndexWithinBlock: 2, logIndexWithinTx: 1 }
		expect(PublicEventCursorSchema.parse(cursor)).toEqual(cursor)
		expect(() => PublicEventCursorSchema.parse({ blockNumber: -1, txIndexWithinBlock: 0, logIndexWithinTx: 0 })).toThrow()
	})
})

describe("fetchPublicTokenTransferEvents — decode", () => {
	test("decodes a full page incl. from-sentinel variants (pub, private, mint)", async () => {
		const page = [
			makeLog({ from: ADDR_A, to: ADDR_B, amount: 1000n, blockNumber: 2, txIndexWithinBlock: 0, logIndexWithinTx: 0 }),
			makeLog({
				from: PRIVATE_ADDRESS_MAGIC_VALUE,
				to: ADDR_B,
				amount: 42n,
				blockNumber: 2,
				txIndexWithinBlock: 1,
				logIndexWithinTx: 0,
			}),
			makeLog({ from: ZERO_ADDR, to: ADDR_B, amount: 7n, blockNumber: 3, txIndexWithinBlock: 0, logIndexWithinTx: 2 }),
		]
		const node = makeNode({ page, checkpointed: 10 })
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {})
		expect(result.events).toHaveLength(3)
		expect(result.events[0].from).toBe(ADDR_A)
		expect(result.events[0].to).toBe(ADDR_B)
		expect(result.events[0].amountRaw).toBe("1000")
		expect(result.events[1].from).toBe(PRIVATE_ADDRESS_MAGIC_VALUE)
		expect(result.events[2].from).toBe(ZERO_ADDR)
		expect(result.events[2].logIndexWithinTx).toBe(2)
	})

	test("empty page → scannedThrough null, hasMore false, dropped false (genuine EOF)", async () => {
		const node = makeNode({ page: [], checkpointed: 10 })
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {})
		expect(result.events).toEqual([])
		expect(result.scannedThrough).toBeNull()
		expect(result.hasMore).toBe(false)
		expect(result.dropped).toBe(false) // EOF, NOT a validator drop
	})

	test("partial page (< MAX) advances scannedThrough to the last log; hasMore false", async () => {
		const page = [
			makeLog({ from: ADDR_A, to: ADDR_B, amount: 1n, blockNumber: 4, txIndexWithinBlock: 0, logIndexWithinTx: 0 }),
			makeLog({ from: ADDR_A, to: ADDR_B, amount: 2n, blockNumber: 4, txIndexWithinBlock: 3, logIndexWithinTx: 1 }),
		]
		const node = makeNode({ page, checkpointed: 10 })
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {})
		expect(result.scannedThrough).toEqual({ blockNumber: 4, txIndexWithinBlock: 3, logIndexWithinTx: 1 })
		expect(result.hasMore).toBe(false)
	})

	test("exactly-full page (20 logs) → hasMore true", async () => {
		const page = Array.from({ length: 20 }, (_, i) =>
			makeLog({ from: ADDR_A, to: ADDR_B, amount: BigInt(i + 1), blockNumber: 5, txIndexWithinBlock: i, logIndexWithinTx: 0 }),
		)
		const node = makeNode({ page, checkpointed: 10 })
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {})
		expect(result.events).toHaveLength(20)
		expect(result.hasMore).toBe(true)
	})

	test("malformed individual log is skipped, valid ones kept; scannedThrough still advances", async () => {
		const good = makeLog({ from: ADDR_A, to: ADDR_B, amount: 1n, blockNumber: 6, txIndexWithinBlock: 0, logIndexWithinTx: 0 })
		// A log whose payload has too few fields to decode the struct.
		const bad = makeLog({
			from: ADDR_A,
			to: ADDR_B,
			amount: 1n,
			blockNumber: 6,
			txIndexWithinBlock: 1,
			logIndexWithinTx: 0,
			logData: [Fr.random()],
		})
		const node = makeNode({ page: [good, bad], checkpointed: 10 })
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {})
		expect(result.events).toHaveLength(1)
		expect(result.scannedThrough).toEqual({ blockNumber: 6, txIndexWithinBlock: 1, logIndexWithinTx: 0 })
	})
})

describe("fetchPublicTokenTransferEvents — hostile-page validation", () => {
	test("NON-monotonic page is dropped whole (no events, no advance)", async () => {
		const page = [
			makeLog({ from: ADDR_A, to: ADDR_B, amount: 1n, blockNumber: 5, txIndexWithinBlock: 2, logIndexWithinTx: 0 }),
			makeLog({ from: ADDR_A, to: ADDR_B, amount: 2n, blockNumber: 5, txIndexWithinBlock: 1, logIndexWithinTx: 0 }),
		]
		const node = makeNode({ page, checkpointed: 10 })
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {})
		expect(result.events).toEqual([])
		expect(result.scannedThrough).toBeNull()
		expect(result.dropped).toBe(true) // a DROP, not EOF — reconciliation must not treat it as complete
	})

	test.each<[string, [number, number, number], [number, number, number], boolean]>([
		["the block decides (lower block, higher tx and log)", [5, 0, 0], [4, 9, 9], false],
		["the tx index decides (same block, lower tx, higher log)", [5, 2, 0], [5, 1, 9], false],
		["the log index decides (same block and tx)", [5, 1, 3], [5, 1, 2], false],
		["equal positions", [5, 1, 3], [5, 1, 3], false],
		["a log-index-only increase", [5, 1, 3], [5, 1, 4], true],
	])("page ordering: %s", async (_name, [b1, t1, l1], [b2, t2, l2], kept) => {
		const page = [
			makeLog({ from: ADDR_A, to: ADDR_B, amount: 1n, blockNumber: b1, txIndexWithinBlock: t1, logIndexWithinTx: l1 }),
			makeLog({ from: ADDR_A, to: ADDR_B, amount: 2n, blockNumber: b2, txIndexWithinBlock: t2, logIndexWithinTx: l2 }),
		]
		const result = await fetchPublicTokenTransferEvents(makeNode({ page, checkpointed: 10 }), CONTRACT, {})
		expect(result.dropped).toBe(!kept)
		expect(result.events).toHaveLength(kept ? 2 : 0)
	})

	test("first log at/before afterCursor is rejected (whole page dropped)", async () => {
		const page = [makeLog({ from: ADDR_A, to: ADDR_B, amount: 1n, blockNumber: 5, txIndexWithinBlock: 0, logIndexWithinTx: 0 })]
		const node = makeNode({ page, checkpointed: 10 })
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {
			afterCursor: { blockNumber: 5, txIndexWithinBlock: 0, logIndexWithinTx: 0 },
		})
		expect(result.events).toEqual([])
		expect(result.scannedThrough).toBeNull()
		expect(result.dropped).toBe(true)
	})

	test("cursor/log beyond the checkpointed tip is rejected (whole page dropped)", async () => {
		const page = [makeLog({ from: ADDR_A, to: ADDR_B, amount: 1n, blockNumber: 99, txIndexWithinBlock: 0, logIndexWithinTx: 0 })]
		const node = makeNode({ page, checkpointed: 10 })
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {})
		expect(result.events).toEqual([])
		expect(result.scannedThrough).toBeNull()
		expect(result.dropped).toBe(true)
	})

	test("a referenceBlock-reorg throw propagates (reorg detection, not swallowed)", async () => {
		const node = makeNode({ checkpointed: 10, throwOnQuery: new Error("referenceBlock reorged out") })
		await expect(fetchPublicTokenTransferEvents(node, CONTRACT, { referenceBlock: BlockHash.random().toString() })).rejects.toThrow(
			/reorged out/,
		)
	})
})

describe("fetchPublicTokenTransferEvents — query construction", () => {
	test("fromBlock is honored and toBlock = checkpointed + 1 (exclusive)", async () => {
		let captured: { fromBlock?: number; toBlock?: number } | undefined
		const node = makeNode({
			page: [],
			checkpointed: 42,
			onQuery: (q) => {
				captured = q as { fromBlock?: number; toBlock?: number }
			},
		})
		await fetchPublicTokenTransferEvents(node, CONTRACT, { fromBlock: 7 })
		expect(Number(captured?.fromBlock)).toBe(7)
		expect(Number(captured?.toBlock)).toBe(43)
	})

	test("a PINNED toBlock (< checkpointed) bounds the query to it, not the live checkpointed", async () => {
		// The whole multi-page scan must page against ONE fixed tip.
		let captured: { toBlock?: number } | undefined
		const node = makeNode({ page: [], checkpointed: 100, onQuery: (q) => (captured = q as { toBlock?: number }) })
		await fetchPublicTokenTransferEvents(node, CONTRACT, { toBlock: 60 })
		expect(Number(captured?.toBlock)).toBe(61) // exclusive: pinned 60 + 1
	})

	test("a PINNED toBlock ABOVE the node's checkpointed → DEFERRED (dropped), no truncated query", async () => {
		// The old code clamped to checkpointed and scanned a truncated window — during reconciliation
		// that EOFs early and DELETES canonical records in the unscanned tail. Now we defer instead.
		let queried = false
		const node = makeNode({
			page: [],
			checkpointed: 40,
			onQuery: () => {
				queried = true
			},
		})
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, { toBlock: 999 })
		expect(result.dropped).toBe(true)
		expect(result.scannedThrough).toBeNull()
		expect(queried).toBe(false) // never issued the truncated query
	})

	test("a log beyond the PINNED toBlock (but ≤ checkpointed) drops the page", async () => {
		const page = [makeLog({ from: ADDR_A, to: ADDR_B, amount: 1n, blockNumber: 70, txIndexWithinBlock: 0, logIndexWithinTx: 0 })]
		const node = makeNode({ page, checkpointed: 100 })
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, { toBlock: 60 })
		expect(result.events).toEqual([])
		expect(result.scannedThrough).toBeNull()
		expect(result.dropped).toBe(true)
	})
})

describe("fetchPublicTokenTransferEvents — boundary-ancestry probe", () => {
	test("member witness → returns empty (no log query); queries membership with (referenceBlock, boundaryHash)", async () => {
		let logQueried = false
		let membershipArgs: { ref?: unknown; hash?: unknown } = {}
		const node = makeNode({
			checkpointed: 100,
			membershipWitness: { leafIndex: 5n }, // truthy → the boundary IS an ancestor of the checkpoint
			onQuery: () => {
				logQueried = true
			},
			onMembershipQuery: (ref, hash) => {
				membershipArgs = { ref, hash }
			},
		})
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {
			referenceBlock: BlockHash.random().toString(),
			verifyAncestorHash: BlockHash.random().toString(),
		})
		expect(result).toEqual({ events: [], scannedThrough: null, hasMore: false, dropped: false })
		expect(logQueried).toBe(false) // pure verification — no getPublicLogsByTags
		expect(membershipArgs.ref).toBeDefined()
		expect(membershipArgs.hash).toBeDefined()
	})

	test("NON-member (undefined witness) → THROWS (boundary is on a different fork than the checkpoint)", async () => {
		const node = makeNode({ checkpointed: 100, membershipWitness: undefined })
		await expect(
			fetchPublicTokenTransferEvents(node, CONTRACT, {
				referenceBlock: BlockHash.random().toString(),
				verifyAncestorHash: BlockHash.random().toString(),
			}),
		).rejects.toThrow(/not an ancestor/)
	})

	test("IDENTITY (anchor == reference) → ok WITHOUT a membership query (a block is not a member of its own archive)", async () => {
		// The caught-up-on-a-quiet-chain shape: the scanner's anchor IS the current checkpoint.
		// The node returns NO witness for a block against itself (verified live on Alpha), so
		// without the short-circuit every quiet poll tick threw a spurious "reorg" and ran a
		// full reconciliation until the chain advanced.
		let membershipQueried = false
		const node = makeNode({ checkpointed: 100, membershipWitness: undefined })
		const original = node.getBlockHashMembershipWitness
		node.getBlockHashMembershipWitness = (...queryArgs: Parameters<typeof original>) => {
			membershipQueried = true
			return original(...queryArgs)
		}
		const same = BlockHash.random().toString()
		const result = await fetchPublicTokenTransferEvents(node, CONTRACT, {
			referenceBlock: same,
			verifyAncestorHash: same,
		})
		expect(result).toEqual({ events: [], scannedThrough: null, hasMore: false, dropped: false })
		expect(membershipQueried).toBe(false)
	})

	test("verifyAncestorHash without a referenceBlock anchor → throws (misuse guard)", async () => {
		const node = makeNode({ checkpointed: 100, membershipWitness: { leafIndex: 1n } })
		await expect(fetchPublicTokenTransferEvents(node, CONTRACT, { verifyAncestorHash: BlockHash.random().toString() })).rejects.toThrow(
			/requires a referenceBlock/,
		)
	})
})

describe("getPublicScanTips", () => {
	const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`
	const tip = (number: unknown, h: unknown = hash(Number(number))) => ({ number, hash: h })
	const chainTips = (finalized: unknown, checkpointed: unknown, proposed: unknown) => ({
		proposed,
		checkpointed: { block: checkpointed, checkpoint: tip(1) },
		proven: { block: checkpointed, checkpoint: tip(1) },
		finalized: { block: finalized, checkpoint: tip(1) },
	})

	test("reads every tip from one getChainTips reply", async () => {
		const node = makeNode({ chainTips: chainTips(tip(12), tip(30), tip(31)) })
		expect(await getPublicScanTips(node)).toEqual({
			checkpointedBlockNumber: 30,
			checkpointedBlockHash: hash(30),
			finalizedBlockNumber: 12,
			proposedBlockHash: hash(31),
		})
	})

	test("refuses a tip number that is not a block number", async () => {
		const node = makeNode({ chainTips: chainTips(tip(-1, hash(1)), tip(30), tip(31)) })
		await expect(getPublicScanTips(node)).rejects.toThrow(/finalized tip number refused/)
	})

	test("refuses a tip hash that is not 32-byte hex", async () => {
		const node = makeNode({ chainTips: chainTips(tip(12), tip(30), tip(31, "0x31")) })
		await expect(getPublicScanTips(node)).rejects.toThrow(/proposed tip hash refused/)
	})

	test("refuses tips out of order", async () => {
		const finalizedAhead = makeNode({ chainTips: chainTips(tip(31), tip(30), tip(31)) })
		await expect(getPublicScanTips(finalizedAhead)).rejects.toThrow(/out of order/)
		const checkpointedAhead = makeNode({ chainTips: chainTips(tip(12), tip(32), tip(31)) })
		await expect(getPublicScanTips(checkpointedAhead)).rejects.toThrow(/out of order/)
	})
})

describe("class gate", () => {
	// The class every listed token runs; `held-artifacts.test.ts` pins the file to the same id.
	test("the gate admits the held aztec-standards 6.0.0 Token class", async () => {
		expect((await getBundledTokenClassId()).toString()).toBe("0x2ff0939914ff64bd3f7979926dbe8cf3332bc2fee55928bf3cc9ca802568ea9f")
	})

	test("standard token (current class == bundled) → standard", async () => {
		const bundled = await getBundledTokenClassId()
		const node = makeNode({ contractInstance: classes(bundled) })
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH)).toBe("standard")
	})

	test("upgraded/foreign class (current class != bundled) → non-standard (node-direct)", async () => {
		const bundled = await getBundledTokenClassId()
		const node = makeNode({ contractInstance: classes(bundled, Fr.random()) })
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH)).toBe("non-standard")
	})

	test("unresolvable contract (node returns undefined) → unresolved (fail closed)", async () => {
		const node = makeNode({ contractInstance: undefined })
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH)).toBe("unresolved")
	})

	test("node getContract throw → unresolved (transient, fail closed, not cached)", async () => {
		const node = makeNode({ getContractThrows: true })
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH)).toBe("unresolved")
	})

	test("standard at finalized but MALICIOUS at checkpointed → non-standard (dual-anchor)", async () => {
		const bundled = await getBundledTokenClassId()
		const node = makeNode({
			contractInstance: classes(bundled), // finalized: still the standard Token
			checkpointedInstance: classes(bundled, Fr.random()), // checkpointed: upgraded to a foreign class
		})
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH)).toBe("non-standard")
	})

	test("unresolvable at checkpointed (undefined) → unresolved (fail closed at either anchor)", async () => {
		const bundled = await getBundledTokenClassId()
		const node = makeNode({
			contractInstance: classes(bundled),
			checkpointedInstance: undefined,
		})
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH)).toBe("unresolved")
	})

	test("bundled class at BOTH anchors → standard", async () => {
		const bundled = await getBundledTokenClassId()
		const node = makeNode({
			contractInstance: classes(bundled),
			checkpointedInstance: classes(bundled),
		})
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH)).toBe("standard")
	})

	test.each([
		{ at: "both anchors", checkpointedOnly: false },
		{ at: "the checkpoint only", checkpointedOnly: true },
	])("the original class must be the bundled one too, at $at → non-standard", async ({ checkpointedOnly }) => {
		const bundled = await getBundledTokenClassId()
		const foreignOriginal = classes(Fr.random(), bundled)
		const node = makeNode({
			contractInstance: checkpointedOnly ? classes(bundled) : foreignOriginal,
			checkpointedInstance: foreignOriginal,
		})
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH)).toBe("non-standard")
	})
})

describe("class gate over a listed class", () => {
	const LISTED = Fr.random()
	const tokenFile = resolvePackageAsset(STANDARDS_TOKEN_FILES.pkg, STANDARDS_TOKEN_FILES.artifact, { from: import.meta.url })
	const bundledFile = () => loadContractArtifact(JSON.parse(readFileSync(tokenFile, "utf8")) as NoirCompiledContract)
	const view = (state: ListedClassState, artifact?: ContractArtifact): ListedClassView => ({
		state: (id) => (id === LISTED.toString() ? state : "unlisted"),
		artifact: (id) => (id === LISTED.toString() && state === "verified" ? artifact : undefined),
	})

	test("a verified listed class that emits the bundled Transfer is admitted; one whose Transfer differs is not", async () => {
		const node = makeNode({ contractInstance: classes(LISTED) })
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH, undefined, view("verified", bundledFile()))).toBe("standard")
		const other = bundledFile()
		const transfer = other.outputs.structs.events?.find((e) => e.kind === "struct" && e.path === "Token::Transfer") as StructType
		transfer.fields = transfer.fields.slice(1)
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH, undefined, view("verified", other))).toBe("non-standard")
	})

	test("an original class other than the current one is refused, even when both are admitted", async () => {
		const bundled = await getBundledTokenClassId()
		const node = makeNode({ contractInstance: classes(LISTED, bundled) })
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH, undefined, view("verified", bundledFile()))).toBe(
			"non-standard",
		)
	})

	test("two admitted classes at the two anchors are refused", async () => {
		const bundled = await getBundledTokenClassId()
		const node = makeNode({ contractInstance: classes(bundled), checkpointedInstance: classes(LISTED) })
		expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH, undefined, view("verified", bundledFile()))).toBe(
			"non-standard",
		)
	})

	test.each(["pending", "failed"] as const)(
		"a listed class whose file is %s is unresolved, never the cacheable non-standard",
		async (state) => {
			const node = makeNode({ contractInstance: classes(LISTED) })
			expect(await resolveTokenClassStatus(node, CONTRACT, CHECKPOINT_HASH, undefined, view(state))).toBe("unresolved")
		},
	)
})

describe("Transfer event metadata", () => {
	// The selector of `Transfer((Field),(Field),u128)`, which every listed token emits: the log tag
	// derives from it, and the decoder reads the fields in this order.
	test("the bundled Token's ABI yields the Transfer selector 0x70a1894e and field order", async () => {
		const { selector, fieldNames } = await getTransferEventMetadata()
		expect(selector.toString()).toBe("0x70a1894e")
		expect(fieldNames).toEqual(["from", "to", "amount"])
	})

	// A static import cannot take its path from the record, so the pins would otherwise follow the
	// record while the scanner read another file.
	test("the scanner imports the Token file the held-artifact pins read", () => {
		const source = readFileSync(new URL("./public-events.ts", import.meta.url), "utf8")
		expect(source).toContain(`from "${STANDARDS_TOKEN_FILES.pkg}/${STANDARDS_TOKEN_FILES.artifact}"`)
	})
})
