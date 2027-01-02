"use client"

import {
  AccessibilityIcon,
  ArchiveRestoreIcon,
  FolderSearchIcon,
  GlobeIcon,
  InfoIcon,
  KeyboardIcon,
  PaletteIcon,
  PuzzleIcon,
  Redo2Icon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  Undo2Icon,
  WrenchIcon,
  XIcon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import { AccessibilityTab } from "@/components/features/settings/tabs/accessibility-tab"
import { AppearanceTab } from "@/components/features/settings/tabs/appearance-tab"
import { BackupTab } from "@/components/features/settings/tabs/backup-tab"
import { BehaviorTab } from "@/components/features/settings/tabs/behavior-tab"
import { EndpointsTab } from "@/components/features/settings/tabs/endpoints-tab"
import {
  PluginConfirmDialog,
  type PendingPluginAction,
} from "@/components/features/settings/dialogs/plugin-confirm-dialog"
import { PluginsTab } from "@/components/features/settings/tabs/plugins-tab"
import { RuntimeTab } from "@/components/features/settings/tabs/runtime-tab"
import { ServerTab } from "@/components/features/settings/tabs/server-tab"
import { SettingsConfirmDialog } from "@/components/features/settings/dialogs/settings-confirm-dialog"
import {
  SettingsSearchResults,
  useSettingsSearchSections,
} from "@/components/features/settings/settings-search-results"
import { ShortcutsTab } from "@/components/features/settings/tabs/shortcuts-tab"
import { IS_DEV_ENVIRONMENT } from "@/components/layout/nav-items"
import { Container } from "@/components/layout/container"
import {
  usePlatformCapabilities,
  useSettings,
} from "@/components/settings/settings-provider"
import { SHORTCUT_COMMAND_MESSAGE_KEYS } from "@/components/shortcuts/shortcut-i18n"
import {
  ShortcutTooltip,
  useResolvedShortcutCombo,
} from "@/components/shortcuts/shortcut-tooltip"
import { useShortcutsOptional } from "@/components/shortcuts/shortcuts-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ShortcutKeycaps } from "@/components/ui/kbd"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useNavigationLeaveGuard } from "@/hooks/use-navigation-leave-guard"
import { useSettingsUndoRedo } from "@/hooks/use-settings-undo-redo"
import { extractApiReason } from "@/lib/api/error-reason"
import {
  executeBrowserPluginInstall,
  executeBrowserPluginRollback,
  executeBrowserPluginUninstall,
  executeBrowserSettingsImport,
  executeBrowserSettingsReset,
  executeBrowserSettingsUpdate,
  listBrowserPluginTrash,
  previewBrowserPluginInstallCatalog,
  previewBrowserPluginInstallFile,
  previewBrowserPluginInstallLocalDir,
  previewBrowserPluginInstallUrl,
  previewBrowserPluginRollback,
  previewBrowserPluginUninstall,
  previewBrowserSettingsImport,
  previewBrowserSettingsReset,
  previewBrowserSettingsUpdate,
  redoBrowserSettings,
  restoreBrowserDefaultPlugins,
  undoBrowserSettings,
} from "@/lib/api/settings/settings-browser"
import { resolveSettingsErrorKey } from "@/lib/settings/validation/settings-error"
import {
  DEFAULT_SETTINGS_CATEGORY,
  SETTINGS_CATEGORIES,
  resolveSettingsCategory,
  type SettingsCategoryDefinition,
  type SettingsCategoryId,
} from "@/lib/settings/search/settings-registry"
import {
  searchSettings,
  type SettingsSearchResult,
  type SettingsSearchSectionId,
} from "@/lib/settings/search/settings-search"
import { resolveShortcuts } from "@/lib/shortcuts/shortcut-registry"
import { revealRegion } from "@/lib/ui/navigation/reveal-region"
import type {
  PluginTrashItem,
  PrivilegedSettingsPatch,
  SettingsPreviewResponse,
  SettingsResetScope,
  SettingsSnapshot,
} from "@/lib/settings/types"
import { cn } from "@/lib/utils"

const CATEGORY_ICONS: Readonly<
  Record<
    SettingsCategoryId,
    React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>
  >
> = {
  behavior: SlidersHorizontalIcon,
  appearance: PaletteIcon,
  accessibility: AccessibilityIcon,
  shortcuts: KeyboardIcon,
  runtime: FolderSearchIcon,
  plugins: PuzzleIcon,
  backup: ArchiveRestoreIcon,
  server: InfoIcon,
  endpoints: GlobeIcon,
}

export function SettingsWorkspace({
  initialSnapshot,
  initialTab = DEFAULT_SETTINGS_CATEGORY,
  variant = "page",
  workspaceHost = null,
  onClose,
}: {
  initialSnapshot: SettingsSnapshot | null
  initialTab?: SettingsCategoryId
  variant?: "modal" | "page"
  workspaceHost?: string | null
  onClose?: () => void
}) {
  const t = useTranslations("settings")
  const tCommon = useTranslations("common")
  const tShortcuts = useTranslations("shortcuts")
  const shortcutsCtx = useShortcutsOptional()
  const {
    snapshot: ctxSnapshot,
    behavior,
    shortcuts,
    loading,
    requestedTab,
    clearRequestedTab,
    updatePreferences,
    flushPreferences,
    applySnapshot,
    refreshSettings,
    acquireModalBusy,
  } = useSettings()

  const activeSnapshot = ctxSnapshot ?? initialSnapshot
  const advancedMode = activeSnapshot?.document.behavior.advancedMode ?? behavior.advancedMode
  const [manualTab, setManualTab] = useState<SettingsCategoryId>(initialTab)
  const resolvedTab = resolveSettingsCategory(requestedTab ?? manualTab, advancedMode)

  const openSettingsCombo = useResolvedShortcutCombo("app.openSettings")
  const focusSearchCombo = useResolvedShortcutCombo("page.focusSearch")

  const [searchQuery, setSearchQuery] = useState("")
  const [searchCategoryFilter, setSearchCategoryFilter] = useState<SettingsCategoryId | "all">("all")
  const [activeResultIndex, setActiveResultIndex] = useState(0)
  const [shortcutSearchJump, setShortcutSearchJump] = useState<{
    query: string
    token: number
  } | null>(null)
  const [pendingJump, setPendingJump] = useState<{
    categoryId: SettingsCategoryId
    sectionId: SettingsSearchSectionId
    token: number
  } | null>(null)

  const workspaceRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const highlightedElRef = useRef<HTMLElement | null>(null)
  const highlightTimerRef = useRef<number | null>(null)
  const jumpTokenRef = useRef(0)

  const capabilities = usePlatformCapabilities()
  const searchSections = useSettingsSearchSections()
  const visibleSearchSections = useMemo(
    () =>
      capabilities.nativeConsole.supported
        ? searchSections
        : searchSections.filter((section) => section.id !== "runtime.shell"),
    [capabilities.nativeConsole.supported, searchSections]
  )
  const includeDevOnly = IS_DEV_ENVIRONMENT && behavior.showDesignSystemInNav
  const shortcutSearchEntries = useMemo(() => {
    const resolved = resolveShortcuts(shortcuts, { includeDevOnly })
    return resolved.map((shortcut) => {
      const cmdKey = SHORTCUT_COMMAND_MESSAGE_KEYS[shortcut.id]
      return {
        shortcut,
        title: tShortcuts(`commands.${cmdKey}.title`),
        description: tShortcuts(`commands.${cmdKey}.description`),
        categoryLabel: t("tabs.shortcuts"),
      }
    })
  }, [includeDevOnly, shortcuts, t, tShortcuts])

  const searchOutput = useMemo(
    () =>
      searchSettings({
        query: searchQuery,
        sections: visibleSearchSections,
        shortcuts: shortcutSearchEntries,
        categoryFilter: searchCategoryFilter,
        isMac: capabilities.isMacOs,
      }),
    [capabilities.isMacOs, searchCategoryFilter, searchQuery, shortcutSearchEntries, visibleSearchSections]
  )
  const hasSearchQuery = searchQuery.trim().length > 0
  const clampedActiveIndex =
    searchOutput.items.length > 0
      ? Math.min(activeResultIndex, searchOutput.items.length - 1)
      : 0

  const clearSearch = useCallback(() => {
    setSearchQuery("")
    setSearchCategoryFilter("all")
    setActiveResultIndex(0)
  }, [])

  const [preview, setPreview] = useState<SettingsPreviewResponse | null>(null)
  const [pendingPlugin, setPendingPlugin] = useState<PendingPluginAction | null>(null)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [commitGeneration, setCommitGeneration] = useState(0)
  const [busy, setBusy] = useState(false)
  const [trashItems, setTrashItems] = useState<PluginTrashItem[]>([])
  const [trashLoading, setTrashLoading] = useState(false)
  const trashReqIdRef = useRef(0)
  const trashAbortRef = useRef<AbortController | null>(null)
  const hasSnapshot = activeSnapshot !== null

  const refreshTrash = useCallback(async () => {
    trashAbortRef.current?.abort()
    const controller = new AbortController()
    trashAbortRef.current = controller
    const reqId = ++trashReqIdRef.current
    setTrashLoading(true)
    try {
      const items = await listBrowserPluginTrash(controller.signal)
      if (!controller.signal.aborted && reqId === trashReqIdRef.current) {
        setTrashItems(items)
      }
    } catch {
      if (!controller.signal.aborted && reqId === trashReqIdRef.current) {
        setTrashItems([])
      }
    } finally {
      if (!controller.signal.aborted && reqId === trashReqIdRef.current) {
        setTrashLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    return () => {
      trashAbortRef.current?.abort()
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
        highlightTimerRef.current = null
      }
      if (highlightedElRef.current) {
        highlightedElRef.current.removeAttribute("data-search-highlight")
        highlightedElRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (!pendingJump || resolvedTab !== pendingJump.categoryId) return

    let cancelled = false
    let rafId: number | null = null
    let attempts = 0
    const maxAttempts = 18

    const cleanupHighlight = (el: HTMLElement) => {
      if (highlightedElRef.current && highlightedElRef.current !== el) {
        highlightedElRef.current.removeAttribute("data-search-highlight")
      }
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
      }
      highlightedElRef.current = el
      el.removeAttribute("data-search-highlight")
      void el.offsetWidth
      el.setAttribute("data-search-highlight", "true")
      highlightTimerRef.current = window.setTimeout(() => {
        highlightTimerRef.current = null
        if (highlightedElRef.current === el) {
          el.removeAttribute("data-search-highlight")
          highlightedElRef.current = null
        }
      }, 1850)
    }

    const tryFocusTarget = () => {
      if (cancelled) return
      const target = panelRef.current?.querySelector<HTMLElement>(
        `[data-settings-section="${pendingJump.sectionId}"]`
      )
      if (target) {
        const reducedMotion =
          window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
          document.documentElement.getAttribute("data-motion") === "reduce"
        if (!target.hasAttribute("tabindex")) {
          target.setAttribute("tabindex", "-1")
          target.addEventListener(
            "blur",
            () => {
              target.removeAttribute("tabindex")
            },
            { once: true }
          )
        }
        revealRegion(target, { reducedMotion })
        cleanupHighlight(target)
        setPendingJump(null)
        return
      }
      attempts += 1
      if (attempts < maxAttempts) {
        rafId = window.requestAnimationFrame(tryFocusTarget)
      }
    }

    rafId = window.requestAnimationFrame(tryFocusTarget)
    const timeoutId = window.setTimeout(() => {
      if (!cancelled) {
        setPendingJump(null)
      }
    }, 3000)

    return () => {
      cancelled = true
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      window.clearTimeout(timeoutId)
    }
  }, [advancedMode, hasSnapshot, pendingJump, resolvedTab])

  const handleSelectSearchResult = useCallback(
    (result: SettingsSearchResult) => {
      const token = ++jumpTokenRef.current
      clearSearch()
      clearRequestedTab()
      if (result.advancedOnly && !advancedMode) {
        void updatePreferences({ behavior: { advancedMode: true } }).then((res) => {
          if (!res) {
            setPendingJump((current) => (current?.token === token ? null : current))
          }
        })
        toast.message(t("search.advancedEnabledToast"))
      }
      setManualTab(result.categoryId)
      if (result.kind === "shortcut") {
        setShortcutSearchJump({ query: result.title, token })
      } else {
        setShortcutSearchJump(null)
      }
      setPendingJump({
        categoryId: result.categoryId,
        sectionId: result.sectionId,
        token,
      })
    },
    [advancedMode, clearRequestedTab, clearSearch, t, updatePreferences]
  )

  useEffect(() => {
    if (resolvedTab !== "plugins" || !hasSnapshot) return
    trashAbortRef.current?.abort()
    const controller = new AbortController()
    trashAbortRef.current = controller
    const reqId = ++trashReqIdRef.current
    void listBrowserPluginTrash(controller.signal)
      .then((items) => {
        if (!controller.signal.aborted && reqId === trashReqIdRef.current) {
          setTrashItems(items)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted && reqId === trashReqIdRef.current) {
          setTrashItems([])
        }
      })
    return () => controller.abort()
  }, [resolvedTab, hasSnapshot])

  const historySummary = activeSnapshot?.history
  const canUndo = Boolean(historySummary?.canUndo)
  const canRedo = Boolean(historySummary?.canRedo)

  const runHistoryStep = useCallback(
    async (direction: "undo" | "redo") => {
      if (busy) return
      setBusy(true)
      try {
        const hadCtx = ctxSnapshot !== null
        const flushed = await flushPreferences()
        if (hadCtx && !flushed) return
        const latest = flushed ?? initialSnapshot
        const currentHash = latest?.history?.currentHash
        if (!currentHash) {
          toast.error(t(direction === "undo" ? "errorCodes.NOTHING_TO_UNDO" : "errorCodes.NOTHING_TO_REDO"))
          return
        }
        const nextSnapshot =
          direction === "undo"
            ? await undoBrowserSettings(currentHash)
            : await redoBrowserSettings(currentHash)
        applySnapshot(nextSnapshot)
        setCommitGeneration((gen) => gen + 1)
        if (resolvedTab === "plugins") {
          void refreshTrash()
        }
        toast.success(t(direction === "undo" ? "messages.undoSuccess" : "messages.redoSuccess"))
      } catch (error) {
        const extracted = extractApiReason(error)
        if (extracted.code === "INPUT_CHANGED") {
          void refreshSettings({ silent: true })
        }
        toast.error(t(resolveSettingsErrorKey(error, "applyFailed")))
      } finally {
        setBusy(false)
      }
    },
    [
      applySnapshot,
      busy,
      ctxSnapshot,
      flushPreferences,
      initialSnapshot,
      refreshSettings,
      refreshTrash,
      resolvedTab,
      t,
    ]
  )

  useSettingsUndoRedo({
    enabled: true,
    canUndo,
    canRedo,
    busy: busy || preview !== null || pendingPlugin !== null,
    onUndo: () => void runHistoryStep("undo"),
    onRedo: () => void runHistoryStep("redo"),
  })

  useEffect(() => {
    if (!busy) return
    return acquireModalBusy()
  }, [acquireModalBusy, busy])

  useNavigationLeaveGuard(busy)

  const runPreview = async (factory: () => Promise<SettingsPreviewResponse>) => {
    setBusy(true)
    setDialogError(null)
    try {
      const next = await factory()
      setPreview(next)
    } catch (error) {
      toast.error(t(resolveSettingsErrorKey(error, "previewFailed")))
    } finally {
      setBusy(false)
    }
  }

  const runPluginPreview = async (factory: () => Promise<PendingPluginAction>) => {
    setBusy(true)
    setDialogError(null)
    try {
      const next = await factory()
      setPendingPlugin(next)
    } catch (error) {
      toast.error(t(resolveSettingsErrorKey(error, "previewFailed")))
    } finally {
      setBusy(false)
    }
  }

  const handleConfirm = async (acknowledgedRisks: string[]): Promise<boolean> => {
    if (!preview) return false
    setBusy(true)
    setDialogError(null)
    try {
      const body = {
        previewId: preview.previewId,
        confirm: true,
        acknowledgedRisks,
      }
      const nextSnapshot =
        preview.action === "import"
          ? await executeBrowserSettingsImport(body)
          : preview.action === "reset"
            ? await executeBrowserSettingsReset(body)
            : await executeBrowserSettingsUpdate(body)
      applySnapshot(nextSnapshot)
      setPreview(null)
      setCommitGeneration((gen) => gen + 1)
      toast.success(t("messages.appliedSuccess"))
      return true
    } catch (error) {
      const message = t(resolveSettingsErrorKey(error, "applyFailed"))
      setDialogError(message)
      toast.error(message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmPlugin = async (acknowledgedRisks: string[]): Promise<boolean> => {
    if (!pendingPlugin) return false
    setBusy(true)
    setDialogError(null)
    try {
      const nextSnapshot =
        pendingPlugin.kind === "install"
          ? await executeBrowserPluginInstall({
              previewId: pendingPlugin.data.previewId,
              confirm: true,
              acknowledgedRisks,
            })
          : pendingPlugin.kind === "rollback"
            ? await executeBrowserPluginRollback({
                previewId: pendingPlugin.data.previewId,
                confirm: true,
              })
            : await executeBrowserPluginUninstall({
                previewId: pendingPlugin.data.previewId,
                confirm: true,
              })
      applySnapshot(nextSnapshot)
      setPendingPlugin(null)
      setCommitGeneration((gen) => gen + 1)
      void refreshTrash()
      toast.success(t("messages.appliedSuccess"))
      return true
    } catch (error) {
      const message = t(resolveSettingsErrorKey(error, "applyFailed"))
      setDialogError(message)
      toast.error(message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const handleRestoreDefaults = async () => {
    setBusy(true)
    try {
      const nextSnapshot = await restoreBrowserDefaultPlugins()
      applySnapshot(nextSnapshot)
      toast.success(t("messages.appliedSuccess"))
    } catch (error) {
      toast.error(t(resolveSettingsErrorKey(error, "applyFailed")))
    } finally {
      setBusy(false)
    }
  }

  const basicCategories = SETTINGS_CATEGORIES.filter((cat) => !cat.advancedOnly)
  const advancedCategories = SETTINGS_CATEGORIES.filter((cat) => cat.advancedOnly)

  const renderCategoryButton = (cat: SettingsCategoryDefinition) => {
    const Icon = CATEGORY_ICONS[cat.id]
    const selected = !hasSearchQuery && resolvedTab === cat.id
    const matchCount = hasSearchQuery ? (searchOutput.countsByCategory[cat.id] ?? 0) : 0
    const button = (
      <button
        key={cat.id === "shortcuts" ? undefined : cat.id}
        type="button"
        role="tab"
        id={`settings-tab-${cat.id}`}
        aria-selected={selected}
        aria-controls={`settings-panel-${cat.id}`}
        onClick={() => {
          clearSearch()
          setPendingJump(null)
          setShortcutSearchJump(null)
          clearRequestedTab()
          setManualTab(cat.id)
        }}
        className={cn(
          "relative flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-left text-body-sm transition-colors duration-150 focus-ring md:w-full",
          selected
            ? "bg-primary/15 font-semibold text-foreground"
            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          hasSearchQuery && matchCount === 0 && "opacity-55"
        )}
      >
        {selected && (
          <span
            className="hidden h-4 w-0.5 rounded-full bg-primary md:block"
            aria-hidden
          />
        )}
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{t(`tabs.${cat.id}`)}</span>
        {hasSearchQuery && matchCount > 0 && (
          <Badge variant="secondary" className="shrink-0 px-1.5 text-caption">
            {matchCount}
          </Badge>
        )}
      </button>
    )

    if (cat.id === "shortcuts") {
      return (
        <ShortcutTooltip
          key={cat.id}
          label={t("tabs.shortcuts")}
          shortcutId="app.openShortcutsSettings"
          side="right"
          onlyWhenBound
          delayDuration={350}
        >
          {button}
        </ShortcutTooltip>
      )
    }

    return button
  }

  const renderPanelContent = () => {
    switch (resolvedTab) {
      case "appearance":
        return <AppearanceTab />
      case "accessibility":
        return (
          <AccessibilityTab
            onOpenShortcuts={() => {
              clearSearch()
              setPendingJump(null)
              setShortcutSearchJump(null)
              clearRequestedTab()
              setManualTab("shortcuts")
            }}
          />
        )
      case "behavior":
        return <BehaviorTab />
      case "shortcuts":
        return <ShortcutsTab searchJump={shortcutSearchJump} />
      case "runtime":
        return activeSnapshot ? (
          <RuntimeTab
            snapshot={activeSnapshot}
            commitGeneration={commitGeneration}
            busy={busy}
            onPreviewUpdate={(patch: PrivilegedSettingsPatch) =>
              runPreview(() => previewBrowserSettingsUpdate(patch))
            }
          />
        ) : loading ? (
          <Skeleton className="h-64 w-full rounded-md" />
        ) : (
          <p className="rounded-md border border-border bg-card p-6 text-body-sm text-muted-foreground">
            {t("apiUnavailableHint")}
          </p>
        )
      case "server":
        return activeSnapshot ? (
          <ServerTab snapshot={activeSnapshot} workspaceHost={workspaceHost} />
        ) : loading ? (
          <Skeleton className="h-64 w-full rounded-md" />
        ) : (
          <p className="rounded-md border border-border bg-card p-6 text-body-sm text-muted-foreground">
            {t("apiUnavailableHint")}
          </p>
        )
      case "endpoints":
        return activeSnapshot ? (
          <EndpointsTab
            snapshot={activeSnapshot}
            commitGeneration={commitGeneration}
            busy={busy}
            onPreviewUpdate={(patch: PrivilegedSettingsPatch) =>
              runPreview(() => previewBrowserSettingsUpdate(patch))
            }
            onPreviewReset={(scope: SettingsResetScope) =>
              runPreview(() => previewBrowserSettingsReset(scope))
            }
          />
        ) : loading ? (
          <Skeleton className="h-64 w-full rounded-md" />
        ) : (
          <p className="rounded-md border border-border bg-card p-6 text-body-sm text-muted-foreground">
            {t("apiUnavailableHint")}
          </p>
        )
      case "plugins":
        return activeSnapshot ? (
          <PluginsTab
            snapshot={activeSnapshot}
            busy={busy}
            trashItems={trashItems}
            trashLoading={trashLoading}
            onUpdatePreferences={updatePreferences}
            onPreviewUpdate={(patch: PrivilegedSettingsPatch) =>
              runPreview(() => previewBrowserSettingsUpdate(patch))
            }
            onPreviewInstallCatalog={(catalogId) =>
              runPluginPreview(async () => ({
                kind: "install",
                data: await previewBrowserPluginInstallCatalog(catalogId),
              }))
            }
            onPreviewInstallLocalDir={(localPath) =>
              runPluginPreview(async () => ({
                kind: "install",
                data: await previewBrowserPluginInstallLocalDir(localPath),
              }))
            }
            onPreviewInstallUrl={(url) =>
              runPluginPreview(async () => ({
                kind: "install",
                data: await previewBrowserPluginInstallUrl(url),
              }))
            }
            onPreviewInstallFile={(file) =>
              runPluginPreview(async () => ({
                kind: "install",
                data: await previewBrowserPluginInstallFile(file),
              }))
            }
            onPreviewUninstall={(pluginId) =>
              runPluginPreview(async () => ({
                kind: "uninstall",
                data: await previewBrowserPluginUninstall(pluginId),
              }))
            }
            onPreviewRollback={(opId) =>
              runPluginPreview(async () => ({
                kind: "rollback",
                data: await previewBrowserPluginRollback(opId),
              }))
            }
            onRefreshTrash={refreshTrash}
            onRestoreDefaults={handleRestoreDefaults}
            onRefresh={refreshSettings}
          />
        ) : loading ? (
          <Skeleton className="h-64 w-full rounded-md" />
        ) : (
          <p className="rounded-md border border-border bg-card p-6 text-body-sm text-muted-foreground">
            {t("apiUnavailableHint")}
          </p>
        )
      case "backup":
        return (
          <BackupTab
            snapshot={activeSnapshot}
            snapshotLoading={loading}
            commitGeneration={commitGeneration}
            busy={busy}
            onPreviewUpdate={(patch: PrivilegedSettingsPatch) =>
              runPreview(() => previewBrowserSettingsUpdate(patch))
            }
            onPreviewImport={(doc) => runPreview(() => previewBrowserSettingsImport(doc))}
            onPreviewReset={(scope: SettingsResetScope) =>
              runPreview(() => previewBrowserSettingsReset(scope))
            }
          />
        )
    }
  }

  const undoDisabled = busy || !canUndo
  const redoDisabled = busy || !canRedo

  const headerActions = (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <ToggleGroup
        type="single"
        value={advancedMode ? "advanced" : "basic"}
        onValueChange={(val) => {
          if (val === "basic" || val === "advanced") {
            void updatePreferences({ behavior: { advancedMode: val === "advanced" } })
          }
        }}
        aria-label={t("experienceLevelLabel")}
      >
        <ToggleGroupItem value="basic">
          <SlidersHorizontalIcon className="size-4" aria-hidden />
          {t("experienceBasic")}
        </ToggleGroupItem>
        <ToggleGroupItem value="advanced">
          <WrenchIcon className="size-4" aria-hidden />
          {t("experienceAdvanced")}
        </ToggleGroupItem>
      </ToggleGroup>

      <ShortcutTooltip label={t("undoTooltip")} combo="ctrl+z" side="bottom" delayDuration={250}>
        <span
          className="inline-flex rounded-md focus-ring"
          tabIndex={undoDisabled ? 0 : undefined}
        >
          <Button
            type="button"
            size="icon-sm"
            variant="secondary"
            disabled={undoDisabled}
            aria-label={t("undoCta")}
            onClick={() => void runHistoryStep("undo")}
          >
            <Undo2Icon className="size-4" aria-hidden />
          </Button>
        </span>
      </ShortcutTooltip>
      <ShortcutTooltip label={t("redoTooltip")} combo="ctrl+y" side="bottom" delayDuration={250}>
        <span
          className="inline-flex rounded-md focus-ring"
          tabIndex={redoDisabled ? 0 : undefined}
        >
          <Button
            type="button"
            size="icon-sm"
            variant="secondary"
            disabled={redoDisabled}
            aria-label={t("redoCta")}
            onClick={() => void runHistoryStep("redo")}
          >
            <Redo2Icon className="size-4" aria-hidden />
          </Button>
        </span>
      </ShortcutTooltip>
      <ShortcutTooltip
        label={t("refreshCta")}
        shortcutId="page.refresh"
        side="bottom"
        onlyWhenBound
        delayDuration={300}
      >
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => void refreshSettings()}
        >
          <RefreshCwIcon className="size-4" aria-hidden />
          {t("refreshCta")}
        </Button>
      </ShortcutTooltip>
    </div>
  )

  const headerBar =
    variant === "modal" ? (
      <div className="flex shrink-0 flex-col border-b border-border bg-card/60">
        <div className="flex items-center justify-between gap-3 border-b border-border/70 bg-muted/35 px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Settings2Icon className="size-4 shrink-0 text-primary" aria-hidden />
            <h2 className="truncate text-body-md font-semibold text-foreground">{t("title")}</h2>
          </div>
          {onClose && (
            <ShortcutTooltip
              label={tCommon("close")}
              displayTokens={["Esc"]}
              side="bottom"
              delayDuration={250}
            >
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={tCommon("close")}
                onClick={onClose}
                className="-mr-1 shrink-0"
              >
                <XIcon aria-hidden />
              </Button>
            </ShortcutTooltip>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <p className="min-w-0 flex-1 text-caption text-muted-foreground">{t("description")}</p>
          {headerActions}
        </div>
      </div>
    ) : (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-t-xl border-x border-t border-b border-border bg-card/60 p-4 sm:px-6">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-2.5">
            <Settings2Icon className="size-5 shrink-0 text-primary" aria-hidden />
            <h1 className="truncate text-heading-xl text-foreground">{t("title")}</h1>
          </div>
          <p className="text-caption text-muted-foreground">{t("description")}</p>
        </div>

        {headerActions}
      </div>
    )

  const isRecordingShortcut = Boolean(shortcutsCtx?.isRecording)

  useEffect(() => {
    if (!hasSearchQuery) return
    const handleCaptureEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (preview !== null || pendingPlugin !== null || isRecordingShortcut) return
      if (
        document.querySelector(
          '[data-slot="alert-dialog-content"], [data-slot="shortcut-recorder-dialog"], [data-slot="select-content"], [data-slot="dropdown-menu-content"]'
        )
      ) {
        return
      }
      const target = event.target
      const inWorkspace = target instanceof Node && Boolean(workspaceRef.current?.contains(target))
      const inModalShell =
        target instanceof Element && Boolean(target.closest('[data-settings-window-modal="true"]'))
      if (variant === "modal" ? !inWorkspace && !inModalShell : !inWorkspace) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      clearSearch()
      searchInputRef.current?.focus()
    }
    window.addEventListener("keydown", handleCaptureEscape, true)
    return () => window.removeEventListener("keydown", handleCaptureEscape, true)
  }, [clearSearch, hasSearchQuery, isRecordingShortcut, pendingPlugin, preview, variant])

  const splitWorkspace = (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row",
        variant === "page" && "rounded-b-xl border-x border-b border-border bg-background"
      )}
    >
      <aside className="flex min-w-0 shrink-0 flex-col border-b border-border bg-muted/20 md:w-64 md:border-r md:border-b-0">
        <div className="border-b border-border/70 p-2 md:p-3">
          <div className="relative min-w-0">
            <Label htmlFor="settings-global-search" className="sr-only">
              {t("search.label")}
            </Label>
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={searchInputRef}
              id="settings-global-search"
              data-shortcut-search="true"
              data-settings-search-active={hasSearchQuery ? "true" : undefined}
              type="search"
              role="combobox"
              aria-expanded={hasSearchQuery}
              aria-controls={hasSearchQuery ? "settings-search-listbox" : undefined}
              aria-activedescendant={
                hasSearchQuery && searchOutput.items.length > 0
                  ? `settings-search-option-${clampedActiveIndex}`
                  : undefined
              }
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value)
                setSearchCategoryFilter("all")
                setActiveResultIndex(0)
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" && hasSearchQuery && searchOutput.items.length > 0) {
                  event.preventDefault()
                  setActiveResultIndex((prev) => (prev + 1) % searchOutput.items.length)
                } else if (event.key === "ArrowUp" && hasSearchQuery && searchOutput.items.length > 0) {
                  event.preventDefault()
                  setActiveResultIndex(
                    (prev) => (prev - 1 + searchOutput.items.length) % searchOutput.items.length
                  )
                } else if (event.key === "Enter" && hasSearchQuery && searchOutput.items[clampedActiveIndex]) {
                  event.preventDefault()
                  handleSelectSearchResult(searchOutput.items[clampedActiveIndex])
                } else if (event.key === "Escape" && searchQuery.length > 0) {
                  event.preventDefault()
                  event.stopPropagation()
                  clearSearch()
                }
              }}
              placeholder={t("search.placeholder")}
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
              className={cn(
                "h-9 pl-9 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-cancel-button]:hidden",
                searchQuery ? "pr-8" : focusSearchCombo ? "pr-20" : "pr-3"
              )}
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label={t("search.clear")}
                onClick={() => {
                  clearSearch()
                  searchInputRef.current?.focus()
                }}
                className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors focus-ring hover:bg-muted hover:text-foreground"
              >
                <XIcon className="size-3.5" aria-hidden />
              </button>
            ) : focusSearchCombo ? (
              <span
                aria-hidden
                className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 sm:inline-flex"
              >
                <ShortcutKeycaps combo={focusSearchCombo} size="sm" />
              </span>
            ) : null}
          </div>
        </div>

        <div
          role="tablist"
          aria-label={t("navCategoriesLabel")}
          className="flex flex-row gap-1 overflow-x-auto p-2 md:flex-1 md:flex-col md:overflow-y-auto md:p-3"
        >
          {basicCategories.map(renderCategoryButton)}

          {advancedMode && (
            <>
              <div className="mx-2 my-1 hidden border-t border-border md:block" />
              <span className="hidden px-3 pt-1 pb-0.5 text-caption font-semibold tracking-wide text-muted-foreground uppercase md:block">
                {t("advancedSectionHeading")}
              </span>
              {advancedCategories.map(renderCategoryButton)}
            </>
          )}
        </div>

        {variant === "modal" && (
          <div className="hidden items-center justify-between gap-2 border-t border-border px-3 py-2 text-caption text-muted-foreground md:flex">
            {!shortcuts.enabled ? (
              <span>{t("shortcutDisabledHint")}</span>
            ) : openSettingsCombo ? (
              <>
                <span>{t("shortcutToggleHint")}</span>
                <ShortcutKeycaps combo={openSettingsCombo} size="sm" />
              </>
            ) : (
              <span>{t("shortcutUnboundHint")}</span>
            )}
          </div>
        )}
      </aside>

      <div
        ref={panelRef}
        role={hasSearchQuery ? "region" : "tabpanel"}
        id={hasSearchQuery ? "settings-search-results-region" : `settings-panel-${resolvedTab}`}
        aria-label={hasSearchQuery ? t("search.label") : undefined}
        aria-labelledby={hasSearchQuery ? undefined : `settings-tab-${resolvedTab}`}
        className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-6"
      >
        {hasSearchQuery ? (
          <SettingsSearchResults
            query={searchQuery}
            results={searchOutput.items}
            totalMatches={searchOutput.totalMatches}
            countsByCategory={searchOutput.countsByCategory}
            categoryFilter={searchCategoryFilter}
            advancedMode={advancedMode}
            activeIndex={clampedActiveIndex}
            onCategoryFilterChange={(next) => {
              setSearchCategoryFilter(next)
              setActiveResultIndex(0)
            }}
            onSelectResult={handleSelectSearchResult}
            onActiveIndexChange={setActiveResultIndex}
            onClearSearch={() => {
              clearSearch()
              searchInputRef.current?.focus()
            }}
            onApplySuggestion={(suggestion) => {
              setSearchQuery(suggestion)
              setSearchCategoryFilter("all")
              setActiveResultIndex(0)
              searchInputRef.current?.focus()
            }}
          />
        ) : (
          <>
            {renderPanelContent()}
          </>
        )}
      </div>
    </div>
  )

  const dialogs = (
    <>
      <SettingsConfirmDialog
        key={preview ? `settings-${preview.previewId}` : "settings-closed"}
        preview={preview}
        submitting={busy}
        errorMessage={dialogError}
        onClose={() => {
          setDialogError(null)
          setPreview(null)
        }}
        onConfirm={handleConfirm}
      />

      <PluginConfirmDialog
        key={pendingPlugin ? `plugin-${pendingPlugin.data.previewId}` : "plugin-closed"}
        pending={pendingPlugin}
        submitting={busy}
        errorMessage={dialogError}
        onClose={() => {
          setDialogError(null)
          setPendingPlugin(null)
        }}
        onConfirm={handleConfirmPlugin}
      />
    </>
  )

  if (variant === "modal") {
    return (
      <div
        ref={workspaceRef}
        className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden"
      >
        {headerBar}
        {splitWorkspace}
        {dialogs}
      </div>
    )
  }

  return (
    <Container
      ref={workspaceRef}
      className="flex flex-1 flex-col py-6 sm:py-8"
    >
      {headerBar}
      {splitWorkspace}
      {dialogs}
    </Container>
  )
}
