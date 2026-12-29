# Changelog

All notable changes to **PkgSteward** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

- **POSIX Toolchain, Global Packages Read-Only Guard, Node Runtime & Modular CI (#485):** Organized core toolchain adapters into domain subfolders, parameterized runner toolchain and package-manager pinning for Linux and macOS, added isolated POSIX global package discovery/inventory/command adapters enforcing read-only system prefix boundaries (`SYSTEM_PREFIX_READ_ONLY` with non-`sudo` manual CLI commands), added filesystem-only POSIX `nvm`, `mise`, and `asdf` Node runtime probes and parsers, and split CI into modular domain workflows (`ci.yml`, `ci-backend.yml`, `ci-frontend.yml`, `ci-compat.yml`) sharing a composite setup action.

- **POSIX Safety Guards, Platform Adapters & macOS CI (#483):** Added fine-grained POSIX `PathGuard` denylist defaults in `pkgsteward.defaults.json` (protecting system trees, `~/.ssh`, `~/.docker`, `~/.config/gcloud`, `~/Library`, Trash, and self-only user folders while keeping `/opt/homebrew`, `/var/www`, and `/var/folders` usable), implemented native Linux & macOS `PosixDriveDetector`, `PosixRecycleBin` (with `gio trash` / FreeDesktop Trash 1.0 fallback, `~/.Trash` moves, and strict fail-closed `RECYCLE_FAILED` on `EXDEV`), cross-OS `PosixExplorerLauncher` (`open` / `xdg-open` with `400 HEADLESS_ENVIRONMENT` on headless Linux), `PosixProcessSnapshot` + `PosixRunnerProcess`, and `macos-latest` verification jobs in CI.

- **Production Encapsulation & Lean Documentation (#481):** Simplified production CLI and Settings output to expose a single clean local workspace URL without internal service splits or ports (retaining full diagnostics in `development` and `PKGSTEWARD_VERBOSE=1`), softened user-facing error phrasing across UI copy, streamlined package documentation to decouple it from internal endpoint and port layout, and unified README brand assets to universal dual-mode Steel Slate (`#717680`) and Steward Crimson (`#E60023`) for guaranteed contrast across GitHub Light, Dark, Dimmed, and npm regardless of OS theme.
- **Brand Identity — Steward Cradle (Palette 1) (#479):** Redesigned the PkgSteward mark as a borderless 45-degree checkmark cradle and notched parcel jewel in Obsidian Ink (`#0F1014`), Steward Crimson (`#E60023`), and Pure White (`#FFFFFF`), synced across `.github/assets/`, adaptive README headers, Web UI icons/tokens/Design System (`apple-icon.png` keeps an opaque canvas as required by iOS), and the borderless `26×22` CLI terminal emblem.

## [0.6.0-beta.3] - 2026-12-26

Beta release introducing the short `pstw` CLI alias with standalone workspace terminal commands and interactive cleanup TUI, default-on release update checks with proactive UI notifications and safe Restart-to-update, and dependency security maintenance.

### Changed since `v0.6.0-beta.2`

- **Proactive Update Indicator & Safe Restart-to-Update (#475, #476):** Enabled release update checks by default with 24-hour local caching (`updateCheck.defaultEnabled: true`, opt-out preserved via **Settings**, `pstw setup`, and `PKGSTEWARD_NO_UPDATE_CHECK=1` / `CI`), added a proactive update indicator beside Settings across top-bar, sidebar, and mobile layouts, and added a Preview → Confirm → Audit Log (`settings.self-update`) **Restart to update** dialog with manual **Check now** / **Check again** controls and safe launcher-assisted upgrades for global CLI and `npx` launches (`dev` and GitHub-only builds show read-only guidance and copyable commands).
- **Short CLI Alias (`pstw`) & Dual Bin Entrypoints (#473, #474):** Added `pstw` alongside `pkgsteward` with dedicated `bin/pstw.mjs` and `bin/pkgsteward.mjs` wrappers in the published `bin` configuration (centralized via `pkgsteward.defaults.json`).
- **Instant Terminal Commands & Developer Workspace Filters (#473, #474):** Added fast standalone commands without booting the web server — `doctor` (`--check-update`), `inspect` / `info`, `scan`, `disk` (read-only), `clean` (interactive cleanup), `config` (`show` / `path`), `update`, and `completion` (`powershell`, `pwsh`, `bash`, `zsh`) — with workspace activity age tracking (`--older-than`), `--min-size`, `--profile` (`node`, `caches`, `all`, `list`), `--target`, `--exclude`, `--full`, `--sort` (`size`/`age`/`name`/`path`), `--size-unit` (`auto`/`mb`/`gb`), sensitive home/app folder protection (`--include-sensitive`), `--json`, `--json-stream` (NDJSON), and `--plain`.
- **Interactive Terminal Cleanup (`pstw clean`) (#473, #474):** Added a safe keyboard-driven terminal selector (`↑/↓`/`j/k`, `Space`, `a`, `/`, `s`, `o`, `Enter`, `q`, `Ctrl+C`) with automatic `[y/N]` fallback, `--dry-run` preview, non-TTY `--yes` confirmation gate, TOCTOU symlink/junction checks right before deletion, and `cli.clean` intent/result entries written directly to `dangerous-operations.jsonl`.
- **Console UI & CLI Polish (#473, #474):** Added invocation-aware help cards (`pstw` vs `pkgsteward`), typo suggestions with exit codes (`0`/`1`/`2`), aligned terminal tables (`renderTable`), ratio bars (`renderBar`), compact age & unit formatters (`formatAge`, `formatBytes`), and status badges across Unicode, narrow, and ASCII consoles.
- **Maintenance (#466, #467, #472, #474):** Updated minor/patch dependencies across API and Web workspaces, aligned Dependabot rules, refreshed `THIRD_PARTY_NOTICES.md`, and synchronized root, plugin, and contributor documentation.
- **Security (#474):** Updated transitive devDependency `postcss-selector-parser` from `7.1.7` to `7.2.1` in `apps/web/pnpm-lock.yaml` (GHSA-67xj-gfww-g738 / CVE-2026-144684) and removed unused `cssesc`.

## [0.6.0-beta.2] - 2026-12-22

Patch beta release refining production runtime console output and adding automated GitHub Packages publishing alongside the primary `npmjs.org` release.

### Changed since `v0.6.0-beta.1`

- **Quiet Production Runtime Logs (#460, #461):** Suppressed routine per-request HTTP/4xx and startup chatter when running in `production` mode while keeping readiness URLs, `5xx` errors, `stderr`, crash ring buffers, and `development` / `PKGSTEWARD_VERBOSE=1` logs intact.
- **Scoped GitHub Packages Mirror (#462, #463):** Extended the packager (`--registry github`, `pnpm pack:verify:github`) to assemble a verified `@lienthuan04/pkgsteward` mirror with centralized `pkgsteward.defaults.json` config and added a least-privilege release workflow that publishes automatically to GitHub Packages on GitHub Release publication, while keeping unscoped `pkgsteward` on `npmjs.org` as the primary zero-auth `npx` package.
- **Linux CI Script Test Portability (#464):** Fixed POSIX terminal ASCII detection in `scripts/console-ui.test.mjs` (`TERM: 'dumb'`) and host-aligned temp paths in `scripts/setup-wizard.test.mjs`, and added Linux `pnpm test:scripts` and `pnpm test:plugins` verification to `.github/workflows/ci.yml`.

## [0.6.0-beta.1] - 2026-12-22

First public Windows beta release targeting `npx pkgsteward@beta` — a local, single-user Windows workspace and CLI to scan, inspect, measure, clean, and manage Node.js / npm / pnpm / Yarn projects on your machine. Requires Node.js `22.18` or newer; development uses Node.js `24`.

### Highlights since `v0.5.0-alpha`

- **Interactive First-Run Setup Wizard & Opt-In Update Checks:**
  - Upgraded `pkgsteward setup` / `pnpm setup` into a zero-dependency interactive TTY wizard (`[Y/n]`, `[y/N]`, Enter defaults, `--yes`, `--dry-run`, `--data-dir <dir>`, `--json`) covering runtime data path hints, `SCAN_ROOT_PATHS` validation against OS denylists, bundled plugin activation, and opt-in startup update preferences without mutating unrelated `settings.json` keys.
  - Added an environment- and JSON-configurable, default-OFF non-blocking startup and in-app update checker (`scripts/update-check.mjs`, `apps/api/src/config/pkgsteward.defaults.json`, 24h file cache, `2500ms` timeout, strict HTTPS host allowlist, `PKGSTEWARD_NO_UPDATE_CHECK=1` / `CI` kill-switch, and SemVer prerelease comparison) plus `GET /api/v1/settings/update-status`, `POST /api/v1/settings/update-status/refresh`, and an integrated **Updates & About** tab in Basic Settings.
- **Packaged Windows Native Console Resolution:**
  - Updated native Windows console entry resolution (`windows-native-console.ts`, `#456`) so both monorepo checkouts (`dist/npm-runner/native-session/`) and single-package `npx pkgsteward` installs (`api/dist/npm-runner/native-session/`) detect Script Runner helpers reliably while preserving strict fail-closed symlink, `realpath`, partial-layout, and inode-drift checks.
- **Unified Single-Source-of-Truth Config (`pkgsteward.defaults.json`):**
  - Consolidated all shared operational defaults, limits, bounds, external endpoints, server ports/loopback hostnames, runtime data filenames, keyboard shortcut bindings/reserved lists, protected OS path denylists, and environment-key mappings across backend, CLI/scripts, plugin harness, and frontend into one canonical `apps/api/src/config/pkgsteward.defaults.json`.
- **`npx pkgsteward` CLI Packaging & Library Documentation:**
  - Added single-package CLI entrypoint `bin/pkgsteward.mjs` (`npx pkgsteward`, `--port`, `--api-port`, `--no-open`, `--mode`, `--version`, `--help`, `setup`, `plugin`) with coordinated loopback startup (`127.0.0.1`), bundled `<pkgRoot>/plugins/` fallback discovery, and `resolveLauncherPorts` `--api-port` support.
  - Added `scripts/build-npm-package.mjs` (`pnpm pack:prepare`, `pnpm pack:verify`) producing clean publish-ready distributions in `dist/npm-package/` (`"os": ["win32"]`, `"engines": { "node": ">=22.18" }`, strict `"files"` allowlist), stripping source maps, normalizing Next.js `required-server-files.{json,js}` build paths, and validating unpacked tarballs for zero leaked local paths, secrets, or dev artifacts (enforced in CI).
  - Rewrote root `README.md` and `README.vi.md` into concise, end-user `npx` CLI documentation, while preserving deep NestJS/Next.js/Plugin/contributor references in `apps/api/README.md`, `apps/web/README.md`, `apps/plugins/README.md`, and `CONTRIBUTING.md`.
- **Windows Hyper-V / WinNAT Port-Probe Resilience:**
  - Updated default port auto-probing (`scripts/port-resolver.mjs`, `apps/web/scripts/run-next.mjs`) to advance past non-privileged Windows `EACCES` port blocks (`24680`/`24681`) during default startup while failing fast on explicit `--port` / `PORT` / POSIX errors.
- **Loopback Lock, CLI `--port` & Version SSOT:**
  - Removed server bind settings from Settings UI and `settings.json`, locked the bind host to `127.0.0.1`, added a read-only **Running server** card, introduced launcher-coordinated `--port` (1024–65535) with default-port auto-probing and strict URL-parsed `Origin` checks, and consolidated workspace versions under root `package.json` (`scripts/sync-version.mjs --check`).
- **Repository Hygiene, Pre-Release Policy & Settings Clarity:**
  - Added an allowlist tracked-file guard (`pnpm check:tracked` and CI `repo-hygiene` job), rewrote internal technical settings labels into plain user-facing VI/EN copy backed by `apps/web/scripts/check-messages.mjs`, removed the bundled demo `python-ecosystem-kit` package while preserving the multi-ecosystem harness, and aligned `SECURITY.md` with the `0.x` pre-release line.
- **Global Packages & Project Detail UX:**
  - Automatic first-load inventory on `/global-packages` and automatic project analysis on `/projects?path=...` when opening clean pages, avoiding unnecessary manual clicks.
  - Inline filterable version/tag selector for global package updates and parity between the top-right **Refresh** button and `Alt+R` (`resolveGlobalRefreshAction`).
  - Upfront Yarn Classic 1.x scope clarity in the command runner and package-manager pin panel so users know npm/pnpm 10–12 vs Yarn Classic 1.x coverage before acting.
  - Relative timestamps clamp slight future clock skew to `"bây giờ"` / `"now"` by default (`allowFuture` opt-in).
- **Settings Organization, Shortcuts & Settings Search:**
  - Reorganized Settings around familiar desktop conventions: opens directly on **General** (interface language, timestamp format, workflow preferences), surfaces **Backup & Reset** in Basic mode (keeping **Recovery & Audit Limits** under Advanced), moves **Default Terminal Shell** into **Projects & Scan** as an instant preference card, unifies the startup update-check toggle, **Check now**, and read-only **Running server** card inside Basic **Updates & About** (with **System Paths** under Advanced), groups external endpoints under Advanced **Network & Sources**, and supports friendly `?tab=` URL aliases (`general`, `projects`, `updates`, `about`, `network`).
  - Global customizable keyboard shortcuts system (`shortcuts` section in `settings.json` v1) with a **Shortcuts** manager tab, conflict/reserved checks, inactive-tab handler protection across `forceMount` tabs, and `Alt+R` / hover shortcut tooltip parity across `/files` and `/projects` tabs.
  - Diacritic-insensitive bilingual **Settings Search** (`Ctrl+K`) covering all 32 settings cards and shortcut entries with category filters.
  - Empty `/` project list states include a secondary **Configure scan roots** action opening Settings → **Projects & Scan**.
- **Recovery, Undo/Redo & Configurable Limits (`I8`):**
  - Four-tier scoped Undo/Redo (`settings.undo` / `settings.redo` with hash guard), bounded Plugin Trash rollback, package-manager pin `package.json` rollback, read-only **Activity History** (`GET /api/v1/audit-log`) mapping all 22 backend audit operations with category filters, Tier 4 non-undoable badges, and shared `dateFormat` timestamps (matching Plugin Trash), plus Windows **File Explorer** / **Recycle Bin** quick actions.
  - Exposed all 9 recovery/audit/trash/rollback/Explorer limits (`settings.json` → `.env` → `pkgsteward.defaults.json`) with live hot-reload, cross-field validation (`auditLogDefaultLimit <= auditLogMaxLimit`), `'recovery'` reset scope, and Advanced Settings UI (`backup.recoveryLimits`).
- **Security & Notices Hygiene:**
  - Resolved all 6 open development-dependency Dependabot security advisories (`glob` & `minimatch` across `apps/api` and `apps/web`) and bumped `semver` `6.3.1` → `6.3.2` in `apps/api`, reaching `0` vulnerabilities under both `pnpm audit` and `pnpm audit --prod` in both apps.
  - Refreshed `THIRD_PARTY_NOTICES.md` and synchronized root/app docs and Package Manager Support Matrix.

### Core Capabilities

- **Scanner (`ScannerModule`):** Whole-machine or root-scoped discovery under `SCAN_ROOT_PATHS` with realpath/junction guards, system denylist protection, cancellation, and cached snapshots.
- **Projects & Dependencies (`ProjectsModule`):** Read-only manifest and lockfile analysis (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` Classic, including ancestor workspace-root lockfile fallback), outdated package lookups, and bulk vulnerability advisory checks.
- **Native Command Runner (`NpmRunnerModule`):** Run `install_all`, `install_one`, `update_all`, `update_one`, `upgrade_one`, `update_many`, `uninstall_one`, `ci`, `audit_fix`, or declared scripts in dedicated Windows CMD or PowerShell windows with process-tree tracking, recovery hold, and project-command trust safeguards (npm 10–12 and pnpm 10–12).
- **Disk Usage & Safe Cleanup (`DiskUsageModule`, `FileOpsModule`):** Lazy directory size inspection, bulk `node_modules`/build-cache cleanup gated behind mandatory **preview → confirm → execute** with severity-based confirmation, bounded parallel Git checks, and Windows File Explorer / Recycle Bin launch actions.
- **Global Packages & Package-Manager Pinning (`GlobalPackagesModule`, `PackageManagerModule`):** Preview/confirm management (including install & batch outdated checks) of global npm (`10–12`), pnpm (`10–12`), and Yarn Classic (`1.x`) packages, global `npm` version change/restore/repair, format-preserving `packageManager` manifest pinning (`npm`/`pnpm` 10–12), and 1-step hash- and identity-verified pin rollback.
- **Plugins Harness & Settings (`PluginsModule`, `SettingsModule`):** Decoupled `apps/plugins/` catalog and CLI (`npx pkgsteward plugin`, `pnpm plugins:setup`, `pnpm plugin`), unified `settings.json` v1 with hot-reload runtime/endpoints/recovery limits, Shortcuts manager, Settings Search, scoped Undo/Redo, and audit-log Activity History.
- **Web UI (`@pkgsteward/web`):** Next.js 16 App Router workspace with light/dark themes (WCAG AA contrast), Vietnamese/English i18n (`next-intl`), disabled-reason and shortcut tooltips, URL- and session-persisted workspace filters, and a development-only `/design-system`.

## [0.5.0-alpha] - 2026-12-13

- Added decoupled `apps/plugins/` harness foundation, bundled catalog & local-dir install, Plugin Store UI, and safe `css-theme` slot.
- Added branded interactive console UI (with ASCII/plain fallback and pixel emblem synced to `logo.tsx`) for root and standalone `apps/api` + `apps/web` scripts.
- Hardened root launcher/notices scripts and fixed Windows 8.3 short-path containment checks in plugin directory tests.

## [0.4.0-alpha] - 2026-12-12

- Completed backend architecture modularization (Phases 1–5): layer inversions fixed, reader leases & domain events, standardized DI tokens, extracted `PluginsModule`, and ESLint boundary rules.
- Turned Project Detail into an actionable dependency, advisory, and script hub (extended runner actions, ancestor workspace-root lockfile fallback, workspace leaf gating).
- Added global package install flow, batch outdated checks, KPI filters, external endpoints hot-reload settings tab, and current-version indicators in PM pinning.

## [0.3.0-alpha] - 2026-11-27

- Adopted the new PkgSteward logo, favicons, two-tone wordmark, and theme-independent pill badge wordmark in root READMEs.

## [0.2.5-alpha] - 2026-11-27

- Added Unified Settings (`settings.json` v1), Glass/Text readability appearance controls, removable Wallpaper Engine plugin, Node Runtime Inspector, Yarn Classic 1.x global packages, pnpm 12 runner/lockfile/pinning support, and 3-tier `PKGSTEWARD_DATA_DIR` resolution.

## [0.2.4-alpha] - 2026-11-20

- Native Windows CMD / PowerShell project terminal runner with persistent shell window & recovery hold (replacing the embedded terminal), bounded checkbox filter popovers, and workspace-wide FE UX overhaul across Home/Projects, Disk Usage, Project Detail, Files, Global Packages, `/cleanup` presets, WCAG AA warning tokens, and disabled-reason tooltips.

## [0.2.3-alpha] - 2026-11-16

- Cross-route navigation state continuity, list discovery/search/filter controls, initial embedded project terminal dock, and root script / i18n validation fixes.

## [0.2.2-alpha] - 2026-11-16

- `PackageManagerModule` manifest pinning, `npm 12` / `npm 10` / `pnpm 10` / `Node 22.18+` support, global `npm` version change/restore/repair, root `dev`/`build`/`start` & browser auto-open, project list filters, Yarn Classic lockfile/root support, active job resumption, and PkgSteward logo.

## [0.2.1-alpha] - 2026-11-09

- Documentation fixes (`NestJS 12`, Vietnamese README timeout defaults) and clean E2E test cache-flush logging.

## [0.2.0-alpha] - 2026-11-09

- Added `ProjectsModule`, `NpmRunnerModule`, `GlobalPackagesModule` (npm 11 + pnpm 11), monorepo `apps/api` + `apps/web` layout, root install script, CodeQL security fixes, and `THIRD_PARTY_NOTICES.md`.

## [0.1.0-alpha] - 2026-11-01

- Initial alpha release with Host/Origin safety foundation, `ScannerModule`, `DiskUsageModule`, and `FileOpsModule` (`node_modules` and build-cache cleanup).

[Unreleased]: https://github.com/LienThuan04/PkgSteward/compare/v0.6.0-beta.3...HEAD
[0.6.0-beta.3]: https://github.com/LienThuan04/PkgSteward/compare/v0.6.0-beta.2...v0.6.0-beta.3
[0.6.0-beta.2]: https://github.com/LienThuan04/PkgSteward/compare/v0.6.0-beta.1...v0.6.0-beta.2
[0.6.0-beta.1]: https://github.com/LienThuan04/PkgSteward/compare/v0.5.0-alpha...v0.6.0-beta.1
[0.5.0-alpha]: https://github.com/LienThuan04/PkgSteward/compare/v0.4.0-alpha...v0.5.0-alpha
[0.4.0-alpha]: https://github.com/LienThuan04/PkgSteward/compare/v0.3.0-alpha...v0.4.0-alpha
[0.3.0-alpha]: https://github.com/LienThuan04/PkgSteward/compare/v0.2.5-alpha...v0.3.0-alpha
[0.2.5-alpha]: https://github.com/LienThuan04/PkgSteward/compare/v0.2.4-alpha...v0.2.5-alpha
[0.2.4-alpha]: https://github.com/LienThuan04/PkgSteward/compare/v0.2.3-alpha...v0.2.4-alpha
[0.2.3-alpha]: https://github.com/LienThuan04/PkgSteward/compare/v0.2.2-alpha...v0.2.3-alpha
[0.2.2-alpha]: https://github.com/LienThuan04/PkgSteward/compare/v0.2.1-alpha...v0.2.2-alpha
[0.2.1-alpha]: https://github.com/LienThuan04/PkgSteward/compare/v0.2.0-alpha...v0.2.1-alpha
[0.2.0-alpha]: https://github.com/LienThuan04/PkgSteward/compare/v0.1.0-alpha...v0.2.0-alpha
[0.1.0-alpha]: https://github.com/LienThuan04/PkgSteward/releases/tag/v0.1.0-alpha
