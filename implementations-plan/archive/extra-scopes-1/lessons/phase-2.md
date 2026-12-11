# Phase 2: downstream and window

- Discovery stubs only wallet accounts: a keyed contract keeps its own code, so the builder now returns `accountScopes` beside `scopes`, and every discovery path (classic and NO_FROM) stubs the former.
- The scope registrar reads `pxe.getRegisteredAccounts()` once, lazily, so a send naming only accounts costs no extra PXE call.
- Storybook row captures: the preview decorator resets the theme, so a light capture needs the `globals=theme:light` URL parameter, not a toolbar click.
