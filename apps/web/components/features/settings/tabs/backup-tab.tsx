"use client"

import { CopyIcon, DownloadIcon, EyeIcon, RotateCcwIcon, UploadIcon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { useLocale, useTranslations } from "next-intl"

import { ActivityHistoryCard } from "@/components/features/settings/activity-history-card"
import { UnitNumberInput } from "@/components/features/settings/unit-number-input"
import { useSettingsBehavior } from "@/components/settings/settings-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useNavigationLeaveGuard } from "@/hooks/use-navigation-leave-guard"
import { PKGSTEWARD_DEFAULTS } from "@/lib/config/pkgsteward-defaults"
import { exportBrowserSettings } from "@/lib/api/settings/settings-browser"
import { resolveSettingsErrorCodeKey } from "@/lib/settings/validation/settings-error"
import {
  formatBytesHint,
  formatDurationHintMs,
  RECOVERY_LIMIT_BOUNDS,
  validateBackupFileSize,
  validateBackupImportText,
  validateRecoveryDraftFields,
} from "@/lib/settings/validation/settings-validation"
import type {
  PrivilegedSettingsPatch,
  RecoverySettings,
  SettingsResetScope,
  SettingsSnapshot,
  SettingValueSource,
} from "@/lib/settings/types"

const RESET_SCOPES: readonly SettingsResetScope[] = [
  "appearance",
  "behavior",
  "shortcuts",
  "runtime",
  "plugins",
  "endpoints",
  "recovery",
  "all",
]

const RECOVERY_FIELD_ORDER: readonly (keyof RecoverySettings)[] = [
  "settingsHistoryMaxEntries",
  "explorerLaunchTimeoutMs",
  "pluginTrashMaxEntries",
  "pluginTrashMaxBytes",
  "pmRollbackMaxEntries",
  "pmRollbackMaxTotalBytes",
  "auditLogDefaultLimit",
  "auditLogMaxLimit",
  "auditLogTailReadBytes",
]

const BYTE_RECOVERY_FIELDS = new Set<keyof RecoverySettings>([
  "pluginTrashMaxBytes",
  "pmRollbackMaxTotalBytes",
  "auditLogTailReadBytes",
])

type RecoveryDraftValues = Record<keyof RecoverySettings, string>

interface RecoveryDraftState {
  commitGeneration: number
  values: RecoveryDraftValues
}

function toRecoveryDraftValues(recovery: RecoverySettings): RecoveryDraftValues {
  return {
    settingsHistoryMaxEntries: String(recovery.settingsHistoryMaxEntries),
    pluginTrashMaxEntries: String(recovery.pluginTrashMaxEntries),
    pluginTrashMaxBytes: String(recovery.pluginTrashMaxBytes),
    pmRollbackMaxEntries: String(recovery.pmRollbackMaxEntries),
    pmRollbackMaxTotalBytes: String(recovery.pmRollbackMaxTotalBytes),
    auditLogDefaultLimit: String(recovery.auditLogDefaultLimit),
    auditLogMaxLimit: String(recovery.auditLogMaxLimit),
    auditLogTailReadBytes: String(recovery.auditLogTailReadBytes),
    explorerLaunchTimeoutMs: String(recovery.explorerLaunchTimeoutMs),
  }
}

function SourceBadge({ source }: { source: SettingValueSource }) {
  const t = useTranslations("settings.sources")
  return <Badge variant={source === "settings" ? "default" : "secondary"}>{t(source)}</Badge>
}

export function BackupTab({
  snapshot = null,
  snapshotLoading = false,
  commitGeneration = 0,
  busy,
  onPreviewUpdate,
  onPreviewImport,
  onPreviewReset,
}: {
  snapshot?: SettingsSnapshot | null
  snapshotLoading?: boolean
  commitGeneration?: number
  busy: boolean
  onPreviewUpdate?: (patch: PrivilegedSettingsPatch) => Promise<void>
  onPreviewImport: (doc: Record<string, unknown>) => Promise<void>
  onPreviewReset: (scope: SettingsResetScope) => Promise<void>
}) {
  const t = useTranslations("settings.backup")
  const tSettings = useTranslations("settings")
  const tVal = useTranslations("settings.validation")
  const behavior = useSettingsBehavior()
  const locale = useLocale() === "en" ? "en" : "vi"
  const numLocale = locale === "vi" ? "vi-VN" : "en-US"
  const [importText, setImportText] = useState("")
  const [readError, setReadError] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [resetScope, setResetScope] = useState<SettingsResetScope>("appearance")
  const [recoveryDraft, setRecoveryDraft] = useState<RecoveryDraftState | null>(null)

  const initialRecovery = snapshot?.document.recovery ?? null
  const baseRecoveryValues = initialRecovery ? toRecoveryDraftValues(initialRecovery) : null
  const activeRecoveryValues: RecoveryDraftValues | null = baseRecoveryValues
    ? recoveryDraft && recoveryDraft.commitGeneration === commitGeneration
      ? recoveryDraft.values
      : baseRecoveryValues
    : null

  const recoveryDirty =
    behavior.advancedMode &&
    activeRecoveryValues !== null &&
    baseRecoveryValues !== null &&
    RECOVERY_FIELD_ORDER.some((key) => activeRecoveryValues[key] !== baseRecoveryValues[key])

  const recoveryErrors = activeRecoveryValues
    ? validateRecoveryDraftFields(activeRecoveryValues)
    : {}
  const hasRecoveryErrors = Object.keys(recoveryErrors).length > 0

  useNavigationLeaveGuard(importText.trim() !== "" || recoveryDirty)

  const updateRecoveryField = (key: keyof RecoverySettings, nextValue: string) => {
    if (!baseRecoveryValues) return
    setRecoveryDraft((prev) => {
      const current =
        prev && prev.commitGeneration === commitGeneration ? prev.values : baseRecoveryValues
      return {
        commitGeneration,
        values: {
          ...current,
          [key]: nextValue,
        },
      }
    })
  }

  const handleSubmitRecovery = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!activeRecoveryValues || !onPreviewUpdate || hasRecoveryErrors) return
    const nextRecovery: RecoverySettings = {
      settingsHistoryMaxEntries: Number(activeRecoveryValues.settingsHistoryMaxEntries.trim()),
      pluginTrashMaxEntries: Number(activeRecoveryValues.pluginTrashMaxEntries.trim()),
      pluginTrashMaxBytes: Number(activeRecoveryValues.pluginTrashMaxBytes.trim()),
      pmRollbackMaxEntries: Number(activeRecoveryValues.pmRollbackMaxEntries.trim()),
      pmRollbackMaxTotalBytes: Number(activeRecoveryValues.pmRollbackMaxTotalBytes.trim()),
      auditLogDefaultLimit: Number(activeRecoveryValues.auditLogDefaultLimit.trim()),
      auditLogMaxLimit: Number(activeRecoveryValues.auditLogMaxLimit.trim()),
      auditLogTailReadBytes: Number(activeRecoveryValues.auditLogTailReadBytes.trim()),
      explorerLaunchTimeoutMs: Number(activeRecoveryValues.explorerLaunchTimeoutMs.trim()),
    }
    await onPreviewUpdate({ recovery: nextRecovery })
  }

  const validation =
    importText.trim() !== "" || submitted ? validateBackupImportText(importText) : null
  const displayError =
    readError ?? (validation && !validation.ok ? tVal(validation.code) : null)

  const handleDownloadExport = async () => {
    try {
      const exported = await exportBrowserSettings()
      const blob = new Blob([`${JSON.stringify(exported.document, null, 2)}\n`], {
        type: "application/json",
      })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = `${PKGSTEWARD_DEFAULTS.runtime.packageName}-${PKGSTEWARD_DEFAULTS.paths.settingsFileName}`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
      toast.success(t("exportSuccess"))
    } catch (error) {
      const codeKey = resolveSettingsErrorCodeKey(error)
      toast.error(codeKey ? tSettings(codeKey) : t("exportFailed"))
    }
  }

  const handleCopyExport = async () => {
    try {
      const exported = await exportBrowserSettings()
      await navigator.clipboard.writeText(`${JSON.stringify(exported.document, null, 2)}\n`)
      toast.success(t("copySuccess"))
    } catch (error) {
      const codeKey = resolveSettingsErrorCodeKey(error)
      toast.error(codeKey ? tSettings(codeKey) : t("exportFailed"))
    }
  }

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target
    const file = input.files?.[0]
    if (!file) return
    try {
      const sizeError = validateBackupFileSize(file.size)
      if (sizeError) {
        setReadError(tVal(sizeError))
        return
      }
      const text = await file.text()
      setImportText(text)
      setReadError(null)
      setSubmitted(false)
    } catch {
      setReadError(t("fileReadFailed"))
    } finally {
      input.value = ""
    }
  }

  const handlePreviewImport = async () => {
    setSubmitted(true)
    setReadError(null)
    const checked = validateBackupImportText(importText)
    if (!checked.ok) return
    await onPreviewImport(checked.value)
  }

  return (
    <div className="flex flex-col gap-6">
      <Card data-settings-section="backup.export">
        <CardHeader>
          <CardTitle>{t("exportTitle")}</CardTitle>
          <CardDescription>{t("exportDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button type="button" onClick={handleDownloadExport}>
            <DownloadIcon className="size-4" aria-hidden />
            {t("downloadJsonCta")}
          </Button>
          <Button type="button" variant="secondary" onClick={handleCopyExport}>
            <CopyIcon className="size-4" aria-hidden />
            {t("copyJsonCta")}
          </Button>
        </CardContent>
      </Card>

      <Card data-settings-section="backup.import">
        <CardHeader>
          <CardTitle>{t("importTitle")}</CardTitle>
          <CardDescription>{t("importDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="settings-import-file">{t("chooseFileLabel")}</Label>
            <input
              id="settings-import-file"
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="block w-full text-body-sm text-foreground file:mr-3 file:rounded-full file:border file:border-border file:bg-secondary file:px-4 file:py-2 file:text-button file:text-secondary-foreground"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="settings-import-json">{t("pasteJsonLabel")}</Label>
            <textarea
              id="settings-import-json"
              rows={8}
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value)
                if (readError) setReadError(null)
              }}
              aria-invalid={displayError ? true : undefined}
              placeholder='{ "appearance": { ... }, "runtime": { ... } }'
              className="w-full rounded-md border border-input bg-background p-3 font-mono text-caption text-foreground focus-ring-input aria-invalid:border-destructive"
            />
          </div>

          {displayError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-body-sm text-destructive"
            >
              {displayError}
            </div>
          )}

          <div className="flex justify-end">
            <Button
              type="button"
              disabled={busy || Boolean(displayError) || importText.trim() === ""}
              onClick={handlePreviewImport}
            >
              <UploadIcon className="size-4" aria-hidden />
              {t("previewImportCta")}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card data-settings-section="backup.reset">
        <CardHeader>
          <CardTitle>{t("resetTitle")}</CardTitle>
          <CardDescription>{t("resetDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label>{t("resetScopeLabel")}</Label>
            <ToggleGroup
              type="single"
              value={resetScope}
              onValueChange={(val) => {
                if (val && RESET_SCOPES.includes(val as SettingsResetScope)) {
                  setResetScope(val as SettingsResetScope)
                }
              }}
            >
              {RESET_SCOPES.map((scope) => (
                <ToggleGroupItem key={scope} value={scope}>
                  {t(`resetScopes.${scope}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => void onPreviewReset(resetScope)}
            >
              <RotateCcwIcon className="size-4" aria-hidden />
              {t("previewResetCta")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {behavior.advancedMode && (
        <Card data-settings-section="backup.recoveryLimits">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>{t("recoveryLimits.title")}</CardTitle>
              <Badge variant="success">{t("recoveryLimits.hotReloadBadge")}</Badge>
            </div>
            <CardDescription>{t("recoveryLimits.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            {!snapshot || !activeRecoveryValues ? (
              <p className="text-body-sm text-muted-foreground">{tSettings("apiUnavailableHint")}</p>
            ) : (
              <form className="flex flex-col gap-5" onSubmit={handleSubmitRecovery}>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {RECOVERY_FIELD_ORDER.map((fieldKey) => {
                    const bound = RECOVERY_LIMIT_BOUNDS[fieldKey]
                    const rawValue = activeRecoveryValues[fieldKey]
                    const errorCode = recoveryErrors[fieldKey]
                    const unitText = t(`recoveryLimits.fields.${fieldKey}.unit`)
                    const errorMessage =
                      errorCode === "RECOVERY_AUDIT_DEFAULT_EXCEEDS_MAX"
                        ? tVal("RECOVERY_AUDIT_DEFAULT_EXCEEDS_MAX")
                        : errorCode === "RECOVERY_INT_RANGE"
                          ? tVal("RECOVERY_INT_RANGE", {
                              min: bound.min.toLocaleString(numLocale),
                              max: bound.max.toLocaleString(numLocale),
                            })
                          : null
                    const rangeHint = t("recoveryLimits.rangeHint", {
                      min: bound.min.toLocaleString(numLocale),
                      max: bound.max.toLocaleString(numLocale),
                    })
                    const convertedHint = BYTE_RECOVERY_FIELDS.has(fieldKey)
                      ? formatBytesHint(rawValue, locale)
                      : fieldKey === "explorerLaunchTimeoutMs"
                        ? formatDurationHintMs(rawValue, locale)
                        : null
                    const hintText = convertedHint ? `${convertedHint} · ${rangeHint}` : rangeHint

                    return (
                      <div key={fieldKey} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-background p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label htmlFor={`recovery-${fieldKey}`}>
                            {t(`recoveryLimits.fields.${fieldKey}.label`)}
                          </Label>
                          <SourceBadge source={snapshot.sources.recovery[fieldKey]} />
                        </div>
                        <p className="text-caption text-muted-foreground">
                          {t(`recoveryLimits.fields.${fieldKey}.description`)}
                        </p>
                        <UnitNumberInput
                          id={`recovery-${fieldKey}`}
                          type="number"
                          inputMode="numeric"
                          min={bound.min}
                          max={bound.max}
                          step={1}
                          compact
                          unit={unitText || null}
                          value={rawValue}
                          hint={hintText}
                          error={errorMessage}
                          onChange={(e) => updateRecoveryField(fieldKey, e.target.value)}
                        />
                      </div>
                    )
                  })}
                </div>

                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy || !recoveryDirty}
                    onClick={() => setRecoveryDraft(null)}
                  >
                    <RotateCcwIcon className="size-4" aria-hidden />
                    {t("recoveryLimits.resetDraftCta")}
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy || !recoveryDirty || hasRecoveryErrors || !onPreviewUpdate}
                  >
                    <EyeIcon className="size-4" aria-hidden />
                    {t("recoveryLimits.previewCta")}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      )}

      <ActivityHistoryCard
        defaultLimit={snapshot?.document.recovery.auditLogDefaultLimit}
        ready={!snapshotLoading}
      />
    </div>
  )
}
