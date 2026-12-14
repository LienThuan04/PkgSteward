import { test } from "node:test"
import assert from "node:assert/strict"

import {
  isSettingsCategoryId,
  resolveSettingsCategory,
  SETTINGS_CATEGORIES,
} from "./settings-registry.ts"

test("SETTINGS_CATEGORIES keeps shortcuts in basic mode and server/endpoints/backup in advanced mode", () => {
  assert.equal(SETTINGS_CATEGORIES[2]?.id, "shortcuts")
  assert.equal(Boolean(SETTINGS_CATEGORIES[2]?.advancedOnly), false)

  assert.equal(isSettingsCategoryId("shortcuts"), true)
  assert.equal(isSettingsCategoryId("unknown"), false)

  assert.equal(resolveSettingsCategory("shortcuts", false), "shortcuts")
  assert.equal(resolveSettingsCategory("server", false), "appearance")
  assert.equal(resolveSettingsCategory("server", true), "server")
  assert.equal(resolveSettingsCategory("invalid", true), "appearance")
})
