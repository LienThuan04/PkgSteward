import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { DEFAULT_API_BASE_URL, PKGSTEWARD_DEFAULTS, resolveRegistryDisplayHost } from "./pkgsteward-defaults.ts"
import { BOOT_SPLASH_DEFAULTS } from "../ui/boot/boot-readiness.ts"
import { DEFAULT_FRONTEND_HOST, DEFAULT_FRONTEND_PORT, MAX_PORT_PROBE_ATTEMPTS } from "./server-address.mjs"
import { MAX_SHORTCUT_COMBO_LENGTH, getReservedShortcutReason, normalizeShortcutCombo } from "../shortcuts/shortcut-keys.ts"
import { SHORTCUT_DEFINITIONS, DEFAULT_SHORTCUTS_SETTINGS } from "../shortcuts/shortcut-registry.ts"
import {
  DEFAULT_BEHAVIOR,
  SURFACE_BLUR_BOUNDS,
  SURFACE_OPACITY_BOUNDS,
  SURFACE_SATURATION_BOUNDS,
  TEXT_OUTLINE_WIDTH_BOUNDS,
  TEXT_SHADOW_BLUR_BOUNDS,
  TEXT_SHADOW_OPACITY_BOUNDS,
} from "../settings/appearance/appearance-prefs.ts"
import {
  MAX_BACKUP_JSON_BYTES,
  MAX_TIMEOUT_MS,
  RECOVERY_LIMIT_BOUNDS,
  SURFACE_GLASS_BOUNDS,
  TEXT_READABILITY_BOUNDS,
  WALLPAPER_BOUNDS,
} from "../settings/validation/settings-validation.ts"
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
  assert.deepEqual(SURFACE_OPACITY_BOUNDS, rawDefaults.settingsLimits.surfaceGlassBounds.surfaceOpacity)
  assert.deepEqual(SURFACE_BLUR_BOUNDS, rawDefaults.settingsLimits.surfaceGlassBounds.surfaceBlurPx)
  assert.deepEqual(SURFACE_SATURATION_BOUNDS, rawDefaults.settingsLimits.surfaceGlassBounds.surfaceSaturation)
  assert.deepEqual(TEXT_SHADOW_BLUR_BOUNDS, rawDefaults.settingsLimits.textReadabilityBounds.textShadowBlurPx)
  assert.deepEqual(TEXT_SHADOW_OPACITY_BOUNDS, rawDefaults.settingsLimits.textReadabilityBounds.textShadowOpacity)
  assert.deepEqual(TEXT_OUTLINE_WIDTH_BOUNDS, rawDefaults.settingsLimits.textReadabilityBounds.textOutlineWidthPx)

  assert.equal(resolveRegistryDisplayHost(), "registry.npmjs.org")
  assert.equal(resolveRegistryDisplayHost("https://npm.mirror.local:4873/"), "npm.mirror.local:4873")
  assert.equal(resolveRegistryDisplayHost("not a url"), "registry.npmjs.org")
  assert.deepEqual(BOOT_SPLASH_DEFAULTS, rawDefaults.ui.bootSplash)
})
