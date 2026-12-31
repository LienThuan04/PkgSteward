# Security Policy

## Supported versions

Security fixes are released on the latest `0.x` pre-release line (`main`).

| Version | Supported |
|---|---|
| `0.x` (latest pre-release on `main`) | ✅ |
| Older `0.x` pre-release tags | ❌ |

## Reporting a vulnerability

**Please do not report security issues in public GitHub issues, discussions or pull requests.**

Report privately through one of these channels:

1. **GitHub private vulnerability reporting** (preferred): open the repository's
   [Security tab](https://github.com/LienThuan04/PkgSteward/security) and click **Report a vulnerability**.
2. **Email:** [lianharmandev@gmail.com](mailto:lianharmandev@gmail.com) with the subject `[PkgSteward security]`.

Please include:

- A description of the issue and its impact
- Steps to reproduce or a proof of concept
- The affected commit or version, your OS, Node.js and pnpm versions
- Any suggested fix, if you have one

## What to expect

This is a side project maintained by one person, so timelines are best effort:

- Acknowledgement within **7 days**
- An initial assessment and next steps within **14 days**
- Updates while a fix is being prepared, and coordinated disclosure once it is released
- Credit in the release notes if you want it

## Scope and threat model

PkgSteward is a **local, single-user tool**. It has **no authentication by design** and binds exclusively to `127.0.0.1` (`403` on non-loopback `Host` headers or invalid/spoofed `Origin` headers validated by strict URL parsing). With that in mind, these are especially relevant:

- Reading, deleting or modifying files **outside `SCAN_ROOT_PATHS`** (path traversal, symlink or junction escapes)
- **Command injection** through package names, script names, versions or paths passed to npm / pnpm / Yarn
- Bypassing the **preview → confirm** step of a destructive or machine-wide operation
- A web page in the user's browser being able to trigger actions on the local service (DNS rebinding, CORS, or CSRF against `127.0.0.1` / `localhost`)
- Leaking secrets from scanned projects (for example `.env` contents) through responses/logs, or leaking build-machine paths/secrets in published npm package tarballs (`pnpm pack:verify`)

Usually out of scope:

- Problems that only occur after the user exposes PkgSteward to a network (for example `HOST=0.0.0.0`); this
  configuration is not supported
- Attacks that already require control of the user's account or shell on the machine
- Known vulnerabilities in third-party dependencies with no demonstrated impact on PkgSteward
  (dependency updates are tracked by Dependabot; please report those upstream)

## Verifying release integrity

Tagged releases (`v0.x.y-*`) publish signed provenance metadata, a software bill of materials (SBOM), and SHA-256 checksums alongside the distributable tarball:

1. **GitHub Release checksums (`SHA256SUMS.txt`):** Download `pkgsteward-<version>.tgz`, `pkgsteward-<version>.cdx.json`, and `SHA256SUMS.txt` from the GitHub Release page, then verify locally:
   - Linux / macOS: `sha256sum -c SHA256SUMS.txt`
   - Windows (PowerShell): `Get-FileHash .\pkgsteward-<version>.tgz -Algorithm SHA256` and compare with `SHA256SUMS.txt`
2. **CycloneDX 1.5 SBOM (`pkgsteward-<version>.cdx.json`):** Machine-readable JSON inventory listing the packaged application digest and resolved runtime dependencies.
3. **GitHub Build Provenance attestation:** Verify the release artifact was built directly from `LienThuan04/PkgSteward` via GitHub CLI:
   ```sh
   gh attestation verify pkgsteward-<version>.tgz --owner LienThuan04
   ```
4. **npm registry signatures & provenance:** After installing or before trusting a published package on npmjs.org, verify registry ECDSA signatures and SLSA provenance (when published with OIDC provenance):
   ```sh
   npm audit signatures
   ```
