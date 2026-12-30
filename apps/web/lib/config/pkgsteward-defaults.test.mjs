import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { DEFAULT_API_BASE_URL, PKGSTEWARD_DEFAULTS } from "./pkgsteward-defaults.ts"
import { DEFAULT_FRONTEND_HOST, DEFAULT_FRONTEND_PORT, MAX_PORT_PROBE_ATTEMPTS } from "./server-address.mjs"
import { MAX_SHORTCUT_COMBO_LENGTH, getReservedShortcutReason, normalizeShortcutCombo } from "../shortcuts/shortcut-keys.ts"
import { SHORTCUT_DEFINITIONS, DEFAULT_SHORTCUTS_SETTINGS } from "../shortcuts/shortcut-registry.ts"
import { DEFAULT_BEHAVIOR } from "../settings/appearance/appearance-prefs.ts"
import {
  MAX_BACKUP_JSON_BYTES,
  MAX_TIMEOUT_MS,
  RECOVERY_LIMIT_BOUNDS,
  SURFACE_GLASS_BOUNDS,
  TEXT_READABILITY_BOUNDS,
  WALLPAPER_BOUNDS,
} from "../settings/settings-validation.ts"
import { SUPPORTED_NODE_MINIMUM } from "../../scripts/node-runtime.mjs"

const rawDefaults = JSON.parse(
  readFileSync(new URL("../../../api/src/config/pkgsteward.defaults.json", import.meta.url), "utf8")
)

test("frontend SSOT constants match apps/api/src/config/pkgsteward.defaults.json exactly", () => {
  assert.equal(Object.isFrozen(PKGSTEWARD_DEFAULTS), true)
  assert.equal(DEFAULT_FRONTEND_PORT, rawDefaults.server.webPort)
  assert.equal(DEFAULT_FRONTEND_HOST, rawDefaults.server.loopbackHost)
  assert.equal(MAX_PORT_PROBE_ATTEMPTS, rawDefaults.server.maxPortProbeAttempts)
  assert.equal(
    DEFAULT_API_BASE_URL,
    `http://${rawDefaults.server.loopbackHost}:${rawDefaults.server.apiPort}/${rawDefaults.server.apiPrefix}/v${rawDefaults.server.apiVersion}`
  )
  assert.equal(SUPPORTED_NODE_MINIMUM, rawDefaults.runtime.supportedNodeMinimum)
  assert.equal(DEFAULT_BEHAVIOR.checkForUpdates, rawDefaults.updateCheck.defaultEnabled)
  assert.equal(MAX_SHORTCUT_COMBO_LENGTH, rawDefaults.shortcuts.maxComboLength)
  assert.equal(DEFAULT_SHORTCUTS_SETTINGS.enabled, rawDefaults.shortcuts.enabled)

  for (const def of SHORTCUT_DEFINITIONS) {
    assert.equal(def.defaultCombo, rawDefaults.shortcuts.defaults[def.id], def.id)
  }
  assert.deepEqual(PKGSTEWARD_DEFAULTS.shortcuts.reservedCombos, rawDefaults.shortcuts.reservedCombos)
  for (const [combo, category] of Object.entries(rawDefaults.shortcuts.reservedCombos)) {
    if (normalizeShortcutCombo(combo)) {
      assert.equal(getReservedShortcutReason(combo), category, combo)
    }
  }

  assert.equal(MAX_TIMEOUT_MS, rawDefaults.settingsLimits.maxTimeoutMs)
  assert.equal(MAX_BACKUP_JSON_BYTES, rawDefaults.settingsLimits.maxImportJsonBytes)
  assert.deepEqual(RECOVERY_LIMIT_BOUNDS, rawDefaults.recovery.bounds)
  assert.deepEqual(WALLPAPER_BOUNDS, rawDefaults.settingsLimits.wallpaperBounds)
  assert.deepEqual(SURFACE_GLASS_BOUNDS, rawDefaults.settingsLimits.surfaceGlassBounds)
  assert.deepEqual(TEXT_READABILITY_BOUNDS, rawDefaults.settingsLimits.textReadabilityBounds)
})
