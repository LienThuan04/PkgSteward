import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const dir = dirname(fileURLToPath(import.meta.url))
const webRoot = join(dir, "..", "..")

function getByPath(obj, dottedPath) {
  return dottedPath.split(".").reduce((cur, key) => (cur && typeof cur === "object" ? cur[key] : undefined), obj)
}

test("ServerTab is read-only and displays runningServer address, mode, version, updates card, and copy button", () => {
  const src = readFileSync(join(webRoot, "components", "features", "settings", "server-tab.tsx"), "utf8")
  assert.match(src, /data-settings-section="server\.running"/)
  assert.match(src, /data-settings-section="server\.updates"/)
  assert.match(src, /data-settings-section="server\.systemPaths"/)
  assert.match(src, /snapshot\.runningServer/)
  assert.match(src, /running\.address/)
  assert.match(src, /running\.mode/)
  assert.match(src, /running\.version/)
  assert.match(src, /copyAddress/)
  assert.doesNotMatch(src, /<form\b/)
  assert.doesNotMatch(src, /<Input\b/)
  assert.doesNotMatch(src, /<ToggleGroup\b/)
  assert.doesNotMatch(src, /<Checkbox\b/)
  assert.doesNotMatch(src, /srv-(port|prefix|version|cors)/)
  assert.doesNotMatch(src, /restartRequiredFields/)
  assert.doesNotMatch(src, /onPreviewUpdate/)
})

test("vi.json and en.json have the read-only running server keys and zero removed server-config keys", () => {
  const removedKeys = [
    "nav.restartBadge",
    "settings.restartRequiredGlobalBanner",
    "settings.validation.SERVER_HOST",
    "settings.validation.SERVER_PORT",
    "settings.validation.SERVER_PREFIX",
    "settings.validation.SERVER_VERSION",
    "settings.validation.SERVER_CORS",
    "settings.confirmDialog.restartRequired",
    "settings.confirmDialog.riskReason.SERVER_RESTART_REQUIRED",
    "settings.confirmDialog.effect.restart-required",
    "settings.backup.resetScopes.server",
    "settings.server.restartPendingBanner",
    "settings.server.restartInfoBanner",
    "settings.server.configTitle",
    "settings.server.configDescription",
    "settings.server.modeLabel",
    "settings.server.hostLabel",
    "settings.server.portLabel",
    "settings.server.portUnit",
    "settings.server.prefixLabel",
    "settings.server.versionLabel",
    "settings.server.corsLabel",
    "settings.server.swaggerLabel",
    "settings.server.previewSaveCta",
  ]
  const requiredKeys = [
    "settings.server.runningTitle",
    "settings.server.runningDescription",
    "settings.server.runningAddressLabel",
    "settings.server.runningModeLabel",
    "settings.server.runningVersionLabel",
    "settings.server.copyAddress",
    "settings.server.addressCopied",
    "settings.server.updates.title",
    "settings.server.updates.description",
    "settings.server.updates.checkNow",
    "settings.server.updates.states.disabled",
    "settings.server.updates.states.up-to-date",
    "settings.server.updates.states.update-available",
    "settings.behavior.checkForUpdatesLabel",
    "settings.behavior.checkForUpdatesDesc",
  ]

  for (const locale of ["vi", "en"]) {
    const messages = JSON.parse(readFileSync(join(webRoot, "messages", `${locale}.json`), "utf8"))
    for (const key of removedKeys) {
      assert.equal(getByPath(messages, key), undefined, `${locale}.json still has removed key ${key}`)
    }
    for (const key of requiredKeys) {
      const value = getByPath(messages, key)
      assert.ok(typeof value === "string" && value.trim().length > 0, `${locale}.json missing ${key}`)
    }
  }
})
