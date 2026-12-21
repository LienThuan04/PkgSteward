import { PKGSTEWARD_DEFAULTS } from "../config/pkgsteward-defaults.ts"
import {
  formatComboTokens,
  keyboardEventToCombo,
  normalizeShortcutCombo,
  validateAssignableCombo,
} from "./shortcut-keys.ts"

export type ShortcutCategory = "navigation" | "settingsView" | "pageActions"

export type ShortcutId =
  | "app.openSettings"
  | "app.openShortcutsSettings"
  | "app.showShortcutsHelp"
  | "view.toggleSidebar"
  | "view.toggleTheme"
  | "view.toggleLocale"
  | "nav.projects"
  | "nav.diskUsage"
  | "nav.cleanup"
  | "nav.globalPackages"
  | "nav.nodeRuntime"
  | "nav.designSystem"
  | "page.focusSearch"
  | "page.refresh"

export interface ShortcutDefinition {
  id: ShortcutId
  category: ShortcutCategory
  defaultCombo: string
  allowInInput: boolean
  devOnly?: boolean
  keywords: readonly string[]
}

export interface ShortcutsSettings {
  enabled: boolean
  bindings: Record<string, string | null>
}

export interface ResolvedShortcut extends ShortcutDefinition {
  combo: string | null
  source: "default" | "custom" | "unbound"
  isModified: boolean
}

export type ShortcutFilterMode = "all" | ShortcutCategory | "custom" | "unbound"

export const SHORTCUT_CATEGORIES: readonly ShortcutCategory[] = [
  "settingsView",
  "navigation",
  "pageActions",
]

const DEFAULT_COMBOS = PKGSTEWARD_DEFAULTS.shortcuts.defaults

export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
  {
    id: "app.openSettings",
    category: "settingsView",
    defaultCombo: DEFAULT_COMBOS["app.openSettings"],
    allowInInput: true,
    keywords: ["settings", "preferences", "cài đặt", "tuỳ chỉnh", "modal"],
  },
  {
    id: "app.openShortcutsSettings",
    category: "settingsView",
    defaultCombo: DEFAULT_COMBOS["app.openShortcutsSettings"],
    allowInInput: true,
    keywords: ["shortcuts", "keybindings", "phím tắt", "cài đặt phím tắt"],
  },
  {
    id: "app.showShortcutsHelp",
    category: "settingsView",
    defaultCombo: DEFAULT_COMBOS["app.showShortcutsHelp"],
    allowInInput: false,
    keywords: ["help", "cheatsheet", "bảng phím tắt", "trợ giúp", "tra cứu"],
  },
  {
    id: "view.toggleSidebar",
    category: "settingsView",
    defaultCombo: DEFAULT_COMBOS["view.toggleSidebar"],
    allowInInput: true,
    keywords: ["sidebar", "navigation", "thanh bên", "thu gọn", "bố cục"],
  },
  {
    id: "view.toggleTheme",
    category: "settingsView",
    defaultCombo: DEFAULT_COMBOS["view.toggleTheme"],
    allowInInput: false,
    keywords: ["theme", "dark", "light", "giao diện", "sáng", "tối"],
  },
  {
    id: "view.toggleLocale",
    category: "settingsView",
    defaultCombo: DEFAULT_COMBOS["view.toggleLocale"],
    allowInInput: false,
    keywords: ["language", "locale", "ngôn ngữ", "tiếng việt", "english"],
  },
  {
    id: "nav.projects",
    category: "navigation",
    defaultCombo: DEFAULT_COMBOS["nav.projects"],
    allowInInput: false,
    keywords: ["projects", "home", "dự án", "trang chủ"],
  },
  {
    id: "nav.diskUsage",
    category: "navigation",
    defaultCombo: DEFAULT_COMBOS["nav.diskUsage"],
    allowInInput: false,
    keywords: ["disk", "usage", "size", "dung lượng", "ổ đĩa"],
  },
  {
    id: "nav.cleanup",
    category: "navigation",
    defaultCombo: DEFAULT_COMBOS["nav.cleanup"],
    allowInInput: false,
    keywords: ["cleanup", "delete", "node_modules", "dọn dẹp"],
  },
  {
    id: "nav.globalPackages",
    category: "navigation",
    defaultCombo: DEFAULT_COMBOS["nav.globalPackages"],
    allowInInput: false,
    keywords: ["global", "packages", "npm", "pnpm", "yarn", "gói global"],
  },
  {
    id: "nav.nodeRuntime",
    category: "navigation",
    defaultCombo: DEFAULT_COMBOS["nav.nodeRuntime"],
    allowInInput: false,
    keywords: ["node", "runtime", "nvm", "fnm", "volta", "môi trường node"],
  },
  {
    id: "nav.designSystem",
    category: "navigation",
    defaultCombo: DEFAULT_COMBOS["nav.designSystem"],
    allowInInput: false,
    devOnly: true,
    keywords: ["design system", "tokens", "ui", "style guide"],
  },
  {
    id: "page.focusSearch",
    category: "pageActions",
    defaultCombo: DEFAULT_COMBOS["page.focusSearch"],
    allowInInput: true,
    keywords: ["search", "find", "filter", "tìm kiếm", "lọc"],
  },
  {
    id: "page.refresh",
    category: "pageActions",
    defaultCombo: DEFAULT_COMBOS["page.refresh"],
    allowInInput: true,
    keywords: ["refresh", "reload", "scan", "làm mới", "tải lại"],
  },
]

const DEFINITION_BY_ID = new Map<ShortcutId, ShortcutDefinition>(
  SHORTCUT_DEFINITIONS.map((def) => [def.id, def]),
)

export const DEFAULT_SHORTCUTS_SETTINGS: Readonly<ShortcutsSettings> = {
  enabled: PKGSTEWARD_DEFAULTS.shortcuts.enabled,
  bindings: {},
}

export function isKnownShortcutId(id: string): id is ShortcutId {
  return DEFINITION_BY_ID.has(id as ShortcutId)
}

export function sanitizeShortcutsSettings(raw: unknown): ShortcutsSettings {
  const defaultEnabled = PKGSTEWARD_DEFAULTS.shortcuts.enabled
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { enabled: defaultEnabled, bindings: {} }
  }
  const record = raw as Record<string, unknown>
  const enabled = typeof record.enabled === "boolean" ? record.enabled : defaultEnabled
  const bindings: Record<string, string | null> = {}
  const seenCombos = new Set<string>()

  if (
    record.bindings &&
    typeof record.bindings === "object" &&
    !Array.isArray(record.bindings)
  ) {
    const rawBindings = record.bindings as Record<string, unknown>
    for (const id of Object.getOwnPropertyNames(rawBindings)) {
      if (!isKnownShortcutId(id)) continue
      const rawValue = rawBindings[id]
      if (rawValue === null) {
        bindings[id] = null
        continue
      }
      const validated = validateAssignableCombo(rawValue)
      if (!validated.ok || seenCombos.has(validated.combo)) continue
      seenCombos.add(validated.combo)
      bindings[id] = validated.combo
    }
  }

  return { enabled, bindings }
}

export function shortcutsEquals(a: ShortcutsSettings, b: ShortcutsSettings): boolean {
  if (a.enabled !== b.enabled) return false
  const keysA = Object.keys(a.bindings).sort()
  const keysB = Object.keys(b.bindings).sort()
  if (keysA.length !== keysB.length) return false
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i]
    if (key !== keysB[i]) return false
    if (a.bindings[key] !== b.bindings[key]) return false
  }
  return true
}

export function resolveShortcuts(
  settings: ShortcutsSettings,
  options?: { includeDevOnly?: boolean },
): ResolvedShortcut[] {
  const includeDevOnly = options?.includeDevOnly ?? true
  const sanitized = sanitizeShortcutsSettings(settings)
  const claimedByExplicitOverride = new Set<string>()

  for (const [id, binding] of Object.entries(sanitized.bindings)) {
    if (binding !== null && isKnownShortcutId(id)) {
      claimedByExplicitOverride.add(binding)
    }
  }

  return SHORTCUT_DEFINITIONS.filter((def) => includeDevOnly || !def.devOnly).map((def) => {
    const hasOverride = Object.prototype.hasOwnProperty.call(sanitized.bindings, def.id)
    if (hasOverride) {
      const overrideVal = sanitized.bindings[def.id]
      if (overrideVal === null) {
        return {
          ...def,
          combo: null,
          source: "unbound",
          isModified: true,
        }
      }
      const validated = validateAssignableCombo(overrideVal)
      if (validated.ok) {
        const normalized = validated.combo
        const isDefault = normalized === def.defaultCombo
        return {
          ...def,
          combo: normalized,
          source: isDefault ? "default" : "custom",
          isModified: !isDefault,
        }
      }
    }

    // If another command explicitly claimed our default combo on disk/import, yield cleanly.
    if (claimedByExplicitOverride.has(def.defaultCombo)) {
      return {
        ...def,
        combo: null,
        source: "unbound",
        isModified: false,
      }
    }

    return {
      ...def,
      combo: def.defaultCombo,
      source: "default",
      isModified: false,
    }
  })
}

export function getActiveShortcutCombo(
  shortcuts: ShortcutsSettings | null | undefined,
  id: ShortcutId,
): string | null {
  if (!shortcuts || !shortcuts.enabled) return null
  return resolveShortcuts(shortcuts).find((item) => item.id === id)?.combo ?? null
}

export function findShortcutConflict(
  resolved: readonly ResolvedShortcut[],
  candidateCombo: string,
  excludeId?: ShortcutId,
): ResolvedShortcut | null {
  const normalized = normalizeShortcutCombo(candidateCombo)
  if (!normalized) return null
  return (
    resolved.find((item) => item.id !== excludeId && item.combo === normalized) ?? null
  )
}

export function buildBindingsForUpdate(
  currentBindings: Readonly<Record<string, string | null>>,
  targetId: ShortcutId,
  nextCombo: string | null | undefined,
  options?: { replaceConflictId?: ShortcutId | null },
): Record<string, string | null> {
  const def = DEFINITION_BY_ID.get(targetId)
  if (!def) return { ...currentBindings }

  const next: Record<string, string | null> = {}
  for (const [key, val] of Object.entries(currentBindings)) {
    if (!isKnownShortcutId(key)) continue
    if (val === null) {
      next[key] = null
      continue
    }
    const validated = validateAssignableCombo(val)
    if (validated.ok) next[key] = validated.combo
  }

  if (nextCombo === undefined) {
    delete next[targetId]
  } else if (nextCombo === null) {
    next[targetId] = null
  } else {
    const validated = validateAssignableCombo(nextCombo)
    if (!validated.ok) return next
    const normalized = validated.combo
    if (normalized === def.defaultCombo) {
      delete next[targetId]
    } else {
      next[targetId] = normalized
    }
    for (const otherId of Object.keys(next)) {
      if (otherId !== targetId && next[otherId] === normalized) {
        next[otherId] = null
      }
    }
  }

  const replaceId = options?.replaceConflictId
  if (replaceId && replaceId !== targetId && isKnownShortcutId(replaceId)) {
    next[replaceId] = null
  }

  return next
}

export function matchShortcutEvent(input: {
  shortcuts: ShortcutsSettings
  event: {
    key: string
    code?: string
    ctrlKey: boolean
    metaKey: boolean
    altKey: boolean
    shiftKey: boolean
  }
  repeat: boolean
  isComposing: boolean
  keyCode?: number
  isRecording: boolean
  hasOpenAlertDialog: boolean
  isModalBusy: boolean
  isEditableTarget: boolean
  pathname?: string | null
  includeDevOnly?: boolean
}): ShortcutId | null {
  if (!input.shortcuts.enabled) return null
  if (input.isRecording || input.repeat || input.isComposing || input.keyCode === 229) {
    return null
  }
  if (input.hasOpenAlertDialog || input.isModalBusy) {
    return null
  }

  const eventCombo = keyboardEventToCombo(input.event)
  if (!eventCombo) return null

  const resolved = resolveShortcuts(input.shortcuts, {
    includeDevOnly: input.includeDevOnly ?? false,
  })
  const matched = resolved.find((item) => item.combo === eventCombo)
  if (!matched) return null

  if (matched.id === "app.openSettings" && input.pathname === "/settings") {
    return null
  }

  const hasModifier = input.event.ctrlKey || input.event.metaKey || input.event.altKey
  if (input.isEditableTarget && (!matched.allowInInput || !hasModifier)) {
    return null
  }

  return matched.id
}

export function filterShortcuts(
  resolved: readonly ResolvedShortcut[],
  options: {
    query?: string
    mode?: ShortcutFilterMode
    keyComboFilter?: string | null
    labelsById?: Partial<Record<ShortcutId, { title?: string; description?: string; category?: string }>>
    isMac?: boolean
  },
): ResolvedShortcut[] {
  const mode = options.mode ?? "all"
  const normalizedKeyFilter = options.keyComboFilter
    ? normalizeShortcutCombo(options.keyComboFilter)
    : null
  const trimmedQuery = (options.query ?? "").trim().toLowerCase()

  return resolved.filter((item) => {
    if (mode === "custom" && !item.isModified) return false
    if (mode === "unbound" && item.source !== "unbound") return false
    if (
      mode !== "all" &&
      mode !== "custom" &&
      mode !== "unbound" &&
      item.category !== mode
    ) {
      return false
    }

    if (normalizedKeyFilter && item.combo !== normalizedKeyFilter) {
      return false
    }

    if (!trimmedQuery) return true

    const labelEntry = options.labelsById?.[item.id]
    const keycapsText = item.combo
      ? formatComboTokens(item.combo, { isMac: options.isMac }).join(" ").toLowerCase()
      : ""
    const haystack = [
      item.id.toLowerCase(),
      item.combo ?? "",
      item.defaultCombo,
      keycapsText,
      labelEntry?.title?.toLowerCase() ?? "",
      labelEntry?.description?.toLowerCase() ?? "",
      labelEntry?.category?.toLowerCase() ?? "",
      ...item.keywords.map((kw) => kw.toLowerCase()),
    ].join(" ")

    return haystack.includes(trimmedQuery)
  })
}
