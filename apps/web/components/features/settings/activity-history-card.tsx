"use client"

import { ExternalLinkIcon, HistoryIcon, InfoIcon, RefreshCwIcon, Trash2Icon } from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { useFormatter, useTranslations } from "next-intl"

import { usePlatformCapabilities } from "@/components/settings/settings-provider"
import { DisabledTooltip } from "@/components/shared/disabled-tooltip"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useDateFormat } from "@/hooks/use-date-format"
import { getBrowserAuditLog } from "@/lib/api/audit-log/audit-log-browser"
import { openBrowserRecycleBin } from "@/lib/api/file-ops/file-ops-browser"
import type { AuditLogEntry } from "@/lib/api/types"
import { projectDetailHref } from "@/lib/projects/detail/project-detail-list"
import { getTrashLabelKey } from "@/lib/ui/platform/platform-ui"
import {
  AUDIT_HISTORY_FILTERS,
  countAuditHistoryByFilter,
  isNonUndoableOperation,
  matchesAuditHistoryFilter,
  resolveAuditRecoveryAction,
  type AuditHistoryFilter,
} from "@/lib/settings/state/activity-history"
import { resolveSettingsErrorCodeKey } from "@/lib/settings/validation/settings-error"

const OPERATION_LABEL_KEYS = {
  "settings.preferences": "operations.settings_preferences",
  "settings.undo": "operations.settings_undo",
  "settings.redo": "operations.settings_redo",
  "settings.update": "operations.settings_update",
  "settings.import": "operations.settings_import",
  "settings.reset": "operations.settings_reset",
  "settings.self-update": "operations.settings_self-update",
  "file-ops.delete": "operations.file-ops_delete",
  "npm-runner.run": "operations.npm-runner_run",
  "npm-runner.recovery-clear": "operations.npm-runner_recovery-clear",
  "global-packages.install": "operations.global-packages_install",
  "global-packages.change": "operations.global-packages_change",
  "global-packages.remove": "operations.global-packages_remove",
  "global-packages.repair": "operations.global-packages_repair",
  "global-packages.cancel": "operations.global-packages_cancel",
  "package-managers.project-pin": "operations.package-managers_project-pin",
  "package-managers.project-pin-rollback": "operations.package-managers_project-pin-rollback",
  "package-managers.cancel": "operations.package-managers_cancel",
  "plugins.install": "operations.plugins_install",
  "plugins.uninstall": "operations.plugins_uninstall",
  "plugins.rollback": "operations.plugins_rollback",
  "plugins.restore-defaults": "operations.plugins_restore-defaults",
  "plugins.wallpaper-media": "operations.plugins_wallpaper-media",
} as const

const FILTER_LABEL_KEYS: Record<AuditHistoryFilter, string> = {
  all: "filters.all",
  settings: "filters.settings",
  "file-ops": "filters.fileOps",
  packages: "filters.packages",
  plugins: "filters.plugins",
  failed: "filters.failed",
}

export function ActivityHistoryCard({
  defaultLimit = 50,
  ready = true,
}: {
  defaultLimit?: number
  ready?: boolean
} = {}) {
  const effectiveLimit =
    Number.isSafeInteger(defaultLimit) && defaultLimit >= 1 ? defaultLimit : 50
  const t = useTranslations("settings.activityHistory")
  const tSettings = useTranslations("settings")
  const tFileOps = useTranslations("fileOps")
  const tCommon = useTranslations("common")
  const capabilities = usePlatformCapabilities()
  const trash = tCommon(`platform.trash.${getTrashLabelKey(capabilities)}`)
  const openBinDisabledReason = !capabilities.trash.openSupported
    ? tFileOps(`results.openRecycleBinDisabled.${capabilities.fileManager.reason ?? "UNSUPPORTED_PLATFORM"}`, { trash })
    : null
  const tConfirm = useTranslations("settings.confirmDialog")
  const format = useFormatter()
  const { formatTimestamp } = useDateFormat()
  const [entries, setEntries] = useState<AuditLogEntry[]>([])
  const [filter, setFilter] = useState<AuditHistoryFilter>("all")
  const [hasMore, setHasMore] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [openingBin, setOpeningBin] = useState(false)

  const counts = useMemo(() => countAuditHistoryByFilter(entries), [entries])
  const visibleFilters = useMemo(
    () => AUDIT_HISTORY_FILTERS.filter((key) => key === "all" || counts[key] > 0 || filter === key),
    [counts, filter],
  )
  const filteredEntries = useMemo(
    () => entries.filter((entry) => matchesAuditHistoryFilter(entry, filter)),
    [entries, filter],
  )

  const loadEntries = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await getBrowserAuditLog({ limit: effectiveLimit, phase: "result" }, signal)
      if (signal?.aborted) return
      setEntries(res.entries)
      setHasMore(res.hasMore)
      setTruncated(res.truncated)
    } catch (error) {
      if (signal?.aborted) return
      const codeKey = resolveSettingsErrorCodeKey(error)
      setErrorMsg(codeKey ? tSettings(codeKey) : t("loadFailed"))
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [effectiveLimit, t, tSettings])

  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    void getBrowserAuditLog({ limit: effectiveLimit, phase: "result" }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return
        setEntries(res.entries)
        setHasMore(res.hasMore)
        setTruncated(res.truncated)
        setErrorMsg(null)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const codeKey = resolveSettingsErrorCodeKey(error)
        setErrorMsg(codeKey ? tSettings(codeKey) : t("loadFailed"))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [effectiveLimit, ready, t, tSettings])

  const handleOpenRecycleBin = async () => {
    if (openingBin || openBinDisabledReason) return
    setOpeningBin(true)
    try {
      await openBrowserRecycleBin()
    } catch (error) {
      const codeKey = resolveSettingsErrorCodeKey(error)
      toast.error(codeKey ? tSettings(codeKey) : t("openRecycleBinFailed", { trash }))
    } finally {
      setOpeningBin(false)
    }
  }

  return (
    <Card data-settings-section="backup.activityHistory">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HistoryIcon className="size-5 text-primary" aria-hidden />
            <CardTitle>{t("title")}</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DisabledTooltip reason={openBinDisabledReason}>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={openingBin || Boolean(openBinDisabledReason)}
                onClick={() => void handleOpenRecycleBin()}
              >
                <Trash2Icon className="size-4" aria-hidden />
                {t("openRecycleBinCta", { trash })}
              </Button>
            </DisabledTooltip>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={loading}
              onClick={() => void loadEntries()}
            >
              <RefreshCwIcon className="size-4" aria-hidden />
              {t("refreshCta")}
            </Button>
          </div>
        </div>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted/40 p-3 text-body-sm text-muted-foreground">
          <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p className="min-w-0 [overflow-wrap:anywhere]">{t("nonUndoableNotice")}</p>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-body-sm text-destructive"
          >
            {errorMsg}
          </div>
        )}

        {!loading && !errorMsg && entries.length === 0 ? (
          <p className="rounded-md border border-border bg-background p-4 text-body-sm text-muted-foreground">
            {t("empty")}
          </p>
        ) : (
          <>
            {entries.length > 0 && (
              <ToggleGroup
                type="single"
                value={filter}
                onValueChange={(value) => {
                  if (value && AUDIT_HISTORY_FILTERS.includes(value as AuditHistoryFilter)) {
                    setFilter(value as AuditHistoryFilter)
                  }
                }}
                aria-label={t("filterLabel")}
              >
                {visibleFilters.map((key) => (
                  <ToggleGroupItem key={key} value={key}>
                    {t(FILTER_LABEL_KEYS[key] as `filters.${"all" | "settings" | "fileOps" | "packages" | "plugins" | "failed"}`)}{" "}
                    <span className="tabular-nums opacity-75">({format.number(counts[key])})</span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}

            {filteredEntries.length === 0 && entries.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-background p-4 text-body-sm text-muted-foreground">
                <p>{t("noFilterMatches")}</p>
                <Button type="button" size="sm" variant="secondary" onClick={() => setFilter("all")}>
                  {t("showAllCta")}
                </Button>
              </div>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {filteredEntries.map((entry) => {
                  const opKey =
                    entry.operation in OPERATION_LABEL_KEYS
                      ? OPERATION_LABEL_KEYS[entry.operation as keyof typeof OPERATION_LABEL_KEYS]
                      : null
                  const opLabel = opKey ? t(opKey) : entry.operation
                  const riskLabel = tConfirm(`riskLevel.${entry.risk.level}`)
                  const recovery = resolveAuditRecoveryAction(entry)
                  const nonUndoable = isNonUndoableOperation(entry.operation)

                  return (
                    <li
                      key={`${entry.operationId}-${entry.phase}-${entry.time}`}
                      className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-background p-3 text-body-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">{opLabel}</span>
                          <Badge
                            variant={
                              entry.errorCode
                                ? "destructive"
                                : entry.risk.level === "high"
                                  ? "destructive"
                                  : entry.risk.level === "medium"
                                    ? "warning"
                                    : "secondary"
                            }
                          >
                            {riskLabel}
                          </Badge>
                          {nonUndoable && (
                            <Badge variant="outline">{t("nonUndoableBadge")}</Badge>
                          )}
                          {entry.errorCode && (
                            <Badge variant="outline" className="font-mono">
                              {entry.errorCode}
                            </Badge>
                          )}
                        </div>
                        <time
                          dateTime={entry.time}
                          className="text-caption text-muted-foreground"
                        >
                          {formatTimestamp(entry.time)}
                        </time>
                      </div>

                      {entry.targets.length > 0 && (
                        <p className="truncate font-mono text-caption text-muted-foreground" title={entry.targets[0]}>
                          {entry.targets[0]}
                          {entry.targetCount > 1
                            ? ` ${t("moreTargets", { count: entry.targetCount - 1 })}`
                            : ""}
                        </p>
                      )}

                      {recovery && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {recovery.kind === "recycle-bin" ? (
                            <DisabledTooltip reason={openBinDisabledReason}>
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={openingBin || Boolean(openBinDisabledReason)}
                                onClick={() => void handleOpenRecycleBin()}
                              >
                                <Trash2Icon className="size-3.5" aria-hidden />
                                {t("openRecycleBinCta", { trash })}
                              </Button>
                            </DisabledTooltip>
                          ) : (
                            <Link
                              href={projectDetailHref(recovery.projectPath)}
                              prefetch={false}
                              className="inline-flex items-center gap-1 rounded-sm text-caption font-medium text-ink-soft underline focus-ring"
                            >
                              <ExternalLinkIcon className="size-3.5" aria-hidden />
                              {t("reinstallProjectLink")}
                            </Link>
                          )}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}

        {(hasMore || truncated) && (
          <p className="text-caption text-muted-foreground">{t("truncatedHint")}</p>
        )}
      </CardContent>
    </Card>
  )
}
