// @vitest-environment node

import { afterEach, describe, expect, test, vi } from "vitest"
import type { ILogger } from "@nulo/wallet-core/logger"
import type { ListedArtifacts } from "../pxe/listed-artifacts"
import { pullListed } from "./pull-listed"

const logger: ILogger = { log: () => {} }

/** The host's view of the set: `adopt` and a push both end the wait for the first one. */
function artifacts() {
	let held = false
	const adopted: unknown[] = []
	const fake = {
		hasSet: () => held,
		adopt: (set: unknown) => {
			adopted.push(set)
			held = true
		},
		push: () => {
			held = true
		},
	}
	return { fake, adopted, artifacts: fake as unknown as ListedArtifacts }
}

afterEach(() => {
	vi.useRealTimers()
})

describe("the host's first read of the listed classes", () => {
	test("a failed read is retried until the service worker answers, and its empty answer is adopted", async () => {
		vi.useFakeTimers()
		const { adopted, artifacts: listed } = artifacts()
		const pull = vi.fn().mockRejectedValueOnce(new Error("no answer")).mockResolvedValueOnce(undefined)
		const done = pullListed({ artifacts: listed, pull }, logger)
		await vi.advanceTimersByTimeAsync(1_000)
		await done
		expect([pull.mock.calls.length, adopted]).toEqual([2, [undefined]])
	})

	test("a push that lands during the wait ends the retries", async () => {
		vi.useFakeTimers()
		const { fake, adopted, artifacts: listed } = artifacts()
		const pull = vi.fn().mockRejectedValue(new Error("no answer"))
		const done = pullListed({ artifacts: listed, pull }, logger)
		await vi.advanceTimersByTimeAsync(0)
		fake.push()
		await vi.advanceTimersByTimeAsync(60_000)
		await done
		expect([pull.mock.calls.length, adopted]).toEqual([1, []])
	})
})
