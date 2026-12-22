"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  AlertCircleIcon,
  ArrowUpCircleIcon,
  CheckCircle2Icon,
  CopyIcon,
  ExternalLinkIcon,
  PauseCircleIcon,
  RefreshCwIcon,
} from "lucide-react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import { useSettingsActions, useSettingsBehavior } from "@/components/settings/settings-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { useDateFormat } from "@/hooks/use-date-format"
import { getBrowserUpdateStatus, refreshBrowserUpdateStatus } from "@/lib/api/settings/settings-browser"
import { resolveSettingsErrorKey } from "@/lib/settings/settings-error"
import type { SettingsSnapshot, UpdateStatusResponse } from "@/lib/settings/types"
import {
  deriveTrustedReleaseHosts,
  isSafeExternalReleaseUrl,
  resolveUpdateBadgeVariant,
  resolveUpdateErrorKey,
  shouldShowUpgradeCommand,
} from "@/lib/settings/update-status"

function StatusStateIcon({ status }: { status: UpdateStatusResponse["status"] | undefined }) {
  switch (status) {
    case "up-to-date":
      return <CheckCircle2Icon className="size-3.5" aria-hidden />
    case "update-available":
      return <ArrowUpCircleIcon className="size-3.5" aria-hidden />
    case "error":
      return <AlertCircleIcon className="size-3.5" aria-hidden />
    default:
      return <PauseCircleIcon className="size-3.5" aria-hidden />
  }
}

export function ServerTab({ snapshot }: { snapshot: SettingsSnapshot }) {
  const t = useTranslations("settings.server")
  const tSettings = useTranslations("settings")
  const behavior = useSettingsBehavior()
  const { updatePreferences } = useSettingsActions()
  const { formatTimestamp } = useDateFormat()
  const running = snapshot.runningServer
  const paths = snapshot.systemPaths
  const autoCheckSetting = behavior.checkForUpdates
  const historyHash = snapshot.history?.currentHash
  const syncKey = `${autoCheckSetting}:${historyHash ?? ""}`

  const [updateStatus, setUpdateStatus] = useState<UpdateStatusResponse | null>(null)
  const [resolvedAutoCheck, setResolvedAutoCheck] = useState<boolean | null>(null)
  const [refreshingStatus, setRefreshingStatus] = useState(false)
  const [savingAutoCheck, setSavingAutoCheck] = useState(false)
  const loadingStatus = resolvedAutoCheck !== autoCheckSetting
  const mountedRef = useRef(true)
  const togglingAutoCheckRef = useRef(false)
  const lastFetchedKeyRef = useRef<string | null>(null)
  const reqIdRef = useRef(0)
  const refreshSeqRef = useRef(0)
  const activeAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      activeAbortRef.current?.abort()
      lastFetchedKeyRef.current = null
    }
  }, [])

  const copyValue = async (val: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(val)
      toast.success(successMessage)
    } catch {
      toast.error(t("copyFailed"))
    }
  }

  const loadUpdateStatus = useCallback(async (forAutoCheck: boolean, fetchKey: string) => {
    activeAbortRef.current?.abort()
    const controller = new AbortController()
    activeAbortRef.current = controller
    const reqId = ++reqIdRef.current
    lastFetchedKeyRef.current = fetchKey

    try {
      const res = await getBrowserUpdateStatus(controller.signal)
      if (!controller.signal.aborted && mountedRef.current && reqId === reqIdRef.current) {
        setUpdateStatus(res)
        setResolvedAutoCheck(forAutoCheck)
      }
    } catch {
      if (!controller.signal.aborted && mountedRef.current && reqId === reqIdRef.current) {
        setUpdateStatus((prev) => prev)
        setResolvedAutoCheck(forAutoCheck)
      }
    }
  }, [])

  useEffect(() => {
    if (togglingAutoCheckRef.current) return
    if (lastFetchedKeyRef.current === syncKey) return
    void loadUpdateStatus(autoCheckSetting, syncKey)
  }, [autoCheckSetting, loadUpdateStatus, syncKey])

  const handleToggleAutoCheck = useCallback(
    async (next: boolean) => {
      togglingAutoCheckRef.current = true
      setSavingAutoCheck(true)
      try {
        const saved = await updatePreferences({ behavior: { checkForUpdates: next } })
        if (mountedRef.current && saved) {
          const committed = saved.document.behavior.checkForUpdates
          const nextKey = `${committed}:${saved.history?.currentHash ?? ""}`
          void loadUpdateStatus(committed, nextKey)
        }
      } finally {
        togglingAutoCheckRef.current = false
        if (mountedRef.current) {
          setSavingAutoCheck(false)
        }
      }
    },
    [loadUpdateStatus, updatePreferences],
  )

  const handleCheckNow = useCallback(async () => {
    activeAbortRef.current?.abort()
    const controller = new AbortController()
    activeAbortRef.current = controller
    const reqId = ++reqIdRef.current
    const myRefreshId = ++refreshSeqRef.current
    setRefreshingStatus(true)
    try {
      const next = await refreshBrowserUpdateStatus(controller.signal)
      if (!controller.signal.aborted && mountedRef.current && reqId === reqIdRef.current) {
        setUpdateStatus(next)
        setResolvedAutoCheck(autoCheckSetting)
        lastFetchedKeyRef.current = syncKey
        if (next.status === "error" && next.error) {
          toast.error(
            t("updates.errorPrefix", {
              reason: t(`updates.errors.${resolveUpdateErrorKey(next.error)}`),
            }),
          )
        }
      }
    } catch (err) {
      if (!controller.signal.aborted && mountedRef.current && reqId === reqIdRef.current) {
        toast.error(tSettings(resolveSettingsErrorKey(err, "refreshFailed")))
      }
    } finally {
      if (mountedRef.current && myRefreshId === refreshSeqRef.current) {
        setRefreshingStatus(false)
      }
    }
  }, [autoCheckSetting, syncKey, t, tSettings])

  const pathRows: [string, string][] = [
    [t("paths.settingsFilePath"), paths.settingsFilePath],
    [t("paths.dataDir"), paths.dataDir],
    [t("paths.pluginsDir"), paths.pluginsDir],
    [t("paths.auditLogFilePath"), paths.auditLogFilePath],
    [t("paths.cacheDir"), paths.cacheDir],
    [t("paths.appInstallDir"), paths.appInstallDir],
    ...(paths.sourceCheckoutDir
      ? [[t("paths.sourceCheckoutDir"), paths.sourceCheckoutDir] as [string, string]]
      : []),
    [t("paths.runtimeEnv"), paths.platform],
  ]

  const effectiveState = updateStatus?.status ?? (autoCheckSetting ? "unchecked" : "disabled")
  const trustedReleaseHosts = deriveTrustedReleaseHosts(snapshot.document.endpoints)
  const releaseHref = isSafeExternalReleaseUrl(updateStatus?.releaseUrl, trustedReleaseHosts)
    ? updateStatus?.releaseUrl ?? null
    : null
  const showCommand = shouldShowUpgradeCommand(updateStatus)

  return (
    <div className="flex flex-col gap-6">
      <Card data-settings-section="server.updates">
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <CardTitle>{t("updates.title")}</CardTitle>
            <CardDescription>{t("updates.description")}</CardDescription>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={refreshingStatus || savingAutoCheck || Boolean(updateStatus?.disabledByEnv)}
            onClick={() => void handleCheckNow()}
          >
            <RefreshCwIcon
              className={refreshingStatus ? "size-3.5 motion-safe:animate-spin" : "size-3.5"}
              aria-hidden
            />
            <span>{refreshingStatus ? t("updates.checking") : t("updates.checkNow")}</span>
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <label
            className={
              updateStatus?.disabledByEnv || savingAutoCheck
                ? "flex cursor-not-allowed items-center justify-between gap-3 rounded-md border border-border bg-background p-3 opacity-75 select-none"
                : "flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-background p-3 select-none"
            }
          >
            <span className="flex min-w-0 items-center gap-3">
              <Checkbox
                checked={autoCheckSetting}
                disabled={savingAutoCheck || Boolean(updateStatus?.disabledByEnv)}
                onCheckedChange={(val) => void handleToggleAutoCheck(val === true)}
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-body-sm font-medium text-foreground">
                  {t("updates.autoCheckLabel")}
                </span>
                <span className="text-caption text-muted-foreground">
                  {t("updates.autoCheckDesc")}
                </span>
              </span>
            </span>
            {updateStatus?.disabledByEnv && (
              <Badge variant="secondary" className="shrink-0">
                {t("updates.startupEnvDisabled")}
              </Badge>
            )}
          </label>

          <dl className="divide-y divide-border rounded-md border border-border bg-background">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                {t("updates.currentVersionLabel")}
              </dt>
              <dd className="flex items-center justify-end">
                <code className="font-mono text-caption text-foreground">
                  v{updateStatus?.currentVersion ?? running.version}
                </code>
              </dd>
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                {t("updates.statusLabel")}
              </dt>
              <dd
                className="flex items-center justify-end gap-2"
                aria-live="polite"
                aria-busy={loadingStatus || refreshingStatus}
              >
                <Badge variant={resolveUpdateBadgeVariant(effectiveState)}>
                  <StatusStateIcon status={effectiveState} />
                  <span>{t(`updates.states.${effectiveState}`)}</span>
                </Badge>
              </dd>
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                {t("updates.latestVersionLabel")}
              </dt>
              <dd className="flex flex-wrap items-center justify-end gap-2">
                {updateStatus?.latestVersion ? (
                  <>
                    <code className="font-mono text-caption text-foreground">
                      v{updateStatus.latestVersion}
                    </code>
                    {updateStatus.source && (
                      <Badge variant="outline" className="font-mono">
                        {updateStatus.source}
                      </Badge>
                    )}
                    {releaseHref && (
                      <a
                        href={releaseHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-6 items-center gap-1 text-caption font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        <span>{t("updates.releaseNotes")}</span>
                        <ExternalLinkIcon className="size-3.5" aria-hidden />
                      </a>
                    )}
                  </>
                ) : (
                  <span className="text-caption text-muted-foreground">—</span>
                )}
              </dd>
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                {t("updates.lastCheckedLabel")}
              </dt>
              <dd className="flex items-center justify-end gap-1.5 text-caption text-foreground">
                {updateStatus?.checkedAt ? (
                  <>
                    <span>{formatTimestamp(updateStatus.checkedAt)}</span>
                    {updateStatus.fromCache && (
                      <span className="text-muted-foreground">({t("updates.cached")})</span>
                    )}
                  </>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </dd>
            </div>

            {showCommand && updateStatus?.upgradeCommand && (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                  {t("updates.upgradeCommandLabel")}
                </dt>
                <dd className="flex min-w-0 max-w-full flex-1 items-center justify-end gap-2">
                  <code className="min-w-0 max-w-full truncate font-mono text-caption text-foreground">
                    {updateStatus.upgradeCommand}
                  </code>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="shrink-0"
                    aria-label={t("updates.copyCommand")}
                    onClick={() =>
                      void copyValue(updateStatus.upgradeCommand ?? "", t("updates.commandCopied"))
                    }
                  >
                    <CopyIcon className="size-3.5" aria-hidden />
                  </Button>
                </dd>
              </div>
            )}
          </dl>

          {updateStatus?.status === "error" && updateStatus.error && (
            <p role="alert" className="text-caption text-destructive">
              {t("updates.errorPrefix", {
                reason: t(`updates.errors.${resolveUpdateErrorKey(updateStatus.error)}`),
              })}
            </p>
          )}
        </CardContent>
      </Card>

      <Card data-settings-section="server.running">
        <CardHeader>
          <CardTitle>{t("runningTitle")}</CardTitle>
          <CardDescription>{t("runningDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y divide-border rounded-md border border-border bg-background">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                {t("runningAddressLabel")}
              </dt>
              <dd className="flex min-w-0 max-w-full flex-1 items-center justify-end gap-2">
                <code
                  title={running.address}
                  className="min-w-0 max-w-full truncate font-mono text-caption text-foreground"
                >
                  {running.address}
                </code>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="shrink-0"
                  aria-label={t("copyAddress")}
                  onClick={() => void copyValue(running.address, t("addressCopied"))}
                >
                  <CopyIcon className="size-3.5" aria-hidden />
                </Button>
              </dd>
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                {t("runningModeLabel")}
              </dt>
              <dd className="flex items-center justify-end">
                <Badge variant="secondary" className="font-mono">
                  {running.mode}
                </Badge>
              </dd>
            </div>

            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                {t("runningVersionLabel")}
              </dt>
              <dd className="flex items-center justify-end">
                <code className="font-mono text-caption text-foreground">
                  v{running.version}
                </code>
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {behavior.advancedMode && (
        <Card data-settings-section="server.systemPaths">
          <CardHeader>
            <CardTitle>{t("systemPathsTitle")}</CardTitle>
            <CardDescription>{t("systemPathsDescription")}</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y divide-border rounded-md border border-border bg-background">
              {pathRows.map(([label, val]) => (
                <div key={label} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">{label}</dt>
                  <dd className="flex min-w-0 max-w-full flex-1 items-center justify-end gap-2">
                    <code title={val} className="min-w-0 max-w-full truncate font-mono text-caption text-foreground sm:max-w-md">
                      {val}
                    </code>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="shrink-0"
                      aria-label={t("copyValue", { label })}
                      onClick={() => void copyValue(val, t("copied"))}
                    >
                      <CopyIcon className="size-3.5" aria-hidden />
                    </Button>
                  </dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
