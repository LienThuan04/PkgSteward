<p align="center"><img src=".github/assets/logo-wordmark.svg" alt="PkgSteward logo" width="340"></p>

# PkgSteward

**A local CLI and browser workspace to scan, inspect, clean, and manage Node.js projects and packages on your machine.**

[![CI](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml/badge.svg)](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml)
[![npm beta](https://img.shields.io/npm/v/pkgsteward/beta.svg)](https://www.npmjs.com/package/pkgsteward)
[![Website](https://img.shields.io/badge/Website-pkgsteward.js.org-E60023)](https://pkgsteward.js.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[Website & Docs](https://pkgsteward.js.org/) · English · [Tiếng Việt](README.vi.md)

## Quick start

### Global install (recommended for daily use)

Install once globally to register both the short **`pstw`** command alias and **`pkgsteward`** on your `PATH`:

```bash
npm install -g pkgsteward
pstw
```

Or with pnpm:

```bash
pnpm add -g pkgsteward
pstw
```

### Try instantly without installing

```bash
npx pkgsteward
```

> [!NOTE]
> PkgSteward is in **`0.x` beta**. To pin the beta dist-tag explicitly, run `npm install -g pkgsteward@beta` or `npx pkgsteward@beta`. Run `pstw update` or `pstw --version` anytime to verify your installed version (see [`CHANGELOG.md`](CHANGELOG.md) for release notes). For source builds and contributor setup, see [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Everyday terminal commands (no web server required)

Run quick diagnostics, inspect projects, measure reclaimable disk space, or pipe structured JSON straight in your terminal without booting the browser workspace:

```bash
# Check Node.js compatibility, npm/pnpm/yarn, data folder, plugins, and local ports
pstw doctor

# Summarize the current project's packageManager, lockfile, Node reqs, deps, and footprint
pstw inspect

# Discover stale or large Node.js projects in a workspace as a compact table
pstw scan ./projects --depth 3 --sort age --older-than 90d

# Measure reclaimable node_modules, framework caches, and build outputs (100% read-only)
pstw disk ./projects --profile all --top 10 --size-unit mb

# Preview and safely prune old node_modules & caches interactively on the terminal (TUI)
pstw clean ./projects --older-than 90d --dry-run
pstw clean ./projects --profile node,caches --older-than 90d

# Inspect resolved config precedence & runtime data directory
pstw config show
pstw config path

# Check npm registry / GitHub Releases for a newer release
pstw update --check

# Interactive first-run configuration wizard (add --yes for defaults or --dry-run to preview)
pstw setup

# Manage bundled or local plugins from the terminal
pstw plugin catalog
pstw plugin list

# Enable tab completion in your shell (powershell, pwsh, bash, zsh)
pstw completion powershell
```

Add **`--json`** to `doctor`, `inspect`, `scan`, `disk`, `clean`, `config`, `update`, `setup`, `plugin`, or `--version` for machine-readable script output, **`--json-stream`** to `scan` or `disk` for line-by-line NDJSON, or **`--plain`** for unstyled ASCII/text output.

## Key capabilities

- **Workspace & dependency discovery:** Scan configured roots (or all local fixed drives) from either `pstw scan` or the browser workspace to inspect dependencies, lockfile status (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`), outdated releases, and security advisories across projects and workspaces.
- **Disk usage & safe cleanup:** Measure true unique byte sizes for `node_modules` and build caches via read-only `pstw disk` or the workspace UI, and bulk-clean unused artifacts behind mandatory **preview → confirm → audit log** checks.
- **Cross-OS command runner:** Run install, update, uninstall, or project scripts (`npm` / `pnpm` 9–12) in dedicated CMD or PowerShell windows on Windows, or in detached background processes with live streamed logs and process-group cancellation on Linux and macOS.
- **Global packages & manager pinning:** Inspect, install, update, switch, or repair global packages (`npm` 9–12, `pnpm` 10–12, `Yarn Classic 1.x`), pin `packageManager` cleanly in `package.json`, and roll back the previous pin in one step.
- **Node.js compatibility inspector:** Compare installed Node.js runtimes against `.nvmrc`, `.node-version`, and `engines.node` declarations via `pstw inspect` or in the workspace (read-only with copyable terminal commands).
- **Customizable workspace:** Light/dark themes, Vietnamese/English UI, global **Shortcuts** (`Ctrl+K` Settings Search, `Shift+?` cheatsheet), scoped Undo/Redo, activity history, and optional sandboxed UI/wallpaper plugins.

## Requirements & compatibility

### Node.js & OS support

- **Node.js `>=22.12`** (CI tests Node `22.12` / `22.13` and `24`).

| Platform | Beta support tier | Status |
|---|---|---|
| **Windows 11** | **Primary** | Supported in `0.x` beta (Recycle Bin, File Explorer, native CMD/PowerShell console runner, drive detection, `nvm-windows`) |
| **Linux** | **Supported (Beta)** | FreeDesktop Trash, `xdg-open` with headless session guard, streamed command runner (`-pgid` cancel), POSIX runtime probes (`nvm`, `mise`, `asdf`), and read-only system global prefix guard |
| **macOS** | **Supported (Beta)** | Trash (`~/.Trash`), Finder opener, streamed command runner (`-pgid` cancel), POSIX runtime probes (`nvm`, `mise`, `asdf`), `⌘`/`⌥`/`⇧` shortcuts, and read-only system global prefix guard |

### Package manager support matrix

| Manager | Scan & dependency analysis | Global packages | Command runner | `packageManager` pin |
|---|---|---|---|---|
| **npm 9–12** | Supported (`package-lock.json` v2/v3; `npm-shrinkwrap.json` rules apply for npm 12) | Supported (install, change, remove, outdated, npm self-switch/restore/repair) | Supported (CMD / PowerShell on Windows; streamed runner on Linux & macOS) | Supported |
| **pnpm 9–12** | Supported (`pnpm-lock.yaml` v9, including pnpm 12 two-document lockfiles) | Supported on `pnpm 10–12` (requires `pnpm setup` & `PNPM_HOME`; pnpm 9 read-only) | Supported (CMD / PowerShell on Windows; streamed runner on Linux & macOS) | Supported |
| **Yarn Classic 1.x** | Supported (`yarn.lock` Classic) | Supported (requires global bin on `PATH` or explicit `prefix`) | Read-only only | Read-only |
| **Yarn Berry (2+)** | Read-only manifest & YAML `yarn.lock` analysis (outdated & advisory checks supported) | Not supported (`yarn global` removed upstream) | Not supported | Read-only |

## CLI reference & environment variables

```text
pstw [command] [options]
pkgsteward [command] [options]
```

| Command / Flag | Description |
|---|---|
| *(default)* / `start` | Start the local service and open the workspace UI at `http://127.0.0.1:24680` |
| `doctor [--check-update]` | Diagnose Node.js, package managers, data dir, plugins, ports, and runtime readiness |
| `inspect [path]` *(alias `info`)* | Inspect `package.json`, lockfiles, Node compatibility, workspace activity, and disk footprint (`--no-size`, `--no-age`, `--no-stats`, `--size-unit`) |
| `scan [path]` | Discover projects in a directory (`--depth <0-20>`, `--sort size\|age\|name\|path`, `--older-than <dur>`, `--min-size <sz>`, `--exclude <dirs>`, `--full`, `--limit <n>`, `--json-stream`) |
| `disk [path]` | Read-only measurement of target artifacts (`--profile node\|caches\|all\|list`, `--target <names>`, `--depth <0-20>`, `--top <n>`, `--older-than`, `--min-size`, `--size-unit auto\|mb\|gb`, `--json-stream`) |
| `clean [path]` | Preview and prune regenerable `node_modules` / framework caches safely with interactive TUI (`↑/↓`/`j/k`, `Space`, `a`, `/`, `s`, `o`, `Enter`, `q`), `--dry-run`, `--yes`, `--no-tui`, and audit log |
| `config [show\|path]` | Display effective configuration precedence or print `PKGSTEWARD_DATA_DIR` (`--data-dir <dir>`) |
| `update [--check]` | Query npm registry & GitHub Releases for newer PkgSteward versions |
| `setup [options]` | Interactive first-run wizard for data folder, plugins, and update-check preference (`--yes`, `--dry-run`, `--restore-all`, `--data-dir <dir>`, `--json`) |
| `plugin <command>` | Run plugin CLI (`catalog`, `list`, `install`, `enable`, `disable`, `uninstall`, `init`, `pack`, `doctor`) |
| `completion <shell>` | Emit tab-completion script registering both `pkgsteward` and `pstw` (`powershell`, `pwsh`, `bash`, `zsh`) |
| `help [command]` | Show general usage help or command-specific help (`pstw help clean`) |
| `-p, --port <n>` | Custom UI loopback port (`1024`–`65535`; fails fast if already occupied) |
| `--no-open` | Start without automatically opening a browser tab |
| `--mode <mode>` | `production` (default for published CLI) or `development` |
| `--plain` | Force plain unstyled text output |
| `--json` | Emit machine-readable JSON output (use `--json-stream` on `scan`/`disk` for NDJSON lines) |
| `-v, --version` | Print installed PkgSteward version and exit |
| `-h, --help` | Show CLI usage (`pstw <command> --help` shows command-specific help) |

Exit codes: `0` success, `1` check failed or runtime error, `2` invalid command or flag syntax.

Optional environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `24680` | Loopback UI listen port (`1024`–`65535`); CLI `--port` takes precedence |
| `SCAN_ROOT_PATHS` | `*` | Comma-separated absolute folders to scan (e.g. `D:\Projects` or `/home/user/projects`), or `*` for all detected fixed drives or scan locations |
| `MAX_SCAN_DEPTH` | `0` | Maximum scan folder depth below each scan root (`0` = unlimited) |
| `SCAN_TIMEOUT_MS` | *(none)* | Optional scan time limit in milliseconds (minimum `1000`) |
| `NPM_COMMAND_TIMEOUT_MS` | *(none)* | Optional timeout for npm/pnpm commands in milliseconds (minimum `1000`) |
| `PKGSTEWARD_DATA_DIR` | OS user data dir | Stores `settings.json`, logs, cache, and plugins (defaults to `%LOCALAPPDATA%\PkgSteward` on Windows, `~/Library/Application Support/PkgSteward` on macOS, `$XDG_DATA_HOME/PkgSteward` / `~/.local/share/PkgSteward` on Linux, or `PkgStewardLog` in portable mode) |
| `PKGSTEWARD_NO_BROWSER` | *(unset)* | Set to `1` to skip automatic browser launch on startup |
| `PKGSTEWARD_NO_UPDATE_CHECK` | *(unset)* | Set to `1` to disable startup and workspace update checks completely |
| `PKGSTEWARD_CONSOLE_UI` | `auto` | Set to `branded` or `plain` (`CI`, non-TTY, and `NO_COLOR` auto-switch to `plain`) |
| `PKGSTEWARD_VERBOSE` | *(unset)* | Set to `1` to stream full raw startup and runtime logs (production stays quiet after ready except errors) |

Runtime settings, third-party registry endpoints, recovery/audit limits, shortcuts, and appearance preferences are saved in `settings.json` inside `PKGSTEWARD_DATA_DIR` and can be adjusted live from **Settings** (`Ctrl+K` to search). Server bind host (`127.0.0.1`), ports, and mode are controlled strictly by CLI flags or environment variables and are never saved in `settings.json`.

## Safety & network disclosure

> [!IMPORTANT]
> **Local-only architecture:** PkgSteward has no accounts, no remote database, and no background telemetry. All local listeners bind exclusively to `127.0.0.1`, enforce strict URL-parsed `Host`/`Origin` validation (`403` on untrusted origins), and gate deletions and global changes behind **preview → confirm → audit log**.

> [!WARNING]
> **Trust project commands before running them:** Project installs, updates, scripts, and global package changes invoke your system `npm` / `pnpm` / `Yarn` executables without a sandbox and may execute lifecycle scripts or `.npmrc` plugins under your OS user permissions.

- **Network activity:** Filesystem scanning, dependency manifest reading, disk measurement (`pstw scan`, `pstw inspect`, `pstw disk`), and cleanup work **100% offline**. Project-level outdated/advisory checks, global package lookups, and remote plugin installs make outbound HTTPS requests only when invoked. Release update checks against `registry.npmjs.org` and `api.github.com` are **enabled by default with 24-hour local caching** (non-blocking, manual **Check now** / **Restart to update** inside Settings and main header when available), and can be turned off anytime in **Settings → Updates & About**, during `pstw setup`, or by setting `PKGSTEWARD_NO_UPDATE_CHECK=1` (`CI=true` also disables them).

## Documentation & contributing

- Website & documentation: [pkgsteward.js.org](https://pkgsteward.js.org/)
- npm package: [pkgsteward on npm](https://www.npmjs.com/package/pkgsteward)
- Bugs and feature requests: [GitHub Issues](https://github.com/LienThuan04/PkgSteward/issues)
- Security vulnerabilities: **do not open a public issue** — see [`SECURITY.md`](SECURITY.md)
- Release integrity (`SHA256SUMS.txt`, CycloneDX SBOM & build provenance): [`SECURITY.md`](SECURITY.md#verifying-release-integrity)
- Release history: [`CHANGELOG.md`](CHANGELOG.md)
- Code of Conduct: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
- Local development, monorepo architecture, and tests: [`CONTRIBUTING.md`](CONTRIBUTING.md)

## License

Copyright (c) 2026 LianHarman (LienThuan04). Released under the [MIT License](LICENSE).
Open-source dependency notices are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
