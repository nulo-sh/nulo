/**
 * Characterization of the dApp consent path through the public dispatcher: grant coverage against
 * enforcement, the batch refusal set and its order, and the sender a request names. Every value is
 * wire-shaped, and every refusal pins its exact class and message, since dApps and the activity
 * feed both see them.
 */
import { beforeAll, describe, expect, test } from "vitest"
import { Fr } from "@aztec-labs/foundation/curves/bn254"
import {
	InvalidWalletArgumentsError,
	ScopeViolationError,
	UnsupportedMethodError,
	UserRejectedError,
	ValidationError,
} from "@nulo/extension-messaging/errors"
import type { ILogger } from "@nulo/wallet-core/logger"
import { WalletSdkDispatcher } from "./dispatcher"
import { METHOD_REGISTRY } from "./method-descriptors"
import type { Operation } from "./operation"
import type { IAccountProvisioner, IAccountReader, IDappInteractionRunner, IDappSessionWriter, IExecutionRunner } from "./services-contract"
import type { IDappSessionRef } from "./session-types"
import { wireArtifact, wireCall, wireEventQuery, wireInstance, wirePayload, withHeader } from "./testing/wire"

const hex = (byte: string) => `0x${byte.repeat(32)}`
const TOKEN = hex("0d")
const TOKEN_UP = `0x${TOKEN.slice(2).toUpperCase()}`
const OTHER = hex("0e")
const MALFORMED = "0x1234"
const ACC1 = new Fr(1n).toString()
const ACC2 = new Fr(0xabcdefn).toString()
const ACC2_UP = `0x${ACC2.slice(2).toUpperCase()}`
const STRANGER = new Fr(3n).toString()

const ctx = {
	chainId: 0,
	profileId: "profile-1",
	origin: "https://dapp.example",
	sessionId: "wire-session",
	fence: { profileId: "profile-1", epoch: 0, session: 1 },
}
const noopLogger: ILogger = { log: () => {} }

// __VERSION__ is a build-time define; the answer to requestCapabilities reads it.
beforeAll(() => {
	;(globalThis as { __VERSION__?: string }).__VERSION__ = "test"
})

type Sent = { kind?: string; account?: string; executionMode?: string; opts?: { from?: unknown } }
type Seen = { windows: number; sent: Sent[]; executed: Operation[] }

/** A session listing ACC2 before ACC1, over a wallet ordered [ACC1, ACC2, STRANGER]. Windows are
 *  declined, so an uncovered request rejects with `UserRejectedError` after one window. */
function harness(grants: unknown[]) {
	const session = {
		id: "row-1",
		chainId: "0",
		origin: ctx.origin,
		permissions: [],
		accounts: [`aztec:0:${ACC2}`, `aztec:0:${ACC1}`],
		confirmationLevel: 5,
		capabilityGrants: grants.map((capability) => ({ capability, grantedAt: 1 })),
		capabilityRejections: [],
	} as unknown as IDappSessionRef
	const seen: Seen = { windows: 0, sent: [], executed: [] }
	const writer: IDappSessionWriter = {
		tryGetDappSessionByOriginAndChain: async () => session,
		applyCapabilityDecision: async () => session,
		keyedRegistrationsOf: async () => [],
	}
	const interaction: IDappInteractionRunner = {
		execute: async (params) => {
			seen.sent.push(...(params.operations as Sent[]))
			return [{ status: "ok", result: "0xsent" }] as never
		},
		requestCapabilities: async () => {
			seen.windows++
			throw new UserRejectedError("declined")
		},
	}
	const execution: IExecutionRunner = {
		executeOperations: async (ops) => {
			seen.executed.push(...ops)
			return [{ status: "ok", result: "0xran" }]
		},
	}
	const accounts: IAccountReader & IAccountProvisioner = {
		provisionDefaultAccount: async () => {},
		getAccounts: async () => [ACC1, ACC2, STRANGER].map((address, i) => ({ address, name: `Account ${i}`, chainId: 0 })),
	}
	const network = { getNetworksRaw: async () => [{ id: "net-0", chainId: 0 }] }
	const dispatcher = new WalletSdkDispatcher(network, accounts, execution, interaction, writer, noopLogger)
	return { seen, dispatch: (method: string, args: unknown[]) => dispatcher.dispatch(method, args, ctx) }
}

type Outcome = { ok: unknown } | { threw: unknown; message: string }

async function outcome(pending: Promise<unknown>): Promise<Outcome> {
	try {
		return { ok: await pending }
	} catch (error) {
		return { threw: (error as Error).constructor, message: (error as Error).message }
	}
}

/** "covered" when the request answers with no window, "window" when one opened, else the throw. */
async function coverage(grant: unknown, requested: unknown): Promise<unknown> {
	const h = harness([grant])
	const result = await outcome(h.dispatch("requestCapabilities", [withHeader({ capabilities: [requested] })]))
	if ("ok" in result) return h.seen.windows === 0 ? "covered" : result
	if (result.threw === UserRejectedError && h.seen.windows === 1) return "window"
	return result
}

/** "allowed" when the call reached the runner, else the throw. */
async function enforcement(grant: unknown, method: string, args: unknown[]): Promise<unknown> {
	const h = harness([grant])
	const result = await outcome(h.dispatch(method, args))
	if ("ok" in result) return h.seen.sent.length + h.seen.executed.length === 1 ? "allowed" : result
	return result
}

const refused = (message: string) => ({ threw: ScopeViolationError, message })
const malformed = (type: string) => ({ threw: ValidationError, message: `Malformed ${type} capability` })
const sendTxRefused = refused("Scope violation: sendTx call not permitted by granted transaction scope")

describe("grant coverage agrees with enforcement", () => {
	const scopeRows: Array<[string, unknown, { contract: string; function: string }, boolean]> = [
		["exact match", [{ contract: TOKEN, function: "transfer" }], { contract: TOKEN, function: "transfer" }, true],
		["case-changed address", [{ contract: TOKEN_UP, function: "transfer" }], { contract: TOKEN, function: "transfer" }, true],
		["other address", [{ contract: TOKEN, function: "transfer" }], { contract: OTHER, function: "transfer" }, false],
		["wildcard function", [{ contract: TOKEN, function: "*" }], { contract: TOKEN, function: "mint" }, true],
		["wildcard contract", [{ contract: "*", function: "transfer" }], { contract: OTHER, function: "transfer" }, true],
		["function mismatch", [{ contract: TOKEN, function: "transfer" }], { contract: TOKEN, function: "mint" }, false],
		["scope *", "*", { contract: OTHER, function: "mint" }, true],
	]

	test.each(scopeRows)("transaction scope, %s", async (_label, scope, pattern, held) => {
		const grant = { type: "transaction", scope }
		expect(await coverage(grant, { type: "transaction", scope: [pattern] })).toBe(held ? "covered" : "window")
		const call = [wirePayload([wireCall(pattern.contract, pattern.function)]), { from: ACC1 }]
		expect(await enforcement(grant, "sendTx", call)).toEqual(held ? "allowed" : sendTxRefused)
	})

	test("a requested wildcard contract is covered only by a wildcard contract", async () => {
		const asked = { type: "transaction", scope: [{ contract: "*", function: "transfer" }] }
		expect(await coverage({ type: "transaction", scope: [{ contract: TOKEN, function: "transfer" }] }, asked)).toBe("window")
		expect(await coverage({ type: "transaction", scope: [{ contract: "*", function: "transfer" }] }, asked)).toBe("covered")
	})

	test("a requested scope * is covered by a held scope that matches every call, as enforcement reads both", async () => {
		expect(
			await coverage({ type: "transaction", scope: [{ contract: "*", function: "*" }] }, { type: "transaction", scope: "*" }),
		).toBe("covered")
		expect(await coverage({ type: "transaction", scope: "*" }, { type: "transaction", scope: "*" })).toBe("covered")
		expect(
			await coverage({ type: "transaction", scope: [{ contract: "*", function: "transfer" }] }, { type: "transaction", scope: "*" }),
		).toBe("window")
	})

	test("a stored malformed address refuses both reads, a call naming it included", async () => {
		const grant = { type: "transaction", scope: [{ contract: MALFORMED, function: "transfer" }] }
		expect(await coverage(grant, { type: "transaction", scope: [{ contract: TOKEN, function: "transfer" }] })).toEqual(
			malformed("transaction"),
		)
		expect(await enforcement(grant, "sendTx", [{ calls: [{ to: MALFORMED, name: "transfer" }] }, {}])).toEqual(malformed("transaction"))
	})

	test("an empty function name: enforcement refuses it under *, the request parse refuses to ask for it", async () => {
		const grant = { type: "transaction", scope: "*" }
		expect(await enforcement(grant, "sendTx", [wirePayload([wireCall(TOKEN, "")]), { from: ACC1 }])).toEqual(sendTxRefused)
		expect(await coverage(grant, { type: "transaction", scope: [{ contract: TOKEN, function: "" }] })).toEqual({
			threw: InvalidWalletArgumentsError,
			message: "Invalid arguments for wallet method: requestCapabilities",
		})
	})

	test("contracts: a listing in another case covers and admits", async () => {
		const grant = { type: "contracts", contracts: [TOKEN_UP], canRegister: true }
		expect(await coverage(grant, { type: "contracts", contracts: [TOKEN], canRegister: true })).toBe("covered")
		expect(await enforcement(grant, "registerContract", [wireInstance(TOKEN)])).toBe("allowed")
	})

	test("contracts: a grant without the asked flag neither covers nor admits", async () => {
		const grant = { type: "contracts", contracts: [TOKEN], canRegister: true }
		expect(await coverage(grant, { type: "contracts", contracts: [TOKEN], canGetMetadata: true })).toBe("window")
		expect(await enforcement(grant, "getContractMetadata", [TOKEN])).toEqual(
			refused("Scope violation: getContractMetadata contract not permitted by granted contracts scope"),
		)
	})

	test("contracts: another address neither covers nor admits", async () => {
		const grant = { type: "contracts", contracts: [TOKEN], canRegister: true }
		expect(await coverage(grant, { type: "contracts", contracts: [OTHER], canRegister: true })).toBe("window")
		expect(await enforcement(grant, "registerContract", [wireInstance(OTHER)])).toEqual(
			refused("Scope violation: registerContract contract not permitted by granted contracts scope"),
		)
	})

	test("contracts: a held * covers and admits any address", async () => {
		const grant = { type: "contracts", contracts: "*", canRegister: true }
		expect(await coverage(grant, { type: "contracts", contracts: [OTHER], canRegister: true })).toBe("covered")
		expect(await enforcement(grant, "registerContract", [wireInstance(OTHER)])).toBe("allowed")
	})

	test("contracts: a held list that is not an array refuses both reads", async () => {
		const grant = { type: "contracts", contracts: {}, canRegister: true }
		expect(await coverage(grant, { type: "contracts", contracts: [TOKEN], canRegister: true })).toEqual(malformed("contracts"))
		expect(await enforcement(grant, "registerContract", [wireInstance(TOKEN)])).toEqual(malformed("contracts"))
	})

	const classRefused = refused("Scope violation: getContractClassMetadata class not permitted by granted contractClasses scope")
	test.each<[string, unknown, unknown, string, unknown]>([
		["a listed class", [TOKEN_UP], [TOKEN], TOKEN, "allowed"],
		["another class", [TOKEN], [OTHER], OTHER, classRefused],
		["a held * for any class", "*", [OTHER], OTHER, "allowed"],
		["a requested * under a held list", [TOKEN], "*", OTHER, classRefused],
	])("contract classes, %s", async (_label, held, asked, classId, admits) => {
		const grant = { type: "contractClasses", classes: held, canGetMetadata: true }
		const covered = admits === "allowed" ? "covered" : "window"
		expect(await coverage(grant, { type: "contractClasses", classes: asked, canGetMetadata: true })).toBe(covered)
		expect(await enforcement(grant, "getContractClassMetadata", [classId])).toEqual(admits)
	})

	test("contract classes: a grant without the flag neither covers nor admits", async () => {
		const grant = { type: "contractClasses", classes: [TOKEN], canGetMetadata: false }
		expect(await coverage(grant, { type: "contractClasses", classes: [TOKEN], canGetMetadata: true })).toBe("window")
		expect(await enforcement(grant, "getContractClassMetadata", [TOKEN])).toEqual(classRefused)
	})

	test("private events: a listing in another case covers and admits", async () => {
		const grant = { type: "data", privateEvents: { contracts: [TOKEN_UP] } }
		expect(await coverage(grant, { type: "data", privateEvents: { contracts: [TOKEN] } })).toBe("covered")
		expect(await enforcement(grant, "getPrivateEvents", wireEventQuery(TOKEN))).toBe("allowed")
	})

	test("private events: an address-book-only grant opens the window without throwing, and refuses the call", async () => {
		const grant = { type: "data", addressBook: true }
		expect(await coverage(grant, { type: "data", privateEvents: { contracts: [TOKEN] } })).toBe("window")
		expect(await enforcement(grant, "getPrivateEvents", wireEventQuery(TOKEN))).toEqual(
			refused("Scope violation: getPrivateEvents contract not permitted by granted data.privateEvents scope"),
		)
	})

	test("transaction scope: a held null pattern refuses both reads", async () => {
		const grant = { type: "transaction", scope: [null] }
		expect(await coverage(grant, { type: "transaction", scope: [{ contract: TOKEN, function: "transfer" }] })).toEqual(
			malformed("transaction"),
		)
		expect(await enforcement(grant, "sendTx", [wirePayload([wireCall(TOKEN, "transfer")]), { from: ACC1 }])).toEqual(
			malformed("transaction"),
		)
	})

	test("private events: a held element String() cannot convert refuses both reads", async () => {
		const grant = { type: "data", privateEvents: { contracts: [{ toString: 1 }] } }
		expect(await coverage(grant, { type: "data", privateEvents: { contracts: [TOKEN] } })).toEqual(malformed("data"))
		expect(await enforcement(grant, "getPrivateEvents", wireEventQuery(TOKEN))).toEqual(malformed("data"))
	})
})

const SEND_LEG = { name: "sendTx", args: [wirePayload([]), { from: ACC1 }] }
const TOKEN_LEG = { name: "registerToken", args: [ACC1, TOKEN] }
const GRANT_LEG = { name: "grantPublicAuthwit", args: [ACC1, { caller: OTHER, contract: TOKEN, method: "transfer", args: [] }] }
const CHAIN_LEG = { name: "getChainInfo", args: [] }
const batchRefusal = (name: string) => ({
	threw: Error,
	message: `Method "${name}" cannot be used inside batch — it requires a confirmation popup`,
})
const batchInvalid = { threw: InvalidWalletArgumentsError, message: "Invalid arguments for wallet method: batch" }
const chainLegs = (count: number) => Array.from({ length: count }, () => CHAIN_LEG)

async function runBatch(legs: unknown, grants: unknown[] = []) {
	const h = harness(grants)
	const result = await outcome(h.dispatch("batch", [legs]))
	return { result, ran: h.seen.executed.map((op) => op.kind), sent: h.seen.sent.map((op) => op.kind) }
}

describe("batch refusal", () => {
	test.each([
		["sendTx alone", [SEND_LEG], "sendTx"],
		["registerToken alone", [TOKEN_LEG], "registerToken"],
		["grantPublicAuthwit alone", [GRANT_LEG], "grantPublicAuthwit"],
		["a refused leg after a runnable one", [CHAIN_LEG, SEND_LEG], "sendTx"],
		["the first refused leg in order", [TOKEN_LEG, SEND_LEG], "registerToken"],
		["a refused leg after an unknown one", [{ name: "nope", args: [] }, SEND_LEG], "sendTx"],
	])("%s is refused before any leg runs", async (_label, legs, name) => {
		expect(await runBatch(legs)).toEqual({ result: batchRefusal(name), ran: [], sent: [] })
	})

	test("a batched requestCapabilities for an ungranted type opens one window, as a top-level one does", async () => {
		const manifest = withHeader({ capabilities: [{ type: "data", addressBook: true }] })
		const alone = harness([])
		const batched = harness([])
		const direct = await outcome(alone.dispatch("requestCapabilities", [manifest]))
		const leg = await outcome(batched.dispatch("batch", [[{ name: "requestCapabilities", args: [manifest] }]]))
		expect(direct).toEqual({ threw: UserRejectedError, message: "declined" })
		expect(leg).toEqual(direct)
		expect([alone.seen.windows, batched.seen.windows]).toEqual([1, 1])
	})

	test("a malformed envelope is refused by batch's own guard first", async () => {
		expect((await runBatch([{ name: "sendTx", args: "x" }])).result).toEqual(batchInvalid)
	})

	test("a batch of 1,024 calls runs every call, and one of 1,025 is refused before any call runs", async () => {
		const taken = await runBatch(chainLegs(1_024))
		expect(taken.ran).toEqual(chainLegs(1_024).map(() => "aztec_getChainInfo"))
		expect(taken.result).toEqual({ ok: chainLegs(1_024).map(() => ({ name: "getChainInfo", result: "0xran" })) })
		expect(await runBatch(chainLegs(1_025))).toEqual({ result: batchInvalid, ran: [], sent: [] })
	})

	test.each(["__proto__", "constructor", "hasOwnProperty", "toString", "SendTx"])(
		"a leg named %s passes the pre-scan and fails as an unknown method",
		async (name) => {
			expect((await runBatch([{ name, args: [] }])).result).toEqual({
				threw: UnsupportedMethodError,
				message: `Unsupported wallet method: ${name}`,
			})
		},
	)

	test.each([
		["one level down", [CHAIN_LEG, { name: "batch", args: [[SEND_LEG]] }]],
		["two levels down", [CHAIN_LEG, { name: "batch", args: [[CHAIN_LEG, { name: "batch", args: [[CHAIN_LEG]] }]] }]],
	])("a batch inside a batch, %s, is refused before any call runs", async (_label, legs) => {
		expect(await runBatch(legs)).toEqual({ result: batchInvalid, ran: [], sent: [] })
	})

	test("runnable legs run in order and an empty batch answers empty (success controls)", async () => {
		const bookLeg = { name: "getAddressBook", args: [] }
		expect(await runBatch([bookLeg, CHAIN_LEG], [{ type: "data", addressBook: true }])).toEqual({
			result: {
				ok: [
					{ name: "getAddressBook", result: "0xran" },
					{ name: "getChainInfo", result: "0xran" },
				],
			},
			ran: ["aztec_getAddressBook", "aztec_getChainInfo"],
			sent: [],
		})
		expect((await runBatch([])).result).toEqual({ ok: [] })
	})

	test("a batch shaped as the stock client sends it, utility calls then one simulation, runs every call (success control)", async () => {
		const grants = [{ type: "simulation", utilities: { scope: "*" }, transactions: { scope: "*" } }]
		const legs = [
			{ name: "executeUtility", args: [wireCall(TOKEN, "balance_of_private", [1n]), { scopes: [ACC1] }] },
			{ name: "executeUtility", args: [wireCall(TOKEN, "balance_of_public", [1n]), { scopes: [ACC1] }] },
			{ name: "simulateTx", args: [wirePayload([wireCall(TOKEN, "transfer", [2n])]), { from: ACC1 }] },
		]
		expect(await runBatch(legs, grants)).toEqual({
			result: { ok: legs.map(({ name }) => ({ name, result: "0xran" })) },
			ran: ["aztec_executeUtility", "aztec_executeUtility", "aztec_simulateTx"],
			sent: [],
		})
	})

	test("over every registry method, exactly grantPublicAuthwit, registerToken and sendTx get the popup-leg refusal as batch legs", async () => {
		const names = Object.keys(METHOD_REGISTRY)
		expect(names.length).toBeGreaterThan(0)
		const refusedNames: string[] = []
		for (const name of names) {
			const { result } = await runBatch([{ name, args: [] }])
			if ("threw" in result && result.message === batchRefusal(name).message) refusedNames.push(name)
		}
		expect(refusedNames.sort()).toEqual(["grantPublicAuthwit", "registerToken", "sendTx"])
	})

	test("registerContractClass inside a batch keeps its scope-check refusal", async () => {
		const grant = { type: "contractClasses", classes: "*", canGetMetadata: true }
		expect((await runBatch([{ name: "registerContractClass", args: [wireArtifact()] }], [grant])).result).toEqual({
			threw: Error,
			message:
				"registerContractClass is intentionally disabled in Nulo pending contractClasses.canRegister support and class-id-scoped enforcement.",
		})
	})
})

const INVALID = Symbol("refused by the schema parse")

/** The trailing args after `exec`, and the account the request acts as, the exact refusal, or
 *  `INVALID` for a call the schema parse refuses before any account is resolved. */
type SenderRow = [label: string, tail: unknown[], expected: string | { threw: unknown; message: string } | typeof INVALID]
const notAuthorized = refused("Scope violation: requested account not authorized for this dApp session")
const SENDER_ROWS: SenderRow[] = [
	["opts absent", [], INVALID],
	["opts undefined", [undefined], INVALID],
	["opts null", [null], INVALID],
	["from absent", [{}], INVALID],
	["from undefined", [{ from: undefined }], INVALID],
	["from null", [{ from: null }], INVALID],
	["NO_FROM", [{ from: "NO_FROM" }], ACC1],
	["no_from", [{ from: "no_from" }], INVALID],
	["empty string", [{ from: "" }], INVALID],
	["zero", [{ from: 0 }], INVALID],
	["false", [{ from: false }], INVALID],
	["an object", [{ from: {} }], INVALID],
	["a session account", [{ from: ACC2 }], ACC2],
	["a session account in upper case", [{ from: ACC2_UP }], INVALID],
	["a wallet account outside the session", [{ from: STRANGER }], notAuthorized],
	["an Fr instance rather than its wire string", [{ from: new Fr(0xabcdefn) }], INVALID],
	["an object String() cannot convert", [{ from: { toString: "x" } }], INVALID],
]

/** The row's expected outcome for `method`, resolving `INVALID` to that method's refusal. */
function expectedFor(method: string, expected: SenderRow[2]): string | { threw: unknown; message: string } {
	if (expected !== INVALID) return expected
	return { threw: InvalidWalletArgumentsError, message: `Invalid arguments for wallet method: ${method}` }
}

/** `profileTx` requires a profile mode beside `from`; the other two take the options as given. */
function tailFor(method: string, tail: unknown[]): unknown[] {
	if (method !== "profileTx" || typeof tail[0] !== "object" || tail[0] === null) return tail
	return [{ profileMode: "gates", ...tail[0] }, ...tail.slice(1)]
}

const SENDER_GRANTS = [
	{ type: "accounts", canGet: true, canCreateAuthWit: false, accounts: [] },
	{ type: "transaction", scope: [] },
	{ type: "simulation", transactions: { scope: "*" } },
]

describe("the sender a request names", () => {
	test.each(SENDER_ROWS)("sendTx, %s", async (label, tail, row) => {
		const h = harness(SENDER_GRANTS)
		const result = await outcome(h.dispatch("sendTx", [wirePayload([]), ...tail]))
		const expected = expectedFor("sendTx", row)
		if (typeof expected !== "string") {
			expect(result).toEqual(expected)
			expect(h.seen.sent).toEqual([])
			return
		}
		expect(result).toEqual({ ok: "0xsent" })
		const noFrom = label === "NO_FROM"
		const [op] = h.seen.sent
		expect({ account: op?.account, executionMode: op?.executionMode, from: op?.opts?.from }).toEqual({
			account: `aztec:0:${expected}`,
			executionMode: noFrom ? "default_entrypoint" : undefined,
			from: noFrom ? "NO_FROM" : expected,
		})
	})

	test.each(["simulateTx", "profileTx"].flatMap((method) => SENDER_ROWS.map((row) => [method, ...row] as const)))(
		"%s, %s",
		async (method, _label, tail, row) => {
			const h = harness(SENDER_GRANTS)
			const result = await outcome(h.dispatch(method, [wirePayload([]), ...tailFor(method, tail)]))
			const expected = expectedFor(method, row)
			if (typeof expected !== "string") {
				expect(result).toEqual(expected)
				expect(h.seen.executed).toEqual([])
				return
			}
			expect(result).toEqual({ ok: "0xran" })
			const [op] = h.seen.executed as Array<Operation & { accountAddress?: string; opts?: { from?: unknown } }>
			expect({ account: op?.accountAddress, from: op?.opts?.from }).toEqual({ account: expected, from: expected })
		},
	)
})
