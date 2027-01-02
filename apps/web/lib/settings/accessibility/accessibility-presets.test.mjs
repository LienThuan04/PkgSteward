import { test } from "node:test"
import assert from "node:assert/strict"

import { DEFAULT_APPEARANCE } from "../appearance/appearance-prefs.ts"
import {
  ACCESSIBILITY_PRESETS,
  DEFAULT_ACCESSIBILITY_PATCH,
  detectActiveAccessibilityPreset,
  isDefaultAccessibility,
} from "./accessibility-presets.ts"

test("ACCESSIBILITY_PRESETS round-trip cleanly and report exact active preset id", () => {
  assert.equal(detectActiveAccessibilityPreset(DEFAULT_APPEARANCE), "default")
  assert.equal(isDefaultAccessibility(DEFAULT_APPEARANCE), true)

  for (const preset of ACCESSIBILITY_PRESETS) {
    const merged = { ...DEFAULT_APPEARANCE, ...preset.patch }
    assert.equal(detectActiveAccessibilityPreset(merged), preset.id)
    assert.equal(isDefaultAccessibility(merged), preset.id === "default")
  }
})

test("detectActiveAccessibilityPreset returns 'custom' when any accessibility field diverges", () => {
  const customMotion = { ...DEFAULT_APPEARANCE, reducedMotion: "reduce" }
  assert.equal(detectActiveAccessibilityPreset(customMotion), "custom")
  assert.equal(isDefaultAccessibility(customMotion), false)

  const customEasy = {
    ...DEFAULT_APPEARANCE,
    ...ACCESSIBILITY_PRESETS.find((p) => p.id === "easy-reading").patch,
    showBreadcrumbs: true,
  }
  assert.equal(detectActiveAccessibilityPreset(customEasy), "custom")

  assert.equal(
    isDefaultAccessibility({ ...DEFAULT_APPEARANCE, ...DEFAULT_ACCESSIBILITY_PATCH }),
    true,
  )
})
