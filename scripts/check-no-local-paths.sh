#!/usr/bin/env bash

set -euo pipefail

# A home under a mount (`/mnt/<volume>/<user>`, WSL's `/mnt/c/Users`) counts too, as in the plans
# gate's LOCAL_PATH_RE; `/root` does not, since the container scripts here use it.
pattern='/Users/[A-Za-z]|/home/[A-Za-z]|/mnt/[A-Za-z0-9._-]+/[A-Za-z]'

# Vendored upstream noir artifacts are byte-exact (digest-pinned); their file_map embeds
# Aztec's own public CI build paths, not a local-machine leak.
mapfile -t hits < <(
	git grep -i -l -E "$pattern" -- \
		. \
		':!scripts/check-no-local-paths.sh' \
		':!packages/aztec-runtime/src/account/artifacts/*.json' \
		':!packages/aztec-runtime/src/pxe/frozen-samples/*/*.json' || true
)

if ((${#hits[@]} > 0)); then
	printf '%s\n' 'absolute home-directory path detected:' >&2
	printf ' - %s\n' "${hits[@]}" >&2
	printf '%s\n' 'Rewrite to a repo-relative path, or extend the allowlist in scripts/check-no-local-paths.sh if the path is not a local-machine leak.' >&2
	exit 1
fi

printf '%s\n' 'ok: no absolute home-directory paths found'
