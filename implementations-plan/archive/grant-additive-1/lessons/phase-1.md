# Phase 1: the join

## Attempts

- `admits` first disagreed with the checkers on requests that ask nothing (an empty address list, an
  empty scope array, an empty signer list): the checkers admit them, so `admits` now treats them as
  asking nothing. Found by T1's oracle comparison, not by an example.
- Two counterexamples remained with `additionalScopes: "*"` asked against a held list `[E1, E2]`. The
  cause was the probe, not `admits`: the third keyed address was `0x3e…3e`, above the BN254 modulus, so
  `sameFieldAddress` refused it in every grant and no probe told `"*"` from `[E1, E2]`. Every probe
  address is now a field element (`0x1f…1f`).
- The property tests then hit vitest's 5 s timeout: the containment check rebuilt the held rights once
  per probe. One `Set` per run and an explicit 120 s budget; T1 runs 41 tests in about 33 s.
- `maximalRecords` compared every pair of records: 60 ms for a row at the ceiling. Indexing candidates
  by pattern key brought it to about 7 ms; T1 pins it under 1 s.

## Checks

- Phase 1's mutation check, run once: `joinGrants` replaced locally by last-record-per-type (the old
  replacement) fails J1 on all six types; restored from a copy, not from git (the file was untracked).
- Biome's cognitive-complexity budget refused `indexOf` (16) and `foldForDisplay` (20); each split
  into a helper, no suppression.
