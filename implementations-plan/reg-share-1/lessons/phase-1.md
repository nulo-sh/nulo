# Phase 1 and 2: build

## Attempts

- The page imported the standard limit from the session client; the page test mocks that module without the constant, so the section failed to render. The page now imports it from `spec.ts`, which the client re-exports anyway.
- `MemoryStorageArea.get(null)` does not typecheck; `get()` reads every key.

## Consults
