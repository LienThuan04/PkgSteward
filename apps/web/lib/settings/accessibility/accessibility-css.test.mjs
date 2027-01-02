import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const GLOBALS_CSS = readFileSync(new URL("../../../app/globals.css", import.meta.url), "utf8")
const TOKENS_CSS = readFileSync(new URL("../../../styles/tokens.css", import.meta.url), "utf8")

test("globals.css implements CSS rules for all Wave 1A accessibility preferences", () => {
  for (const selector of [
    'html[data-reduce-transparency="reduce"]',
    ':not([data-reduce-transparency="normal"])',
    ':not([data-reduce-transparency="reduce"]):is([data-surface-style="frosted"]',
    'html[data-wallpaper="active"]:where(:not([data-surface-style="frosted"], [data-surface-style="liquid-glass"], [data-surface-style="crystal"]))',
    'html[data-contrast="high"]',
    'html[data-focus-ring="enhanced"]',
    '[tabindex]:not([tabindex="-1"])',
    'html[data-underline-links="on"] a[href]:not([data-slot="button"]):not([data-underline-exempt="true"])',
    'html[data-target-size="large"]',
    'html[data-target-size="large"] [data-slot="tabs-list"]',
    'html[data-target-size="large"] [data-slot="file-tree-spacer"]',
    '[data-slot="toggle"]',
    'html[data-readable-spacing="on"]',
  ]) {
    assert.ok(GLOBALS_CSS.includes(selector), `Expected globals.css to contain selector: ${selector}`)
  }

  assert.ok(
    GLOBALS_CSS.includes("--muted-foreground: color-mix(in oklab, var(--foreground) 84%, var(--muted-foreground));"),
    "Expected high contrast mode to boost muted-foreground legibility",
  )
  assert.ok(
    GLOBALS_CSS.includes("min-block-size: 2.75rem;"),
    "Expected large target mode to enforce 44px (2.75rem) minimum block size",
  )
  assert.ok(
    GLOBALS_CSS.includes('min-inline-size: 2.75rem;'),
    "Expected large target mode to expand icon buttons and tree spacers cleanly",
  )
  assert.ok(
    GLOBALS_CSS.includes("letter-spacing: normal;") && GLOBALS_CSS.includes("word-spacing: normal;"),
    "Expected readable spacing mode to keep monospace/code spans unstretched",
  )

  const reducedMediaStart = GLOBALS_CSS.indexOf("@media (prefers-reduced-transparency: reduce)")
  const readabilityStart = GLOBALS_CSS.indexOf("/* Adaptive Text Readability:")
  assert.notEqual(reducedMediaStart, -1)
  assert.notEqual(readabilityStart, -1)
  const reducedMediaSlice = GLOBALS_CSS.slice(reducedMediaStart, readabilityStart)
  assert.ok(
    reducedMediaSlice.includes('[data-wallpaper="active"]'),
    "Expected OS prefers-reduced-transparency: reduce to include active wallpaper fallback",
  )

  const readableStart = GLOBALS_CSS.indexOf("/* Dyslexia-friendly")
  assert.notEqual(readableStart, -1)
  const readableSlice = GLOBALS_CSS.slice(readableStart)
  for (const portalTarget of [
    '[data-slot="dialog-content"]',
    '[data-slot="alert-dialog-content"]',
    '[data-slot="sheet-content"]',
  ]) {
    assert.ok(
      readableSlice.includes(portalTarget),
      `Expected readableSpacing rules to include portal container ${portalTarget}`,
    )
  }
})

test("tokens.css and globals.css include forced-colors focus outline fallback", () => {
  assert.ok(
    TOKENS_CSS.includes("@media (forced-colors: active)"),
    "Expected tokens.css focus-ring utilities to define @media (forced-colors: active) fallback",
  )
  assert.ok(
    GLOBALS_CSS.includes("outline: 3px solid Highlight !important;"),
    "Expected globals.css enhanced focus rule to respect Windows forced-colors Highlight",
  )
})
