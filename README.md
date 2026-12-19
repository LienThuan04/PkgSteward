<p align="center"><img src=".github/assets/logo-wordmark-badge.svg" alt="PkgSteward logo" width="340"></p>

# PkgSteward

**A local web app to scan, analyze and manage the Node.js / npm projects on your Windows machine.**

[![CI](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml/badge.svg)](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

English · [Tiếng Việt](README.vi.md)

## Overview

PkgSteward runs entirely on your own machine: a NestJS API and a Next.js web UI. It is meant to answer questions like
*"which projects do I have, what do they depend on, what is outdated, how much disk do their `node_modules` take?"*
and to perform common chores (install/update packages, delete `node_modules`, pin a project's package
manager version) safely.

- **Local and single-user by design:** no accounts, no authentication, no database. Data is read from the
  filesystem at the time of each request.
- **Safety first:** file deletions and machine-wide changes go through a *preview → confirm* flow; project
  commands (below) start in one click next to a permanent trust notice.
- **Project commands:** run install/update/uninstall or a declared script from project details with npm 10–12 or
  pnpm 10–12 in a dedicated native Windows **CMD** or **PowerShell** console window (`cmd` default, stays open after
  the initial command finishes until closed or **Stop** is requested; workspace members support scripts only). Run
  starts in one click without confirmation, and any unresolved previous console session triggers a **recovery hold**
  requiring explicit confirmation to clear and stop remaining processes.

> [!WARNING]
> Only run projects you trust. Commands execute project/lifecycle code and configuration (`.npmrc`, pnpmfile,
> plugins) with your user rights and no sandbox; they may use the network, shared stores and files outside the
> project. Interactive output stays in the opened Windows console window. There is no rollback; stopped/failed runs may leave partial changes. Stop
> may miss processes that escape the tracked tree, and a junction swap at launch is not fully prevented.
> See [Command runner API](apps/api/README.md#command-runner-api) for tool/config limits and cleanup behavior.

## Settings

Open **Settings** from the navigation bar to change themes, layout, wallpapers, scan roots, timeouts, keyboard **Shortcuts**, and display preferences. Press `Ctrl+K` inside Settings for bilingual **Settings Search**. Supported runtime, endpoint, and recovery changes take effect without restarting (hot-reload). Turn on **Advanced** to view the read-only **Running server** card (`127.0.0.1:<port>`, mode, version, copy address) and system paths, edit third-party registry/endpoint overrides and **Recovery & Audit Limits** (settings history depth, plugin trash, PM pin rollback cache, audit log read limits, File Explorer launch timeout), or export, import, reset, and review **Recent Activity & Recovery** under **Backup & Reset**. Server bind host (`127.0.0.1`), port, and mode are no longer stored in `settings.json` (any legacy server keys in older files are silently ignored); change ports via `--port <n>` (`pnpm dev -- --port 3000`, `node scripts/run-apps.mjs dev --port 3000`) or the `PORT` environment variable (`1024`–`65535`). Changes to runtime, endpoint, and recovery settings use preview, confirmation, and audit logging.

See the [Settings guide](apps/web/README.md#settings) for appearance and plugins, or [`apps/plugins/README.md`](apps/plugins/README.md) for the standalone Plugin Harness (`pnpm plugins:setup`, `pnpm plugin`).

## Package Manager Support Matrix

| Manager | Scan & Project Analysis | Global Packages | Command Runner | `packageManager` Pin |
|---|---|---|---|---|
| **npm 10–12** (stable) | Supported (`package-lock.json` v2/v3; shrinkwrap rules apply for npm 12) | Supported (install, change, remove, outdated, npm self-switch/restore/repair) | Supported (CMD / PowerShell native console) | Supported |
| **pnpm 10–12** (stable) | Supported (`pnpm-lock.yaml` v9, including pnpm 12 two-document lockfiles) | Supported (requires `pnpm setup` & `PNPM_HOME`) | Supported (CMD / PowerShell native console) | Supported |
| **Yarn Classic 1.x** | Supported (`yarn.lock` Classic) | Supported (requires global bin on `PATH` or explicit `prefix`) | Not supported (read-only analysis only) | Read-only (not writable) |
| **Yarn Berry (2+)** | Manifest read-only (audit unavailable) | Not supported (`yarn global` removed upstream) | Not supported | Read-only |

## Node Runtime Inspector

Open **Node Runtime** from the navigation bar to see which Node.js version is running PkgSteward's API and how it
compares with the requirements of projects from the latest scan. For one project, go to **Projects → View details**
and find the **Project Node.js compatibility** card.

PkgSteward reads declarations such as `.nvmrc`, `.node-version` and `engines.node` in `package.json`.
**Compatible** means the active version satisfies the requirement. **Version mismatch** means it falls outside the
requirement. **Unknown range** means PkgSteward could not resolve the declaration, while **Undeclared** means the project
has no Node.js version declaration that the inspector reads.

The inspector is read-only. When a suggested command is available, **Copy** puts it on the clipboard so you can
review and run it yourself in a terminal.

## Global packages

Manage global packages with npm 10/11/12, pnpm 10/11/12 or Yarn Classic (1.x) through **preview → confirm** (Yarn 2+ removed `yarn global` upstream and is refused).
pnpm globals must already be set up: run `pnpm setup` in a terminal, ensure `PNPM_HOME` (or your configured
global bin directory) is on PATH, open a new terminal and restart PkgSteward. Yarn Classic globals require
the Yarn global bin folder on PATH or an explicit prefix in Yarn configuration (`PREFIX` / `.yarnrc` `prefix`);
otherwise PkgSteward reports `YARN_GLOBAL_NOT_CONFIGURED`.

pnpm 10 and Yarn Classic (1.x) keep all global packages in one shared project. Changing or removing one reruns
the manager on that project.
The preview lists the other packages; afterwards, PkgSteward verifies they are unchanged. If verification fails,
the result could not be verified: refresh the inventory and inspect the packages before another action.
There is no automatic retry or undo. `link:`, file, git, tarball and alias installs are listed read-only.
Old package versions may stay on disk until pnpm prunes them. Only change packages you trust: lifecycle and
transitive code can affect the whole machine with your user privileges, without a sandbox.
See [Global packages](apps/web/README.md#global-packages) for the full workflow and limits.

## Requirements

- Windows 11
- Node.js 22.18 or newer (tested on Node 22 and 24; development uses Node 24, see [`.nvmrc`](.nvmrc)). Older Node prints a warning at startup and may fail to run.
- To install PkgSteward: pnpm 11 (recommended), pnpm 10, npm, or Yarn 1. Project commands and global package management also support pnpm 12 within their documented limits.

## Getting started

### 1. Install

```bash
git clone https://github.com/LienThuan04/PkgSteward.git
cd PkgSteward

# Run one of these at the repository root; it installs both apps/api and apps/web for each package manager you use (run only one of the following three commands):
pnpm install
npm install
yarn install
```

The root install runs the same package manager inside `apps/api` and `apps/web`. Only pnpm reads the
committed `pnpm-lock.yaml` files, which pin the tested versions. npm and Yarn resolve the newest versions
allowed by each `package.json`, and the lockfiles they create are not committed.

If `npm install` or `yarn install` cannot find a matching version (for example, npm reports `ETARGET`)
or the package tarball download returns HTTP 404, check the exact package, version, and registry in the
error. Run `npm view "PACKAGE@VERSION" dist.tarball --registry "REGISTRY_URL"` with those values. The
version can appear in the registry before the tarball is available. Retry the same install once the
registry serves the file.

If you can use the tested dependency versions, run `pnpm install` at the repository root with pnpm 11.
It uses the committed lockfiles for both apps and still needs access to the pinned tarballs.

For a fresh install with Yarn Classic (`1.22.22`), use a current Node.js 24 release so newly resolved
dependencies can satisfy their Node.js requirements. Run `yarn install` at the root, then `yarn build` and
`yarn start`, or use `yarn dev` for development.

Use `yarn install --offline` at the repository root to install both apps using Yarn's local cache.

Run the test suites from the repository root after installing with Yarn:

```bash
yarn --cwd apps/web test                  # frontend unit tests
yarn --cwd apps/api test --runInBand       # backend unit tests
yarn --cwd apps/api test:e2e --runInBand   # backend HTTP end-to-end tests
```

PkgSteward detects Yarn projects and reads Yarn Classic lockfiles for dependency analysis. The in-app command
runner uses npm and pnpm, and `NPM_COMMAND_TIMEOUT_MS` applies to operations started by the app.

### 2. Configure

Copy `apps/api/.env.example` to `apps/api/.env` and set `SCAN_ROOT_PATHS`. Main variables:

| Variable | Default | Purpose |
|---|---|---|
| `MODE` | `development` (or `NODE_ENV`) | Internal env: `development` enables Swagger |
| `PORT` | `24681` | Backend listen port (`1024`–`65535`); bind host is always hardcoded to `127.0.0.1`. When launched via `scripts/run-apps.mjs`, the root launcher picks and syncs both ports |
| `GLOBAL_PREFIX`, `VERSION` | `api`, `1` | Internal env URL prefix, e.g. `/api/v1` |
| `LIST_ORIGIN_CORS` | Auto-derived | Internal value always derived from `FRONTEND_PORT` (default `24680` → `http://localhost:24680,http://127.0.0.1:24680,http://[::1]:24680`); external overrides are ignored |
| `SCAN_ROOT_PATHS` | `*` | Comma-separated absolute root folders to scan (e.g. `D:\Projects`), or `*` (also when empty) for every local fixed drive; `*` must be used alone. Also the path allowlist (system folders are always excluded) |
| `MAX_SCAN_DEPTH` | `0` | Maximum folder depth below each scan root (below each drive root for `*`); `0` means no limit |
| `SCAN_TIMEOUT_MS` | (empty) | No time limit; set milliseconds (minimum `1000`) to stop a scan after that long |
| `PKGSTEWARD_DATA_DIR` | (empty) | Folder for runtime data (logs, cache, `settings.json`): explicit absolute path (or relative in dev checkout/portable mode), else `PkgStewardLog` in a `.git` checkout or portable mode (`PORTABLE_EXECUTABLE_DIR` / `portable.flag`), else the OS user data folder (`%LOCALAPPDATA%\PkgSteward` on Windows, `~/Library/Application Support/PkgSteward` on macOS, `$XDG_DATA_HOME/PkgSteward` or `~/.local/share/PkgSteward` on Linux). Reports a clear error if the resolved folder is not writable |
| `NPM_COMMAND_TIMEOUT_MS` | (empty) | No time limit; set milliseconds (minimum `1000`) to stop an npm or pnpm command after that long |

Values in `settings.json` inside the data folder override runtime, endpoint, and recovery environment variables (server host, port, mode, and internal API flags are never read from `settings.json`; legacy server keys in older files are silently ignored). Recovery, trash, rollback, audit-log, and File Explorer timeout limits also support `settings.json → .env → src/config/recovery-defaults.config.json` precedence; see [`apps/api/.env.example`](apps/api/.env.example) for all 9 optional `PKGSTEWARD_*` recovery variables.

Frontend variables go in `apps/web/.env.local` or `apps/web/.env` (copy the frontend's `.env.example`):

| Variable | Default when empty or unset | Purpose |
|---|---|---|
| `PORT` | `24680` | Frontend listen port; decimal integer from `1024` to `65535` (listen host is always `127.0.0.1`) |
| `API_BASE_URL` | `http://127.0.0.1:24681/api/v1` | Server-only backend URL, including its API prefix and version |

For frontend `PORT`, the first nonempty value wins: CLI `--port` → real environment `PORT` → `.env.local` → `.env` → default.
Whitespace-only values count as empty; invalid values stop startup. An explicit port (`--port` or `PORT`) that is already in use exits with an error without switching; only the default port probes up to 20 sequential ports on `EADDRINUSE` and prints the actual address. When running standalone apps on custom ports,
set `FRONTEND_PORT` on the backend to match the origin used in the browser (the backend always auto-derives allowed loopback CORS origins from `FRONTEND_PORT` and validates `Host`/`Origin` strictly via URL parsing across all methods).
Update the frontend's `API_BASE_URL` when changing the backend `PORT`, `GLOBAL_PREFIX` or `VERSION`. For example, with `GLOBAL_PREFIX=steward` and `VERSION=2` on the default address,
set `API_BASE_URL=http://127.0.0.1:24681/steward/v2` in `apps/web/.env.local`.

#### Custom ports when starting both apps

The root launcher (`scripts/run-apps.mjs`) is the single source of truth for port selection when starting both apps. Pass `--port <n>` (`1024`–`65535`) or set `PORT` (and optional `API_PORT`):

```bash
pnpm dev -- --port 24780      # or: node scripts/run-apps.mjs dev --port 24780
```

The launcher passes the resolved `PORT`, `API_BASE_URL`, `FRONTEND_PORT`, and auto-derived loopback `LIST_ORIGIN_CORS` to both apps automatically and locks both servers to `127.0.0.1`. If an explicit `--port` / `PORT` is already occupied, startup fails with a clear error instead of switching ports; if the default ports (`24680` / `24681`) are occupied, it probes up to 20 sequential ports on `EADDRINUSE` and prints the actual URLs.

If you previously exported `PORT` in PowerShell and want defaults back:

```powershell
Remove-Item Env:PORT -ErrorAction SilentlyContinue
```

> [!IMPORTANT]
> The API has no authentication by design. Both servers always bind strictly to `127.0.0.1`, ignore any external `HOST` override, and return `403` for non-loopback `Host` headers or invalid/spoofed `Origin` headers (including `null` and look-alike hostnames) parsed with strict URL equality.

### 3. Run

Start both apps from the repository root, with the package manager you installed with:

```bash
pnpm dev        # or: npm run dev / yarn dev
```

After pulling updates, the root `dev`, `build`, and `start` commands check each app for missing declared
dependencies, including development dependencies. If a package is missing, the launcher runs `install` in
that app with the same package manager. An installation failure names the affected app and stops the command
before either app runs. Use the install step above for initial setup and to refresh versions after lockfile changes.

Both apps run in one terminal (`apps/api` starts first, then `apps/web` starts once the backend is ready). In interactive terminals, root `install`, `dev`, `build`, and `start` render PkgSteward's branded console UI with styled `API ▕` / `WEB ▕` prefixes, install progress, and a live summary card with clickable loopback links; in non-TTY, CI, or `NO_COLOR` environments they switch automatically to clean plain output (`[api]` / `[web]`). Press `Ctrl+C` to stop both.
If one app stops (for example, because of an invalid `.env` value), the other one is stopped too (or `apps/web` is not launched if `apps/api` fails during startup).

Root `dev` and `start` allow two minutes per app to become ready. On timeout, the command names the stalled app, stops the apps it launched, and exits with an error.

For production, set `MODE=production` in `apps/api/.env` (Swagger off), then run at the repository root:

```bash
pnpm build      # or: npm run build / yarn build (builds apps/api, then apps/web)
pnpm start      # or: npm start / yarn start (starts start:prod in apps/api, then start in apps/web)
```

`start` opens the web UI in your default browser once both apps are ready (one tab per run; `dev` never opens one).

You can also run either app on its own inside `apps/api/` or `apps/web/` (for example `cd apps/api && pnpm dev` or `cd apps/web && pnpm dev`): in an interactive terminal, standalone `install`, `dev`, `build`, and `start` commands render the same branded console UI for that workspace, while automatically passing raw output through when managed by the root launcher (`PKGSTEWARD_ROOT_MANAGED=1`).

#### Console UI and launcher options

| Variable | Effect |
|---|---|
| `PKGSTEWARD_CONSOLE_UI` | `branded` or `plain`. Interactive terminals default to `branded`; CI, non-TTY streams, `NO_COLOR`, `FORCE_COLOR=0`, and `TERM=dumb` default to `plain`. |
| `PKGSTEWARD_VERBOSE=1` | Streams full raw package-manager and startup logs during `install`, `dev`, and `start` instead of the compact progress/boot view (still stripping destructive clear-screen escapes). |
| `PKGSTEWARD_NO_BROWSER=1` | Skips automatic browser launch on root `start` (in PowerShell: `$env:PKGSTEWARD_NO_BROWSER = "1"`, restore with `Remove-Item Env:PKGSTEWARD_NO_BROWSER`). |
| `PKGSTEWARD_STARTUP_TIMEOUT_MS` | Positive integer in milliseconds overriding the 2-minute per-app readiness limit on root `dev` and `start`. |

To preview the console layouts without starting the apps (resolving URLs from your environment or `.env` / `.env.local` files):

```bash
node scripts/console-ui.mjs --preview
```

| | URL |
|---|---|
| Web UI | http://localhost:24680 |
| API | http://localhost:24681/api/v1 |
| Swagger (development only) | http://localhost:24681/swagger |

Root scripts run both apps; the other scripts below run inside the app's folder. With npm, use `npm run <script>`; with
Yarn, `yarn <script>`.

## Scripts

Use a current Node.js 24 release to run the backend Jest tests (`test` and `test:e2e`). The backend
runtime supports Node.js 22.18 and newer.

| App | Command | What it does |
|---|---|---|
| Root | `pnpm install` | Install both apps (`scripts/install-apps.mjs`) |
| | `pnpm dev` | Start both apps in development mode (`scripts/run-apps.mjs`) |
| | `pnpm build` / `pnpm start` | Build both apps / run both production builds (`scripts/run-apps.mjs`) |
| | `pnpm plugins:setup` / `pnpm plugin` | Set up default bundled plugins / run the plugin harness CLI |
| | `pnpm test:scripts` | Run Node tests for root and `apps/api` launcher scripts |
| | `pnpm test:plugins` | Run Node tests for `apps/plugins` harness and CLI |
| Backend | `pnpm dev` / `pnpm start:dev` | Start in watch mode (`scripts/run-api.mjs`) |
| | `pnpm start` / `pnpm start:debug` | Start once / start with debugger attached (`scripts/run-api.mjs`) |
| | `pnpm build` / `pnpm start:prod` | Compile to `dist/` / run the compiled build (`scripts/run-api.mjs`) |
| | `pnpm lint` / `pnpm typecheck` | ESLint (auto-fix) / TypeScript type check without emit |
| | `pnpm test` / `pnpm test:e2e` | Unit / end-to-end tests (Jest) |
| Frontend | `pnpm dev` | Start the Next.js dev server (`scripts/run-next.mjs`) |
| | `pnpm build` / `pnpm start` | Production build (`scripts/run-web-task.mjs`) / serve it (`scripts/run-next.mjs`) |
| | `pnpm lint` | ESLint |
| | `pnpm test` | Frontend unit and script tests (Node.js test runner) |
| | `pnpm theme:check` | Check WCAG AA contrast of the theme tokens |
| | `pnpm i18n:check` | Compare each locale's keys with the default locale (`vi`): extra keys fail, missing keys only warn |

## Project structure

```
apps/api/          Backend API (NestJS 12) + standalone CLI wrapper (`scripts/run-api.mjs`)
apps/web/          Web UI (Next.js 16, React 19, Tailwind CSS v4, shadcn/ui, next-intl) + standalone CLI wrappers
apps/plugins/      Plugin harness, catalog, bundled packages, and CLI
scripts/           Repository scripts (branded console UI, root install/run, third-party notices)
package.json       Root scripts: install, run, build, plugin setup, and script/plugin tests
```

The two apps are independent pnpm projects, each with its own lockfile. The root `package.json` has no
dependencies; it only installs, runs and builds both apps with the package manager you call it with.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

- Bug reports and feature requests: [GitHub Issues](https://github.com/LienThuan04/PkgSteward/issues)
- Security issues: **do not open a public issue**, see [SECURITY.md](SECURITY.md)

## License

Copyright (c) 2026 LianHarman (LienThuan04). Released under the [MIT License](LICENSE).

## Third-party licenses

PkgSteward depends on open-source packages under their own licenses. Their copyrights belong to their respective
authors. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) for the full list with versions and licenses.
Each app also carries its own `LICENSE` file.

## Trademarks

PkgSteward is an independent project. It is not affiliated with, endorsed by, or sponsored by npm, Inc. / GitHub,
the OpenJS Foundation (Node.js), the pnpm or Yarn projects, or Vercel (Next.js). Product names are used only to
describe compatibility. The frontend uses no third-party logos or brand fonts.
