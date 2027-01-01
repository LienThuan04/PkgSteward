# Contributing to PkgSteward

Thanks for your interest in PkgSteward! This guide covers local monorepo setup, package documentation, architecture rules, packaging checks, and pull request workflow.

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
For security issues, **do not open a public issue**: follow [`SECURITY.md`](SECURITY.md).

> End users looking to run the published CLI should start with the root [`README.md`](README.md) (`pstw` / `npx pkgsteward@beta`) or visit [pkgsteward.js.org](https://pkgsteward.js.org/).

## Before you start

- For anything larger than a small fix, **open an issue first** so we can agree on the approach.
- Good first contributions: documentation, tests, accessibility and translation fixes, bug reports with clear reproduction steps.

## Monorepo structure & package docs

PkgSteward is organized as an independent monorepo with dual CLI entrypoints (`pkgsteward` and `pstw`), shared launcher/packaging scripts, and three workspace packages:

```text
bin/pkgsteward.mjs   Published primary CLI entrypoint (`pkgsteward`)
bin/pstw.mjs         Short CLI alias entrypoint (`pstw`)
apps/api/            Backend REST API (NestJS 12, TypeScript) -> apps/api/README.md
apps/web/            Browser Workspace UI (Next.js 16 App Router, React 19, Tailwind v4, shadcn/ui, next-intl, organized under components/ & domain lib/ folders) -> apps/web/README.md
apps/plugins/        Decoupled zero-dependency Plugin Harness, catalog, & CLI -> apps/plugins/README.md
scripts/             Monorepo wrappers (`runtime/`), CLI & subcommands (`cli/`, `cli/commands/`), packager/notices/artifacts (`release/`), & hygiene (`ci/`)
package.json         Root orchestrator scripts (stays `"private": true`)
```

- Backend setup, scripts, and safety boundaries: [`apps/api/README.md`](apps/api/README.md)
- Frontend workspace setup, theme tokens, i18n, and rules: [`apps/web/README.md`](apps/web/README.md)
- Plugin harness & manifest schema: [`apps/plugins/README.md`](apps/plugins/README.md)

## Development setup

Requirements: **Node.js `>=22.12`** (CI tests `22.12` / `22.13` and Node `24`, see [`.nvmrc`](.nvmrc); `execa@10` requires Node 22+) and **pnpm 11** (`npm` and Yarn Classic 1.22.22 are also supported by root installers, though contributors should use pnpm 11 so `apps/*/pnpm-lock.yaml` stay aligned with CI). Windows 11 is the primary platform, with Linux and macOS supported in Beta.

```bash
git clone https://github.com/<your-username>/PkgSteward.git
cd PkgSteward

pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
```

Run both services together or individually:

```bash
# Start local development workspace in one terminal
pnpm dev

# Custom workspace UI port (--port 1024..65535)
pnpm dev -- --port 24780

# Production build & launch (root `start` opens one browser tab when ready; PKGSTEWARD_NO_BROWSER=1 skips)
pnpm build
pnpm start

# Preview console UI layouts without booting services
node scripts/cli/console-ui.mjs --preview
```

You can also develop directly inside `apps/api/` or `apps/web/` (`cd apps/api && pnpm dev` or `cd apps/web && pnpm dev`); standalone launchers automatically detect whether they are running standalone or managed by the root launcher (`PKGSTEWARD_ROOT_MANAGED=1`).

pnpm 11 only runs dependency build scripts listed in each app's `pnpm-workspace.yaml` (`allowBuilds`). If you add a dependency that requires a build script, add it there.

### Root scripts quick reference

| Command | Purpose |
|---|---|
| `pnpm dev` / `pnpm build` / `pnpm start` | Launch dev / build production bundles / start production servers (`scripts/runtime/run-apps.mjs`) |
| `pnpm test:scripts` | Run Node.js test suites for `scripts/` (`bin/pkgsteward.mjs`, port resolver, packager, notices) & `apps/api/scripts/` |
| `pnpm test:plugins` | Run Node.js test suites for `apps/plugins/` |
| `pnpm plugins:setup` / `pnpm plugin` | Sync default catalog plugins / invoke plugin harness CLI |
| `pnpm version:check` / `pnpm version:sync` | Verify or synchronize workspace versions from root `package.json` SSOT |
| `pnpm version:recommend` | Inspect commits since the latest release tag and recommend `HOLD`, `BLOCK`, or next version & npm dist-tag |
| `pnpm check:tracked` | Verify all git-tracked files adhere to the clean public repository layout |
| `pnpm pack:prepare` | Assemble clean publishable distribution into `dist/npm-package/` (requires prior `pnpm build`) |
| `pnpm pack:verify` | Build `dist/npm-package/`, run `npm pack`, extract `.tgz`, and assert `0` leaked paths, secrets, or dev artifacts |
| `pnpm pack:verify:github` | Assemble scoped GitHub Packages mirror into `dist/github-package/`, pack, and run leak verification |
| `pnpm release:artifacts` | Generate `.tgz`, CycloneDX 1.5 SBOM (`.cdx.json`), and `SHA256SUMS.txt` into `dist/release-assets/` |

## Project rules

These rules are non-negotiable; reviews will request changes if they are not followed.

### Scope & security boundaries

- **Local, single-user tool:** Do not add authentication, user accounts, databases, or Redis. Data comes from the filesystem on request.
- Do not change the API response envelope (`{ statusCode, message, data }` from controllers; errors use the global exception filter).
- **Loopback lock:** Both servers must bind strictly to `127.0.0.1` (ignoring external `HOST` overrides) and validate `Host` and `Origin` via strict URL parsing across all methods (`403` on non-loopback or spoofed origins).

### Safety (any module that deletes files or mutates machine state)

- Use a **preview → execute** endpoint pair. `execute` must require `confirm: true` and write intent/result audit entries. The UI must show risk levels (`low` / `medium` / `high`) and enforce scaled confirmations; the backend always recomputes risk on `execute`.
- Resolve every client-supplied path with `path.resolve()` **and** `realpath` to block symlink/junction escapes, verify containment inside `SCAN_ROOT_PATHS`, and exclude protected system folders even when `*` is set.
- Execute external tools exclusively with `execa` argument arrays (never shell strings), bounded by `NPM_COMMAND_TIMEOUT_MS`, with zero automatic retries on dangerous commands.
- **Tests must mock `execa` and filesystem mutations.** Never execute real `npm -g`, `pnpm -g`, `yarn global`, `nvm`, or `corepack` mutations during tests.

### Backend conventions (`apps/api/`)

- One folder per feature (`src/<feature>/`) exposing an `index.ts` public entrypoint, `dto/`, `entities/`, `interfaces/`, `<feature>.controller.ts`, `<feature>.service.ts`, and `<feature>.module.ts`.
- Cross-feature imports must target `@/<feature>` (`index.ts`) only; ESLint boundary rules forbid cross-feature deep imports and infrastructure-to-feature inversions.
- DTOs require validation and API schema decorators with clear English messages.
- Throw `AppException` subclasses from `src/common/exceptions/app.exception.ts`, never bare `Error`.
- Reuse `src/common/pagination/` for unbounded lists and use the `@/` path alias inside `src/`.

### Frontend conventions (`apps/web/`)

- Colors, radii, typography, and shadows must use semantic theme tokens only (`bg-primary`, `text-muted-foreground`, etc.). ESLint blocks raw palette classes (`bg-red-500`), hex values in class names, and `dark:` variants. See [`apps/web/README.md`](apps/web/README.md#ui--safety-rules).
- All user-facing strings must use `next-intl` and be added to both `messages/vi.json` (default locale) and `messages/en.json`.
- Prefer Server Components; keep Client Components focused and route API calls through `lib/api/*` and same-origin workspace handlers.
- Next.js 16 has breaking changes; consult `node_modules/next/dist/docs/`.

### Language

Code, identifiers, commit messages, and public documentation are written in **English**. Inline comments may be in English or Vietnamese. Root `README.md` and `README.vi.md` focus on end-user CLI usage; stack and architecture details belong in package READMEs and here.

## Before opening a pull request

Run every applicable check locally before pushing:

| Scope | Commands |
|---|---|
| Root / Hygiene / Packaging | `pnpm check:tracked` · `pnpm version:check` · `pnpm test:scripts` · `pnpm test:plugins` · `pnpm pack:verify` (after `pnpm build`) |
| Backend (`apps/api/`) | `pnpm lint` (then `git diff --exit-code`) · `pnpm typecheck` · `pnpm build` · `pnpm test` · `pnpm test:e2e` |
| Frontend (`apps/web/`) | `pnpm lint` · `pnpm theme:check` · `pnpm i18n:check` · `pnpm test` · `pnpm build` |

Note: Use a Node.js 24 release to run the backend Jest suites (`test` and `test:e2e`), while keeping runtime compatibility down to Node.js `>=22.12`. CI runs modular workflows (`.github/workflows/ci.yml`, `ci-backend.yml`, `ci-frontend.yml`, `ci-compat.yml` sharing `.github/actions/setup-pnpm-node/`) across Windows, Linux, and macOS.

If you add, remove, or update a production dependency, run `pnpm install` in both apps, regenerate `THIRD_PARTY_NOTICES.md` with `node scripts/release/third-party-notices.mjs`, and verify with `node scripts/release/third-party-notices.mjs --check`.

## Commits, branches, and PR workflow

- Branch names: `feat/<short-description>`, `fix/...`, `docs/...`, `chore/...`.
- Use [Conventional Commits](https://www.conventionalcommits.org/) and keep commits modular (avoid mixing backend and frontend code in one commit).
- Fork or branch from up-to-date `main`, run all checks above, and open a PR against `main` linking the corresponding issue (`Closes #<n>`). Do not push directly to `main`.

## Versioning & Release Policy

PkgSteward follows [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), [Conventional Commits 1.0.0](https://www.conventionalcommits.org/), and [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/). Historical release tags through `v0.6.0-beta.5` remain immutable; this policy governs every release after `v0.6.0-beta.5`.

### Lifecycle channels & npm distribution tags

| Channel | Format | npm `dist-tag` | Scope & Stability Contract |
|---|---|---|---|
| `alpha` | `0.MINOR.0-alpha.N` | `alpha` | Early experimental iterations; APIs and defaults may change |
| `beta` | `0.MINOR.0-beta.N` | `beta` *(mirrors `latest` only until `1.0.0` GA exists)* | Feature-complete cross-OS beta testing and stabilization |
| `rc` | `X.Y.0-rc.N` | `rc` | Code freeze — critical/security fixes only; minimum 7-day soak with zero regressions before GA |
| `stable` | `MAJOR.MINOR.PATCH` (`>= 1.0.0`) | `latest` | Production SemVer compatibility guarantees (`MAJOR` increments enter `rc` first) |

### Release cadence & decision matrix (`HOLD` vs bump)

Default cadence thresholds live in `apps/api/src/config/pkgsteward.defaults.json` (`releasePolicy`): **`3` queued user-facing fixes** per batch, **`7`-day** weekly release train (`>= 1` fix), and **`7`-day** RC soak window.

| Commits Since Latest Tag | In `0.x` (`alpha` / `beta`) | In `rc` (code freeze) | In `>= 1.0.0` (`stable`) |
|---|---|---|---|
| Breaking change (`!` or `BREAKING CHANGE:`) | `0.(MINOR+1).0-<channel>.1` | **Blocked** (defer or revert) | `(MAJOR+1).0.0-rc.1` -> GA after soak |
| New user-facing feature (`feat:`) | `0.(MINOR+1).0-<channel>.1` *(or counter bump with `--wave-complete`)* | **Blocked** (code freeze) | `MAJOR.(MINOR+1).0` |
| Runtime high/critical security advisory (`CVE-` / `GHSA-` / `Security-Impact: high\|critical` on runtime `fix`/`perf`/`revert`) | **Expedited** `0.MINOR.0-<channel>.(N+1)` | **Expedited** `X.Y.0-rc.(N+1)` | **Expedited** `MAJOR.MINOR.(PATCH+1)` |
| Routine user-facing fixes (`fix:`, `perf:`, `revert:`, incl. defense-in-depth hardening without an active CVE/GHSA) | **`HOLD`** until `>= 3` fixes or `>= 7` days -> `0.MINOR.0-<channel>.(N+1)` | `X.Y.0-rc.(N+1)` *(restarts soak)* | **`HOLD`** until `>= 3` fixes or `>= 7` days -> `MAJOR.MINOR.(PATCH+1)` |
| Internal-only (`docs:`, `chore:`, `ci:`, `test:`, `style:`, `build:`, non-breaking `refactor:`, `deps-dev`) | **`HOLD`** *(never release solely for internal work)* | **`HOLD`** *(promote after soak)* | **`HOLD`** *(never release solely for internal work)* |

### Release readiness workflow

1. Inspect unreleased changes: `pnpm version:recommend` (add `-- --json` for automation, `-- --promote rc|stable` for channel promotions, or `-- --expedite-security` when explicitly expediting a fix).
2. Honor **`HOLD`** (keep the current version on `main`) and **`BLOCK`** (resolve code-freeze violations before cutting).
3. When **`RECOMMEND`** appears, obtain explicit maintainer approval of the target version and `dist-tag`, bump root `package.json`, run `pnpm version:sync`, add dated entries to `CHANGELOG.md`, run `pnpm build && pnpm pack:verify`, and publish from a signed GitHub Release tag.

## License

PkgSteward is Copyright (c) 2026 LianHarman (LienThuan04) and released under the [MIT License](LICENSE). By contributing, you agree that your contributions are licensed under the same license.
