import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const dir = dirname(fileURLToPath(import.meta.url))
const webRoot = join(dir, "..", "..", "..")

function getByPath(obj, dottedPath) {
  return dottedPath.split(".").reduce((cur, key) => (cur && typeof cur === "object" ? cur[key] : undefined), obj)
}

function collectStringLeaves(node, prefix = "") {
  const results = []
  if (typeof node === "string") {
    results.push([prefix, node])
  } else if (node && typeof node === "object") {
    for (const [key, val] of Object.entries(node)) {
      results.push(...collectStringLeaves(val, prefix ? `${prefix}.${key}` : key))
    }
  }
  return results
}

test("ServerTab places unified Updates first, hides internal address/mode in production, and gates system paths to advanced mode", () => {
  const src = readFileSync(join(webRoot, "components", "features", "settings", "tabs", "server-tab.tsx"), "utf8")
  const updatesIdx = src.indexOf('data-settings-section="server.updates"')
  const runningIdx = src.indexOf('data-settings-section="server.running"')
  const pathsIdx = src.indexOf('data-settings-section="server.systemPaths"')
  assert.notEqual(updatesIdx, -1)
  assert.notEqual(runningIdx, -1)
  assert.notEqual(pathsIdx, -1)
  assert.ok(updatesIdx < runningIdx && runningIdx < pathsIdx, "Expected updates -> running -> systemPaths card order")

  const updatesBlock = src.slice(updatesIdx, runningIdx)
  assert.match(updatesBlock, /behavior\.checkForUpdates|autoCheckSetting/)
  assert.match(updatesBlock, /<Checkbox\b/)
  assert.match(updatesBlock, /autoCheckSetting/)
  assert.match(updatesBlock, /handleToggleAutoCheck/)
  assert.match(updatesBlock, /updates\.autoCheckLabel/)
  assert.match(updatesBlock, /handleCheckNow/)
  assert.match(updatesBlock, /updates\.restartToUpdate/)

  const runningBlock = src.slice(runningIdx, pathsIdx)
  assert.doesNotMatch(runningBlock, /<Checkbox\b/)
  assert.doesNotMatch(runningBlock, /updatePreferences/)
  assert.match(src, /const isDevMode = running\.mode === "development"/)
  assert.match(src, /useSyncExternalStore/)
  assert.match(src, /workspaceHost/)
  assert.match(src, /const displayAddress = isDevMode \? running\.address : browserHost \|\| running\.host/)
  assert.match(runningBlock, /\{displayAddress\}/)
  assert.match(runningBlock, /\{isDevMode && \(/)
  assert.match(runningBlock, /running\.mode/)
  assert.match(runningBlock, /running\.version/)
  assert.match(runningBlock, /copyAddress/)

  assert.match(src, /snapshot\.runningServer/)
  assert.match(src, /\{behavior\.advancedMode\s*&&\s*\(\s*<Card data-settings-section="server\.systemPaths"/)
  assert.doesNotMatch(src, /<form\b/)
  assert.doesNotMatch(src, /<Input\b/)
  assert.doesNotMatch(src, /<ToggleGroup\b/)
  assert.doesNotMatch(src, /srv-(port|prefix|version|cors)/)
  assert.doesNotMatch(src, /restartRequiredFields/)
  assert.doesNotMatch(src, /onPreviewUpdate/)
})

test("vi.json and en.json have the unified Updates & About keys and zero removed/orphaned or internal backend/port strings", () => {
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
    "settings.behavior.defaultShellLabel",
    "settings.behavior.shells",
    "settings.behavior.defaultShellHint",
    "settings.behavior.checkForUpdatesLabel",
    "settings.behavior.checkForUpdatesDesc",
    "settings.server.updates.startupPolicyLabel",
    "settings.server.updates.startupEnabled",
    "settings.server.updates.startupOptInOff",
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
    "settings.tabs.behavior",
    "settings.tabs.runtime",
    "settings.tabs.server",
    "settings.tabs.endpoints",
    "settings.runtime.shellTitle",
    "settings.runtime.shellDescription",
    "settings.runtime.defaultShellLabel",
    "settings.runtime.defaultShellHint",
    "settings.server.runningTitle",
    "settings.server.runningDescription",
    "settings.server.runningAddressLabel",
    "settings.server.runningModeLabel",
    "settings.server.runningVersionLabel",
    "settings.server.copyAddress",
    "settings.server.addressCopied",
    "settings.server.updates.title",
    "settings.server.updates.description",
    "settings.server.updates.autoCheckLabel",
    "settings.server.updates.autoCheckDesc",
    "settings.server.updates.startupEnvDisabled",
    "settings.server.updates.checkNow",
    "settings.server.updates.restartToUpdate",
    "settings.server.updates.states.disabled",
    "settings.server.updates.states.up-to-date",
    "settings.server.updates.states.update-available",
    "settings.updateDialog.title",
    "settings.updateDialog.restartToUpdate",
    "settings.updateDialog.checkAgain",
    "nav.updateAvailableShort",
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
    for (const [keyPath, value] of collectStringLeaves(messages)) {
      assert.doesNotMatch(value, /\bbackend\b/i, `${locale}.json ${keyPath} still exposes internal "backend" wording`)
      assert.doesNotMatch(value, /24681/, `${locale}.json ${keyPath} still exposes internal port 24681`)
    }
  }

  const enMessages = JSON.parse(readFileSync(join(webRoot, "messages", "en.json"), "utf8"))
  for (const field of ["description", "restartConfirmHint", "overlayUpdatingDesc", "overlayTimeoutTitle"]) {
    const val = getByPath(enMessages, `settings.updateDialog.${field}`)
    assert.doesNotMatch(val, /\blocal services\b|\brunning services\b|\bsame ports\b|\bServices are\b/i, field)
  }

  const settingsServerSrc = readFileSync(join(webRoot, "lib", "api", "settings", "settings.ts"), "utf8")
  assert.match(settingsServerSrc, /sanitizeSettingsSnapshotForBrowser/)
  assert.match(settingsServerSrc, /withSanitizedSnapshot/)

  const requestSrc = readFileSync(join(webRoot, "lib", "api", "request.ts"), "utf8")
  assert.doesNotMatch(requestSrc, /The backend is unavailable\./)

  const assetRouteSrc = readFileSync(
    join(webRoot, "app", "api", "settings", "plugins", "[pluginId]", "assets", "[...assetPath]", "route.ts"),
    "utf8"
  )
  assert.doesNotMatch(assetRouteSrc, /The backend is unavailable\./)
})
