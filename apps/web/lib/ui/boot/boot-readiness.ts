import { PKGSTEWARD_DEFAULTS } from "../../config/pkgsteward-defaults.ts"

export type BootSplashConfig = typeof PKGSTEWARD_DEFAULTS.ui.bootSplash

export const BOOT_SPLASH_DEFAULTS: BootSplashConfig = PKGSTEWARD_DEFAULTS.ui.bootSplash

export type BootPhase =
  | "hydrating"
  | "loading-settings"
  | "preparing-visuals"
  | "ready"

export type BootOverlayVisibility = "visible" | "fading" | "dismissed"

export interface BootReadinessState {
  readonly hydrated: boolean
  readonly settingsSettled: boolean
  readonly hasActiveWallpaper: boolean
  readonly wallpaperSettled: boolean
  readonly hasActivePluginTheme: boolean
  readonly pluginThemeSettled: boolean
  readonly mediaTimedOut: boolean
  readonly hardTimedOut: boolean
  readonly skippedByUser: boolean
}

export interface BootReadinessSnapshot {
  readonly state: BootReadinessState
  readonly phase: BootPhase
  readonly progressPercent: number | null
  readonly visibility: BootOverlayVisibility
  readonly showSkipAction: boolean
}

export interface BootReadinessStore {
  readonly config: BootSplashConfig
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => BootReadinessSnapshot
  getServerSnapshot: () => BootReadinessSnapshot
  markHydrated: () => void
  reportSettingsSettled: (options: {
    hasActiveWallpaper: boolean
    hasActivePluginTheme: boolean
  }) => void
  reportWallpaperSettled: () => void
  reportPluginThemeSettled: () => void
  markMediaTimedOut: () => void
  markHardTimedOut: () => void
  markSkippedByUser: () => void
  setShowSkipAction: (visible: boolean) => void
  setVisibility: (next: BootOverlayVisibility) => void
}

const INITIAL_STATE: BootReadinessState = Object.freeze({
  hydrated: false,
  settingsSettled: false,
  hasActiveWallpaper: false,
  wallpaperSettled: false,
  hasActivePluginTheme: false,
  pluginThemeSettled: false,
  mediaTimedOut: false,
  hardTimedOut: false,
  skippedByUser: false,
})

export function createInitialBootReadinessState(): BootReadinessState {
  return INITIAL_STATE
}

export function markHydrated(state: BootReadinessState): BootReadinessState {
  if (state.hydrated) return state
  return Object.freeze({ ...state, hydrated: true })
}

export function applySettingsSettled(
  state: BootReadinessState,
  options: { hasActiveWallpaper: boolean; hasActivePluginTheme: boolean },
): BootReadinessState {
  const { hasActiveWallpaper, hasActivePluginTheme } = options
  const nextWallpaperSettled = state.wallpaperSettled || !hasActiveWallpaper
  const nextPluginThemeSettled = state.pluginThemeSettled || !hasActivePluginTheme

  if (
    state.settingsSettled &&
    state.hasActiveWallpaper === hasActiveWallpaper &&
    state.hasActivePluginTheme === hasActivePluginTheme &&
    state.wallpaperSettled === nextWallpaperSettled &&
    state.pluginThemeSettled === nextPluginThemeSettled
  ) {
    return state
  }

  return Object.freeze({
    ...state,
    settingsSettled: true,
    hasActiveWallpaper,
    wallpaperSettled: nextWallpaperSettled,
    hasActivePluginTheme,
    pluginThemeSettled: nextPluginThemeSettled,
  })
}

export function markWallpaperSettled(state: BootReadinessState): BootReadinessState {
  if (state.wallpaperSettled) return state
  return Object.freeze({ ...state, wallpaperSettled: true })
}

export function markPluginThemeSettled(state: BootReadinessState): BootReadinessState {
  if (state.pluginThemeSettled) return state
  return Object.freeze({ ...state, pluginThemeSettled: true })
}

export function markMediaTimedOut(state: BootReadinessState): BootReadinessState {
  if (state.mediaTimedOut) return state
  return Object.freeze({ ...state, mediaTimedOut: true })
}

export function markHardTimedOut(state: BootReadinessState): BootReadinessState {
  if (state.hardTimedOut) return state
  return Object.freeze({ ...state, hardTimedOut: true })
}

export function markSkippedByUser(state: BootReadinessState): BootReadinessState {
  if (state.skippedByUser) return state
  return Object.freeze({ ...state, skippedByUser: true })
}

export function isBootReady(state: BootReadinessState): boolean {
  if (state.skippedByUser || state.hardTimedOut) {
    return true
  }
  if (!state.hydrated || !state.settingsSettled) {
    return false
  }
  if (state.mediaTimedOut) {
    return true
  }
  return (
    (!state.hasActiveWallpaper || state.wallpaperSettled) &&
    (!state.hasActivePluginTheme || state.pluginThemeSettled)
  )
}

export function deriveBootPhase(state: BootReadinessState): BootPhase {
  if (isBootReady(state)) return "ready"
  if (!state.hydrated) return "hydrating"
  if (!state.settingsSettled) return "loading-settings"
  return "preparing-visuals"
}

export function getBootProgressPercent(phase: BootPhase): number | null {
  switch (phase) {
    case "hydrating":
      return null
    case "loading-settings":
      return 48
    case "preparing-visuals":
      return 82
    case "ready":
      return 100
  }
}

export function computeRemainingMinVisibleMs(
  elapsedMs: number,
  config: BootSplashConfig,
  reducedMotion: boolean,
  skippedByUser: boolean,
): number {
  if (reducedMotion || skippedByUser) {
    return 0
  }
  return Math.max(0, config.minVisibleMs - Math.max(0, elapsedMs))
}

export function getEffectiveFadeOutMs(
  config: BootSplashConfig,
  reducedMotion: boolean,
): number {
  return reducedMotion ? 0 : config.fadeOutMs
}

export function shouldShowSkipAction(
  elapsedMs: number,
  state: BootReadinessState,
  config: BootSplashConfig = BOOT_SPLASH_DEFAULTS,
): boolean {
  return state.hydrated && !isBootReady(state) && elapsedMs >= config.skipActionDelayMs
}

function buildSnapshot(
  state: BootReadinessState,
  visibility: BootOverlayVisibility,
  showSkipAction: boolean,
): BootReadinessSnapshot {
  const phase = deriveBootPhase(state)
  return Object.freeze({
    state,
    phase,
    progressPercent: getBootProgressPercent(phase),
    visibility,
    showSkipAction,
  })
}

export function createBootReadinessStore(
  config: BootSplashConfig = BOOT_SPLASH_DEFAULTS,
): BootReadinessStore {
  const resolvedConfig = Object.freeze({ ...config })
  const serverSnapshot = buildSnapshot(INITIAL_STATE, "visible", false)
  let state = INITIAL_STATE
  let visibility: BootOverlayVisibility = "visible"
  let showSkipAction = false
  let cachedSnapshot = serverSnapshot
  const listeners = new Set<() => void>()

  const notify = () => {
    cachedSnapshot = buildSnapshot(state, visibility, showSkipAction)
    for (const listener of [...listeners]) {
      listener()
    }
  }

  const updateState = (updater: (prev: BootReadinessState) => BootReadinessState) => {
    const nextState = updater(state)
    if (nextState === state) return
    state = nextState
    notify()
  }

  return {
    config: resolvedConfig,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => cachedSnapshot,
    getServerSnapshot: () => serverSnapshot,
    markHydrated: () => updateState(markHydrated),
    reportSettingsSettled: (options) =>
      updateState((prev) => applySettingsSettled(prev, options)),
    reportWallpaperSettled: () => updateState(markWallpaperSettled),
    reportPluginThemeSettled: () => updateState(markPluginThemeSettled),
    markMediaTimedOut: () => updateState(markMediaTimedOut),
    markHardTimedOut: () => updateState(markHardTimedOut),
    markSkippedByUser: () => updateState(markSkippedByUser),
    setShowSkipAction: (visible) => {
      if (showSkipAction === visible) return
      showSkipAction = visible
      notify()
    },
    setVisibility: (next) => {
      if (visibility === next) return
      visibility = next
      notify()
    },
  }
}
