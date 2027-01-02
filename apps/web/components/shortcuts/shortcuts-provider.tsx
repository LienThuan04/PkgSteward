"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { usePathname, useRouter } from "next/navigation"
import { useTheme } from "next-themes"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { useAppBootStoreOptional } from "@/components/layout/app-boot-provider"
import { IS_DEV_ENVIRONMENT } from "@/components/layout/nav-items"
import {
  useSettingsActions,
  useSettingsBehavior,
  useSettingsLayout,
  useSettingsModal,
  useSettingsShortcuts,
} from "@/components/settings/settings-provider"
import { ShortcutsHelpDialog } from "@/components/shortcuts/shortcuts-help-dialog"
import { localeLabels } from "@/i18n/config"
import { isSidebarNavigationLayout } from "@/lib/settings/appearance/appearance-prefs"
import { isEditableEventTarget } from "@/lib/shortcuts/shortcut-keys"
import {
  matchShortcutEvent,
  type ShortcutId,
} from "@/lib/shortcuts/shortcut-registry"

export interface PageShortcutHandlers {
  onFocusSearch?: () => void
  onRefresh?: () => void
}

export interface ShortcutsContextValue {
  helpOpen: boolean
  setHelpOpen: (open: boolean) => void
  openHelp: () => void
  closeHelp: () => void
  isRecording: boolean
  acquireRecordingLock: () => () => void
  registerPageHandlers: (handlers: PageShortcutHandlers | null) => () => void
}

const ShortcutsContext = createContext<ShortcutsContextValue | null>(null)

const NAV_ROUTES: Partial<Record<ShortcutId, string>> = {
  "nav.projects": "/",
  "nav.diskUsage": "/disk-usage",
  "nav.cleanup": "/cleanup",
  "nav.globalPackages": "/global-packages",
  "nav.nodeRuntime": "/node-runtime",
  "nav.designSystem": "/design-system",
}

function findVisibleSearchInput(rootSelector: string): HTMLInputElement | null {
  if (typeof document === "undefined") return null
  const candidates = document.querySelectorAll<HTMLInputElement>(
    `${rootSelector} input[data-shortcut-search="true"]:not([disabled]), ${rootSelector} input[type="search"]:not([disabled])`
  )
  for (const el of candidates) {
    if (!el.isConnected) continue
    if (el.getClientRects().length === 0) continue
    return el
  }
  return null
}

export function ShortcutsProvider({ children }: { children: React.ReactNode }) {
  const t = useTranslations("shortcuts")
  const tTheme = useTranslations("theme")
  const router = useRouter()
  const pathname = usePathname()
  const { resolvedTheme, setTheme } = useTheme()

  const shortcuts = useSettingsShortcuts()
  const behavior = useSettingsBehavior()
  const layout = useSettingsLayout()
  const bootStore = useAppBootStoreOptional()
  const { updatePreferences, refreshSettings } = useSettingsActions()
  const { settingsOpen, setSettingsOpen, openSettings, closeSettings, isModalDismissBlocked } =
    useSettingsModal()

  const [helpOpen, setHelpOpen] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const recordingCountRef = useRef(0)
  const pageHandlersRef = useRef<PageShortcutHandlers | null>(null)
  const focusTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current)
        focusTimerRef.current = null
      }
    }
  }, [])

  const latestRef = useRef({
    shortcuts,
    behavior,
    layout,
    bootStore,
    settingsOpen,
    helpOpen,
    pathname,
    resolvedTheme,
    setTheme,
    updatePreferences,
    refreshSettings,
    setSettingsOpen,
    openSettings,
    closeSettings,
    isModalDismissBlocked,
    router,
    t,
    tTheme,
  })

  useEffect(() => {
    latestRef.current = {
      shortcuts,
      behavior,
      layout,
      bootStore,
      settingsOpen,
      helpOpen,
      pathname,
      resolvedTheme,
      setTheme,
      updatePreferences,
      refreshSettings,
      setSettingsOpen,
      openSettings,
      closeSettings,
      isModalDismissBlocked,
      router,
      t,
      tTheme,
    }
  })

  const openHelp = useCallback(() => {
    setHelpOpen(true)
  }, [])

  const closeHelp = useCallback(() => {
    setHelpOpen(false)
  }, [])

  const acquireRecordingLock = useCallback(() => {
    recordingCountRef.current += 1
    setIsRecording(true)
    let released = false
    return () => {
      if (released) return
      released = true
      recordingCountRef.current = Math.max(0, recordingCountRef.current - 1)
      if (recordingCountRef.current === 0) {
        setIsRecording(false)
      }
    }
  }, [])

  const registerPageHandlers = useCallback((handlers: PageShortcutHandlers | null) => {
    pageHandlersRef.current = handlers
    return () => {
      if (pageHandlersRef.current === handlers) {
        pageHandlersRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return

      const snap = latestRef.current
      if (snap.bootStore?.getSnapshot().visibility === "visible") return
      const hasOpenAlertDialog =
        typeof document !== "undefined" &&
        Boolean(document.querySelector('[data-slot="alert-dialog-content"]'))

      const matchedId = matchShortcutEvent({
        shortcuts: snap.shortcuts,
        event: {
          key: event.key,
          code: event.code,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
        },
        repeat: event.repeat,
        isComposing: event.isComposing,
        keyCode: event.keyCode,
        isRecording: recordingCountRef.current > 0,
        hasOpenAlertDialog,
        isModalBusy: snap.isModalDismissBlocked(),
        isEditableTarget: isEditableEventTarget(event.target),
        pathname: snap.pathname,
        includeDevOnly: IS_DEV_ENVIRONMENT && snap.behavior.showDesignSystemInNav,
      })

      if (!matchedId) return

      event.preventDefault()

      if (matchedId in NAV_ROUTES) {
        const targetHref = NAV_ROUTES[matchedId]
        if (!targetHref) return
        setHelpOpen(false)
        if (snap.settingsOpen) {
          snap.closeSettings()
        }
        if (snap.pathname !== targetHref) {
          snap.router.push(targetHref)
        }
        return
      }

      switch (matchedId) {
        case "app.openSettings": {
          setHelpOpen(false)
          if (snap.settingsOpen) {
            snap.closeSettings()
          } else {
            snap.openSettings()
          }
          break
        }
        case "app.openShortcutsSettings": {
          setHelpOpen(false)
          snap.openSettings({ tab: "shortcuts" })
          break
        }
        case "app.showShortcutsHelp": {
          setHelpOpen((prev) => !prev)
          break
        }
        case "view.toggleSidebar": {
          if (isSidebarNavigationLayout(snap.layout.navigationLayout)) {
            const nextCollapsed = !snap.layout.sidebarCollapsed
            void snap.updatePreferences({
              appearance: { sidebarCollapsed: nextCollapsed },
            })
          } else {
            void snap.updatePreferences({
              appearance: { navigationLayout: "sidebar", sidebarCollapsed: false },
            })
            toast.message(snap.t("feedback.sidebarEnabled"))
          }
          break
        }
        case "view.toggleTheme": {
          const nextMode = snap.resolvedTheme === "dark" ? "light" : "dark"
          snap.setTheme(nextMode)
          void snap.updatePreferences({ appearance: { themeMode: nextMode } })
          toast.message(snap.t("feedback.themeSwitched", { mode: snap.tTheme(nextMode) }))
          break
        }
        case "view.toggleLocale": {
          const nextLocale = snap.behavior.locale === "vi" ? "en" : "vi"
          void snap.updatePreferences({ behavior: { locale: nextLocale } })
          toast.message(snap.t("feedback.localeSwitched", { locale: localeLabels[nextLocale] }))
          break
        }
        case "page.focusSearch": {
          const focusSearchTarget = () => {
            const current = latestRef.current
            if (current.settingsOpen) {
              const modalInput = findVisibleSearchInput('[data-slot="dialog-content"]')
              if (modalInput) {
                modalInput.focus()
                modalInput.select()
              } else {
                toast.message(current.t("feedback.noSearchOnPage"))
              }
              return
            }
            if (pageHandlersRef.current?.onFocusSearch) {
              pageHandlersRef.current.onFocusSearch()
              return
            }
            const pageInput = findVisibleSearchInput("main")
            if (pageInput) {
              pageInput.focus()
              pageInput.select()
            } else {
              toast.message(current.t("feedback.noSearchOnPage"))
            }
          }

          if (snap.helpOpen) {
            setHelpOpen(false)
            if (focusTimerRef.current !== null) {
              window.clearTimeout(focusTimerRef.current)
            }
            focusTimerRef.current = window.setTimeout(() => {
              focusTimerRef.current = null
              focusSearchTarget()
            }, 60)
          } else {
            focusSearchTarget()
          }
          break
        }
        case "page.refresh": {
          if (snap.helpOpen) break
          if (snap.settingsOpen || snap.pathname === "/settings") {
            void snap.refreshSettings()
            break
          }
          if (pageHandlersRef.current?.onRefresh) {
            pageHandlersRef.current.onRefresh()
          } else {
            snap.router.refresh()
          }
          break
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])

  const contextValue = useMemo<ShortcutsContextValue>(
    () => ({
      helpOpen,
      setHelpOpen,
      openHelp,
      closeHelp,
      isRecording,
      acquireRecordingLock,
      registerPageHandlers,
    }),
    [acquireRecordingLock, closeHelp, helpOpen, isRecording, openHelp, registerPageHandlers]
  )

  return (
    <ShortcutsContext.Provider value={contextValue}>
      {children}
      <ShortcutsHelpDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </ShortcutsContext.Provider>
  )
}

export function useShortcutsOptional(): ShortcutsContextValue | null {
  return useContext(ShortcutsContext)
}

export function useShortcuts(): ShortcutsContextValue {
  const ctx = useContext(ShortcutsContext)
  if (!ctx) throw new Error("useShortcuts must be used inside ShortcutsProvider")
  return ctx
}

/**
 * Registers page-scoped `Ctrl+K` focus-search and `Alt+R` refresh callbacks
 * while keeping callback updates lock-free via a ref.
 */
export function useRegisterPageShortcuts(handlers: PageShortcutHandlers): void {
  const ctx = useShortcutsOptional()
  const handlersRef = useRef<PageShortcutHandlers>(handlers)

  useEffect(() => {
    handlersRef.current = handlers
  })

  const hasFocusSearch = Boolean(handlers.onFocusSearch)
  const hasRefresh = Boolean(handlers.onRefresh)

  useEffect(() => {
    if (!ctx || (!hasFocusSearch && !hasRefresh)) return
    return ctx.registerPageHandlers({
      ...(hasFocusSearch ? { onFocusSearch: () => handlersRef.current.onFocusSearch?.() } : {}),
      ...(hasRefresh ? { onRefresh: () => handlersRef.current.onRefresh?.() } : {}),
    })
  }, [ctx, hasFocusSearch, hasRefresh])
}
