import { test } from "node:test"
import assert from "node:assert/strict"
import {
  MAX_DASHBOARD_WIDGETS,
  PLUGIN_DASHBOARD_WIDGET_METRICS,
  PLUGIN_DASHBOARD_WIDGET_ROUTES,
  resolveActiveDashboardWidgets,
} from "./plugin-dashboard-widgets.ts"

const baseMetrics = {
  scannedProjects: 12,
  detectedEcosystemProjects: 4,
  ecosystemCounts: { python: 3, rust: 1 },
  pluginCleanupRules: 2,
  orphanNodeModules: 1,
  activePlugins: 2,
}

test("PLUGIN_DASHBOARD_WIDGET_METRICS and ROUTES match supported allowlists", () => {
  assert.deepEqual(PLUGIN_DASHBOARD_WIDGET_METRICS, [
    "scanned_projects",
    "detected_ecosystem_projects",
    "plugin_cleanup_rules",
    "orphan_node_modules",
    "active_plugins",
  ])
  assert.ok(PLUGIN_DASHBOARD_WIDGET_ROUTES.includes("/"))
  assert.ok(PLUGIN_DASHBOARD_WIDGET_ROUTES.includes("/cleanup"))
  assert.equal(MAX_DASHBOARD_WIDGETS, 6)
})

test("resolveActiveDashboardWidgets returns empty when master switch or local discovery is disabled", () => {
  const discovered = [
    {
      id: "py-kit",
      name: "Py Kit",
      enabled: true,
      capabilities: ["dashboard-widget"],
      contributes: {
        dashboardWidgets: [
          { id: "py-count", title: "Python apps", metric: "detected_ecosystem_projects", ecosystem: "python" },
        ],
      },
    },
  ]
  assert.deepEqual(
    resolveActiveDashboardWidgets({ pluginsEnabled: false, allowLocalPlugins: true, discovered }, baseMetrics),
    [],
  )
  assert.deepEqual(
    resolveActiveDashboardWidgets({ pluginsEnabled: true, allowLocalPlugins: false, discovered }, baseMetrics),
    [],
  )
  assert.deepEqual(resolveActiveDashboardWidgets(null, baseMetrics), [])
})

test("resolveActiveDashboardWidgets resolves metrics, ecosystem scoping, allowlisted routes, dedupe, and max cap", () => {
  const catalog = {
    pluginsEnabled: true,
    allowLocalPlugins: true,
    discovered: [
      {
        id: "disabled-plugin",
        name: "Disabled",
        enabled: false,
        capabilities: ["dashboard-widget"],
        contributes: {
          dashboardWidgets: [{ id: "w1", title: "Skip", metric: "scanned_projects" }],
        },
      },
      {
        id: "no-cap-plugin",
        name: "No Cap",
        enabled: true,
        capabilities: ["project-analyzer"],
        contributes: {
          dashboardWidgets: [{ id: "w2", title: "Skip Cap", metric: "scanned_projects" }],
        },
      },
      {
        id: "py-kit",
        name: "Py Kit",
        enabled: true,
        capabilities: ["dashboard-widget"],
        contributes: {
          dashboardWidgets: [
            {
              id: "py-projects",
              title: "Python Projects",
              description: "Detected alongside workspaces",
              metric: "detected_ecosystem_projects",
              ecosystem: "Python",
              href: "/cleanup",
              ctaLabel: "Review cleanup",
            },
            {
              id: "py-projects",
              title: "Duplicate Ignored",
              metric: "scanned_projects",
            },
            {
              id: "bad-route",
              title: "Untrusted Route",
              metric: "orphan_node_modules",
              href: "https://example.com",
            },
            {
              id: "bad-metric",
              title: "Invalid Metric",
              metric: "arbitrary_exec",
            },
          ],
        },
      },
      {
        id: "extra-kit",
        name: "Extra Kit",
        enabled: true,
        capabilities: ["dashboard-widget"],
        contributes: {
          dashboardWidgets: [
            { id: "w1", title: "W1", metric: "scanned_projects", href: "/" },
            { id: "w2", title: "W2", metric: "plugin_cleanup_rules" },
            { id: "w3", title: "W3", metric: "active_plugins" },
            { id: "w4", title: "W4", metric: "detected_ecosystem_projects" },
            { id: "w5", title: "W5 Capped Out", metric: "scanned_projects" },
          ],
        },
      },
    ],
  }

  const widgets = resolveActiveDashboardWidgets(catalog, baseMetrics)
  assert.equal(widgets.length, 6)
  assert.deepEqual(widgets[0], {
    key: "py-kit:py-projects",
    id: "py-projects",
    pluginId: "py-kit",
    pluginName: "Py Kit",
    title: "Python Projects",
    description: "Detected alongside workspaces",
    metric: "detected_ecosystem_projects",
    ecosystem: "python",
    value: 3,
    href: "/cleanup",
    ctaLabel: "Review cleanup",
  })
  assert.deepEqual(widgets[1], {
    key: "py-kit:bad-route",
    id: "bad-route",
    pluginId: "py-kit",
    pluginName: "Py Kit",
    title: "Untrusted Route",
    description: null,
    metric: "orphan_node_modules",
    ecosystem: null,
    value: 1,
    href: null,
    ctaLabel: null,
  })
  assert.deepEqual(widgets.slice(2).map((w) => [w.id, w.value]), [
    ["w1", 12],
    ["w2", 2],
    ["w3", 2],
    ["w4", 4],
  ])
})
