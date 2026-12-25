# PkgSteward Plugin Harness

Decoupled, zero-dependency plugin store, JSON Schema, bundled extensions, and CLI runtime for PkgSteward.

## Design Principles
- **Strict Core Isolation:** Installing, toggling, or removing any plugin (or all plugins) never breaks core PkgSteward workspaces.
- **Read-Only Harness vs. Runtime State:** `catalog.json`, `schema/`, and `packages/` remain read-only; installed plugins at runtime live under `<dataDir>/plugins/` with user configuration persisted in `<dataDir>/settings.json`.
- **Multi-Ecosystem Store Ready:** Supports appearance slots (`live-wallpaper`, `theme-preset`) as well as multi-ecosystem extension schemas (`project-analyzer`, `cleanup-rule`, `package-ecosystem`, `runtime-inspector`, `command-runner`) via standardized `contributes` metadata (`projectDetectors`, `cleanupTargets`, `registries`).

## Quick Start

### Via published `pkgsteward` / `pstw` CLI

Install globally (`npm install -g pkgsteward`) to run with `pstw`, or invoke directly with `npx pkgsteward`:

```sh
pstw setup --yes
pstw plugin catalog
pstw plugin install nordic-frost-theme
pstw plugin list
```

### Inside the source repository

```sh
# 1. Zero-friction one-command setup for default plugins
pnpm plugins:setup

# 2. Browse bundled catalog packages (wallpaper-engine, nordic-frost-theme)
pnpm plugin catalog

# 3. Install any bundled, local, archive, or remote plugin
pnpm plugin install nordic-frost-theme
pnpm plugin install ./path/to/my-plugin
pnpm plugin install ./my-plugin.tgz --dry-run

# 4. Scaffold & pack your own ecosystem plugin
pnpm plugin init ./my-ecosystem-plugin --template ecosystem
pnpm plugin pack ./my-ecosystem-plugin
pnpm plugin doctor
```

When the PkgSteward API server is running locally, pass `--api-url http://127.0.0.1:24681/api/v1` (or set `PKGSTEWARD_API_URL`) so installs/uninstalls run through the backend preview/confirm flow and `MutationGate`.

Both `pnpm plugins:setup` / `pnpm plugin` (monorepo) and `npx pkgsteward plugin` (packaged CLI) render PkgSteward's `[ PLUGINS ]` branded console UI in interactive terminals and fall back cleanly to plain output in CI, `NO_COLOR`, non-TTY streams, or when `PKGSTEWARD_CONSOLE_UI=plain` is set. Commands invoked with `--json` always emit pure JSON.
