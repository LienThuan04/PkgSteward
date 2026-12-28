<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/assets/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="../../.github/assets/logo.svg">
    <img alt="PkgSteward logo" src="../../.github/assets/logo.svg" width="96" height="96">
  </picture>
</p>

# @pkgsteward/api

**Local backend service package for PkgSteward.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../../LICENSE)

> End users installing via `npx pkgsteward@beta` or `npm install -g pkgsteward` should start with the root [`README.md`](../../README.md). Workspace setup and contributor conventions live in [`CONTRIBUTING.md`](../../CONTRIBUTING.md).

## Requirements

- **Node.js `>=22.18`** (`execa@10` requires Node 22+; use **Node.js 24** for backend Jest unit and e2e suites)
- **pnpm 11** (`pnpm install`)

## Scripts

Run inside `apps/api/`:

```bash
pnpm install      # Install package dependencies
pnpm dev          # Start in watch mode (use `pnpm dev` at repo root for full workspace)
pnpm build        # Build production bundle to dist/
pnpm lint         # Lint sources (verify clean git diff afterwards)
pnpm typecheck    # TypeScript check
pnpm test         # Run unit tests (Node 24)
pnpm test:e2e     # Run end-to-end tests (Node 24)
```

## Core Rules

- **Local & single-user:** No authentication, accounts, database, or Redis; binds strictly to `127.0.0.1` with validated loopback `Host`/`Origin` headers.
- **Path & command safety:** Validate every client-supplied path with `path.resolve()` and `realpath` inside `SCAN_ROOT_PATHS`, and execute external tools solely via `execa` argument arrays.
- **Destructive operations:** Always enforce a **preview → execute (`confirm: true`)** pair with audit logging and recomputed risk checks.
- **Tests:** Mock `execa` and filesystem mutations; never run real machine-wide package manager installs/updates in tests.

## License

Released under the [MIT License](../../LICENSE).
