import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { PACKAGE_SRC_ROOTS, REPO_ROOT, sourceFiles, TEST_FILE } from "../../../../scripts/type-roles/source-scan"

/**
 * An app's registration limit is the person's choice: the setter is named only where it is
 * declared and on one app's page in Settings, so no dApp path, window or other screen reaches it.
 */
const DECLARED = [
	"apps/extension/src/wallet/services/dapp-session/client.ts",
	"apps/extension/src/wallet/services/dapp-session/service.ts",
	"apps/extension/src/wallet/services/dapp-session/spec.ts",
]
const CALLER = "apps/extension/src/popup/pages/settings/connected-apps/[id].vue"

describe("the registration limit's setter", () => {
	test("is named only where it is declared and on one app's page in Settings", () => {
		const files = sourceFiles({
			roots: ["apps/extension/src", ...PACKAGE_SRC_ROOTS],
			exts: ["ts", "js", "vue"],
			skip: [TEST_FILE, /\.d\.ts$/],
		})
		const naming = files.filter((file) => readFileSync(join(REPO_ROOT, file), "utf8").includes("setRegistrationShare"))
		expect(naming).toEqual([...DECLARED, CALLER].sort())
	})
})
