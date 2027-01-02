import { test } from "node:test"
import assert from "node:assert/strict"

import {
  DEFAULT_SETTINGS_CATEGORY,
  isSettingsCategoryId,
  normalizeSettingsCategoryId,
  resolveSettingsCategory,
  SETTINGS_CATEGORIES,
} from "./settings-registry.ts"

test("SETTINGS_CATEGORIES keeps familiar ordering, promotes backup/server to basic, and reserves endpoints for advanced", () => {
  assert.equal(DEFAULT_SETTINGS_CATEGORY, "behavior")
  assert.deepEqual(
    SETTINGS_CATEGORIES.map((category) => category.id),
    ["behavior", "appearance", "accessibility", "shortcuts", "runtime", "plugins", "backup", "server", "endpoints"],
  )
  assert.deepEqual(
    SETTINGS_CATEGORIES.filter((category) => category.advancedOnly).map((category) => category.id),
    ["endpoints"],
  )

  assert.equal(isSettingsCategoryId("shortcuts"), true)
  assert.equal(isSettingsCategoryId("accessibility"), true)
  assert.equal(isSettingsCategoryId("general"), false)
  assert.equal(isSettingsCategoryId("unknown"), false)

  assert.equal(normalizeSettingsCategoryId("general"), "behavior")
  assert.equal(normalizeSettingsCategoryId("a11y"), "accessibility")
  assert.equal(normalizeSettingsCategoryId("TRO-NANG"), "accessibility")
  assert.equal(normalizeSettingsCategoryId("PROJECTS"), "runtime")
  assert.equal(normalizeSettingsCategoryId("updates"), "server")
  assert.equal(normalizeSettingsCategoryId("about"), "server")
  assert.equal(normalizeSettingsCategoryId("network"), "endpoints")
  assert.equal(normalizeSettingsCategoryId("unknown"), null)

  assert.equal(resolveSettingsCategory(undefined, false), "behavior")
  assert.equal(resolveSettingsCategory("accessibility", false), "accessibility")
  assert.equal(resolveSettingsCategory("a11y", false), "accessibility")
  assert.equal(resolveSettingsCategory("shortcuts", false), "shortcuts")
  assert.equal(resolveSettingsCategory("backup", false), "backup")
  assert.equal(resolveSettingsCategory("server", false), "server")
  assert.equal(resolveSettingsCategory("updates", false), "server")
  assert.equal(resolveSettingsCategory("endpoints", false), "behavior")
  assert.equal(resolveSettingsCategory("network", false), "behavior")
  assert.equal(resolveSettingsCategory("endpoints", true), "endpoints")
  assert.equal(resolveSettingsCategory("network", true), "endpoints")
  assert.equal(resolveSettingsCategory("invalid", true), "behavior")
})
