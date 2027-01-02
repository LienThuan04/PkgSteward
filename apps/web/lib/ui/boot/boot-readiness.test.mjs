import { test } from "node:test"
import assert from "node:assert/strict"
import {
  applySettingsSettled,
  BOOT_SPLASH_DEFAULTS,
  computeRemainingMinVisibleMs,
  createBootReadinessStore,
  createInitialBootReadinessState,
  deriveBootPhase,
  getBootProgressPercent,
  getEffectiveFadeOutMs,
  isBootReady,
  markHardTimedOut,
  markHydrated,
  markMediaTimedOut,
  markPluginThemeSettled,
  markSkippedByUser,
  markWallpaperSettled,
  shouldShowSkipAction,
} from "./boot-readiness.ts"

test("boot readiness transitions cleanly when no active wallpaper or plugin theme exists", () => {
  const s0 = createInitialBootReadinessState()
  assert.equal(s0.hydrated, false)
  assert.equal(isBootReady(s0), false)
  assert.equal(deriveBootPhase(s0), "hydrating")
  assert.equal(getBootProgressPercent("hydrating"), null)

  const s1 = markHydrated(s0)
  assert.equal(s1.hydrated, true)
  assert.equal(isBootReady(s1), false)
  assert.equal(deriveBootPhase(s1), "loading-settings")
  assert.equal(getBootProgressPercent("loading-settings"), 48)
  assert.equal(markHydrated(s1), s1)

  const s2 = applySettingsSettled(s1, {
    hasActiveWallpaper: false,
    hasActivePluginTheme: false,
  })
  assert.equal(s2.wallpaperSettled, true)
  assert.equal(s2.pluginThemeSettled, true)
  assert.equal(isBootReady(s2), true)
  assert.equal(deriveBootPhase(s2), "ready")
  assert.equal(getBootProgressPercent("ready"), 100)
})

test("boot readiness waits in preparing-visuals until active wallpaper and plugin theme settle", () => {
  const hydrated = markHydrated(createInitialBootReadinessState())
  const s1 = applySettingsSettled(hydrated, {
    hasActiveWallpaper: true,
    hasActivePluginTheme: true,
  })
  assert.equal(s1.wallpaperSettled, false)
  assert.equal(s1.pluginThemeSettled, false)
  assert.equal(deriveBootPhase(s1), "preparing-visuals")
  assert.equal(getBootProgressPercent("preparing-visuals"), 82)
  assert.equal(isBootReady(s1), false)

  const s2 = markPluginThemeSettled(s1)
  assert.equal(deriveBootPhase(s2), "preparing-visuals")
  assert.equal(isBootReady(s2), false)
  assert.equal(markPluginThemeSettled(s2), s2)

  const s3 = markWallpaperSettled(s2)
  assert.equal(deriveBootPhase(s3), "ready")
  assert.equal(isBootReady(s3), true)
  assert.equal(markWallpaperSettled(s3), s3)
})

test("early wallpaper or plugin theme settlement before settings resolve is preserved", () => {
  const hydrated = markHydrated(createInitialBootReadinessState())
  const earlyTheme = markPluginThemeSettled(hydrated)
  const earlyBoth = markWallpaperSettled(earlyTheme)

  const settled = applySettingsSettled(earlyBoth, {
    hasActiveWallpaper: true,
    hasActivePluginTheme: true,
  })
  assert.equal(settled.wallpaperSettled, true)
  assert.equal(settled.pluginThemeSettled, true)
  assert.equal(isBootReady(settled), true)
  assert.equal(deriveBootPhase(settled), "ready")
})

test("anti-trap overrides: media timeout, hard timeout, and user skip always unblock boot", () => {
  const s0 = createInitialBootReadinessState()
  const slowVisuals = applySettingsSettled(markHydrated(s0), {
    hasActiveWallpaper: true,
    hasActivePluginTheme: false,
  })
  assert.equal(isBootReady(slowVisuals), false)

  const afterMediaTimeout = markMediaTimedOut(slowVisuals)
  assert.equal(isBootReady(afterMediaTimeout), true)
  assert.equal(deriveBootPhase(afterMediaTimeout), "ready")
  assert.equal(markMediaTimedOut(afterMediaTimeout), afterMediaTimeout)

  const hungUnhydrated = createInitialBootReadinessState()
  const afterHardTimeout = markHardTimedOut(hungUnhydrated)
  assert.equal(isBootReady(afterHardTimeout), true)
  assert.equal(markHardTimedOut(afterHardTimeout), afterHardTimeout)

  const afterSkip = markSkippedByUser(slowVisuals)
  assert.equal(isBootReady(afterSkip), true)
  assert.equal(markSkippedByUser(afterSkip), afterSkip)

  // mediaTimedOut only clears visuals wait, not missing hydration or settings
  const onlyMediaTimedOut = markMediaTimedOut(s0)
  assert.equal(isBootReady(onlyMediaTimedOut), false)
})

test("timing helpers honor reducedMotion, skip override, and skip action delay threshold", () => {
  assert.equal(computeRemainingMinVisibleMs(100, BOOT_SPLASH_DEFAULTS, false, false), 160)
  assert.equal(computeRemainingMinVisibleMs(400, BOOT_SPLASH_DEFAULTS, false, false), 0)
  assert.equal(computeRemainingMinVisibleMs(50, BOOT_SPLASH_DEFAULTS, true, false), 0)
  assert.equal(computeRemainingMinVisibleMs(50, BOOT_SPLASH_DEFAULTS, false, true), 0)

  assert.equal(getEffectiveFadeOutMs(BOOT_SPLASH_DEFAULTS, false), BOOT_SPLASH_DEFAULTS.fadeOutMs)
  assert.equal(getEffectiveFadeOutMs(BOOT_SPLASH_DEFAULTS, true), 0)

  const pending = markHydrated(createInitialBootReadinessState())
  assert.equal(shouldShowSkipAction(BOOT_SPLASH_DEFAULTS.skipActionDelayMs - 1, pending), false)
  assert.equal(shouldShowSkipAction(BOOT_SPLASH_DEFAULTS.skipActionDelayMs, pending), true)
  assert.equal(
    shouldShowSkipAction(BOOT_SPLASH_DEFAULTS.skipActionDelayMs + 500, createInitialBootReadinessState()),
    false,
  )
  const ready = applySettingsSettled(pending, {
    hasActiveWallpaper: false,
    hasActivePluginTheme: false,
  })
  assert.equal(shouldShowSkipAction(5000, ready), false)
})

test("createBootReadinessStore keeps snapshot references stable and notifies only on real changes", () => {
  const customConfig = { ...BOOT_SPLASH_DEFAULTS, maxWaitMs: 6000 }
  const store = createBootReadinessStore(customConfig)
  assert.deepEqual(store.config, customConfig)
  assert.equal(Object.isFrozen(store.config), true)
  const ssr1 = store.getServerSnapshot()
  const ssr2 = store.getServerSnapshot()
  assert.equal(ssr1, ssr2)
  assert.equal(ssr1.phase, "hydrating")
  assert.equal(ssr1.progressPercent, null)
  assert.equal(ssr1.visibility, "visible")
  assert.equal(ssr1.showSkipAction, false)

  const snap0 = store.getSnapshot()
  assert.equal(store.getSnapshot(), snap0)

  let notifications = 0
  const unsubscribe = store.subscribe(() => {
    notifications += 1
  })

  store.markHydrated()
  assert.equal(notifications, 1)
  const snap1 = store.getSnapshot()
  assert.equal(snap1.phase, "loading-settings")
  assert.equal(snap1.progressPercent, 48)
  assert.equal(store.getSnapshot(), snap1)

  // No-op redundant call emits nothing and preserves reference
  store.markHydrated()
  assert.equal(notifications, 1)
  assert.equal(store.getSnapshot(), snap1)

  store.setShowSkipAction(true)
  assert.equal(notifications, 2)
  assert.equal(store.getSnapshot().showSkipAction, true)
  store.setShowSkipAction(true)
  assert.equal(notifications, 2)

  store.reportSettingsSettled({ hasActiveWallpaper: true, hasActivePluginTheme: false })
  assert.equal(notifications, 3)
  assert.equal(store.getSnapshot().phase, "preparing-visuals")

  store.reportWallpaperSettled()
  assert.equal(notifications, 4)
  assert.equal(store.getSnapshot().phase, "ready")
  assert.equal(store.getSnapshot().progressPercent, 100)

  store.setVisibility("fading")
  assert.equal(notifications, 5)
  assert.equal(store.getSnapshot().visibility, "fading")

  store.setVisibility("dismissed")
  assert.equal(notifications, 6)
  assert.equal(store.getSnapshot().visibility, "dismissed")

  unsubscribe()
  store.markSkippedByUser()
  assert.equal(notifications, 6)
})
