import { test } from "node:test"
import assert from "node:assert/strict"

import {
  deriveTrustedReleaseHosts,
  evaluateRestartPollResult,
  isSafeExternalReleaseUrl,
  resolveInstallModeKey,
  resolveSelfUpdateUnavailableKey,
  resolveUpdateBadgeVariant,
  resolveUpdateErrorKey,
  shouldShowProactiveUpdateButton,
  shouldShowUpgradeCommand,
} from "./update-status.ts"

test("deriveTrustedReleaseHosts & isSafeExternalReleaseUrl permit only derived HTTPS origins without credentials", () => {
  const defaultHosts = deriveTrustedReleaseHosts({
    githubOrigin: "https://github.com",
    npmWebHosts: ["npmjs.com", "www.npmjs.com"],
    advisoryAllowedHosts: ["github.com", "www.npmjs.com"],
  })
  assert.equal(
    isSafeExternalReleaseUrl("https://github.com/ExampleOrg/ExampleRepo/releases/tag/v0.6.0-beta.1", defaultHosts),
    true,
  )
  assert.equal(
    isSafeExternalReleaseUrl("https://www.npmjs.com/package/pkgsteward/v/0.6.0-beta.1", defaultHosts),
    true,
  )
  assert.equal(
    isSafeExternalReleaseUrl("https://npmjs.com/package/pkgsteward", defaultHosts),
    true,
  )
  assert.equal(isSafeExternalReleaseUrl("http://github.com/a/b", defaultHosts), false)
  assert.equal(isSafeExternalReleaseUrl("https://user:pass@github.com/a/b", defaultHosts), false)
  assert.equal(isSafeExternalReleaseUrl("https://evil.example/release", defaultHosts), false)
  assert.equal(isSafeExternalReleaseUrl("javascript:alert(1)", defaultHosts), false)
  assert.equal(isSafeExternalReleaseUrl(null, defaultHosts), false)
  assert.equal(isSafeExternalReleaseUrl("https://github.com/a/b", new Set()), false)

  const customHosts = deriveTrustedReleaseHosts({
    githubOrigin: "https://git.corp.example",
    npmWebHosts: ["web.npm.corp.example"],
    advisoryAllowedHosts: [],
  })
  assert.equal(
    isSafeExternalReleaseUrl("https://git.corp.example/Org/Repo/releases/tag/v1.0.0", customHosts),
    true,
  )
  assert.equal(
    isSafeExternalReleaseUrl("https://web.npm.corp.example/package/pkgsteward", customHosts),
    true,
  )
  assert.equal(
    isSafeExternalReleaseUrl("https://github.com/Org/Repo", customHosts),
    false,
  )
})

test("resolveUpdateBadgeVariant and shouldShowUpgradeCommand map states consistently", () => {
  assert.equal(resolveUpdateBadgeVariant("up-to-date"), "success")
  assert.equal(resolveUpdateBadgeVariant("update-available"), "default")
  assert.equal(resolveUpdateBadgeVariant("error"), "destructive")
  assert.equal(resolveUpdateBadgeVariant("disabled"), "secondary")
  assert.equal(resolveUpdateBadgeVariant("unchecked"), "secondary")

  assert.equal(
    shouldShowUpgradeCommand({
      status: "update-available",
      updateAvailable: true,
      upgradeCommand: "npx pkgsteward@beta",
    }),
    true,
  )
  assert.equal(
    shouldShowUpgradeCommand({
      status: "disabled",
      updateAvailable: true,
      upgradeCommand: "npx pkgsteward@beta",
    }),
    true,
  )
  assert.equal(
    shouldShowUpgradeCommand({
      status: "up-to-date",
      updateAvailable: false,
      upgradeCommand: null,
    }),
    false,
  )
})

test("resolveUpdateErrorKey classifies raw errors into localized message keys", () => {
  assert.equal(resolveUpdateErrorKey("Timed out after 2500ms"), "timeout")
  assert.equal(resolveUpdateErrorKey("Refusing to read symlinked update-check cache"), "symlink")
  assert.equal(resolveUpdateErrorKey("GitHub Releases HTTP 403"), "http")
  assert.equal(resolveUpdateErrorKey("Update metadata exceeded response size limit"), "http")
  assert.equal(resolveUpdateErrorKey("allowedHosts list invalid"), "config")
  assert.equal(resolveUpdateErrorKey("Something unexpected"), "generic")
  assert.equal(resolveUpdateErrorKey(null), "generic")
})

test("proactive button visibility, install modes, unavailable keys, and restart poll evaluator behave cleanly", () => {
  assert.equal(
    shouldShowProactiveUpdateButton({ updateAvailable: true, latestVersion: "0.6.0-beta.3" }),
    true,
  )
  assert.equal(
    shouldShowProactiveUpdateButton({ updateAvailable: false, latestVersion: "0.6.0-beta.2" }),
    false,
  )
  assert.equal(shouldShowProactiveUpdateButton(null), false)

  assert.equal(resolveInstallModeKey("global"), "global")
  assert.equal(resolveInstallModeKey("npx"), "npx")
  assert.equal(resolveInstallModeKey("dev"), "dev")

  assert.equal(resolveSelfUpdateUnavailableKey("dev_mode", true), "busy")
  assert.equal(resolveSelfUpdateUnavailableKey("dev_mode", false), "devMode")
  assert.equal(resolveSelfUpdateUnavailableKey("github_only", false), "githubOnly")
  assert.equal(resolveSelfUpdateUnavailableKey("not_launcher_managed", false), "notLauncherManaged")
  assert.equal(resolveSelfUpdateUnavailableKey("disabled_by_env", false), "disabledByEnv")
  assert.equal(resolveSelfUpdateUnavailableKey("up_to_date", false), "upToDate")
  assert.equal(resolveSelfUpdateUnavailableKey(null, false), "generic")

  assert.equal(evaluateRestartPollResult({ ok: false }, "0.6.0-beta.3", false), "disconnected")
  assert.equal(
    evaluateRestartPollResult({ ok: true, currentVersion: "0.6.0-beta.2" }, "0.6.0-beta.3", false),
    "waiting",
  )
  assert.equal(
    evaluateRestartPollResult({ ok: true, currentVersion: "0.6.0-beta.2" }, "0.6.0-beta.3", true),
    "complete",
  )
  assert.equal(
    evaluateRestartPollResult({ ok: true, currentVersion: "0.6.0-beta.3" }, "0.6.0-beta.3", false),
    "complete",
  )
})
