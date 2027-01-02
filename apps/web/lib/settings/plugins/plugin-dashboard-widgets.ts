import type {
  PluginDashboardWidgetMetric,
  PluginDashboardWidgetRoute,
  PluginsCatalog,
} from "../types.ts"

export const PLUGIN_DASHBOARD_WIDGET_METRICS = [
  "scanned_projects",
  "detected_ecosystem_projects",
  "plugin_cleanup_rules",
  "orphan_node_modules",
  "active_plugins",
] as const

export const PLUGIN_DASHBOARD_WIDGET_ROUTES = [
  "/",
  "/cleanup",
  "/disk-usage",
  "/files",
  "/global-packages",
  "/node-runtime",
  "/settings",
] as const

export const MAX_DASHBOARD_WIDGETS = 6

export interface DashboardWidgetMetricsSnapshot {
  scannedProjects: number
  detectedEcosystemProjects: number
  ecosystemCounts?: Readonly<Record<string, number>>
  pluginCleanupRules: number
  orphanNodeModules: number
  activePlugins: number
}

export interface ResolvedDashboardWidget {
  key: string
  id: string
  pluginId: string
  pluginName: string
  title: string
  description: string | null
  metric: PluginDashboardWidgetMetric
  ecosystem: string | null
  value: number
  href: PluginDashboardWidgetRoute | null
  ctaLabel: string | null
}

function isSupportedMetric(value: unknown): value is PluginDashboardWidgetMetric {
  return (
    typeof value === "string" &&
    PLUGIN_DASHBOARD_WIDGET_METRICS.includes(value as PluginDashboardWidgetMetric)
  )
}

function resolveAllowedRoute(value: unknown): PluginDashboardWidgetRoute | null {
  return typeof value === "string" &&
    PLUGIN_DASHBOARD_WIDGET_ROUTES.includes(value as PluginDashboardWidgetRoute)
    ? (value as PluginDashboardWidgetRoute)
    : null
}

function resolveMetricValue(
  metric: PluginDashboardWidgetMetric,
  ecosystem: string | null,
  metrics: DashboardWidgetMetricsSnapshot,
): number {
  switch (metric) {
    case "scanned_projects":
      return metrics.scannedProjects
    case "detected_ecosystem_projects":
      return ecosystem !== null
        ? (metrics.ecosystemCounts?.[ecosystem] ?? 0)
        : metrics.detectedEcosystemProjects
    case "plugin_cleanup_rules":
      return metrics.pluginCleanupRules
    case "orphan_node_modules":
      return metrics.orphanNodeModules
    case "active_plugins":
      return metrics.activePlugins
  }
}

/** Resolves validated declarative dashboard widgets from active, capability-authorized plugins. */
export function resolveActiveDashboardWidgets(
  catalog:
    | Pick<PluginsCatalog, "pluginsEnabled" | "allowLocalPlugins" | "discovered">
    | null
    | undefined,
  metrics: DashboardWidgetMetricsSnapshot,
): ResolvedDashboardWidget[] {
  if (!catalog || !catalog.pluginsEnabled || !catalog.allowLocalPlugins) {
    return []
  }

  const resolved: ResolvedDashboardWidget[] = []
  const seenKeys = new Set<string>()

  for (const plugin of catalog.discovered) {
    if (!plugin.enabled || !plugin.capabilities.includes("dashboard-widget")) {
      continue
    }
    const items = plugin.contributes?.dashboardWidgets ?? []
    for (const item of items) {
      if (!isSupportedMetric(item.metric)) continue
      const key = `${plugin.id}:${item.id}`
      if (seenKeys.has(key)) continue
      seenKeys.add(key)

      const normalizedEcosystem =
        typeof item.ecosystem === "string" && item.ecosystem.trim() !== ""
          ? item.ecosystem.trim().toLowerCase()
          : null
      const href = resolveAllowedRoute(item.href)
      const ctaLabel =
        href && typeof item.ctaLabel === "string" && item.ctaLabel.trim() !== ""
          ? item.ctaLabel.trim()
          : null
      const description =
        typeof item.description === "string" && item.description.trim() !== ""
          ? item.description.trim()
          : null

      resolved.push({
        key,
        id: item.id,
        pluginId: plugin.id,
        pluginName: plugin.name,
        title: item.title,
        description,
        metric: item.metric,
        ecosystem: normalizedEcosystem,
        value: resolveMetricValue(item.metric, normalizedEcosystem, metrics),
        href,
        ctaLabel,
      })
      if (resolved.length >= MAX_DASHBOARD_WIDGETS) {
        return resolved
      }
    }
  }

  return resolved
}
