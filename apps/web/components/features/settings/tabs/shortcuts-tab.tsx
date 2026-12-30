"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  EraserIcon,
  KeyboardIcon,
  PencilIcon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { ShortcutRecorderDialog } from "@/components/features/settings/dialogs/shortcut-recorder-dialog"
import { IS_DEV_ENVIRONMENT } from "@/components/layout/nav-items"
import {
  usePlatformCapabilities,
  useSettingsActions,
  useSettingsBehavior,
  useSettingsModal,
  useSettingsShortcuts,
} from "@/components/settings/settings-provider"
import { SHORTCUT_COMMAND_MESSAGE_KEYS } from "@/components/shortcuts/shortcut-i18n"
import { ShortcutTooltip } from "@/components/shortcuts/shortcut-tooltip"
import { useShortcuts } from "@/components/shortcuts/shortcuts-provider"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ShortcutKeycaps } from "@/components/ui/kbd"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Toggle } from "@/components/ui/toggle"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { keyboardEventToCombo } from "@/lib/shortcuts/shortcut-keys"
import {
  buildBindingsForUpdate,
  filterShortcuts,
  resolveShortcuts,
  type ResolvedShortcut,
  type ShortcutId,
} from "@/lib/shortcuts/shortcut-registry"
import { cn } from "@/lib/utils"

const FILTER_MODES = [
  "all",
  "settingsView",
  "navigation",
  "pageActions",
  "custom",
] as const

type ShortcutsTabFilter = (typeof FILTER_MODES)[number]

export function ShortcutsTab({
  searchJump = null,
}: {
  searchJump?: { query: string; token: number } | null
} = {}) {
  const t = useTranslations("shortcuts")
  const tCommon = useTranslations("common")
  const capabilities = usePlatformCapabilities()
  const behavior = useSettingsBehavior()
  const shortcuts = useSettingsShortcuts()
  const { updatePreferences, acquireModalBusy } = useSettingsActions()
  const { setSettingsOpen } = useSettingsModal()
  const { openHelp, acquireRecordingLock } = useShortcuts()

  const [query, setQuery] = useState("")
  const [filterMode, setFilterMode] = useState<ShortcutsTabFilter>("all")
  const [keyFilterCombo, setKeyFilterCombo] = useState<string | null>(null)
  const [appliedJumpToken, setAppliedJumpToken] = useState<number | null>(null)
  const [keyFilterRecording, setKeyFilterRecording] = useState(false)
  const [editingTarget, setEditingTarget] = useState<ResolvedShortcut | null>(null)
  const [confirmResetAllOpen, setConfirmResetAllOpen] = useState(false)

  if (searchJump && searchJump.token !== appliedJumpToken) {
    setAppliedJumpToken(searchJump.token)
    setQuery(searchJump.query)
    setFilterMode("all")
    setKeyFilterCombo(null)
  }

  const includeDevOnly = IS_DEV_ENVIRONMENT && behavior.showDesignSystemInNav

  const resolvedShortcuts = useMemo(
    () => resolveShortcuts(shortcuts, { includeDevOnly }),
    [includeDevOnly, shortcuts]
  )

  const labelsById = useMemo(() => {
    const map: Partial<
      Record<ShortcutId, { title: string; description: string; category: string }>
    > = {}
    for (const item of resolvedShortcuts) {
      const cmdKey = SHORTCUT_COMMAND_MESSAGE_KEYS[item.id]
      map[item.id] = {
        title: t(`commands.${cmdKey}.title`),
        description: t(`commands.${cmdKey}.description`),
        category: t(`categories.${item.category}`),
      }
    }
    return map
  }, [resolvedShortcuts, t])

  const filteredShortcuts = useMemo(
    () =>
      filterShortcuts(resolvedShortcuts, {
        query,
        mode: filterMode,
        keyComboFilter: keyFilterCombo,
        labelsById,
        isMac: capabilities.isMacOs,
      }),
    [capabilities.isMacOs, filterMode, keyFilterCombo, labelsById, query, resolvedShortcuts]
  )

  const customizedCount = useMemo(
    () => resolvedShortcuts.filter((item) => item.isModified).length,
    [resolvedShortcuts]
  )
  const activeCount = useMemo(
    () => resolvedShortcuts.filter((item) => item.combo !== null).length,
    [resolvedShortcuts]
  )
  const hasAnyModification =
    !shortcuts.enabled || Object.keys(shortcuts.bindings).length > 0

  useEffect(() => {
    if (!keyFilterRecording || editingTarget !== null || confirmResetAllOpen) return
    const releaseLock = acquireRecordingLock()
    const releaseBusy = acquireModalBusy()

    const handleCapture = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return
      event.preventDefault()
      event.stopPropagation()

      const hasModifiers = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
      if (!hasModifiers && event.key === "Escape") {
        setKeyFilterRecording(false)
        return
      }

      const combo = keyboardEventToCombo({
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
      })
      if (combo) {
        setKeyFilterCombo(combo)
        setKeyFilterRecording(false)
      }
    }

    window.addEventListener("keydown", handleCapture, true)
    return () => {
      window.removeEventListener("keydown", handleCapture, true)
      releaseBusy()
      releaseLock()
    }
  }, [acquireModalBusy, acquireRecordingLock, confirmResetAllOpen, editingTarget, keyFilterRecording])

  const openEditor = useCallback((item: ResolvedShortcut) => {
    setKeyFilterRecording(false)
    setEditingTarget(item)
  }, [])

  const handleSaveBinding = useCallback(
    async (
      targetId: ShortcutId,
      nextCombo: string | null | undefined,
      options?: { replaceConflictId?: ShortcutId | null }
    ) => {
      const nextBindings = buildBindingsForUpdate(shortcuts.bindings, targetId, nextCombo, options)
      const res = await updatePreferences({
        shortcuts: {
          bindings: nextBindings,
        },
      })
      if (res) {
        toast.success(
          nextCombo === undefined
            ? t("manager.resetOneSuccess")
            : nextCombo === null
              ? t("manager.unbindSuccess")
              : t("manager.savedSuccess")
        )
      }
    },
    [shortcuts.bindings, t, updatePreferences]
  )

  const handleResetAll = async () => {
    setConfirmResetAllOpen(false)
    const res = await updatePreferences({
      shortcuts: {
        enabled: true,
        bindings: {},
      },
    })
    if (res) {
      toast.success(t("manager.resetAllSuccess"))
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card data-settings-section="shortcuts.overview">
        <CardHeader>
          <CardTitle>{t("manager.overviewTitle")}</CardTitle>
          <CardDescription>{t("manager.overviewDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background p-3 select-none">
            <Checkbox
              checked={shortcuts.enabled}
              onCheckedChange={(checked) => {
                void updatePreferences({ shortcuts: { enabled: checked === true } })
              }}
            />
            <div className="flex flex-col gap-0.5">
              <span className="text-body-sm font-medium text-foreground">
                {t("manager.enableLabel")}
              </span>
              <span className="text-caption text-muted-foreground">
                {t("manager.enableDescription")}
              </span>
            </div>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={shortcuts.enabled ? "success" : "secondary"}>
                {t("manager.activeCount", { count: activeCount, total: resolvedShortcuts.length })}
              </Badge>
              <Badge variant="outline">
                {t("manager.customizedCount", { count: customizedCount })}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <ShortcutTooltip
                label={t("manager.openCheatsheetCta")}
                shortcutId="app.showShortcutsHelp"
                side="top"
                onlyWhenBound
              >
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSettingsOpen(false)
                    openHelp()
                  }}
                >
                  <KeyboardIcon className="size-4" aria-hidden />
                  {t("manager.openCheatsheetCta")}
                </Button>
              </ShortcutTooltip>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!hasAnyModification}
                onClick={() => {
                  setKeyFilterRecording(false)
                  setConfirmResetAllOpen(true)
                }}
              >
                <RotateCcwIcon className="size-4" aria-hidden />
                {t("actions.resetAll")}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card data-settings-section="shortcuts.table">
        <CardHeader>
          <CardTitle>{t("manager.tableTitle")}</CardTitle>
          <CardDescription>{t("manager.tableDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <Label htmlFor="shortcuts-manager-search" className="sr-only">
                {t("manager.searchLabel")}
              </Label>
              <SearchIcon
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="shortcuts-manager-search"
                data-shortcut-search="true"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("manager.searchPlaceholder")}
                autoComplete="off"
                spellCheck={false}
                className={
                  query
                    ? "pr-10 pl-10 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-cancel-button]:hidden"
                    : "pl-10 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-cancel-button]:hidden"
                }
              />
              {query ? (
                <button
                  type="button"
                  aria-label={t("manager.clearSearch")}
                  onClick={() => setQuery("")}
                  className="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors focus-ring hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-3.5" aria-hidden />
                </button>
              ) : null}
            </div>

            <Toggle
              variant="outline"
              pressed={keyFilterRecording}
              onPressedChange={(pressed) => setKeyFilterRecording(pressed)}
              aria-label={t("manager.recordFilterAria")}
              className={cn(
                "shrink-0 justify-center gap-2 px-3",
                keyFilterRecording && "border-primary bg-primary/10 text-foreground"
              )}
            >
              <KeyboardIcon className="size-4" aria-hidden />
              <span>
                {keyFilterRecording
                  ? t("manager.recordingFilter")
                  : t("manager.recordFilterCta")}
              </span>
            </Toggle>
          </div>

          {keyFilterCombo && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/35 px-3 py-2 text-caption">
              <span className="text-muted-foreground">{t("manager.filteringByKey")}</span>
              <ShortcutKeycaps combo={keyFilterCombo} size="sm" />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setKeyFilterCombo(null)}
                className="ml-auto h-7 px-2 text-caption"
              >
                <XIcon className="size-3.5" aria-hidden />
                {t("manager.clearKeyFilter")}
              </Button>
            </div>
          )}

          <ToggleGroup
            type="single"
            value={filterMode}
            onValueChange={(value) => {
              if (value && (FILTER_MODES as readonly string[]).includes(value)) {
                setFilterMode(value as ShortcutsTabFilter)
              }
            }}
            aria-label={t("manager.filterGroupLabel")}
          >
            {FILTER_MODES.map((mode) => (
              <ToggleGroupItem key={mode} value={mode}>
                {t(`filters.${mode}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          {filteredShortcuts.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-border bg-muted/20 p-6 text-center">
              <p className="text-body-sm font-medium text-foreground">
                {t("manager.emptyTitle")}
              </p>
              <p className="text-caption text-muted-foreground">
                {t("manager.emptyDescription")}
              </p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setQuery("")
                  setFilterMode("all")
                  setKeyFilterCombo(null)
                }}
              >
                {t("manager.clearAllFilters")}
              </Button>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("manager.columns.command")}</TableHead>
                    <TableHead>{t("manager.columns.keybinding")}</TableHead>
                    <TableHead className="hidden sm:table-cell">
                      {t("manager.columns.source")}
                    </TableHead>
                    <TableHead className="text-right">{t("manager.columns.actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredShortcuts.map((item) => {
                    const cmdKey = SHORTCUT_COMMAND_MESSAGE_KEYS[item.id]
                    return (
                      <TableRow
                        key={item.id}
                        onDoubleClick={() => openEditor(item)}
                        className={cn(
                          "transition-colors hover:bg-muted/40",
                          !shortcuts.enabled && "opacity-75"
                        )}
                      >
                        <TableCell className="min-w-44 align-top whitespace-normal">
                          <div className="flex flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-body-sm font-medium text-foreground">
                                {t(`commands.${cmdKey}.title`)}
                              </span>
                              <Badge variant="outline" className="text-caption">
                                {t(`categories.${item.category}`)}
                              </Badge>
                            </div>
                            <p className="text-caption text-muted-foreground">
                              {t(`commands.${cmdKey}.description`)}
                            </p>
                          </div>
                        </TableCell>

                        <TableCell className="align-middle whitespace-nowrap">
                          <ShortcutKeycaps
                            combo={item.combo}
                            emptyLabel={t("sources.unbound")}
                            size="sm"
                          />
                        </TableCell>

                        <TableCell className="hidden align-middle sm:table-cell">
                          <Badge
                            variant={
                              item.source === "custom"
                                ? "default"
                                : item.source === "unbound"
                                  ? "secondary"
                                  : "outline"
                            }
                          >
                            {t(`sources.${item.source}`)}
                          </Badge>
                        </TableCell>

                        <TableCell className="text-right align-middle">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label={t("actions.editAria", {
                                    command: t(`commands.${cmdKey}.title`),
                                  })}
                                  onClick={() => openEditor(item)}
                                >
                                  <PencilIcon className="size-4" aria-hidden />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t("actions.edit")}</TooltipContent>
                            </Tooltip>

                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  disabled={item.source === "unbound"}
                                  aria-label={t("actions.unbindAria", {
                                    command: t(`commands.${cmdKey}.title`),
                                  })}
                                  onClick={() => void handleSaveBinding(item.id, null)}
                                >
                                  <EraserIcon className="size-4" aria-hidden />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t("actions.unbind")}</TooltipContent>
                            </Tooltip>

                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  disabled={!item.isModified}
                                  aria-label={t("actions.resetOneAria", {
                                    command: t(`commands.${cmdKey}.title`),
                                  })}
                                  onClick={() => void handleSaveBinding(item.id, undefined)}
                                >
                                  <RotateCcwIcon className="size-4" aria-hidden />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>{t("actions.resetDefault")}</TooltipContent>
                            </Tooltip>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <ShortcutRecorderDialog
        key={editingTarget ? `${editingTarget.id}:${editingTarget.combo ?? "none"}` : "closed"}
        target={editingTarget}
        resolvedShortcuts={resolvedShortcuts}
        onClose={() => setEditingTarget(null)}
        onSave={async (nextCombo, options) => {
          if (!editingTarget) return
          await handleSaveBinding(editingTarget.id, nextCombo, options)
        }}
      />

      <AlertDialog open={confirmResetAllOpen} onOpenChange={setConfirmResetAllOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("resetAllDialog.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("resetAllDialog.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleResetAll()}>
              {t("actions.resetAll")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
