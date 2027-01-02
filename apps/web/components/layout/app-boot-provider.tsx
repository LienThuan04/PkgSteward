"use client"

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import {
  BOOT_SPLASH_DEFAULTS,
  computeRemainingMinVisibleMs,
  createBootReadinessStore,
  getEffectiveFadeOutMs,
  isBootReady,
  type BootReadinessSnapshot,
  type BootReadinessStore,
} from "@/lib/ui/boot/boot-readiness"

export interface AppBootActionsValue {
  reportSettingsSettled: (options: {
    hasActiveWallpaper: boolean
    hasActivePluginTheme: boolean
  }) => void
  reportWallpaperSettled: () => void
  reportPluginThemeSettled: () => void
  skipBootSplash: () => void
}

const AppBootActionsContext = createContext<AppBootActionsValue | null>(null)
const AppBootStoreContext = createContext<BootReadinessStore | null>(null)
const AppBootFocusRestoreContext = createContext<React.RefObject<boolean> | null>(null)

const FALLBACK_STORE = createBootReadinessStore(BOOT_SPLASH_DEFAULTS)

function detectDocumentReducedMotion(): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return false
  }
  const attr = document.documentElement.getAttribute("data-motion")
  if (attr === "reduce") return true
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true
  return false
}

export function AppBootProvider({ children }: { children: React.ReactNode }) {
  const [store] = useState(() => createBootReadinessStore(BOOT_SPLASH_DEFAULTS))
  const bootStartMsRef = useRef<number | null>(null)
  const shouldRestoreMainFocusRef = useRef(false)

  const actions = useMemo<AppBootActionsValue>(
    () => ({
      reportSettingsSettled: (options) => store.reportSettingsSettled(options),
      reportWallpaperSettled: () => store.reportWallpaperSettled(),
      reportPluginThemeSettled: () => store.reportPluginThemeSettled(),
      skipBootSplash: () => store.markSkippedByUser(),
    }),
    [store],
  )

  useEffect(() => {
    const config = store.config
    if (bootStartMsRef.current === null) {
      bootStartMsRef.current = performance.now()
    }
    const bootStartMs = bootStartMsRef.current
    store.markHydrated()

    let skipDelayTimer: ReturnType<typeof setTimeout> | null = null
    let mediaWaitTimer: ReturnType<typeof setTimeout> | null = null
    let hardMaxTimer: ReturnType<typeof setTimeout> | null = null
    let minVisibleTimer: ReturnType<typeof setTimeout> | null = null
    let fadeTimer: ReturnType<typeof setTimeout> | null = null
    let dismissalStarted = false
    let fadeScheduled = false
    let mediaTimerStarted = false
    let cancelled = false

    const elapsedSinceBoot = () => Math.max(0, performance.now() - bootStartMs)

    const clearPendingWaitTimers = () => {
      if (skipDelayTimer !== null) {
        clearTimeout(skipDelayTimer)
        skipDelayTimer = null
      }
      if (mediaWaitTimer !== null) {
        clearTimeout(mediaWaitTimer)
        mediaWaitTimer = null
      }
      if (hardMaxTimer !== null) {
        clearTimeout(hardMaxTimer)
        hardMaxTimer = null
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      if (store.getSnapshot().visibility === "visible") {
        store.markSkippedByUser()
      }
    }

    const captureSplashFocusIfOwned = () => {
      if (typeof document === "undefined") return
      const activeEl = document.activeElement
      if (
        activeEl instanceof HTMLElement &&
        activeEl.closest('[data-slot="app-boot-splash"]')
      ) {
        shouldRestoreMainFocusRef.current = true
      }
    }

    const scheduleFadeOut = (fadeMs: number) => {
      if (cancelled || fadeScheduled || fadeTimer !== null) return
      fadeScheduled = true
      captureSplashFocusIfOwned()
      if (fadeMs === 0) {
        store.setVisibility("dismissed")
        return
      }
      fadeTimer = setTimeout(() => {
        fadeTimer = null
        if (!cancelled) {
          store.setVisibility("dismissed")
        }
      }, fadeMs)
      store.setVisibility("fading")
    }

    const startDismissalSequence = (skippedByUser: boolean) => {
      if (cancelled || dismissalStarted) return
      dismissalStarted = true
      clearPendingWaitTimers()
      window.removeEventListener("keydown", onKeyDown)
      captureSplashFocusIfOwned()
      store.setShowSkipAction(false)

      const reducedMotion = detectDocumentReducedMotion()
      const minWaitMs = computeRemainingMinVisibleMs(
        elapsedSinceBoot(),
        config,
        reducedMotion,
        skippedByUser,
      )
      const fadeMs = getEffectiveFadeOutMs(config, reducedMotion)

      if (minWaitMs <= 0) {
        scheduleFadeOut(fadeMs)
      } else {
        minVisibleTimer = setTimeout(() => {
          minVisibleTimer = null
          if (!cancelled) {
            scheduleFadeOut(getEffectiveFadeOutMs(config, detectDocumentReducedMotion()))
          }
        }, minWaitMs)
      }
    }

    const reconcile = () => {
      if (cancelled) return
      const snap = store.getSnapshot()
      if (snap.visibility === "dismissed") {
        clearPendingWaitTimers()
        window.removeEventListener("keydown", onKeyDown)
        return
      }

      if (isBootReady(snap.state)) {
        if (snap.visibility === "visible" && !dismissalStarted) {
          startDismissalSequence(snap.state.skippedByUser)
        } else if (snap.visibility === "fading" && !fadeScheduled && fadeTimer === null) {
          dismissalStarted = true
          clearPendingWaitTimers()
          window.removeEventListener("keydown", onKeyDown)
          scheduleFadeOut(getEffectiveFadeOutMs(config, detectDocumentReducedMotion()))
        }
        return
      }

      if (snap.state.settingsSettled && !mediaTimerStarted && !snap.state.mediaTimedOut) {
        mediaTimerStarted = true
        mediaWaitTimer = setTimeout(() => {
          mediaWaitTimer = null
          store.markMediaTimedOut()
        }, config.mediaWaitMs)
      }
    }

    const unsubscribe = store.subscribe(reconcile)
    window.addEventListener("keydown", onKeyDown)

    const remainingSkipMs = Math.max(0, config.skipActionDelayMs - elapsedSinceBoot())
    const remainingHardMs = Math.max(0, config.maxWaitMs - elapsedSinceBoot())

    skipDelayTimer = setTimeout(() => {
      skipDelayTimer = null
      const current = store.getSnapshot()
      if (!cancelled && current.visibility === "visible" && !isBootReady(current.state)) {
        store.setShowSkipAction(true)
      }
    }, remainingSkipMs)

    hardMaxTimer = setTimeout(() => {
      hardMaxTimer = null
      if (!cancelled) {
        store.markHardTimedOut()
      }
    }, remainingHardMs)

    reconcile()

    return () => {
      cancelled = true
      unsubscribe()
      window.removeEventListener("keydown", onKeyDown)
      clearPendingWaitTimers()
      if (minVisibleTimer !== null) clearTimeout(minVisibleTimer)
      if (fadeTimer !== null) clearTimeout(fadeTimer)
    }
  }, [store])

  return (
    <AppBootStoreContext.Provider value={store}>
      <AppBootFocusRestoreContext.Provider value={shouldRestoreMainFocusRef}>
        <AppBootActionsContext.Provider value={actions}>
          {children}
        </AppBootActionsContext.Provider>
      </AppBootFocusRestoreContext.Provider>
    </AppBootStoreContext.Provider>
  )
}

export function useAppBootActionsOptional(): AppBootActionsValue | null {
  return useContext(AppBootActionsContext)
}

export function useAppBootStoreOptional(): BootReadinessStore | null {
  return useContext(AppBootStoreContext)
}

export function useAppBootSnapshot(): BootReadinessSnapshot {
  const store = useContext(AppBootStoreContext) ?? FALLBACK_STORE
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot)
}

export function AppBootWorkspaceGate({ children }: { children: React.ReactNode }) {
  const snapshot = useAppBootSnapshot()
  const shouldRestoreFocusRef = useContext(AppBootFocusRestoreContext)
  const lockWorkspace = snapshot.state.hydrated && snapshot.visibility === "visible"

  useEffect(() => {
    if (lockWorkspace || !shouldRestoreFocusRef?.current) return
    shouldRestoreFocusRef.current = false
    const mainEl = document.getElementById("main-content")
    if (mainEl instanceof HTMLElement) {
      mainEl.focus({ preventScroll: true })
    }
  }, [lockWorkspace, shouldRestoreFocusRef])

  return (
    <div
      className="relative z-10 flex min-h-full flex-1 flex-col"
      inert={lockWorkspace}
      aria-hidden={lockWorkspace || undefined}
    >
      {children}
    </div>
  )
}
