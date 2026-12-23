---
paths:
  - "**/*.test.{js,jsx,ts,tsx,mjs,cjs}"
  - "**/*.spec.{js,jsx,ts,tsx,mjs,cjs}"
---

# Tests

- Before adding a test, read the runner's config and its setup files: they say what files share and what is reset between them.
- Stub a global with `vi.stubGlobal`, never by assignment. Where files share a worker (`isolate: false`), an assigned global reaches the next file.
- A new module-level cache in `src` exports a reset, called from the setup file.
- Serve through the repo's own test-server helper. A test that closes a server itself also calls `closeAllConnections()`; `close()` alone waits out keep-alive.
- Wait on a condition or advance fake timers, never a fixed sleep.
