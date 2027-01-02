import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const GLOBALS_CSS = readFileSync(new URL("../../../app/globals.css", import.meta.url), "utf8")
const TOP_NAV_SRC = readFileSync(new URL("../../../components/layout/top-nav.tsx", import.meta.url), "utf8")
const NAV_LINKS_SRC = readFileSync(new URL("../../../components/layout/nav-links.tsx", import.meta.url), "utf8")
const DOCK_SRC = readFileSync(
  new URL("../../../components/features/npm-runner/native-session-status.tsx", import.meta.url),
  "utf8",
)
const APPEARANCE_TAB_SRC = readFileSync(
  new URL("../../../components/features/settings/tabs/appearance-tab.tsx", import.meta.url),
  "utf8",
)
const BREADCRUMBS_SRC = readFileSync(
  new URL("../../../components/layout/app-breadcrumbs.tsx", import.meta.url),
  "utf8",
)
const BUTTON_SRC = readFileSync(new URL("../../../components/ui/button.tsx", import.meta.url), "utf8")
const INPUT_SRC = readFileSync(new URL("../../../components/ui/input.tsx", import.meta.url), "utf8")
const TABLE_SRC = readFileSync(new URL("../../../components/ui/table.tsx", import.meta.url), "utf8")
const SHAPE_SECTION_SRC = readFileSync(
  new URL("../../../app/design-system/_components/shape-section.tsx", import.meta.url),
  "utf8",
)

test("globals.css defines pill radius safely without breaking checkboxes, cards, line tabs, or dialogs", () => {
  const pillMatch = GLOBALS_CSS.match(/html\[data-radius="pill"\]\s*\{([^}]*)\}/)
  assert.ok(pillMatch, "Expected html[data-radius=\"pill\"] rule")
  assert.match(pillMatch[1], /--radius:\s*1\.5rem;/)
  assert.doesNotMatch(pillMatch[1], /--radius:\s*9999px;/)

  assert.match(
    GLOBALS_CSS,
    /html\[data-radius="pill"\][\s\S]*?\[data-slot="button"\]:not\(\[data-variant="link"\]\)[\s\S]*?border-radius:\s*9999px;/,
  )
  assert.match(
    GLOBALS_CSS,
    /\[data-slot="tabs"\]\[data-orientation="horizontal"\]\s*>\s*\[data-slot="tabs-list"\]:not\(\[data-variant="line"\]\)/,
  )
  assert.match(
    GLOBALS_CSS,
    /\[data-slot="tabs-list"\]:not\(\[data-variant="line"\]\)\s*\[data-slot="tabs-trigger"\]/,
  )
  assert.doesNotMatch(
    GLOBALS_CSS,
    /html\[data-radius="pill"\]\s*:where\([^)]*\[data-slot="checkbox"\]/,
  )
  assert.doesNotMatch(
    GLOBALS_CSS,
    /html\[data-radius="pill"\]\s*:where\([^)]*\btextarea\b/,
  )
})

test("globals.css defines per-region density variables, token-based control sizing, and Floating Pill accessibility protections", () => {
  for (const density of ["compact", "comfortable", "spacious"]) {
    assert.ok(
      GLOBALS_CSS.includes(`html[data-header-density="${density}"]`),
      `Missing html[data-header-density="${density}"]`,
    )
    assert.ok(
      GLOBALS_CSS.includes(`html[data-dock-density="${density}"]`),
      `Missing html[data-dock-density="${density}"]`,
    )
  }

  for (const required of [
    "--app-btn-h",
    "--app-btn-px",
    "--app-input-h",
    "--app-input-py",
    "--app-select-h",
    "--app-table-head-h",
    "--app-table-cell-px",
    "--app-table-cell-py",
    '[data-slot="card"][data-size="sm"]',
    'header[data-slot="app-header"][data-header-style="floating-pill"]',
    'aside[data-slot="runner-dock"][data-dock-floating="true"]',
    '[data-slot="floating-nav-track"]',
    '[data-slot="floating-nav-track"] a:is([aria-current="page"], [aria-current="true"])',
    '[data-slot="floating-nav-track"] a:is([aria-current="page"], [aria-current="true"]):not(:focus-visible)',
    'html:not([data-reduce-transparency="reduce"])[data-surface-specular="on"]',
    'html[data-reduce-transparency="reduce"] header[data-slot="app-header"][data-header-style="floating-pill"]:not([data-surface-exempt]):not([data-slot="dialog-content"] *)',
    'html[data-reduce-transparency="reduce"] aside[data-slot="runner-dock"][data-dock-floating]:not([data-surface-exempt]):not([data-slot="dialog-content"] *)',
    'html[data-target-size="large"] header[data-slot="app-header"][data-header-style="floating-pill"] > div',
  ]) {
    assert.ok(GLOBALS_CSS.includes(required), `Missing required CSS selector/token: ${required}`)
  }

  assert.doesNotMatch(
    GLOBALS_CSS,
    /html(?::is\([^)]*\))?\[data-density="(?:compact|spacious)"\][^}]*\bblock-size:/,
    "Density control height must flow via CSS variables in primitives so Tailwind h-auto/h-9/p-0 overrides never break",
  )

  const largeTargetsSlice = GLOBALS_CSS.slice(
    GLOBALS_CSS.indexOf('html[data-target-size="large"] :where('),
    GLOBALS_CSS.indexOf('html[data-target-size="large"] [data-slot="tabs-list"]'),
  )
  assert.ok(
    largeTargetsSlice.includes('[data-slot="input"]'),
    'largeTargets accessibility rule must include [data-slot="input"] under compact density',
  )

  assert.match(BUTTON_SRC, /h-\(--app-btn-h\) px-\(--app-btn-px\)/)
  assert.match(BUTTON_SRC, /variant:\s*"link",\s*className:\s*"h-auto px-0"/)
  assert.match(INPUT_SRC, /h-\(--app-input-h\).*py-\(--app-input-py\)/)
  assert.match(TABLE_SRC, /h-\(--app-table-head-h\) px-\(--app-table-cell-px\)/)
  assert.match(TABLE_SRC, /px-\(--app-table-cell-px\) py-\(--app-table-cell-py\)/)
  assert.match(SHAPE_SECTION_SRC, /<BrandWordmark\b/)

  assert.ok(
    GLOBALS_CSS.indexOf('html[data-density="compact"]') <
      GLOBALS_CSS.indexOf('html[data-target-size="large"]'),
    "Global compact density rules must precede largeTargets 44px accessibility rules",
  )
})

test("TopNav, NavLinks, Breadcrumbs, and NativeSessionStatus implement Floating Pill and synchronized Dock layout", () => {
  assert.match(TOP_NAV_SRC, /headerStyle\s*===\s*"floating-pill"/)
  assert.match(TOP_NAV_SRC, /data-slot="floating-nav-track"/)
  assert.match(TOP_NAV_SRC, /data-slot="floating-nav-track"[\s\S]*?\bp-1\.5\b/)
  assert.match(TOP_NAV_SRC, /\bms-auto\b/)
  assert.match(TOP_NAV_SRC, /<NavLinks navStyle="pill" \/>/)
  assert.match(TOP_NAV_SRC, /<NavLinks navStyle="underline" \/>/)
  assert.match(TOP_NAV_SRC, /<Logo\b/)
  assert.match(TOP_NAV_SRC, /<BrandWordmark\b/)
  assert.match(TOP_NAV_SRC, /\btext-heading-lg\b/)
  assert.match(TOP_NAV_SRC, /rounded-full/)

  assert.match(NAV_LINKS_SRC, /navStyle:\s*\{[\s\S]*underline:[\s\S]*pill:/)
  assert.match(NAV_LINKS_SRC, /data-slot="nav-link"/)
  assert.match(NAV_LINKS_SRC, /data-active:bg-primary data-active:text-primary-foreground/)

  assert.match(BREADCRUMBS_SRC, /headerStyle === "floating-pill"/)

  assert.match(DOCK_SRC, /data-slot="runner-dock"/)
  assert.match(DOCK_SRC, /data-dock-floating=\{isFloatingDock \? "true" : "false"\}/)
  assert.match(DOCK_SRC, /max-w-content/)
  assert.match(DOCK_SRC, /--app-dock-pad-y/)
  assert.match(DOCK_SRC, /--app-dock-pad-x/)
  assert.match(DOCK_SRC, /--app-dock-gap/)
})

test("AppearanceTab exposes headerStyle, radius (with pill), density, and contentWidth in Basic mode while gating per-region overrides in Advanced mode", () => {
  const layoutCardStart = APPEARANCE_TAB_SRC.indexOf('data-settings-section="appearance.layout"')
  assert.notEqual(layoutCardStart, -1)
  const layoutSection = APPEARANCE_TAB_SRC.slice(layoutCardStart)

  const advSidebarIdx = layoutSection.indexOf('{behavior.advancedMode && appearance.navigationLayout === "sidebar"')
  assert.notEqual(advSidebarIdx, -1)
  const basicPart = layoutSection.slice(0, advSidebarIdx)
  const advPart = layoutSection.slice(advSidebarIdx)

  for (const field of [
    "navigationLayout",
    "headerStyle",
    "appearance.radius",
    "appearance.density",
    "appearance.contentWidth",
  ]) {
    assert.ok(
      basicPart.includes(field),
      `Expected Basic-mode section of appearance.layout to include ${field}`,
    )
  }

  for (const advField of ["headerDensity", "dockDensity"]) {
    assert.equal(basicPart.includes(advField), false, `${advField} should be inside Advanced overrides`)
    assert.ok(advPart.includes(advField), `Expected Advanced section of appearance.layout to include ${advField}`)
  }
})
