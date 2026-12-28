<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/assets/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="../../.github/assets/logo.svg">
    <img alt="PkgSteward logo" src="../../.github/assets/logo.svg" width="96" height="96">
  </picture>
</p>

# @pkgsteward/web

**Browser workspace interface package for PkgSteward.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](../../LICENSE)

> End users installing via `npx pkgsteward@beta` or `npm install -g pkgsteward` should start with the root [`README.md`](../../README.md). Workspace setup and contributor conventions live in [`CONTRIBUTING.md`](../../CONTRIBUTING.md).

> [!NOTE]
> Next.js 16 has breaking changes compared to older releases. Consult the bundled reference docs in `node_modules/next/dist/docs/`.

## Requirements

- **Node.js `>=22.18`**
- **pnpm 11** (`pnpm install`)

## Scripts

Run inside `apps/web/`:

```bash
pnpm install      # Install package dependencies
pnpm dev          # Start in dev mode (use `pnpm dev` at repo root for full workspace)
pnpm build        # Build production bundle to .next/
pnpm lint         # Run ESLint (blocks raw palette colors and dark: variants)
pnpm theme:check  # Verify WCAG AA contrast across all theme presets
pnpm i18n:check   # Verify vi.json / en.json translation parity
pnpm test         # Run frontend Node test suites
```

## UI & Safety Rules

- **Semantic theme tokens only:** Style with theme tokens (`bg-primary`, `text-muted-foreground`, etc.) — never raw color palettes, hex values in classes, or `dark:` modifiers.
- **Full i18n coverage:** Keep all user-facing strings synchronized in `messages/vi.json` and `messages/en.json` via `next-intl`.
- **Architecture:** Default to Server Components, keep interactive Client Components focused, and preserve **preview → confirm** workflows for mutating actions in a local, single-user workspace.

## License

Released under the [MIT License](../../LICENSE).
