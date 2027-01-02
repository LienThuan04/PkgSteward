import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const GLOBALS_CSS = readFileSync(new URL("../../../app/globals.css", import.meta.url), "utf8")
const SPLASH_TSX = readFileSync(
  new URL("../../../components/layout/app-boot-splash.tsx", import.meta.url),
  "utf8",
)
const ROOT_LOADING_TSX = readFileSync(new URL("../../../app/loading.tsx", import.meta.url), "utf8")
const BOOT_PROVIDER_TSX = readFileSync(
  new URL("../../../components/layout/app-boot-provider.tsx", import.meta.url),
  "utf8",
)
const WALLPAPER_STAGE_TSX = readFileSync(
  new URL("../../../components/settings/wallpaper-stage.tsx", import.meta.url),
  "utf8",
)
const SHORTCUTS_PROVIDER_TSX = readFileSync(
  new URL("../../../components/shortcuts/shortcuts-provider.tsx", import.meta.url),
  "utf8",
)

test("globals.css implements Modern Web Guidance progress bar and accessible boot splash styles", () => {
  const start = GLOBALS_CSS.indexOf("/* Startup Boot Splash & Native Progress Bar */")
  assert.notEqual(start, -1, "Expected Startup Boot Splash CSS section in globals.css")
  const slice = GLOBALS_CSS.slice(start)

  for (const required of [
    '[data-slot="app-boot-splash"]',
    '[data-slot="app-boot-splash"][data-state="fading"]',
    "progress.app-boot-progress",
    "container-type: inline-size;",
    "progress.app-boot-progress::-webkit-progress-bar",
    "progress.app-boot-progress::-webkit-progress-value",
    "progress.app-boot-progress::-moz-progress-bar",
    "progress.app-boot-progress:indeterminate",
    "progress.app-boot-progress:indeterminate:dir(rtl)",
    "@keyframes app-boot-progress-indeterminate",
    "100cqi",
    "@media (prefers-reduced-motion: reduce)",
    'html[data-motion="reduce"] progress.app-boot-progress',
    "@media (forced-colors: active)",
    "forced-color-adjust: none;",
  ]) {
    assert.ok(slice.includes(required), `Missing expected boot splash CSS construct: ${required}`)
  }

  // Must NEVER group WebKit and Moz progress pseudo-elements in the same selector
  assert.doesNotMatch(
    slice,
    /::-webkit-progress-value\s*,\s*[^\n{]*::-moz-progress-bar/,
    "WebKit and Moz progress pseudo-elements must stay in separate rules",
  )
  assert.doesNotMatch(
    slice,
    /::-moz-progress-bar\s*,\s*[^\n{]*::-webkit-progress-value/,
    "Moz and WebKit progress pseudo-elements must stay in separate rules",
  )
})

test("AppBootSplash enforces borderless brand mark, noscript fallback, and surface exemption", () => {
  assert.ok(SPLASH_TSX.includes('data-slot="app-boot-splash"'))
  assert.ok(SPLASH_TSX.includes('data-surface-exempt="true"'))
  assert.ok(SPLASH_TSX.includes("<Logo"))
  assert.ok(SPLASH_TSX.includes("<BrandWordmark"))
  assert.ok(SPLASH_TSX.includes("<noscript>"))
  assert.ok(SPLASH_TSX.includes("<progress"))
  assert.ok(SPLASH_TSX.includes('role="status"'))
  assert.doesNotMatch(SPLASH_TSX, /rounded-xl\s+border.*<Logo/)
})

test("boot provider, wallpaper video, and shortcuts provider enforce race-safe focus and gating contracts", () => {
  assert.ok(BOOT_PROVIDER_TSX.includes("fadeScheduled = true"))
  assert.ok(BOOT_PROVIDER_TSX.includes('getElementById("main-content")'))
  assert.ok(WALLPAPER_STAGE_TSX.includes('preload="auto"'))
  assert.ok(SHORTCUTS_PROVIDER_TSX.includes("useAppBootStoreOptional"))
  assert.ok(SHORTCUTS_PROVIDER_TSX.includes('visibility === "visible"'))
})

test("root app/loading.tsx provides accessible semantic route skeleton fallback", () => {
  assert.ok(ROOT_LOADING_TSX.includes('role="status"'))
  assert.ok(ROOT_LOADING_TSX.includes("<Skeleton"))
  assert.ok(ROOT_LOADING_TSX.includes("<Container"))
  assert.doesNotMatch(ROOT_LOADING_TSX, /\bdark:|\#[0-9a-fA-F]{3,8}\b/)
})
