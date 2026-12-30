"use client"

import { useEffect } from "react"
import {
  AlertCircleIcon,
  ArrowUpCircleIcon,
  CopyIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
} from "lucide-react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import {
  useSettingsActionsOptional,
  useSettingsOptional,
} from "@/components/settings/settings-provider"
import { useUpdateStatusOptional } from "@/components/settings/update-status-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { PKGSTEWARD_DEFAULTS } from "@/lib/config/pkgsteward-defaults"
import {
  deriveTrustedReleaseHosts,
  isSafeExternalReleaseUrl,
  resolveInstallModeKey,
  resolveSelfUpdateUnavailableKey,
} from "@/lib/settings/runtime/update-status"

export function UpdateRestartDialog() {
  const updateCtx = useUpdateStatusOptional()
  const actions = useSettingsActionsOptional()
  const settings = useSettingsOptional()
  const t = useTranslations("settings.updateDialog")
  const tServer = useTranslations("settings.server")
  const tCommon = useTranslations("common")

  const dialogOpen = Boolean(updateCtx?.dialogOpen)
  const restartingOpen = Boolean(updateCtx?.restartingState)
  const acquireModalBusy = actions?.acquireModalBusy

  useEffect(() => {
    if ((!dialogOpen && !restartingOpen) || !acquireModalBusy) return
    return acquireModalBusy()
  }, [acquireModalBusy, dialogOpen, restartingOpen])

  if (!updateCtx) return null

  const {
    updateStatus,
    refreshingStatus,
    preview,
    previewLoading,
    previewError,
    executingRestart,
    restartingState,
    checkNow,
    closeUpdateDialog,
    reloadPreview,
    startRestartToUpdate,
    retryReconnect,
    dismissRestartOverlay,
  } = updateCtx

  const copyCommand = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command)
      toast.success(tServer("updates.commandCopied"))
    } catch {
      toast.error(tServer("copyFailed"))
    }
  }

  const currentVersion = preview?.currentVersion ?? updateStatus?.currentVersion ?? "0.0.0"
  const targetVersion = preview?.targetVersion ?? updateStatus?.latestVersion ?? ""
  const source = preview?.source ?? updateStatus?.source
  const installMode = preview?.installMode ?? updateStatus?.installMode ?? "global"
  const displayCommand =
    preview?.command ??
    updateStatus?.upgradeCommand ??
    `npm install -g ${PKGSTEWARD_DEFAULTS.runtime.packageName}@${targetVersion || "beta"}`

  const releaseUrlCandidate = preview?.releaseUrl ?? updateStatus?.releaseUrl
  const trustedHosts = deriveTrustedReleaseHosts(settings?.snapshot?.document.endpoints)
  const safeReleaseUrl = isSafeExternalReleaseUrl(releaseUrlCandidate, trustedHosts)
    ? (releaseUrlCandidate ?? null)
    : null

  const unavailableKey = resolveSelfUpdateUnavailableKey(
    preview?.unavailableReason ?? updateStatus?.selfUpdateUnavailableReason,
    Boolean(preview?.activeOperationsBusy)
  )
  const canExecuteRestart = Boolean(
    preview?.canExecute && preview.previewId && !preview.activeOperationsBusy
  )

  return (
    <>
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open && !executingRestart) closeUpdateDialog()
        }}
      >
        <DialogContent
          data-slot="update-restart-dialog"
          showCloseButton={!executingRestart}
          onEscapeKeyDown={(event) => {
            if (executingRestart) event.preventDefault()
          }}
          onPointerDownOutside={(event) => {
            if (executingRestart) event.preventDefault()
          }}
          onInteractOutside={(event) => {
            if (executingRestart) event.preventDefault()
          }}
          className="sm:max-w-[540px]"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowUpCircleIcon className="size-5 shrink-0 text-primary" aria-hidden />
              <span>{t("title")}</span>
            </DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            <dl className="divide-y divide-border rounded-md border border-border bg-background">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                  {t("versionTransitionLabel")}
                </dt>
                <dd className="flex flex-wrap items-center justify-end gap-2">
                  <code className="font-mono text-caption text-foreground">
                    v{currentVersion}
                  </code>
                  <span className="text-caption text-muted-foreground" aria-hidden>
                    →
                  </span>
                  <code className="font-mono text-caption font-semibold text-foreground">
                    {targetVersion ? `v${targetVersion}` : "—"}
                  </code>
                  {source && (
                    <Badge variant="outline" className="font-mono">
                      {source}
                    </Badge>
                  )}
                </dd>
              </div>

              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                  {t("installModeLabel")}
                </dt>
                <dd className="flex items-center justify-end gap-2">
                  <Badge variant="secondary">
                    {t(`installModes.${resolveInstallModeKey(installMode)}`)}
                  </Badge>
                  {safeReleaseUrl && (
                    <a
                      href={safeReleaseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-6 items-center gap-1 text-caption font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      <span>{tServer("updates.releaseNotes")}</span>
                      <ExternalLinkIcon className="size-3.5" aria-hidden />
                    </a>
                  )}
                </dd>
              </div>

              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <dt className="shrink-0 text-body-sm font-medium text-muted-foreground">
                  {t("commandLabel")}
                </dt>
                <dd className="flex min-w-0 max-w-full flex-1 items-center justify-end gap-2">
                  <code
                    title={displayCommand}
                    className="min-w-0 max-w-full truncate font-mono text-caption text-foreground"
                  >
                    {displayCommand}
                  </code>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="shrink-0"
                    aria-label={tServer("updates.copyCommand")}
                    onClick={() => void copyCommand(displayCommand)}
                  >
                    <CopyIcon className="size-3.5" aria-hidden />
                  </Button>
                </dd>
              </div>
            </dl>

            {previewLoading ? (
              <p className="text-caption text-muted-foreground" role="status" aria-live="polite">
                {t("loadingPreview")}
              </p>
            ) : previewError ? (
              <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 p-3 text-caption text-destructive">
                <p role="alert">{previewError}</p>
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void reloadPreview()}
                  >
                    {t("retryPreview")}
                  </Button>
                </div>
              </div>
            ) : !canExecuteRestart ? (
              <p className="rounded-md border border-border bg-muted/40 p-3 text-caption text-muted-foreground">
                {t(`unavailableReasons.${unavailableKey}`)}
              </p>
            ) : (
              <p className="text-caption text-muted-foreground">{t("restartConfirmHint")}</p>
            )}
          </div>

          <DialogFooter className="flex-wrap sm:justify-between">
            <Button
              type="button"
              variant="secondary"
              disabled={refreshingStatus || executingRestart}
              onClick={() => void checkNow()}
            >
              <RefreshCwIcon
                className={refreshingStatus ? "size-3.5 motion-safe:animate-spin" : "size-3.5"}
                aria-hidden
              />
              <span>{refreshingStatus ? tServer("updates.checking") : t("checkAgain")}</span>
            </Button>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={executingRestart}
                onClick={closeUpdateDialog}
              >
                {tCommon("cancel")}
              </Button>
              <Button
                type="button"
                variant="default"
                disabled={!canExecuteRestart || previewLoading || executingRestart}
                onClick={() => void startRestartToUpdate()}
              >
                <ArrowUpCircleIcon className="size-4" aria-hidden />
                <span>{executingRestart ? t("restartingCta") : t("restartToUpdate")}</span>
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {restartingState && (
        <Dialog
          open={restartingOpen}
          onOpenChange={(open) => {
            if (!open && restartingState.phase === "timeout") {
              dismissRestartOverlay()
            }
          }}
        >
          <DialogContent
            data-update-restarting-overlay="true"
            showCloseButton={restartingState.phase === "timeout"}
            onEscapeKeyDown={(event) => {
              if (restartingState.phase !== "timeout") event.preventDefault()
            }}
            onPointerDownOutside={(event) => {
              if (restartingState.phase !== "timeout") event.preventDefault()
            }}
            onInteractOutside={(event) => {
              if (restartingState.phase !== "timeout") event.preventDefault()
            }}
            className="sm:max-w-[460px]"
          >
            <DialogHeader>
              <DialogTitle className="flex items-start gap-2.5">
                {restartingState.phase === "restarting" ? (
                  <RefreshCwIcon
                    className="mt-0.5 size-5 shrink-0 text-primary motion-safe:animate-spin"
                    aria-hidden
                  />
                ) : (
                  <AlertCircleIcon className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden />
                )}
                <span>
                  {restartingState.phase === "restarting"
                    ? t("overlayUpdatingTitle", { version: restartingState.targetVersion })
                    : t("overlayTimeoutTitle")}
                </span>
              </DialogTitle>
              <DialogDescription>
                {restartingState.phase === "restarting"
                  ? t("overlayUpdatingDesc")
                  : t("overlayTimeoutDesc")}
              </DialogDescription>
            </DialogHeader>

            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2">
              <code className="min-w-0 flex-1 truncate font-mono text-caption text-foreground">
                {restartingState.command}
              </code>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="shrink-0"
                aria-label={tServer("updates.copyCommand")}
                onClick={() => void copyCommand(restartingState.command)}
              >
                <CopyIcon className="size-3.5" aria-hidden />
              </Button>
            </div>

            {restartingState.phase === "timeout" && (
              <DialogFooter className="flex-wrap">
                <Button type="button" variant="secondary" onClick={dismissRestartOverlay}>
                  {tCommon("close")}
                </Button>
                <Button type="button" variant="default" onClick={retryReconnect}>
                  {t("reloadPageCta")}
                </Button>
              </DialogFooter>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
