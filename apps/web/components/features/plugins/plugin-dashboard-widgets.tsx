"use client"

import { useId, useMemo } from "react"
import { ArrowUpRightIcon, LayoutGridIcon } from "lucide-react"
import Link from "next/link"
import { useFormatter, useTranslations } from "next-intl"

import { useSettingsOptional } from "@/components/settings/settings-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  resolveActiveDashboardWidgets,
  type DashboardWidgetMetricsSnapshot,
} from "@/lib/settings/plugins/plugin-dashboard-widgets"

interface PluginDashboardWidgetsProps {
  scannedProjects: number
  detectedEcosystemProjects: number
  ecosystemCounts: Readonly<Record<string, number>>
  orphanNodeModules: number
}

export function PluginDashboardWidgets({
  scannedProjects,
  detectedEcosystemProjects,
  ecosystemCounts,
  orphanNodeModules,
}: PluginDashboardWidgetsProps) {
  const settings = useSettingsOptional()
  const catalog = settings?.snapshot?.plugins ?? null
  const t = useTranslations("settings.plugins.dashboardWidgets")
  const format = useFormatter()
  const headingId = useId()

  const widgets = useMemo(() => {
    if (!catalog) return []
    const enabledPlugins = catalog.discovered.filter((plugin) => plugin.enabled)
    const activePlugins = catalog.pluginsEnabled && catalog.allowLocalPlugins
      ? enabledPlugins.length
      : 0
    const pluginCleanupRules = catalog.pluginsEnabled && catalog.allowLocalPlugins
      ? enabledPlugins.reduce(
          (sum, plugin) =>
            plugin.capabilities.includes("cleanup-rule") &&
            (plugin.permissions ?? []).includes("cleanup-targets")
              ? sum + (plugin.contributes?.cleanupTargets?.length ?? 0)
              : sum,
          0,
        )
      : 0
    const metrics: DashboardWidgetMetricsSnapshot = {
      scannedProjects,
      detectedEcosystemProjects,
      ecosystemCounts,
      pluginCleanupRules,
      orphanNodeModules,
      activePlugins,
    }
    return resolveActiveDashboardWidgets(catalog, metrics)
  }, [
    catalog,
    detectedEcosystemProjects,
    ecosystemCounts,
    orphanNodeModules,
    scannedProjects,
  ])

  if (widgets.length === 0) return null

  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <LayoutGridIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h2 id={headingId} className="text-body-sm font-semibold text-foreground">
            {t("sectionTitle")}
          </h2>
        </div>
        <p className="text-caption text-muted-foreground">{t("sectionHint")}</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {widgets.map((widget) => (
          <article
            key={widget.key}
            className="flex min-w-0 flex-col justify-between gap-3 rounded-md border border-border bg-card p-4 text-card-foreground"
          >
            <header className="flex items-start justify-between gap-2">
              <h3 className="min-w-0 text-body-sm font-semibold text-foreground [overflow-wrap:anywhere]">
                {widget.title}
              </h3>
              <Badge
                variant="outline"
                title={t("fromPlugin", { plugin: widget.pluginName })}
                className="max-w-36 shrink-0 truncate"
              >
                {widget.pluginName}
              </Badge>
            </header>

            <div className="space-y-1">
              <p className="text-heading-lg tabular-nums text-foreground">
                {format.number(widget.value)}
              </p>
              <p className="text-caption font-medium text-muted-foreground">
                {t(`metrics.${widget.metric}`)}
              </p>
              {widget.description ? (
                <p className="text-caption text-muted-foreground [overflow-wrap:anywhere]">
                  {widget.description}
                </p>
              ) : null}
            </div>

            {widget.href ? (
              <footer className="pt-1">
                <Button asChild variant="outline" size="sm">
                  <Link href={widget.href} prefetch={false}>
                    {widget.ctaLabel ?? t("defaultCta")}
                    <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </footer>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  )
}
