#!/usr/bin/env bash
# Regenerates cli/package.json and cli/package-lock.json, the npm tree install.sh installs with
# `npm ci`, for one Aztec version: `.github/actions/setup-aztec/lock.sh <aztec version>`.
# Run it on every Aztec bump and review the lockfile diff like any dependency change.
set -euo pipefail

VERSION="${1:?usage: lock.sh <aztec version>}"
CLI_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/cli"

at_least() {
	[ "$(printf '%s\n' "$1" "$2" | sort -V | head -n1)" = "$2" ]
}
NPM_HAVE=$(npm --version)
if ! at_least "$NPM_HAVE" 11.17.0; then
	echo "npm $NPM_HAVE predates min-release-age-exclude (11.17.0), which this resolve's age gate needs." >&2
	exit 1
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
# Each override lifts a package to the first release past all its advisories, which its dependents'
# ranges exclude. Drop one once a fresh resolve without it locks no copy below that floor.
# - glob 14.0.6: noir_codegen and jest 30 take ^13.0.6, node-pg-migrate ~11.1.0,
#   test-exclude ^10.4.1.
# - minimatch 11.0.8: test-exclude takes ^10.2.2.
# - systeminformation 5.33.16: @opentelemetry/host-metrics pins 5.23.8 exactly.
# - ws 8.23.0: viem pins 8.21.0 exactly.
# glob 14 and minimatch 11 are majors those dependents predate. `aztec start` only imports glob,
# through node-pg-migrate, and calls neither: re-check that whenever the tree moves.
cat > "$WORK/package.json" <<JSON
{
  "name": "aztec-cli",
  "private": true,
  "dependencies": {
    "@aztec-labs/aztec": "$VERSION",
    "@aztec-labs/cli-wallet": "$VERSION"
  },
  "overrides": {
    "glob": "^14.0.6",
    "minimatch": "^11.0.8",
    "systeminformation": "^5.33.16",
    "ws": "^8.23.0"
  }
}
JSON

# The same 7-day gate as bunfig.toml, with the Aztec scopes exempt as they are there; the registry
# is named so a user-level mirror cannot write its URLs into the committed lockfile.
(
	cd "$WORK"
	npm_config_registry=https://registry.npmjs.org/ \
		npm_config_min_release_age=7 \
		npm_config_min_release_age_exclude=$'@aztec-labs/*\n\n@aztec-foundation/*' \
		npm install --package-lock-only --ignore-scripts --no-audit --no-fund
)

mkdir -p "$CLI_DIR"
cp "$WORK/package.json" "$WORK/package-lock.json" "$CLI_DIR/"
echo "Locked $(grep -c '"resolved":' "$CLI_DIR/package-lock.json") packages for Aztec $VERSION in $CLI_DIR."
