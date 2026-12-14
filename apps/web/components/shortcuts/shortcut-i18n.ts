import type { ShortcutId } from "@/lib/shortcuts/shortcut-registry"

export const SHORTCUT_COMMAND_MESSAGE_KEYS = {
  "app.openSettings": "app_openSettings",
  "app.openShortcutsSettings": "app_openShortcutsSettings",
  "app.showShortcutsHelp": "app_showShortcutsHelp",
  "view.toggleSidebar": "view_toggleSidebar",
  "view.toggleTheme": "view_toggleTheme",
  "view.toggleLocale": "view_toggleLocale",
  "nav.projects": "nav_projects",
  "nav.diskUsage": "nav_diskUsage",
  "nav.cleanup": "nav_cleanup",
  "nav.globalPackages": "nav_globalPackages",
  "nav.nodeRuntime": "nav_nodeRuntime",
  "nav.designSystem": "nav_designSystem",
  "page.focusSearch": "page_focusSearch",
  "page.refresh": "page_refresh",
} as const satisfies Record<ShortcutId, string>
