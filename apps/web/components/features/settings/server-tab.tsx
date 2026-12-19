"use client"

import { CopyIcon } from "lucide-react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { SettingsSnapshot } from "@/lib/settings/types"

export function ServerTab({ snapshot }: { snapshot: SettingsSnapshot }) {
  const t = useTranslations("settings.server")
  const running = snapshot.runningServer
  const paths = snapshot.systemPaths

  const copyValue = async (val: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(val)
      toast.success(successMessage)
    } catch {
      toast.error(t("copyFailed"))
    }
  }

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

  return (
    <div className="flex flex-col gap-6">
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
    </div>
  )
}
