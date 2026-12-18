"use client"

import {
  ArchiveRestoreIcon,
  GlobeIcon,
  HardDriveIcon,
  KeyboardIcon,
  PaletteIcon,
  PuzzleIcon,
  Redo2Icon,
  RefreshCwIcon,
  ServerIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  Undo2Icon,
  WrenchIcon,
  XIcon,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import { AppearanceTab } from "@/components/features/settings/appearance-tab"
import { BackupTab } from "@/components/features/settings/backup-tab"
import { BehaviorTab } from "@/components/features/settings/behavior-tab"
import { EndpointsTab } from "@/components/features/settings/endpoints-tab"
import {
  PluginConfirmDialog,
  type PendingPluginAction,
} from "@/components/features/settings/plugin-confirm-dialog"
import { PluginsTab } from "@/components/features/settings/plugins-tab"
import { RuntimeTab } from "@/components/features/settings/runtime-tab"
import { ServerTab } from "@/components/features/settings/server-tab"
import { SettingsConfirmDialog } from "@/components/features/settings/settings-confirm-dialog"
import { ShortcutsTab } from "@/components/features/settings/shortcuts-tab"
import { Container } from "@/components/layout/container"
import { useSettings } from "@/components/settings/settings-provider"
import { Button } from "@/components/ui/button"
import { ShortcutKeycaps } from "@/components/ui/kbd"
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
import { resolveSettingsErrorKey } from "@/lib/settings/settings-error"
import {
  SETTINGS_CATEGORIES,
  resolveSettingsCategory,
  type SettingsCategoryDefinition,
  type SettingsCategoryId,
} from "@/lib/settings/settings-registry"
import { resolveShortcuts } from "@/lib/shortcuts/shortcut-registry"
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
  appearance: PaletteIcon,
  behavior: SlidersHorizontalIcon,
  shortcuts: KeyboardIcon,
  runtime: HardDriveIcon,
  plugins: PuzzleIcon,
  server: ServerIcon,
  endpoints: GlobeIcon,
  backup: ArchiveRestoreIcon,
}

export function SettingsWorkspace({
  initialSnapshot,
  initialTab = "appearance",
  variant = "page",
  onClose,
}: {
  initialSnapshot: SettingsSnapshot | null
  initialTab?: SettingsCategoryId
  variant?: "modal" | "page"
  onClose?: () => void
}) {
  const t = useTranslations("settings")
  const tCommon = useTranslations("common")
  const {
    snapshot: ctxSnapshot,
    behavior,
    shortcuts,
    restartRequiredFields,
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

  const openSettingsCombo = shortcuts.enabled
    ? resolveShortcuts(shortcuts).find((item) => item.id === "app.openSettings")?.combo ?? null
    : null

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
    }
  }, [])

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
    const selected = resolvedTab === cat.id
    return (
      <button
        key={cat.id}
        type="button"
        role="tab"
        id={`settings-tab-${cat.id}`}
        aria-selected={selected}
        aria-controls={`settings-panel-${cat.id}`}
        onClick={() => {
          clearRequestedTab()
          setManualTab(cat.id)
        }}
        className={cn(
          "relative flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-left text-body-sm transition-colors focus-ring md:w-full",
          selected
            ? "bg-primary/15 font-semibold text-foreground"
            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        )}
      >
        {selected && (
          <span
            className="hidden h-4 w-0.5 rounded-full bg-primary md:block"
            aria-hidden
          />
        )}
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{t(`tabs.${cat.id}`)}</span>
      </button>
    )
  }

  const renderPanelContent = () => {
    switch (resolvedTab) {
      case "appearance":
        return <AppearanceTab />
      case "behavior":
        return <BehaviorTab />
      case "shortcuts":
        return <ShortcutsTab />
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
          <ServerTab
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
            busy={busy}
            onPreviewImport={(doc) => runPreview(() => previewBrowserSettingsImport(doc))}
            onPreviewReset={(scope: SettingsResetScope) =>
              runPreview(() => previewBrowserSettingsReset(scope))
            }
          />
        )
    }
  }

  const headerBar =
    variant === "modal" ? (
      <div className="flex shrink-0 flex-col border-b border-border bg-card/60">
        <div className="flex items-center justify-between gap-3 border-b border-border/70 bg-muted/35 px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Settings2Icon className="size-4 shrink-0 text-primary" aria-hidden />
            <h2 className="truncate text-body-md font-semibold text-foreground">{t("title")}</h2>
          </div>
          {onClose && (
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
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <p className="min-w-0 flex-1 text-caption text-muted-foreground">{t("description")}</p>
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

            <Button
              type="button"
              size="icon-sm"
              variant="secondary"
              disabled={busy || !canUndo}
              aria-label={t("undoCta")}
              title={t("undoTooltip")}
              onClick={() => void runHistoryStep("undo")}
            >
              <Undo2Icon className="size-4" aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="secondary"
              disabled={busy || !canRedo}
              aria-label={t("redoCta")}
              title={t("redoTooltip")}
              onClick={() => void runHistoryStep("redo")}
            >
              <Redo2Icon className="size-4" aria-hidden />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void refreshSettings()}
            >
              <RefreshCwIcon className="size-4" aria-hidden />
              {t("refreshCta")}
            </Button>
          </div>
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

        <div className="flex flex-wrap items-center gap-2">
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

          <Button
            type="button"
            size="icon-sm"
            variant="secondary"
            disabled={busy || !canUndo}
            aria-label={t("undoCta")}
            title={t("undoTooltip")}
            onClick={() => void runHistoryStep("undo")}
          >
            <Undo2Icon className="size-4" aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="secondary"
            disabled={busy || !canRedo}
            aria-label={t("redoCta")}
            title={t("redoTooltip")}
            onClick={() => void runHistoryStep("redo")}
          >
            <Redo2Icon className="size-4" aria-hidden />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void refreshSettings()}
          >
            <RefreshCwIcon className="size-4" aria-hidden />
            {t("refreshCta")}
          </Button>
        </div>
      </div>
    )

  const splitWorkspace = (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row",
        variant === "page" && "rounded-b-xl border-x border-b border-border bg-background"
      )}
    >
      <aside className="flex min-w-0 shrink-0 flex-col border-b border-border bg-muted/20 md:w-60 md:border-r md:border-b-0">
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
        role="tabpanel"
        id={`settings-panel-${resolvedTab}`}
        aria-labelledby={`settings-tab-${resolvedTab}`}
        className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto p-4 sm:p-6"
      >
        {restartRequiredFields.length > 0 && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-md border border-warning/40 bg-warning-soft p-3.5 text-body-sm text-warning"
          >
            <RefreshCwIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {t("restartRequiredGlobalBanner", {
                fields: restartRequiredFields.join(", "),
              })}
            </span>
          </div>
        )}
        {renderPanelContent()}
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
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">
        {headerBar}
        {splitWorkspace}
        {dialogs}
      </div>
    )
  }

  return (
    <Container className="flex flex-1 flex-col py-6 sm:py-8">
      {headerBar}
      {splitWorkspace}
      {dialogs}
    </Container>
  )
}
