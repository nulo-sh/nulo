/**
 * A person's token adds parked on a listed contract file the host has not verified yet. Each is one
 * sealed journal row at `awaiting_contract`: no name, symbol or code of the contract is read before its
 * file verifies, and a row finishes as the token's own add, in place, once it has.
 */
import type { ListedClassState } from "@nulo/aztec-runtime/listed-artifacts"
import { LogLevel } from "@nulo/wallet-core/logger"
import type { ILogger } from "@/wallet/logger"
import type { OperationJournalService } from "@/wallet/services/operation-journal/service"
import type { OperationRecord } from "@/wallet/services/operation-journal/spec"
import type { ExecutionFence } from "@/wallet/services/profile/profile-deletion-state"
import { TOKEN_SERVICE_NAME, type TokenInterface } from "./spec"

export type ParkInput = {
	fence: ExecutionFence
	networkId: string
	accountAddress: string
	/** The canonical spelling every add stores. */
	contract: string
	classId: string
}

export type ParkedAddsDeps = {
	journal: Pick<OperationJournalService, "createOperation" | "getOperations" | "getOperation" | "transitionIfStage" | "deleteOperation">
	listedState: (classId: string) => Promise<ListedClassState>
	/** Parses the token's interface from its verified contract; throws while it cannot. */
	parse: (op: OperationRecord) => Promise<TokenInterface>
	/** Persists the add under the claimed row, which is then `simulating`. */
	persist: (op: OperationRecord, parsed: TokenInterface, fence: ExecutionFence) => Promise<void>
	logger: ILogger
}

const isParked = (op: OperationRecord) => op.kind === "token_import" && op.progress.stage === "awaiting_contract"
const sameAdd = (op: OperationRecord, input: ParkInput) =>
	op.networkId === input.networkId &&
	op.accountAddress === input.accountAddress &&
	op.contractAddress?.toLowerCase() === input.contract.toLowerCase()

export class ParkedAdds {
	private finishing: Promise<void> = Promise.resolve()

	public constructor(private readonly deps: ParkedAddsDeps) {}

	/** One row per contract, account and network: a second press finds the first. */
	public async park(input: ParkInput): Promise<OperationRecord> {
		const held = (await this.parked(input.fence.profileId)).find((op) => sameAdd(op, input))
		if (held) return held
		return await this.deps.journal.createOperation({
			kind: "token_import",
			origin: "popup",
			profileId: input.fence.profileId,
			profileEpoch: input.fence.epoch,
			networkId: input.networkId,
			accountAddress: input.accountAddress,
			contractAddress: input.contract,
			subtitle: "Adding token…",
			initialStage: { stage: "awaiting_contract", classId: input.classId },
		})
	}

	/** The person's remove: a row the finisher already claimed is no longer theirs to take back. */
	public async remove(profileId: string, opId: string): Promise<boolean> {
		const op = await this.deps.journal.getOperation(opId)
		if (!op || op.profileId !== profileId || !isParked(op)) return false
		const cancelled = await this.deps.journal.transitionIfStage(opId, ["awaiting_contract"], { stage: "cancelled" })
		if (cancelled.outcome !== "transitioned") return false
		await this.deps.journal.deleteOperation(opId)
		return true
	}

	/** Finishes every row of the fence's profile whose file has verified, one pass at a time. Never rejects. */
	public finishReady(fence: ExecutionFence): Promise<void> {
		this.finishing = this.finishing.then(() => this.finishPass(fence)).catch(() => {})
		return this.finishing
	}

	private async finishPass(fence: ExecutionFence): Promise<void> {
		for (const op of await this.parked(fence.profileId)) {
			if (op.progress.stage !== "awaiting_contract") continue
			if ((await this.deps.listedState(op.progress.classId)) !== "verified") continue
			await this.finish(op, fence).catch((error: unknown) =>
				this.deps.logger.log(TOKEN_SERVICE_NAME, LogLevel.Debug, "parked token add not finished", { error }),
			)
		}
	}

	/** Parsed before the row is claimed: a parse that fails leaves it parked for the next pass. */
	private async finish(op: OperationRecord, fence: ExecutionFence): Promise<void> {
		const parsed = await this.deps.parse(op)
		const claimed = await this.deps.journal.transitionIfStage(op.id, ["awaiting_contract"], { stage: "simulating" })
		if (claimed.outcome !== "transitioned") return
		await this.deps.persist(claimed.record, parsed, fence)
	}

	private async parked(profileId: string): Promise<OperationRecord[]> {
		const ops = await this.deps.journal.getOperations({ kind: "token_import", profileId, stage: "awaiting_contract" })
		return ops.filter(isParked)
	}
}
