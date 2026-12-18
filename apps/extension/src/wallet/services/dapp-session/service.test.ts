/**
 * Active-profile guard preservation pins for `DappSessionService`.
 *
 * This file has three distinct active-profile dispositions in one service, and
 * the requireActiveProfile sweep must preserve each EXACTLY:
 *   - `getDappSessions` throws "Profile locked" (swept → requireActiveProfile()).
 *   - `addDappSession` throws "Wallet is locked" (swept → requireActiveProfile(_, "Wallet is locked")).
 *   - `tryGetDappSessionByOriginAndChain` SILENTLY returns undefined (deliberate
 *     non-thrower; a locked wallet must decline auto-approve, NOT throw — this
 *     site was EXCLUDED from the sweep and must stay silent).
 */
import { CapabilityNotGrantedError, ValidationError } from "@nulo/extension-messaging/errors"
import { authorizationsEffective, projectKnownCapability } from "@nulo/wallet-bridge"
import { EventHandler } from "@nulo/wallet-core/utils"
import { FakeBrowserApi } from "@nulo/wallet-core/testing"
import { ServiceCollection } from "@/wallet/base"
import { ConfigStore } from "@/wallet/config"
import { LoggerStore } from "@/wallet/logger"
import { PROFILE_SERVICE_NAME } from "@/wallet/services/profile/service"
import { ProfileDeletionState } from "@/wallet/services/profile/profile-deletion-state"
import { beforeEach, describe, expect, test, vi } from "vitest"
import { recordWrites } from "../storage-write-log"
import { sealedEntityStorage } from "@/wallet/storage/stores"
import { AccessLevel, DappSessionService } from "./service"
import { RecoveryModeError, SessionEndedError } from "@nulo/extension-messaging/errors"
import { asImportedKeysDek, asMasterSecretBytes, deriveDappSessionMacKey, deriveRowKeys, type RowKeys, sealRow } from "@nulo/wallet-crypto"
import { signDappSession } from "./integrity"
import { type CapabilityDecision, DAPP_SESSION_DAYS, type DappSession, type GrantedCapabilityRecord } from "./spec"

let activeProfile: { id: string } | undefined

/** The REAL wallet-crypto derivation over one SHARED master (a same-phrase sibling pair) and a
 *  per-profile DEK — the exact inputs the isolation property is about. A profile listed in
 *  `recoveryProfiles` derives nothing (open session, no DEK). */
const SHARED_MASTER = asMasterSecretBytes(new Uint8Array(32).fill(7) as Uint8Array<ArrayBuffer>)
const DEK_BY_PROFILE: Record<string, number> = { p1: 0x11, p2: 0x22 }
const recoveryProfiles = new Set<string>()
const realMacKey = (profileId: string) =>
	deriveDappSessionMacKey(
		SHARED_MASTER,
		asImportedKeysDek(new Uint8Array(32).fill(DEK_BY_PROFILE[profileId] ?? 0x33) as Uint8Array<ArrayBuffer>),
	)

/** Row keys as a worker that opened every listed profile holds them: master-only, so same-phrase
 *  siblings derive them alike apart from the profile binding. */
async function rowKeysOf(...profileIds: string[]): Promise<Map<string, RowKeys>> {
	return new Map(await Promise.all(profileIds.map(async (id) => [id, await deriveRowKeys(SHARED_MASTER, id, `gen-${id}`)] as const)))
}

function makeProfileStub(rowKeys: Map<string, RowKeys>) {
	const deletionState = new ProfileDeletionState()
	return {
		name: PROFILE_SERVICE_NAME,
		dependencies: [],
		onProfileDeleted: new EventHandler(),
		getActiveProfile: vi.fn(async () => activeProfile),
		getDeletionState: () => deletionState,
		deletionState,
		captureExecutionFence: vi.fn(async () => {
			if (!activeProfile) throw new Error("Wallet locked")
			return { profileId: activeProfile.id, epoch: deletionState.capture(activeProfile.id) }
		}),
		deriveDappSessionMacKey: vi.fn(async (profileId: string) => {
			if (recoveryProfiles.has(profileId)) throw new RecoveryModeError()
			return realMacKey(profileId)
		}),
		rowKeys: (profileId: string) => rowKeys.get(profileId),
		keyring: rowKeys,
		onRowKeysReady: new EventHandler<string>(),
		async start() {},
	}
}

async function makeService(): Promise<{
	service: DappSessionService
	profileStub: ReturnType<typeof makeProfileStub>
	browserApi: FakeBrowserApi
}> {
	const logger = new LoggerStore(new ConfigStore())
	const browserApi = new FakeBrowserApi()
	browserApi.reset()
	const service = new DappSessionService(logger, browserApi)
	const collection = new ServiceCollection()
	const profileStub = makeProfileStub(await rowKeysOf("p1", "p2", "p2-own"))
	collection.add(profileStub as never)
	collection.add(service)
	await collection.start()
	return { service, profileStub, browserApi }
}

beforeEach(() => {
	activeProfile = { id: "p1" }
	recoveryProfiles.clear()
})

const ROW_ROOT = "nulo:core:dappSessions"
const rowFor = (profileId: string): DappSession =>
	({
		id: `${profileId}-row`,
		profileId,
		chainId: "1",
		dappMetadata: { name: "dApp", url: "https://dapp.example" },
		permissions: [],
		accounts: [],
		confirmationLevel: 0,
		expiry: Date.now() + 60_000,
	}) as unknown as DappSession

/** Plant a row signed under `signerProfileId`'s REAL key, exactly as a sibling holding the shared
 *  master would (it derives ITS key; only the DEK differs). */
async function plantRowSignedBy(browserApi: FakeBrowserApi, row: DappSession, signerProfileId: string) {
	const { mac: _drop, ...signable } = row
	const mac = await signDappSession(await realMacKey(signerProfileId), signable)
	await browserApi.storage.local.set({ [`${ROW_ROOT}@${row.id}`]: JSON.stringify({ ...signable, mac }) })
}

describe("DEK-keyed row integrity (same-master siblings, recovery mode)", () => {
	test("a p2-targeted row signed under p1's real key (same master, other DEK) is REJECTED and dropped under p2; p2's own row verifies", async () => {
		const { service: svc, browserApi } = await makeService()
		await plantRowSignedBy(browserApi, rowFor("p2"), "p1")
		await plantRowSignedBy(browserApi, { ...rowFor("p2"), id: "p2-own" }, "p2")
		activeProfile = { id: "p2" }
		const rows = await svc.getDappSessions()
		expect(rows.map((r) => r.id)).toEqual(["p2-own"])
		// The forgery is quarantine-deleted (tampered), the authentic row stays.
		const raw = (await browserApi.storage.local.get(null)) as Record<string, unknown>
		expect(`${ROW_ROOT}@p2-row` in raw).toBe(false)
		expect(`${ROW_ROOT}@p2-own` in raw).toBe(true)
	})

	test("an authentic p1 row read while p2 is active is HIDDEN, not deleted; p1 re-reads it", async () => {
		const { service: svc, browserApi } = await makeService()
		await plantRowSignedBy(browserApi, rowFor("p1"), "p1")
		activeProfile = { id: "p2" }
		expect(await svc.getDappSessions()).toEqual([])
		expect(`${ROW_ROOT}@p1-row` in ((await browserApi.storage.local.get(null)) as Record<string, unknown>)).toBe(true)
		activeProfile = { id: "p1" }
		expect((await svc.getDappSessions()).map((r) => r.id)).toEqual(["p1-row"])
	})

	test("an OPEN session with no DEK (recovery mode) throws RecoveryModeError from the derivation: rows are hidden, never deleted", async () => {
		const { service: svc, browserApi, profileStub } = await makeService()
		await plantRowSignedBy(browserApi, rowFor("p1"), "p1")
		recoveryProfiles.add("p1")
		expect(await svc.getDappSessions()).toEqual([])
		await expect(profileStub.deriveDappSessionMacKey("p1")).rejects.toBeInstanceOf(RecoveryModeError)
		expect(`${ROW_ROOT}@p1-row` in ((await browserApi.storage.local.get(null)) as Record<string, unknown>)).toBe(true)
		// A healthy re-unlock verifies the surviving row again.
		recoveryProfiles.delete("p1")
		expect((await svc.getDappSessions()).map((r) => r.id)).toEqual(["p1-row"])
	})
})

describe("DappSessionService active-profile guards (preservation pins)", () => {
	test('getDappSessions throws "Profile locked" when the wallet is locked', async () => {
		const { service: svc } = await makeService()
		activeProfile = undefined
		await expect(svc.getDappSessions()).rejects.toThrow("Profile locked")
	})

	test('addDappSession throws "Wallet is locked" when the wallet is locked', async () => {
		const { service: svc } = await makeService()
		activeProfile = undefined
		await expect(svc.addDappSession({} as never, [], [], 0 as never, "1", "p1")).rejects.toThrow("Wallet is locked")
	})

	test("tryGetDappSessionByOriginAndChain SILENTLY returns undefined when locked (deliberate non-thrower, NOT swept)", async () => {
		const { service: svc } = await makeService()
		activeProfile = undefined
		await expect(svc.tryGetDappSessionByOriginAndChain("https://dapp.example", "1")).resolves.toBeUndefined()
	})

	test("addDappSession: a deletion completing DURING the expiry sweep rejects the write (entry-capture pin)", async () => {
		// begin + RELEASE while the sweep's storage read is parked: the deletion
		// fully settles, so only an entry-captured fence still rejects — an
		// orphan dApp-session row would be a dormant permission grant.
		const { service: svc, profileStub, browserApi } = await makeService()
		const realGet = browserApi.storage.local.get.bind(browserApi.storage.local)
		let parked: (() => void) | null = null
		let armed = true
		browserApi.storage.local.get = (async (key: unknown) => {
			if (armed) {
				armed = false
				await new Promise<void>((resolve) => {
					parked = resolve
				})
			}
			return realGet(key as never)
		}) as typeof browserApi.storage.local.get

		const writes = recordWrites(browserApi.storage.local, `${ROW_ROOT}@`)
		const run = svc.addDappSession({ url: "https://dapp.example" } as never, [], [], 0 as never, "1", "p1")
		await new Promise((r) => setTimeout(r, 0))
		profileStub.deletionState.beginDeletion("p1")
		profileStub.deletionState.release("p1")
		;(parked as (() => void) | null)?.()

		await expect(run).rejects.toThrow(/^profile p1 is being deleted — write rejected \(epoch 0 → 1\)$/)
		browserApi.storage.local.get = realGet as typeof browserApi.storage.local.get
		writes.restore()
		expect(writes.log).toEqual([])
		const raw = await browserApi.storage.local.get(null)
		expect(Object.keys(raw as Record<string, unknown>).some((k) => k.startsWith("nulo:core:dappSessions@"))).toBe(false)
	})

	test("addDappSession: a deletion landing DURING the row write is compensated away before any emit", async () => {
		const { service: svc, profileStub, browserApi } = await makeService()
		const emitted: unknown[] = []
		svc.onDappSessionAdded.add((s) => emitted.push(s))
		const writes = recordWrites(browserApi.storage.local, `${ROW_ROOT}@`, () => profileStub.deletionState.beginDeletion("p1"))

		await expect(svc.addDappSession({ url: "https://dapp.example" } as never, [], [], 0 as never, "1", "p1")).rejects.toThrow(
			/^profile p1 deleted$/,
		)
		writes.restore()
		expect(writes.log).toHaveLength(2)
		expect(writes.log[1]).toBe(writes.log[0]?.replace(/^set:/, "remove:"))
		expect(emitted).toHaveLength(0)
	})

	/** A service whose row writes and added events are recorded; `add` names the expected profile. */
	async function adding() {
		const { service: svc, browserApi } = await makeService()
		const emitted: DappSession[] = []
		svc.onDappSessionAdded.add((s) => emitted.push(s))
		const writes = recordWrites(browserApi.storage.local, `${ROW_ROOT}@`)
		const add = (expectedProfileId: string | undefined) =>
			svc.addDappSession({ url: "https://dapp.example" } as never, [], [], 0 as never, "1", expectedProfileId as never)
		return { add, writes: writes.log, emitted }
	}

	test("addDappSession refuses with SessionEndedError when the fence names another profile: no write, no event", async () => {
		activeProfile = { id: "p2" }
		const h = await adding()
		await expect(h.add("p1")).rejects.toBeInstanceOf(SessionEndedError)
		expect(h.writes).toEqual([])
		expect(h.emitted).toEqual([])
	})

	test("addDappSession refuses a call with no expected profile the same way", async () => {
		const h = await adding()
		await expect(h.add(undefined)).rejects.toBeInstanceOf(SessionEndedError)
		expect(h.writes).toEqual([])
		expect(h.emitted).toEqual([])
	})

	test("addDappSession writes the row under the expected profile when the fence names it", async () => {
		activeProfile = { id: "p2" }
		const h = await adding()
		const row = await h.add("p2")
		expect(row.profileId).toBe("p2")
		expect(h.writes).toEqual([`set:${ROW_ROOT}@${row.id}`])
		expect(h.emitted).toEqual([row])
	})
})

test("addDappSession: the session expires DAPP_SESSION_DAYS days after the Allow", async () => {
	const { service: svc } = await makeService()
	const day = 24 * 60 * 60 * 1000
	const before = Date.now()
	await svc.addDappSession({ url: "https://dapp.example" } as never, [], [], 0 as never, "1", "p1")
	const after = Date.now()
	const session = await svc.tryGetDappSessionByOriginAndChain("https://dapp.example", "1", "p1")
	expect(session?.expiry).toBeGreaterThanOrEqual(before + DAPP_SESSION_DAYS * day)
	expect(session?.expiry).toBeLessThanOrEqual(after + DAPP_SESSION_DAYS * day)
})

describe("applyCapabilityDecision requiresGrant", () => {
	const accountsGrant = { capability: { type: "accounts" as const, canGet: true, canCreateAuthWit: false, accounts: [] }, grantedAt: 1 }
	const widen = (requiresGrant?: string[]) => ({
		addAccounts: ["aztec:1:0xbb"],
		aliasPatch: { "aztec:1:0xbb": "second" },
		grantRecords: [],
		replaceTypes: [],
		approvedTypes: ["accounts"],
		rejectedTypes: [],
		...(requiresGrant ? { requiresGrant } : {}),
	})

	async function sessionWithGrant() {
		const { service: svc } = await makeService()
		await svc.addDappSession({ url: "https://dapp.example" } as never, [], [], 0 as never, "1", "p1")
		const session = await svc.tryGetDappSessionByOriginAndChain("https://dapp.example", "1", "p1")
		await svc.applyCapabilityDecision(session!.id, {
			addAccounts: ["aztec:1:0xaa"],
			aliasPatch: {},
			grantRecords: [accountsGrant as never],
			replaceTypes: [],
			approvedTypes: ["accounts"],
			rejectedTypes: [],
		})
		return { svc, id: session!.id }
	}

	test("satisfied → the decision applies", async () => {
		const { svc, id } = await sessionWithGrant()
		const next = await svc.applyCapabilityDecision(id, widen(["accounts"]))
		expect(next.accounts).toEqual(["aztec:1:0xaa", "aztec:1:0xbb"])
	})

	test("the grant is gone → CapabilityNotGrantedError and the row is untouched", async () => {
		const { svc, id } = await sessionWithGrant()
		await svc.setCapabilityGrants(id, [])
		await expect(svc.applyCapabilityDecision(id, widen(["accounts"]))).rejects.toBeInstanceOf(CapabilityNotGrantedError)
		const row = await svc.getDappSession(id)
		expect(row.accounts).toEqual(["aztec:1:0xaa"])
		expect(row.accountAliases ?? {}).toEqual({})
	})
})

describe("stored grants are read and written through the projection", () => {
	const authWit = { capability: { type: "accounts", canGet: true, canCreateAuthWit: true }, grantedAt: 1 }
	const sendAny = { capability: { type: "transaction", scope: "*", extra: 1 }, grantedAt: 2 }
	const sendAnyProjected = { capability: { type: "transaction", scope: "*" }, grantedAt: 2 }
	const noCapability: [string, unknown] = ["a record with no capability", { grantedAt: 1 }]
	const unprojectable: [string, unknown] = ["a transaction grant with no scope", { capability: { type: "transaction" }, grantedAt: 1 }]
	const replaceSends = (grantRecords: unknown[]): CapabilityDecision => ({
		addAccounts: [],
		aliasPatch: {},
		grantRecords: grantRecords as GrantedCapabilityRecord[],
		replaceTypes: ["transaction"],
		approvedTypes: ["transaction"],
		rejectedTypes: [],
	})

	async function holding(grants: unknown[]) {
		const made = await makeService()
		const row = { ...rowFor("p1"), capabilityGrants: grants } as DappSession
		await plantRowSignedBy(made.browserApi, row, "p1")
		const key = `${ROW_ROOT}@${row.id}`
		const raw = async () => (await made.browserApi.storage.local.get(key))[key]
		return { svc: made.service, id: row.id, raw }
	}

	test.each<[string, unknown]>([["a record that is not an object", "transaction"], noCapability, unprojectable])(
		"a writer given %s refuses with ValidationError and leaves the row byte-identical",
		async (_name, record) => {
			const { svc, id, raw } = await holding([authWit])
			const before = await raw()
			await expect(svc.setCapabilityGrants(id, [record as never])).rejects.toBeInstanceOf(ValidationError)
			await expect(svc.applyCapabilityDecision(id, replaceSends([record]))).rejects.toBeInstanceOf(ValidationError)
			expect(await raw()).toBe(before)
		},
	)

	test("a writer stores the projection of a well-formed record", async () => {
		const { svc, id } = await holding([authWit])
		expect((await svc.setCapabilityGrants(id, [sendAny as never])).capabilityGrants).toEqual([sendAnyProjected])
		expect((await svc.applyCapabilityDecision(id, replaceSends([sendAny]))).capabilityGrants).toEqual([sendAnyProjected])
	})

	test.each([noCapability, unprojectable])(
		"a row holding %s refuses every deciding read with ValidationError, and Off still succeeds",
		async (_name, record) => {
			const { svc, id, raw } = await holding([authWit, sendAny, record])
			const before = await raw()
			await expect(svc.setAuthorizationsWithoutAsking(id, true, true)).rejects.toBeInstanceOf(ValidationError)
			await expect(svc.applyCapabilityDecision(id, replaceSends([]))).rejects.toBeInstanceOf(ValidationError)
			await expect(svc.getCapabilityGrants(id)).rejects.toBeInstanceOf(ValidationError)
			expect(await raw()).toBe(before)
			await expect(svc.setAuthorizationsWithoutAsking(id, false, false)).resolves.toMatchObject({ id })
		},
	)

	test("the same reads succeed on a well-formed row and answer the projection", async () => {
		const { svc, id } = await holding([authWit, sendAny])
		expect(await svc.getCapabilityGrants(id)).toEqual([authWit, sendAnyProjected])
		expect((await svc.setAuthorizationsWithoutAsking(id, true, true)).authorizationsWithoutAsking).toEqual({ broad: true })
		expect((await svc.applyCapabilityDecision(id, replaceSends([]))).capabilityGrants).toEqual([authWit])
	})
})

describe("tryGetDappSessionByOriginAndChain anchoring", () => {
	test("forProfileId filters to the given profile and bypasses the live-profile read (silently revertible without this pin)", async () => {
		const { service: svc, profileStub } = await makeService()
		await svc.addDappSession({ url: "https://dapp.example" } as never, [], [], 0 as never, "1", "p1")

		profileStub.getActiveProfile.mockClear()
		const anchored = await svc.tryGetDappSessionByOriginAndChain("https://dapp.example", "1", "p1")
		expect(anchored?.profileId).toBe("p1")
		// The anchored path must never consult the live profile — that read is
		// exactly the switch-race the anchor exists to close.
		expect(profileStub.getActiveProfile).not.toHaveBeenCalled()

		const foreign = await svc.tryGetDappSessionByOriginAndChain("https://dapp.example", "1", "p2")
		expect(foreign).toBeUndefined()
	})
})

describe("the authorizations consent", () => {
	const A = `0x${"0a".repeat(32)}`
	const grant = (capability: Record<string, unknown>) => ({ capability, grantedAt: 1 }) as GrantedCapabilityRecord
	const withAuthWit = grant({ type: "accounts", canGet: true, canCreateAuthWit: true })
	const withoutAuthWit = grant({ type: "accounts", canGet: true, canCreateAuthWit: false })
	const listed = grant({ type: "transaction", scope: [{ contract: A, function: "transfer" }] })
	const anyContract = grant({ type: "transaction", scope: "*" })
	const decision = (patch: Partial<CapabilityDecision> = {}): CapabilityDecision => ({
		addAccounts: [],
		aliasPatch: {},
		grantRecords: [],
		replaceTypes: [],
		approvedTypes: [],
		rejectedTypes: [],
		...patch,
	})
	const widenToAnyContract = decision({ grantRecords: [anyContract], replaceTypes: ["transaction"], approvedTypes: ["transaction"] })
	const effective = (row: DappSession) =>
		authorizationsEffective(
			row.authorizationsWithoutAsking,
			(row.capabilityGrants ?? []).map((g) => g.capability),
		)

	async function holding(grants: GrantedCapabilityRecord[], consent?: { broad: boolean }) {
		const made = await makeService()
		await made.service.addDappSession({ url: "https://dapp.example" } as never, [], [], 0 as never, "1", "p1")
		const id = (await made.service.tryGetDappSessionByOriginAndChain("https://dapp.example", "1", "p1"))?.id as string
		await made.service.setCapabilityGrants(id, grants)
		if (consent) await made.service.applyCapabilityDecision(id, decision({ authorizations: consent }))
		return { ...made, svc: made.service, id }
	}

	test("a decision's object sets the consent, null deletes it and absent keeps it", async () => {
		const { svc, id } = await holding([withAuthWit, listed])
		expect((await svc.applyCapabilityDecision(id, decision({ authorizations: { broad: false } }))).authorizationsWithoutAsking).toEqual(
			{
				broad: false,
			},
		)
		expect((await svc.getDappSession(id)).authorizationsWithoutAsking).toEqual({ broad: false })
		expect((await svc.applyCapabilityDecision(id, decision())).authorizationsWithoutAsking).toEqual({ broad: false })
		expect((await svc.applyCapabilityDecision(id, decision({ authorizations: null }))).authorizationsWithoutAsking).toBeUndefined()
	})

	test("a decision leaving the accounts grant without canCreateAuthWit deletes the consent", async () => {
		const { svc, id } = await holding([withAuthWit, listed], { broad: false })
		const next = await svc.applyCapabilityDecision(
			id,
			decision({ grantRecords: [withoutAuthWit], replaceTypes: ["accounts"], approvedTypes: ["accounts"] }),
		)
		expect(next.authorizationsWithoutAsking).toBeUndefined()
	})

	test("a consent the decision cannot read is refused before any write", async () => {
		const { svc, id } = await holding([withAuthWit, listed])
		const malformed = decision({ addAccounts: ["aztec:1:0xaa"], authorizations: { broad: "yes" } as never })
		await expect(svc.applyCapabilityDecision(id, malformed)).rejects.toBeInstanceOf(ValidationError)
		const row = await svc.getDappSession(id)
		expect(row.accounts).toEqual([])
		expect(row.authorizationsWithoutAsking).toBeUndefined()
	})

	test.each([
		["the narrow On lands last", true],
		["the broad widening lands last", false],
	])("a narrow On and a concurrent widening to any contract read as ask: %s", async (_name, onLast) => {
		const { svc, id } = await holding([withAuthWit, listed])
		const narrowOn = decision({ authorizations: { broad: false }, requiresGrant: ["accounts"] })
		const [first, second] = onLast ? [widenToAnyContract, narrowOn] : [narrowOn, widenToAnyContract]
		await svc.applyCapabilityDecision(id, first)
		const row = await svc.applyCapabilityDecision(id, second)
		expect(row.authorizationsWithoutAsking).toEqual({ broad: false })
		expect(effective(row)).toBe(false)
	})

	test("a widening to any contract through setCapabilityGrants reads as ask", async () => {
		const { svc, id } = await holding([withAuthWit, listed], { broad: false })
		expect(effective(await svc.getDappSession(id))).toBe(true)
		expect(effective(await svc.setCapabilityGrants(id, [withAuthWit, anyContract]))).toBe(false)
	})

	test("an explicit broad On survives an unrelated decision", async () => {
		const { svc, id } = await holding([withAuthWit, anyContract], { broad: true })
		const data = grant({ type: "data", addressBook: true })
		const row = await svc.applyCapabilityDecision(id, decision({ grantRecords: [data], approvedTypes: ["data"] }))
		expect(row.authorizationsWithoutAsking).toEqual({ broad: true })
		expect(effective(row)).toBe(true)
	})

	test("a consent given against an accounts grant revoked meanwhile is refused", async () => {
		const { svc, id } = await holding([withAuthWit, listed])
		await svc.setCapabilityGrants(id, [listed])
		const late = decision({ authorizations: { broad: false }, requiresGrant: ["accounts"] })
		await expect(svc.applyCapabilityDecision(id, late)).rejects.toBeInstanceOf(CapabilityNotGrantedError)
		expect((await svc.getDappSession(id)).authorizationsWithoutAsking).toBeUndefined()
	})

	test("a revoke through setCapabilityGrants deletes the consent, and a re-grant starts from ask", async () => {
		const { svc, id } = await holding([withAuthWit, listed], { broad: false })
		expect((await svc.setCapabilityGrants(id, [withoutAuthWit, listed])).authorizationsWithoutAsking).toBeUndefined()
		const regranted = await svc.setCapabilityGrants(id, [withAuthWit, listed])
		expect(regranted.authorizationsWithoutAsking).toBeUndefined()
		expect(effective(regranted)).toBe(false)
	})

	test("the Settings switch stores broad only when the row and the grants both reach any contract, and emits the update", async () => {
		const { svc, id } = await holding([withAuthWit, anyContract])
		const updates: DappSession[] = []
		svc.onDappSessionUpdated.add((row) => updates.push(row))
		expect((await svc.setAuthorizationsWithoutAsking(id, true, true)).authorizationsWithoutAsking).toEqual({ broad: true })
		await svc.setCapabilityGrants(id, [withAuthWit, listed])
		expect((await svc.setAuthorizationsWithoutAsking(id, true, true)).authorizationsWithoutAsking).toEqual({ broad: false })
		expect((await svc.setAuthorizationsWithoutAsking(id, false, false)).authorizationsWithoutAsking).toBeUndefined()
		expect(updates.map((row) => row.authorizationsWithoutAsking)).toEqual([
			{ broad: true },
			{ broad: true },
			{ broad: false },
			undefined,
		])
	})

	test("the Settings switch refuses On without canCreateAuthWit and a non-boolean; Off always succeeds", async () => {
		const { svc, id } = await holding([withoutAuthWit, listed])
		await expect(svc.setAuthorizationsWithoutAsking(id, true, false)).rejects.toBeInstanceOf(CapabilityNotGrantedError)
		await expect(svc.setAuthorizationsWithoutAsking(id, "true" as never, false)).rejects.toBeInstanceOf(ValidationError)
		await expect(svc.setAuthorizationsWithoutAsking(id, true, "yes" as never)).rejects.toBeInstanceOf(ValidationError)
		expect((await svc.getDappSession(id)).authorizationsWithoutAsking).toBeUndefined()
		expect((await svc.setAuthorizationsWithoutAsking(id, false, false)).authorizationsWithoutAsking).toBeUndefined()
		await svc.setCapabilityGrants(id, [])
		await expect(svc.setAuthorizationsWithoutAsking(id, false, false)).resolves.toMatchObject({ id })
	})

	test("a Settings On given against listed scopes, landing after a widening to any contract, stores narrow and asks", async () => {
		const { svc, id } = await holding([withAuthWit, listed])
		await svc.applyCapabilityDecision(id, widenToAnyContract)
		const row = await svc.setAuthorizationsWithoutAsking(id, true, false)
		expect(row.authorizationsWithoutAsking).toEqual({ broad: false })
		expect(effective(row)).toBe(false)
	})

	test.each([
		["a decision, then Settings", "settings"],
		["Settings, then a decision", "decision"],
	])("a Settings write and a window decision leave the later one: %s", async (_name, last) => {
		const { svc, id } = await holding([withAuthWit, anyContract])
		const stale = decision({ authorizations: { broad: false }, requiresGrant: ["accounts"] })
		const writes =
			last === "settings"
				? [svc.applyCapabilityDecision(id, stale), svc.setAuthorizationsWithoutAsking(id, true, true)]
				: [svc.setAuthorizationsWithoutAsking(id, true, true), svc.applyCapabilityDecision(id, stale)]
		await Promise.all(writes)
		const expected = last === "settings" ? { broad: true } : { broad: false }
		expect((await svc.getDappSession(id)).authorizationsWithoutAsking).toEqual(expected)
	})

	test("a tampered consent fails the MAC and the row is dropped", async () => {
		const { svc, id, browserApi } = await holding([withAuthWit, anyContract], { broad: false })
		const key = `${ROW_ROOT}@${id}`
		const stored = JSON.parse((await browserApi.storage.local.get(key))[key] as string)
		await browserApi.storage.local.set({ [key]: JSON.stringify({ ...stored, authorizationsWithoutAsking: { broad: true } }) })
		expect(await svc.tryGetDappSessionByOriginAndChain("https://dapp.example", "1", "p1")).toBeUndefined()
	})

	test("a signed consent the schema refuses hides the row", async () => {
		const { service: svc, browserApi } = await makeService()
		await plantRowSignedBy(browserApi, { ...rowFor("p1"), authorizationsWithoutAsking: { broad: "yes" } } as never, "p1")
		expect(await svc.tryGetDappSessionByOriginAndChain("https://dapp.example", "1", "p1")).toBeUndefined()
		await plantRowSignedBy(browserApi, { ...rowFor("p1"), authorizationsWithoutAsking: { broad: true } }, "p1")
		expect((await svc.tryGetDappSessionByOriginAndChain("https://dapp.example", "1", "p1"))?.authorizationsWithoutAsking).toEqual({
			broad: true,
		})
	})

	test("a projected grant verifies its MAC after a round trip", async () => {
		const { svc, id, browserApi } = await holding([withAuthWit])
		const projected = [
			{ type: "contracts", contracts: [`0x${"0aBc".repeat(16)}`], canRegister: true, extra: 1 },
			{ type: "simulation", transactions: { scope: [{ contract: "*", function: "transfer" }] }, utilities: { scope: "*" } },
		].map((cap) => grant(projectKnownCapability(cap) as Record<string, unknown>))
		await svc.applyCapabilityDecision(id, decision({ grantRecords: projected, approvedTypes: ["contracts", "simulation"] }))
		const reader = new DappSessionService(new LoggerStore(new ConfigStore()), browserApi)
		const collection = new ServiceCollection()
		collection.add(makeProfileStub(await rowKeysOf("p1", "p2", "p2-own")) as never)
		collection.add(reader)
		await collection.start()
		const row = await reader.getDappSession(id)
		expect(row.capabilityGrants?.slice(1)).toEqual(projected)
	})
})

describe("refuseVerification", () => {
	const ORIGIN = "https://dapp.example"
	const TUPLE = { origin: ORIGIN, chainId: "1", profileId: "p1" }

	/** As the real provider: no key while locked, for a profile that is not the active one, or in
	 *  recovery mode. */
	async function makeLockAwareService() {
		const made = await makeService()
		made.profileStub.deriveDappSessionMacKey.mockImplementation(async (profileId: string) => {
			if (recoveryProfiles.has(profileId)) throw new RecoveryModeError()
			if (activeProfile?.id !== profileId) throw new Error("Wallet locked")
			return realMacKey(profileId)
		})
		const refused: unknown[] = []
		const deleted: Array<{ id: string }> = []
		made.service.onVerificationRefused.add((tuple) => refused.push(tuple))
		made.service.onDappSessionDeleted.add((row) => deleted.push(row))
		const stored = async () =>
			Object.keys((await made.browserApi.storage.local.get(null)) as Record<string, unknown>)
				.filter((k) => k.startsWith(`${ROW_ROOT}@`))
				.sort()
		return { ...made, refused, deleted, stored }
	}

	test.each([
		["the row is stored", false, "revoked"],
		["nothing of the app is stored", true, "absent"],
	] as const)("ends the app's live channels when %s", async (_, empty, result) => {
		const svc = await makeLockAwareService()
		if (!empty) await plantRowSignedBy(svc.browserApi, rowFor("p1"), "p1")
		expect(await svc.service.refuseVerification(TUPLE)).toBe(result)
		expect(svc.refused).toEqual([TUPLE])
	})

	test("a delete that fails answers unavailable and ends the channels again after it", async () => {
		const svc = await makeLockAwareService()
		await plantRowSignedBy(svc.browserApi, rowFor("p1"), "p1")
		const order: string[] = []
		svc.service.onVerificationRefused.add(() => order.push("refused"))
		svc.browserApi.storage.local.remove = async () => {
			order.push("remove")
			throw new Error("quota")
		}
		expect(await svc.service.refuseVerification(TUPLE)).toBe("unavailable")
		expect(order).toEqual(["refused", "remove", "refused"])
	})

	test.each([
		["locked", () => undefined],
		["another profile active", () => ({ id: "p2" })],
		["in recovery mode", () => ({ id: "p1" })],
	])("%s, every row of the app under the window's profile is deleted, each by its storage key", async (state, active) => {
		const svc = await makeLockAwareService()
		await plantRowSignedBy(svc.browserApi, rowFor("p1"), "p1")
		await plantRowSignedBy(svc.browserApi, { ...rowFor("p1"), id: "duplicate" }, "p1")
		activeProfile = active()
		if (state === "in recovery mode") recoveryProfiles.add("p1")
		expect(await svc.service.refuseVerification(TUPLE)).toBe("revoked")
		expect(await svc.stored()).toEqual([])
		expect(svc.deleted.map((row) => row.id).sort()).toEqual(["duplicate", "p1-row"])
	})

	test("a replacement row of the app is deleted too, and other apps, chains and profiles are kept", async () => {
		const svc = await makeLockAwareService()
		await plantRowSignedBy(svc.browserApi, { ...rowFor("p1"), id: "replacement" }, "p1")
		await plantRowSignedBy(svc.browserApi, { ...rowFor("p1"), id: "other-chain", chainId: "2" }, "p1")
		await plantRowSignedBy(svc.browserApi, { ...rowFor("p1"), id: "other-app", dappMetadata: { url: "https://other.example" } }, "p1")
		await plantRowSignedBy(svc.browserApi, rowFor("p2"), "p2")
		// A signed row moved to another key: deleted at the key it lives under, and named by it.
		const moved = (await svc.browserApi.storage.local.get(`${ROW_ROOT}@replacement`)) as Record<string, unknown>
		await svc.browserApi.storage.local.set({ [`${ROW_ROOT}@moved`]: moved[`${ROW_ROOT}@replacement`] })
		expect(await svc.service.refuseVerification(TUPLE)).toBe("revoked")
		expect(await svc.stored()).toEqual([`${ROW_ROOT}@other-app`, `${ROW_ROOT}@other-chain`, `${ROW_ROOT}@p2-row`])
		expect(svc.deleted.map((row) => row.id).sort()).toEqual(["moved", "replacement"])
	})

	test("sealed rows the scan held no key for answer unavailable, even when an unlock lands during the deletes", async () => {
		const svc = await makeLockAwareService()
		const p1Keys = svc.profileStub.keyring.get("p1")
		if (!p1Keys) throw new Error("p1 is unlocked")
		const { mac: _drop, ...signable } = { ...rowFor("p1"), id: "sealed" }
		const sealedKey = `${ROW_ROOT}@sealed`
		const text = JSON.stringify({ ...signable, mac: await signDappSession(await realMacKey("p1"), signable) })
		const sealed = await sealRow(p1Keys, text, { root: ROW_ROOT, storageKey: sealedKey, profileId: "p1" })
		await svc.browserApi.storage.local.set({ [sealedKey]: JSON.stringify({ profileId: "p1", sealed }) })
		await plantRowSignedBy(svc.browserApi, rowFor("p1"), "p1")
		svc.profileStub.keyring.delete("p1")
		svc.service.onDappSessionDeleted.add(() => svc.profileStub.keyring.set("p1", p1Keys))

		expect(await svc.service.refuseVerification(TUPLE)).toBe("unavailable")
		expect(await svc.stored()).toEqual([sealedKey])
	})

	test.each([
		["no profile id", { ...TUPLE, profileId: "" }],
		["no origin", { ...TUPLE, origin: undefined }],
	])("refuses a target with %s before ending anything", async (_, bad) => {
		const svc = await makeLockAwareService()
		await expect(svc.service.refuseVerification(bad as never)).rejects.toBeInstanceOf(ValidationError)
		expect(svc.refused).toEqual([])
	})
})

describe("confirmVerification", () => {
	const HASH = "3c".repeat(32)

	test("a check's hash is relayed to the listeners before the call answers", async () => {
		const { service } = await makeService()
		const confirmed: unknown[] = []
		service.onVerificationConfirmed.add((payload) => confirmed.push(payload))
		const answered = service.confirmVerification(HASH)
		expect(confirmed).toEqual([{ verificationHash: HASH }])
		await expect(answered).resolves.toBeUndefined()
	})

	test.each([
		["upper-case hex", HASH.toUpperCase()],
		["63 characters", HASH.slice(1)],
		["a non-string", 7],
	])("refuses %s and relays nothing", async (_, bad) => {
		const { service } = await makeService()
		const confirmed: unknown[] = []
		service.onVerificationConfirmed.add((payload) => confirmed.push(payload))
		await expect(service.confirmVerification(bad as never)).rejects.toBeInstanceOf(ValidationError)
		expect(confirmed).toEqual([])
	})
})

describe("purgeForChain", () => {
	test("only the given profile's sessions on the given chain go, with their delete events", async () => {
		const logger = new LoggerStore(new ConfigStore())
		const browserApi = new FakeBrowserApi()
		browserApi.reset()
		const collection = new ServiceCollection()
		collection.add(makeProfileStub(await rowKeysOf("p1", "p2", "p2-own")) as never)
		const service = new DappSessionService(logger, browserApi)
		collection.add(service)
		await collection.start()
		const kept = await service.addDappSession({ url: "https://a.example" }, [], [], AccessLevel.Transactions, "2", "p1")
		await service.addDappSession({ url: "https://a.example" }, [], [], AccessLevel.Transactions, "1", "p1")
		await service.addDappSession({ url: "https://b.example" }, [], [], AccessLevel.Transactions, "1", "p1")
		activeProfile = { id: "p2" }
		const other = await service.addDappSession({ url: "https://a.example" }, [], [], AccessLevel.Transactions, "1", "p2")
		const deleted: string[] = []
		service.onDappSessionDeleted.add(async (row) => {
			deleted.push(row.chainId)
		})

		await service.purgeForChain("p1", 1)

		expect(deleted).toEqual(["1", "1"])
		expect((await service.getDappSessions()).map((s) => s.id)).toEqual([other.id])
		activeProfile = { id: "p1" }
		expect((await service.getDappSessions()).map((s) => s.id)).toEqual([kept.id])
	})
})

describe("the every-site switch", () => {
	const ORIGIN = "https://dapp.example"
	const POLICY_KEY = "nulo:core:discoveryPolicy@p1"
	const policyRow = async (browserApi: FakeBrowserApi) => (await browserApi.storage.local.get(POLICY_KEY))[POLICY_KEY]

	test("turning on writes the active profile's row and emits once; a new site is then allowed", async () => {
		const { service, browserApi } = await makeService()
		const changes: unknown[] = []
		service.onEverySiteChanged.add((change) => changes.push(change))
		expect(await service.allowsNewSite("p1", ORIGIN)).toBe(false)
		await service.setEverySite("p1", true)
		expect(changes).toEqual([{ profileId: "p1", on: true }])
		expect(await service.getEverySite()).toEqual({ profileId: "p1", on: true })
		expect(await service.allowsNewSite("p1", ORIGIN)).toBe(true)
		expect(await service.allowsNewSite("p2", ORIGIN)).toBe(false)
		expect(await policyRow(browserApi)).toBeDefined()
	})

	test.each([
		["another profile's id", "p2", () => ({ id: "p1" }), SessionEndedError],
		["a locked wallet", "p1", () => undefined, Error],
	])("a write for %s is refused and writes nothing", async (_, profileId, active, error) => {
		const { service, browserApi } = await makeService()
		const changes: unknown[] = []
		service.onEverySiteChanged.add((change) => changes.push(change))
		activeProfile = active()
		await expect(service.setEverySite(profileId, true)).rejects.toBeInstanceOf(error)
		expect(Object.keys((await browserApi.storage.local.get(null)) as object)).toEqual([])
		expect(changes).toEqual([])
	})

	test("a write a deletion of the profile overtook writes nothing", async () => {
		const { service, profileStub, browserApi } = await makeService()
		profileStub.captureExecutionFence.mockImplementationOnce(async () => {
			const fence = { profileId: "p1", epoch: profileStub.deletionState.capture("p1") }
			profileStub.deletionState.beginDeletion("p1")
			return fence
		})
		await expect(service.setEverySite("p1", true)).rejects.toThrow("being deleted")
		expect(await policyRow(browserApi)).toBeUndefined()
	})

	test("a read from an onVerificationRefused listener sees the refused site", async () => {
		const { service } = await makeService()
		await service.setEverySite("p1", true)
		let read: Promise<boolean> | undefined
		service.onVerificationRefused.add(({ origin, profileId }) => {
			read ??= service.allowsNewSite(profileId, origin)
		})
		expect(await service.refuseVerification({ origin: ORIGIN, chainId: "1", profileId: "p1" })).toBe("absent")
		expect(await read).toBe(false)
		expect(await service.allowsNewSite("p1", "https://other.example")).toBe(true)
	})

	test("a refusal whose record cannot be written keeps its outcome", async () => {
		const { service, browserApi } = await makeService()
		await plantRowSignedBy(browserApi, rowFor("p1"), "p1")
		await service.setEverySite("p1", true)
		const set = browserApi.storage.local.set.bind(browserApi.storage.local)
		browserApi.storage.local.set = async (items) => {
			if (POLICY_KEY in items) throw new Error("quota")
			return set(items)
		}
		expect(await service.refuseVerification({ origin: ORIGIN, chainId: "1", profileId: "p1" })).toBe("revoked")
		expect(await service.allowsNewSite("p1", ORIGIN)).toBe(true)
	})

	test("a failed read is off", async () => {
		const { service, browserApi } = await makeService()
		await service.setEverySite("p1", true)
		browserApi.storage.local.get = async () => {
			throw new Error("storage gone")
		}
		expect(await service.allowsNewSite("p1", ORIGIN)).toBe(false)
	})

	test("turning off deletes the row at once and emits", async () => {
		const { service, browserApi } = await makeService()
		await service.setEverySite("p1", true)
		const changes: unknown[] = []
		service.onEverySiteChanged.add((change) => changes.push(change))
		await service.setEverySite("p1", false)
		expect(await policyRow(browserApi)).toBeUndefined()
		expect(changes).toEqual([{ profileId: "p1", on: false }])
		expect(await service.allowsNewSite("p1", ORIGIN)).toBe(false)
	})

	test("purgeForProfile removes the profile's row", async () => {
		const { service, browserApi } = await makeService()
		await service.setEverySite("p1", true)
		await service.purgeForProfile("p1")
		expect(await policyRow(browserApi)).toBeUndefined()
	})

	test("a plaintext on-row stays off after the profile's unlock seals its rows; a sealed one allows", async () => {
		const { service, profileStub, browserApi } = await makeService()
		const plaintext = JSON.stringify({ everySite: true, checkRefused: [] })
		const countsKey = "nulo:core:dappRegistrations@p1"
		await browserApi.storage.local.set({ [POLICY_KEY]: plaintext, [countsKey]: JSON.stringify({}) })
		profileStub.onRowKeysReady.invoke("p1")
		// The registration counts seal last of the profile's rows: once they are sealed, so is all else.
		await vi.waitFor(async () => expect((await browserApi.storage.local.get(countsKey))[countsKey]).not.toBe(JSON.stringify({})))
		expect(await policyRow(browserApi)).toBe(plaintext)
		expect(await service.allowsNewSite("p1", ORIGIN)).toBe(false)
		await service.setEverySite("p1", true)
		expect(await service.allowsNewSite("p1", ORIGIN)).toBe(true)
	})
})

describe("an app's registration limit", () => {
	const A = "https://a.example"
	const B = "https://b.example"
	const COUNTS_KEY = "nulo:core:dappRegistrations@p1"
	const connect = (service: DappSessionService, url: string | undefined, chainId = "1", profileId = "p1") =>
		service.addDappSession(url === undefined ? {} : { url }, [], [], AccessLevel.Transactions, chainId, profileId)
	const counts = async (browserApi: FakeBrowserApi, profileStub: ReturnType<typeof makeProfileStub>, profileId = "p1") =>
		sealedEntityStorage("dappRegistrations", browserApi.storage.local, profileStub.rowKeys).get(profileId)

	test("lands on the session's own app and chain only, and reads back", async () => {
		const { service, browserApi, profileStub } = await makeService()
		const a = await connect(service, A, "1")
		const b = await connect(service, B, "2")
		const aOnTwo = await connect(service, A, "2")

		expect(await service.setRegistrationShare(a.id, 64)).toEqual({ used: 0, limit: 64, networkUsed: 0, networkTotal: 128 })
		expect(await counts(browserApi, profileStub)).toEqual({ "1": { total: 0, apps: {}, shares: { [A]: 64 } } })
		expect(await service.getRegistrationUse(a.id)).toEqual({ used: 0, limit: 64, networkUsed: 0, networkTotal: 128 })
		expect((await service.getRegistrationUse(b.id)).limit).toBe(32)
		expect((await service.getRegistrationUse(aOnTwo.id)).limit).toBe(32)
	})

	test.each([
		["an unknown session", async () => "missing", "Invalid id"],
		[
			"an expired session",
			async (service: DappSessionService) => {
				const row = await connect(service, A)
				vi.spyOn(Date, "now").mockReturnValue(row.expiry + 1)
				return row.id
			},
			"Session expired",
		],
		[
			"a locked wallet",
			async (service: DappSessionService) => {
				const row = await connect(service, A)
				activeProfile = undefined
				return row.id
			},
			"Wallet locked",
		],
		[
			"another profile's session",
			async (service: DappSessionService) => {
				activeProfile = { id: "p2" }
				const row = await connect(service, A, "1", "p2")
				activeProfile = { id: "p1" }
				return row.id
			},
			SessionEndedError,
		],
		["a session with no app address", async (service: DappSessionService) => (await connect(service, undefined)).id, ValidationError],
		[
			"a session whose chain is not an integer",
			async (service: DappSessionService) => (await connect(service, A, "1.5")).id,
			ValidationError,
		],
		[
			"a session whose chain is not canonical",
			async (service: DappSessionService) => (await connect(service, A, "01")).id,
			ValidationError,
		],
		["an id that is not a string", async () => 7 as unknown as string, ValidationError],
	])("a write for %s is refused and writes no limit", async (_, target, refusal) => {
		const { service, browserApi } = await makeService()
		const sessionId = await target(service)
		const write = service.setRegistrationShare(sessionId, 64)
		await (typeof refusal === "string" ? expect(write).rejects.toThrow(refusal) : expect(write).rejects.toBeInstanceOf(refusal))
		vi.restoreAllMocks()
		expect(await browserApi.storage.local.get(COUNTS_KEY)).toEqual({})
	})

	test("a write a deletion of the profile overtook writes nothing", async () => {
		const { service, profileStub, browserApi } = await makeService()
		const row = await connect(service, A)
		profileStub.captureExecutionFence.mockImplementationOnce(async () => {
			const fence = { profileId: "p1", epoch: profileStub.deletionState.capture("p1") }
			profileStub.deletionState.beginDeletion("p1")
			return fence
		})
		await expect(service.setRegistrationShare(row.id, 64)).rejects.toThrow("being deleted")
		expect(await browserApi.storage.local.get(COUNTS_KEY)).toEqual({})
	})

	test("a write a network reset overtook leaves no limit on the cleared chain", async () => {
		const { service, browserApi, profileStub } = await makeService()
		const row = await connect(service, A)
		const read = service.getDappSession.bind(service)
		vi.spyOn(service, "getDappSession").mockImplementationOnce(async (id) => {
			const session = await read(id)
			await service.purgeForChain("p1", 1)
			return session
		})
		await expect(service.setRegistrationShare(row.id, 64)).rejects.toBeInstanceOf(SessionEndedError)
		expect((await counts(browserApi, profileStub)) ?? {}).not.toHaveProperty("1")
	})
})
