/**
 * A parked token add against the real journal: the row it keeps, what the reaper does to it, and how it
 * finishes or goes. The token service's own add is a recorded seam here.
 */
import type { ListedClassState } from "@nulo/aztec-runtime/listed-artifacts"
import { normalizeError } from "@nulo/wallet-core/jobs"
import { FakeBrowserApi } from "@nulo/wallet-core/testing"
import { describe, expect, test, vi } from "vitest"
import { ServiceCollection } from "@/wallet/base"
import { ConfigStore } from "@/wallet/config"
import { LoggerStore } from "@/wallet/logger"
import { profileKeysStub } from "../composition-harness"
import { JournalReaper } from "../operation-journal/reaper"
import { OperationJournalService } from "../operation-journal/service"
import type { OperationRecord } from "../operation-journal/spec"
import { ParkedAdds } from "./parked-adds"
import type { TokenInterface } from "./spec"

const CONTRACT = `0x${"0".repeat(60)}abcd`
const OTHER = `0x${"0".repeat(60)}beef`
const CLASS = `0x${"0".repeat(60)}c1a5`
const FENCE = { profileId: "p1", epoch: 0, session: 1 }
const PARSED = { contract: CONTRACT, isComplete: true } as TokenInterface

class Refused extends Error {}

async function harness(states: Map<string, ListedClassState> = new Map()) {
	const api = new FakeBrowserApi()
	api.reset()
	const logger = new LoggerStore(new ConfigStore())
	const journal = new OperationJournalService(logger, api)
	const services = new ServiceCollection()
	services.add(await profileKeysStub("p1", "p2"))
	services.add(journal)
	await services.start()
	const parse = vi.fn(async (_op: OperationRecord) => PARSED)
	const persist = vi.fn(async (_op: OperationRecord, _parsed: TokenInterface) => {})
	const live = { value: true }
	const parked = new ParkedAdds({
		journal,
		listedState: async (classId) => states.get(classId) ?? "pending",
		parse,
		isRefusal: (error) => error instanceof Refused,
		refuse: async (op, error) => {
			await journal.transitionOperation(op.id, { stage: "failed" }, normalizeError(error, "contract_unsupported"))
		},
		persist,
		isLive: () => live.value,
		logger,
	})
	const park = (contract = CONTRACT, fence = FENCE) =>
		parked.park({ fence, networkId: "n1", accountAddress: "0xacct", contract, classId: CLASS })
	return { api, logger, journal, parked, park, parse, persist, states, live }
}

describe("ParkedAdds", () => {
	test("keeps one sealed row per add, waiting on its class, which the journal admits for nothing else", async () => {
		const { journal, park } = await harness()
		const first = await park()
		const again = await park(CONTRACT.toUpperCase().replace("0X", "0x"))
		expect(again.id).toBe(first.id)
		expect(first).toMatchObject({
			kind: "token_import",
			origin: "popup",
			contractAddress: CONTRACT,
			terminalAt: null,
			progress: { stage: "awaiting_contract", classId: CLASS },
		})
		expect(first.title ?? undefined).toBeUndefined()

		const waiting = { stage: "awaiting_contract", classId: CLASS } as const
		await expect(
			journal.createOperation({ kind: "transfer", origin: "popup", profileId: "p1", initialStage: waiting }),
		).rejects.toThrow()
		await expect(
			journal.createOperation({
				kind: "token_import",
				origin: "dapp",
				profileId: "p1",
				contractAddress: OTHER,
				initialStage: waiting,
			}),
		).rejects.toThrow()
		await expect(
			journal.createOperation({
				kind: "token_import",
				origin: "popup",
				profileId: "p1",
				contractAddress: "0xnot",
				initialStage: waiting,
			}),
		).rejects.toThrow()
	})

	test("two presses at once keep one row", async () => {
		const { journal, park } = await harness()
		const [first, second] = await Promise.all([park(), park()])
		expect(second.id).toBe(first.id)
		expect(await journal.getOperations({ kind: "token_import", profileId: "p1" })).toHaveLength(1)
	})

	test("the reaper never fails a parked row, at boot or past any grace", async () => {
		const { api, logger, journal, park } = await harness()
		const row = await park()
		const reaper = new JournalReaper(journal, api.alarms, logger, { now: () => row.updatedAt + 7 * 24 * 3_600_000 })
		await reaper.reap({ unconditional: true })
		await reaper.reap()
		expect((await journal.getOperation(row.id))?.progress.stage).toBe("awaiting_contract")
	})

	test("finishes only a verified class's rows: parsed first, then claimed, then persisted under the claim", async () => {
		const { journal, parked, park, parse, persist, states } = await harness()
		const waiting = await park(OTHER)
		const ready = await park()
		states.set(CLASS, "pending")
		await parked.finishReady(FENCE)
		expect(parse).not.toHaveBeenCalled()

		states.set(CLASS, "verified")
		parse.mockRejectedValueOnce(new Error("node unreachable"))
		await parked.finishReady(FENCE)
		expect((await journal.getOperation(waiting.id))?.progress.stage).toBe("awaiting_contract")
		expect(persist).toHaveBeenCalledOnce()
		const [claimed, parsed, fence] = persist.mock.calls[0] as unknown as [OperationRecord, TokenInterface, typeof FENCE]
		expect([claimed.id, claimed.progress.stage, parsed, fence]).toEqual([ready.id, "simulating", PARSED, FENCE])

		await parked.finishReady({ ...FENCE, profileId: "p2" })
		expect(persist).toHaveBeenCalledOnce()
		await parked.finishReady(FENCE)
		expect(persist.mock.calls.map(([op]) => op.id)).toEqual([ready.id, waiting.id])
	})

	test("a remove takes the row back unless it is another profile's or already claimed", async () => {
		const { journal, parked, park, states } = await harness()
		const row = await park()
		expect(await parked.remove("p2", row.id)).toBe(false)
		expect(await parked.remove("p1", row.id)).toBe(true)
		expect(await journal.getOperation(row.id)).toBeUndefined()

		const claimed = await park()
		states.set(CLASS, "verified")
		await parked.finishReady(FENCE)
		expect(await parked.remove("p1", claimed.id)).toBe(false)
		expect((await journal.getOperation(claimed.id))?.progress.stage).toBe("simulating")
	})

	test("a refusal fails the row from its claim, and the failed row reads back", async () => {
		const { journal, parked, park, parse, persist, states } = await harness()
		const row = await park()
		states.set(CLASS, "verified")
		parse.mockRejectedValueOnce(new Refused("another class"))
		await parked.finishReady(FENCE)
		expect(persist).not.toHaveBeenCalled()
		expect(await journal.getOperation(row.id)).toMatchObject({
			progress: { stage: "failed", from: "simulating" },
			error: { kind: "contract_unsupported" },
		})
		expect(await parked.remove("p2", row.id)).toBe(false)
		expect(await parked.remove("p1", row.id)).toBe(true)
		expect(await journal.getOperation(row.id)).toBeUndefined()
	})

	test("a lock before the parse, or during it, leaves the row parked for the next unlock", async () => {
		const { journal, parked, park, parse, persist, states, live } = await harness()
		const row = await park()
		states.set(CLASS, "verified")
		live.value = false
		await parked.finishReady(FENCE)
		expect(parse).not.toHaveBeenCalled()

		live.value = true
		parse.mockImplementationOnce(async () => {
			live.value = false
			return PARSED
		})
		await parked.finishReady(FENCE)
		expect(persist).not.toHaveBeenCalled()
		expect((await journal.getOperation(row.id))?.progress.stage).toBe("awaiting_contract")
	})
})
