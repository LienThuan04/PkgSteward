# Changelog

All notable changes to **PkgSteward** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Release cadence thresholds, prerelease channels, and `HOLD` vs bump gates are defined in [Contributing — Versioning & Release Policy](CONTRIBUTING.md#versioning--release-policy).

## [Unreleased]

## [0.6.0-beta.5] - 2026-12-31

Beta release unlocking cross-platform Linux and macOS beta support alongside Windows, expanding Node.js (`>=22.12`) and package manager (`npm`/`pnpm` `9–12`, read-only Yarn Berry analysis) compatibility, adding release integrity verification (`SHA256SUMS.txt`, CycloneDX 1.5 SBOM, build provenance, opt-in npm `--provenance`), migrating the canonical website domain to [`https://pkgsteward.js.org/`](https://pkgsteward.js.org/), and resolving transitive security advisories.

### Added

- **Cross-OS Streamed Command Runner & Platform Capabilities (`#500`, `#502`):** Enabled live-streamed detached command execution with process-group (`-pgid`) cancellation on Linux and macOS, `/proc` fallback process inspection when `ps` is unavailable, POSIX `PathGuard` & Trash/Finder/opener integration, adaptive `⌘`/`⌥`/`⇧` shortcut keycaps on macOS, and unlocked `os: ["win32", "darwin", "linux"]` package distribution.
- **Expanded Runtime & Toolchain Coverage (`#504`):** Lowered the runtime floor to **Node.js `>=22.12`**, expanded `npm` and `pnpm` project runner/`packageManager` pin support to **`9–12`** (`npm 9–12` and `pnpm 10–12` for global packages), added read-only Yarn Berry YAML `yarn.lock` dependency and outdated/advisory analysis, and broadened Linux/macOS Node manager detection (`nvm`, `fnm`, `volta`, `mise`, `asdf`).
- **Release Supply-Chain Integrity & Provenance Pipeline (`#515`, `#517`):** Added deterministic `SHA256SUMS.txt` and CycloneDX 1.5 SBOM (`.cdx.json`) generation (`pnpm release:artifacts`), automated GitHub Release build provenance attestation (`actions/attest-build-provenance`), opt-in npm Trusted Publishing (`--provenance`), and verification instructions in `SECURITY.md`.

### Changed

- **Canonical Website Domain (`https://pkgsteward.js.org/`) (`#514`):** Migrated the canonical website and package homepage URL across `pkgsteward.defaults.json`, workspace manifests, published npm / GitHub Packages manifests, CLI `--help` output, GitHub issue config, and public documentation from `pkgsteward.vercel.app` to `https://pkgsteward.js.org/` (with automated hygiene checks).
- **SSOT Consolidation & Production Runtime Encapsulation (`#510`):** Unified shared CLI, runner, and settings constants in `pkgsteward.defaults.json`, masked internal API endpoints/ports in production UI copy and diagnostics (`PKGSTEWARD_VERBOSE=1` restores full detail), and resolved UI settings state edge cases.
- **Modular Repository & Code Architecture (`#498`, `#512`):** Decomposed large CLI subcommands (`scripts/cli/commands/`), core backend toolchain modules, appearance settings UI components, and domain helper libraries (`apps/web/lib/`) into focused single-purpose modules.
- **Documentation & UI Copy Reconciliation (`#516`, `#517`):** Aligned `README.md`, `README.vi.md`, `CONTRIBUTING.md`, workspace READMEs, and bilingual Web UI i18n strings with `Node.js >=22.12`, `npm`/`pnpm` `9–12`, and OS-portable `./projects` CLI examples (enforced by automated hygiene guards).
- **Dependency Maintenance (`#505`, `#506`, `#517`):** Applied minor/patch dependency updates across `apps/api` and `apps/web` and regenerated `THIRD_PARTY_NOTICES.md`.

### Fixed

- **Published Package Runtime & Node `22.12` Compatibility (`#504`):** Stripped build-only and install-script transitive packages from the published CLI manifest to avoid npm lifecycle warnings on end-user installs, and passed `--experimental-strip-types` consistently for Node `22.12` / `22.13` Web scripts and checks.
- **UI State & Cross-OS Settings Copy Fixes (`#502`, `#510`):** Fixed production server-card masking, UI state persistence quirks, and platform-specific settings/shortcut keycap phrasing across Linux and macOS.

### Security

- **Transitive Dependency Security Fixes (`#508`, `#517`):** Overrode transitive `minimatch` to `>=11.0.25` across `apps/api` and `apps/web` lockfiles (`GHSA-p9q2-3w37-w9wr`) and overrode vulnerable devDependencies `glob` (`>=15.0.14` → `^15.0.20`, `GHSA-ph72-6qx5-m2gq`, `GHSA-w4g8-mp59-hhc3`) and `js-yaml` (`>=3.15.3`, `>=4.3.3`, `GHSA-2xrw-5p2q-h55j`) in `apps/api/pnpm-lock.yaml`, restoring `0` known vulnerabilities in `pnpm audit`.

## [0.6.0-beta.4] - 2026-12-29

Beta release introducing the borderless Steward Cradle brand identity, production runtime encapsulation, landing-page homepage SSOT (`https://pkgsteward.vercel.app/`) with standardized public documentation and alpha release history backfill, modular repository layout, and foundational POSIX cross-OS adapters ahead of full cross-OS support.

### Changed since `v0.6.0-beta.3`

- **Landing-Page Homepage SSOT & Public Docs Standardization (#493, #494):** Centralized the canonical website URL (`https://pkgsteward.vercel.app/`) in `pkgsteward.defaults.json` and wired npm / GitHub Packages manifest generation, workspace `package.json` manifests, CLI help output, GitHub templates, and public READMEs to stay aligned via automated hygiene and anchor checks.
- **Modular Scripts, Config & Plugins Layout (#489, #490):** Organized root scripts (`scripts/cli/`, `scripts/runtime/`, `scripts/release/`, `scripts/ci/`), backend configuration (`bootstrap/`, `settings/`), and plugins (`catalog/`, `storage/`, `validation/`, `services/`) into domain subfolders.
- **Early Alpha Release Notes Backfill (#487, #488, #491, #492):** Expanded structured `v0.1.0-alpha` through `v0.5.0-alpha` release documentation and semantic categories in `CHANGELOG.md`.
- **POSIX Toolchain, Global Packages Read-Only Guard, Node Runtime & Modular CI (#485, #486):** Organized core toolchain adapters into domain subfolders, parameterized runner toolchain and package-manager pinning for Linux and macOS, added isolated POSIX global package discovery/inventory/command adapters enforcing read-only system prefix boundaries (`SYSTEM_PREFIX_READ_ONLY` with non-`sudo` manual CLI commands), added filesystem-only POSIX `nvm`, `mise`, and `asdf` Node runtime probes and parsers, and split CI into modular domain workflows (`ci.yml`, `ci-backend.yml`, `ci-frontend.yml`, `ci-compat.yml`) sharing a composite setup action.
- **POSIX Safety Guards, Platform Adapters & macOS CI (#483, #484):** Added fine-grained POSIX `PathGuard` denylist defaults in `pkgsteward.defaults.json` (protecting system trees, `~/.ssh`, `~/.docker`, `~/.config/gcloud`, `~/Library`, Trash, and self-only user folders while keeping `/opt/homebrew`, `/var/www`, and `/var/folders` usable), implemented native Linux & macOS `PosixDriveDetector`, `PosixRecycleBin` (with `gio trash` / FreeDesktop Trash 1.0 fallback, `~/.Trash` moves, and strict fail-closed `RECYCLE_FAILED` on `EXDEV`), cross-OS `PosixExplorerLauncher` (`open` / `xdg-open` with `400 HEADLESS_ENVIRONMENT` on headless Linux), `PosixProcessSnapshot` + `PosixRunnerProcess`, and `macos-latest` verification jobs in CI.
- **Production Encapsulation & Lean Documentation (#481, #482):** Simplified production CLI and Settings output to expose a single clean local workspace URL without internal service splits or ports (retaining full diagnostics in `development` and `PKGSTEWARD_VERBOSE=1`), softened user-facing error phrasing across UI copy, streamlined package documentation to decouple it from internal endpoint and port layout, and unified README brand assets to universal dual-mode Steel Slate (`#717680`) and Steward Crimson (`#E60023`) for guaranteed contrast across GitHub Light, Dark, Dimmed, and npm regardless of OS theme.
- **Brand Identity — Steward Cradle (Palette 1) (#479, #480):** Redesigned the PkgSteward mark as a borderless 45-degree checkmark cradle and notched parcel jewel in Obsidian Ink (`#0F1014`), Steward Crimson (`#E60023`), and Pure White (`#FFFFFF`), synced across `.github/assets/`, standardized README headers, Web UI icons/tokens/Design System (`apple-icon.png` keeps an opaque canvas as required by iOS), and the borderless `26×22` CLI terminal emblem.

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

### Added
- **Decoupled Plugin Harness & Bundled Store (`#416`, `#418`):** Separated extensions into an independent `apps/plugins/` workspace with a v1 manifest JSON Schema, bundled catalog (`wallpaper-engine`, `nordic-frost-theme`, `python-ecosystem-kit`), CLI management (`pnpm plugins:setup`, `pnpm plugin catalog|install|list|init|pack|doctor`), local-directory plugin installation, in-app Plugin Store browsing inside **Settings → Plugins**, and a safe `css-theme` runtime slot isolated from core workspace pages.
- **Branded Interactive Console UI (`#421`, `#423`):** Introduced a zero-dependency terminal UI for the root installer, workspace launcher, plugin CLI, and standalone backend/frontend scripts featuring a terminal emblem, compact progress rails, dynamic loopback dashboard cards with clickable OSC-8 links, and automatic fallbacks for narrow consoles, legacy Windows `conhost.exe` (7-bit ASCII), CI, and `NO_COLOR`.

### Changed
- **Workspace Script & Plugin Harness Hardening (`#416`, `#419`, `#423`):** Added Windows 8.3 short-path canonicalization (`realpathSync.native`) before plugin directory containment checks, suppressed duplicate banners when running sub-apps under the root orchestrator, hardened dependency repair, browser opening, and third-party notice validation (`#358`–`#364`), and synchronized monorepo and console documentation.

## [0.4.0-alpha] - 2026-12-12

### Added
- **Actionable Project Detail Workflow (`#400`):** Upgraded Project Detail from read-only dependency tables into an actionable management view — one-click header outdated/advisory checks, per-row and multi-select dependency updates, `devDependencies` / `@latest` installs, `ci` and `audit fix` runs, declared script triggers, ancestor workspace-root lockfile fallback for monorepo packages, and automatic post-update re-checks.
- **Global Package Installation & Outdated Checks (`#402`, `#346`):** Added preview-and-confirm installation of new global packages across `npm`, `pnpm`, and `Yarn Classic 1.x`, batch outdated lookups, and synchronized Yarn global summaries.
- **Hot-Reload External Endpoints Configuration (`#404`, `#408`):** Centralized third-party registry, repository, and advisory host settings with `settings.json -> .env -> default` precedence and an **Advanced → External Endpoints** Settings UI tab protected by high-risk preview/confirm and audit logging.
- **Active Package Manager Pin Indicator (`#392`):** Surfaced each project's declared `packageManager` pin and currently active CLI version inside the version selector.

### Changed
- **5-Phase Modular Backend Architecture (`#404`, `#406`, `#410`, `#412`, `#414`):** Eliminated infrastructure-to-feature inversions, introduced reader leases (`MutationGateService`) and typed domain events, standardized I/O DI tokens, extracted `PluginsModule` from `SettingsModule`, split oversized services (`GlobalPackagesService`, `PluginInstallerService`, `SettingsService`, `NpmRunnerService`), and locked module entrypoints with ESLint architectural boundary rules.

### Fixed
- **Filesystem Drift Detection, Windows OS Safety & Native PowerShell Console (`#370`, `#371`, `#382`, `#388`, `#390`):** Added single-project scan verification and refresh to handle moved or deleted directories cleanly, fixed native Windows PowerShell launch over authenticated Named Pipes, hardened Windows `PathGuard` OS/profile denylists, mutation-gate parity, corrupt settings quarantine, audit log rotation, bounded target classification loops, React error boundaries, and offline/dialog safety guards.
- **Settings UI Performance & Node Runtime Inspector Polish (`#343`–`#355`, `#373`, `#381`, `#396`):** Eliminated color-picker and slider lag, set default wallpaper blur to `0`, fixed Liquid Glass vs. custom text color race conditions, fixed confirm-dialog overflow, wired `dateFormat` preferences and unsaved-navigation leave guards, and stabilized Node Runtime search/filter state and third-party notices (`#351`, `#352`, `#394`).

## [0.3.0-alpha] - 2026-11-27

### Added
- **Brand Identity & Theme-Safe README Badges (`#341`, `#342`):** Introduced the PkgSteward mark, multi-size browser/device icons (`icon.svg`, `apple-icon.png`, `favicon.ico`), two-tone navigation `<BrandWordmark />`, `/design-system#brand` showcase, and pill-badged root README banners legible across both Light and Dark themes.

## [0.2.5-alpha] - 2026-11-27

### Added
- **Unified Settings Studio & Appearance Material System (`#302`, `#339`):** Introduced `settings.json` v1 with live runtime hot-reload, server-restart indicators, preview/confirm safeguards, JSON export/import/reset, configurable list pagination, Windows fixed-drive picker, Liquid Glass translucency across panels, popovers, and modals, and adaptive text readability controls.
- **Standard Plugin Installer & Wallpaper Engine Plugin (`#302`):** Added archive and URL plugin installation plus a removable Wallpaper Engine plugin (custom images, videos, and built-in animations) with validated download targets and preview URLs.
- **Read-Only Node Runtime Inspector (`#315`, `#325`, `#326`):** Added a Node Runtime Inspector page and project compatibility card comparing the active `node` runtime against `.nvmrc`, `.node-version`, and `engines.node` (with `nvm-windows`, `fnm`, and `volta` hints and copyable terminal commands).
- **`pnpm 12` & `Yarn Classic 1.x` Global Packages (`#293`, `#295`, `#317`):** Added native `pnpm.exe` discovery, forged-launcher validation, project runner commands, `packageManager` pinning, two-document `pnpm-lock.yaml` parsing, isolated `pnpm 12` global package management, and `Yarn Classic 1.x` global packages support.

### Changed
- **3-Tier Data Directory & Performance Improvements (`#297`, `#299`, `#311`, `#328`):** Introduced 3-tier `PKGSTEWARD_DATA_DIR` resolution with isolated per-process global working directories, parallelized `FileOps` Git checks, and switched package version filtering to linear lookup.

### Fixed
- **Navigation, Localization, Accessibility & Validation Fixes (`#290`, `#291`, `#304`, `#309`):** Preserved Projects navigation state on detail routes, added accessible naming for the mobile navigation drawer, localized not-found pages, and reported all ICU message syntax errors.

## [0.2.4-alpha] - 2026-11-20

### Added
- **Native Windows CMD / PowerShell Project Terminal (`#271`, `#234`):** Replaced the embedded terminal dock with a dedicated native Windows CMD or PowerShell console window featuring persistent shell execution, process-tree tracking, and an explicit recovery hold when a session exits unexpectedly.
- **Bulk Cleanup Redesign & Workspace-Wide FE UX Overhaul (`#270`, `#283`, `#287`, `#289`):** Redesigned `/cleanup` with time/size presets and clearer safety warnings, added bounded checkbox filter popovers, WCAG AA warning color tokens, disabled-reason tooltips, and consistent layouts across Projects, Disk Usage, Project Detail, Files, and Global Packages.
- **Automated Root Verification & Validation Guards (`#245`–`#249`, `#255`–`#259`, `#272`, `#273`, `#285`):** Added the root `test:scripts` harness, startup build/auto-install preflight checks, `THIRD_PARTY_NOTICES.md --check` guard, ICU message parser validation, and real CSS theme contrast verification.

## [0.2.3-alpha] - 2026-11-16

### Added
- **Initial Embedded Project Terminal & Cross-Route Continuity (`#231`):** Added an interactive project terminal dock and persisted filter, sort, search, and scroll discovery state across route transitions.
- **Node.js `22.18.0` CI Coverage & Strict i18n/Theme Checks (`#195`, `#197`, `#208`–`#217`, `#226`–`#230`):** Enforced Node `22.18.0` Windows CI verification, startup readiness timeouts, offline Yarn root install handling, dotted-key and value type validation in i18n catalogs, incomplete theme contrast checks, and single-line third-party notice formatting.

## [0.2.2-alpha] - 2026-11-16

### Added
- **Package Manager Pinning & Global `npm` Version Control (`#88`, `#98`, `#103`):** Added format-preserving `packageManager` manifest pinning, registry version listing, and preview/confirm global `npm` version change, restore, and repair.
- **Expanded Node & Package Manager Coverage (`#90`, `#104`–`#108`, `#111`, `#131`–`#146`, `#155`, `#171`, `#192`):** Added support for `Node.js 22.18+`, `npm 10` & `npm 12`, `pnpm 10` (project runner + binless-safe global packages), and `Yarn Classic 1.x` (lockfile/alias resolution, workspace root support, and non-interactive installs).
- **Root Workspace Orchestration & First App Logo (`#91`, `#94`–`#96`, `#110`, `#156`, `#193`):** Added unified root `dev`, `build`, and `start` scripts (enforcing API-before-Web readiness ordering and optional browser auto-open) and introduced the first PkgSteward logo.
- **Project Search Filters & Active Job Resumption (`#97`, `#150`, `#152`, `#162`, `#168`, `#177`, `#179`, `#181`, `#183`):** Added Unicode-safe project search, alias badges, activity sorting, and automatic resumption of active scans, disk-usage runs, and project analyses across page reloads.

### Changed
- **Backend Structural Grouping & Import Hygiene (`#89`, `#109`, `#121`, `#129`, `#190`):** Reorganized backend modules into domain subfolders (`discovery/`, `execution/`, `policy/`, `storage/`), enforced `@/` source imports, validated settings precedence, and scoped command timeouts cleanly.

## [0.2.1-alpha] - 2026-11-09

### Fixed
- **Documentation & Test Logging Polish (`#86`, `#87`):** Documented backend framework version (`NestJS 12`) and no-limit timeout defaults in the Vietnamese README, and added clean cache-flush helpers to backend runner E2E tests.

## [0.2.0-alpha] - 2026-11-09

### Added
- **Project Dependency & Vulnerability Inspector (`#54`):** Added background project analysis inspecting `package.json` and lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`), registry outdated comparisons, and bulk vulnerability advisories.
- **Project Command & Script Runner (`#55`, `#82`):** Added cancellable `install`, `update`, `uninstall`, and declared `package.json` script execution inside scanned projects with status reveal UX.
- **Global Packages Management (`#68`, `#76`, `#77`):** Added preview/confirm listing, removal, and version updates for `npm` and `pnpm 11` global packages, with `Escape` cancellation for loading previews.
- **Monorepo App Layout & One-Command Root Install (`#56`, `#71`, `#72`):** Organized the workspace under `apps/api` and `apps/web` with a unified root install script supporting `npm`, `pnpm`, and `Yarn`, alongside automated `THIRD_PARTY_NOTICES.md` generation (`#60`, `#69`).

### Fixed
- **Error Taxonomy, Build Hygiene & UI Polish (`#53`, `#59`, `#78`, `#80`, `#81`, `#83`):** Preserved `PAYLOAD_TOO_LARGE` error codes, excluded test fixtures from production builds, improved delete-status reveal and sticky-nav heading clearance, optimized Windows fixed-drive detection, and removed unsafe automated Node version switching docs.

### Security
- **CodeQL Alerts & Dependency Advisories (`#70`, `#84`, `#85`):** Resolved CodeQL alerts in the Origin guard and third-party notices script, and updated `brace-expansion` across backend and frontend workspaces.

## [0.1.0-alpha] - 2026-11-01

### Added
- **Localhost Security & Runtime Safety Foundation (`#24`–`#29`, `#38`):** Built loopback-only Host and Origin guards, clickjacking/framing prevention (`X-Frame-Options: DENY` and `frame-ancestors 'none'`), `AppPathsService` (`PKGSTEWARD_DATA_DIR`), fixed-drive detection, `SCAN_ROOT_PATHS` allowlist validation with `realpath`/junction escape checks, non-configurable Windows OS denylist protection, unified risk assessment (`low` / `medium` / `high`), and JSONL dangerous-operation audit logging (`dangerous-operations.jsonl`).
- **Asynchronous Project Scanner (`#23`, `#40`–`#43`):** Added breadth-first filesystem scanning under configured roots or all fixed Windows drives with unbounded default scan depth and timeout (`SCAN_TIMEOUT_MS`), junction/dot-directory pruning, progress polling, cancellation, cached snapshots (`last-scan.json`), orphan `node_modules` detection, and the interactive Projects list page.
- **Disk Usage Inspector (`#44`, `#46`):** Added lazy recursive folder size computation with `node_modules` per-package breakdowns, path + `mtime` caching, and the Disk Usage explorer UI.
- **Bulk Cleanup & Project File Manager (`#49`–`#52`):** Added mandatory **preview → confirm → execute** deletion workflows with risk-level confirmation gates (checkbox acknowledgements and typed `confirmText`), Git uncommitted-change and active dev-process detection, permanent deletion for `node_modules`/build caches vs Windows Recycle Bin safety for project files/whole projects, multi-select file tree browsing, and reload-resilient operation tracking.
- **Theme System, Bilingual UI & Design System (`#18`, `#19`, `#20`, `#30`–`#33`, `#39`, `#45`):** Established Light/Dark WCAG AA semantic theme tokens, Vietnamese/English localization (`next-intl`), responsive navigation shell, configurable frontend host/port bindings, and the development `/design-system` component reference.

[Unreleased]: https://github.com/LienThuan04/PkgSteward/compare/v0.6.0-beta.5...HEAD
[0.6.0-beta.5]: https://github.com/LienThuan04/PkgSteward/compare/v0.6.0-beta.4...v0.6.0-beta.5
[0.6.0-beta.4]: https://github.com/LienThuan04/PkgSteward/compare/v0.6.0-beta.3...v0.6.0-beta.4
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
