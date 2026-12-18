"use client"

import { ExternalLinkIcon, HistoryIcon, InfoIcon, RefreshCwIcon, Trash2Icon } from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { useFormatter, useTranslations } from "next-intl"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { getBrowserAuditLog } from "@/lib/api/audit-log/audit-log-browser"
import { openBrowserRecycleBin } from "@/lib/api/file-ops/file-ops-browser"
import type { AuditLogEntry } from "@/lib/api/types"
import { projectDetailHref } from "@/lib/projects/project-detail-list"
import { resolveAuditRecoveryAction } from "@/lib/settings/activity-history"
import { resolveSettingsErrorCodeKey } from "@/lib/settings/settings-error"
import { safeFormatDateTime } from "@/lib/ui/format-date-safe"

const OPERATION_LABEL_KEYS = {
  "settings.undo": "operations.settings_undo",
  "settings.redo": "operations.settings_redo",
  "settings.update": "operations.settings_update",
  "settings.import": "operations.settings_import",
  "settings.reset": "operations.settings_reset",
  "file-ops.delete": "operations.file-ops_delete",
  "package-managers.project-pin": "operations.package-managers_project-pin",
  "package-managers.project-pin-rollback": "operations.package-managers_project-pin-rollback",
  "plugins.install": "operations.plugins_install",
  "plugins.uninstall": "operations.plugins_uninstall",
  "plugins.rollback": "operations.plugins_rollback",
} as const

export function ActivityHistoryCard() {
  const t = useTranslations("settings.activityHistory")
  const tSettings = useTranslations("settings")
  const tConfirm = useTranslations("settings.confirmDialog")
  const format = useFormatter()
  const [entries, setEntries] = useState<AuditLogEntry[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [openingBin, setOpeningBin] = useState(false)

  const loadEntries = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await getBrowserAuditLog({ limit: 30, phase: "result" }, signal)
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
  }, [t, tSettings])

  useEffect(() => {
    const controller = new AbortController()
    void getBrowserAuditLog({ limit: 30, phase: "result" }, controller.signal)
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
  }, [t, tSettings])

  const handleOpenRecycleBin = async () => {
    setOpeningBin(true)
    try {
      await openBrowserRecycleBin()
    } catch (error) {
      const codeKey = resolveSettingsErrorCodeKey(error)
      toast.error(codeKey ? tSettings(codeKey) : t("openRecycleBinFailed"))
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
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={openingBin}
              onClick={() => void handleOpenRecycleBin()}
            >
              <Trash2Icon className="size-4" aria-hidden />
              {t("openRecycleBinCta")}
            </Button>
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
          <ul className="flex flex-col gap-2.5">
            {entries.map((entry) => {
              const opKey =
                entry.operation in OPERATION_LABEL_KEYS
                  ? OPERATION_LABEL_KEYS[entry.operation as keyof typeof OPERATION_LABEL_KEYS]
                  : null
              const opLabel = opKey ? t(opKey) : entry.operation
              const riskLabel = tConfirm(`riskLevel.${entry.risk.level}`)
              const recovery = resolveAuditRecoveryAction(entry)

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
                      {entry.errorCode && (
                        <Badge variant="outline" className="font-mono">
                          {entry.errorCode}
                        </Badge>
                      )}
                    </div>
                    <span className="text-caption text-muted-foreground">
                      {safeFormatDateTime(format, entry.time, {
                        dateStyle: "short",
                        timeStyle: "medium",
                      })}
                    </span>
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
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={openingBin}
                          onClick={() => void handleOpenRecycleBin()}
                        >
                          <Trash2Icon className="size-3.5" aria-hidden />
                          {t("openRecycleBinCta")}
                        </Button>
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

        {(hasMore || truncated) && (
          <p className="text-caption text-muted-foreground">{t("truncatedHint")}</p>
        )}
      </CardContent>
    </Card>
  )
}
