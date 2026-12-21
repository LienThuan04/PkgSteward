import { test } from "node:test"
import assert from "node:assert/strict"

import {
  isSafeExternalReleaseUrl,
  resolveUpdateBadgeVariant,
  resolveUpdateErrorKey,
  shouldShowUpgradeCommand,
} from "./update-status.ts"

test("isSafeExternalReleaseUrl permits only trusted HTTPS release origins without credentials", () => {
  assert.equal(
    isSafeExternalReleaseUrl("https://github.com/ExampleOrg/ExampleRepo/releases/tag/v0.6.0-beta.1"),
    true,
  )
  assert.equal(
    isSafeExternalReleaseUrl("https://www.npmjs.com/package/pkgsteward/v/0.6.0-beta.1"),
    true,
  )
  assert.equal(
    isSafeExternalReleaseUrl("https://npmjs.com/package/pkgsteward"),
    true,
  )
  assert.equal(isSafeExternalReleaseUrl("http://github.com/a/b"), false)
  assert.equal(isSafeExternalReleaseUrl("https://user:pass@github.com/a/b"), false)
  assert.equal(isSafeExternalReleaseUrl("https://evil.example/release"), false)
  assert.equal(isSafeExternalReleaseUrl("javascript:alert(1)"), false)
  assert.equal(isSafeExternalReleaseUrl(null), false)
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
