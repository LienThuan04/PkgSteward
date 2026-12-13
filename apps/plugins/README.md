# PkgSteward Plugin Harness (`apps/plugins/`)

Decoupled, zero-dependency plugin store & developer harness for PkgSteward, sibling to `apps/api/` and `apps/web/`.

## Design Principles
- **Strict Core Isolation:** Installing, toggling, or removing any plugin (or all plugins) never breaks core PkgSteward workspaces.
- **Read-Only Harness vs. Runtime State:** `apps/plugins/` stores versioned schemas, bundled packages, and tooling; installed plugins at runtime live in `<dataDir>/plugins/` with user configuration persisted in `<dataDir>/settings.json`.
- **Multi-Ecosystem Store Ready:** Supports appearance slots (`live-wallpaper`, `theme-preset`) as well as multi-ecosystem extensions (`project-analyzer`, `cleanup-rule`, `package-ecosystem`, `runtime-inspector`, `command-runner`) via standardized `contributes` metadata (`projectDetectors`, `cleanupTargets`, `registries`).

## Quick Start

```sh
# 1. Zero-friction one-command setup for default plugins
pnpm plugins:setup

# 2. Browse bundled catalog packages (e.g. wallpaper-engine, nordic-frost-theme, python-ecosystem-kit)
pnpm plugin catalog

# 3. Install any bundled, local, archive, or remote plugin
pnpm plugin install python-ecosystem-kit
pnpm plugin install ./path/to/my-plugin
pnpm plugin install ./my-plugin.tgz --dry-run

# 4. Scaffold & pack your own ecosystem plugin
pnpm plugin init ./my-python-plugin --template ecosystem
pnpm plugin pack ./my-python-plugin
pnpm plugin doctor
```

When the PkgSteward API server is running locally, pass `--api-url http://127.0.0.1:24681/api/v1` (or set `PKGSTEWARD_API_URL`) so installs/uninstalls run through the backend preview/confirm flow and `MutationGate`.

Both `pnpm plugins:setup` and `pnpm plugin` render PkgSteward's `[ PLUGINS ]` branded console UI in interactive terminals and fall back to plain output in CI, `NO_COLOR`, non-TTY streams, or when `PKGSTEWARD_CONSOLE_UI=plain` is set. Commands invoked with `--json` always emit pure JSON.
