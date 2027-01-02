import { SETTINGS_CATEGORIES, type SettingsCategoryId } from "./settings-registry.ts"
import { formatComboTokens } from "../../shortcuts/shortcut-keys.ts"
import type { ResolvedShortcut, ShortcutId } from "../../shortcuts/shortcut-registry.ts"

export type SettingsSearchSectionId =
  | "appearance.preview"
  | "appearance.theme"
  | "appearance.surface"
  | "appearance.text"
  | "appearance.wallpaper"
  | "appearance.typography"
  | "appearance.layout"
  | "accessibility.presets"
  | "accessibility.vision"
  | "accessibility.motionAndFocus"
  | "accessibility.navigation"
  | "behavior.general"
  | "behavior.workflow"
  | "behavior.pagination"
  | "shortcuts.overview"
  | "shortcuts.table"
  | "runtime.scanRoots"
  | "runtime.shell"
  | "runtime.limits"
  | "plugins.foundation"
  | "plugins.store"
  | "plugins.quickInstall"
  | "plugins.security"
  | "plugins.discovered"
  | "plugins.trash"
  | "server.running"
  | "server.updates"
  | "server.systemPaths"
  | "endpoints.registries"
  | "endpoints.sources"
  | "backup.export"
  | "backup.import"
  | "backup.reset"
  | "backup.recoveryLimits"
  | "backup.activityHistory"

export interface SettingsSearchSectionDefinition {
  id: SettingsSearchSectionId
  categoryId: SettingsCategoryId
  advancedOnly?: boolean
  requiresSnapshot?: boolean
  keywords: readonly string[]
}

export interface ResolvedSettingsSection extends SettingsSearchSectionDefinition {
  title: string
  description: string
  categoryLabel: string
}

export interface ResolvedShortcutSearchEntry {
  shortcut: ResolvedShortcut
  title: string
  description: string
  categoryLabel: string
}

export type SettingsSearchResult =
  | {
      kind: "section"
      id: string
      sectionId: SettingsSearchSectionId
      categoryId: SettingsCategoryId
      categoryLabel: string
      title: string
      description: string
      advancedOnly: boolean
      requiresSnapshot: boolean
      score: number
    }
  | {
      kind: "shortcut"
      id: string
      sectionId: "shortcuts.table"
      shortcutId: ShortcutId
      categoryId: "shortcuts"
      categoryLabel: string
      title: string
      description: string
      combo: string | null
      source: ResolvedShortcut["source"]
      advancedOnly: false
      requiresSnapshot: false
      score: number
    }

export interface SettingsSearchOutput {
  items: SettingsSearchResult[]
  allItems: SettingsSearchResult[]
  countsByCategory: Partial<Record<SettingsCategoryId, number>>
  totalMatches: number
}

export interface SettingsSearchGroup {
  categoryId: SettingsCategoryId
  categoryLabel: string
  items: SettingsSearchResult[]
}

export interface HighlightSegment {
  text: string
  match: boolean
}

export const SETTINGS_SEARCH_SECTIONS: readonly SettingsSearchSectionDefinition[] = [
  {
    id: "behavior.general",
    categoryId: "behavior",
    keywords: [
      "general",
      "locale",
      "language",
      "vietnamese",
      "english",
      "date format",
      "time",
      "timestamp",
      "chung",
      "ngôn ngữ",
      "tiếng việt",
      "định dạng ngày",
      "thời gian",
    ],
  },
  {
    id: "behavior.workflow",
    categoryId: "behavior",
    keywords: [
      "workflow",
      "auto refresh",
      "focus",
      "confirm navigation",
      "design system",
      "tự làm mới",
      "xác nhận điều hướng",
      "luồng làm việc",
    ],
  },
  {
    id: "behavior.pagination",
    categoryId: "behavior",
    advancedOnly: true,
    keywords: [
      "pagination",
      "page size",
      "rows",
      "list",
      "phân trang",
      "số dòng",
    ],
  },
  {
    id: "appearance.preview",
    categoryId: "appearance",
    keywords: ["preview", "live", "sample", "xem trước", "thử nghiệm"],
  },
  {
    id: "appearance.theme",
    categoryId: "appearance",
    keywords: [
      "theme",
      "dark",
      "light",
      "system",
      "preset",
      "palette",
      "accent",
      "color",
      "giao diện",
      "chủ đề",
      "sáng",
      "tối",
      "màu nhấn",
      "bảng màu",
    ],
  },
  {
    id: "appearance.surface",
    categoryId: "appearance",
    keywords: [
      "surface",
      "glass",
      "liquid glass",
      "frosted",
      "crystal",
      "solid",
      "blur",
      "opacity",
      "translucency",
      "translucent",
      "chất liệu",
      "bề mặt",
      "kính mờ",
      "độ mờ",
      "độ trong suốt",
    ],
  },
  {
    id: "appearance.text",
    categoryId: "appearance",
    keywords: [
      "text",
      "color",
      "readability",
      "contrast",
      "shadow",
      "legibility",
      "màu chữ",
      "chữ",
      "độ tương phản",
      "dễ đọc",
      "bóng chữ",
    ],
  },
  {
    id: "appearance.wallpaper",
    categoryId: "appearance",
    requiresSnapshot: true,
    keywords: [
      "wallpaper",
      "background",
      "video",
      "image",
      "media",
      "dimmer",
      "blur",
      "hình nền",
      "ảnh nền",
      "nền",
      "động",
    ],
  },
  {
    id: "appearance.typography",
    categoryId: "appearance",
    keywords: [
      "font",
      "mono",
      "monospace",
      "size",
      "zoom",
      "scale",
      "line height",
      "typography",
      "phông chữ",
      "cỡ chữ",
      "thu phóng",
      "giãn dòng",
    ],
  },
  {
    id: "appearance.layout",
    categoryId: "appearance",
    keywords: [
      "layout",
      "sidebar",
      "sidebar-right",
      "right sidebar",
      "topbar",
      "bottombar",
      "bottom bar",
      "navigation",
      "header",
      "header style",
      "bar style",
      "floating",
      "floating pill",
      "pill",
      "dock",
      "runner dock",
      "thanh dưới",
      "thanh bên phải",
      "viên thuốc",
      "radius",
      "density",
      "width",
      "collapsed",
      "bố cục",
      "thanh bên",
      "thanh trên",
      "thanh nổi",
      "viên thuốc",
      "thanh tiêu đề",
      "thanh trạng thái",
      "thanh lệnh",
      "vùng dưới",
      "bo góc",
      "bo tròn",
      "mật độ",
      "chiều rộng",
    ],
  },
  {
    id: "accessibility.presets",
    categoryId: "accessibility",
    keywords: [
      "accessibility",
      "a11y",
      "preset",
      "easy reading",
      "low stimulation",
      "keyboard",
      "reset",
      "trợ năng",
      "mẫu nhanh",
      "dễ đọc",
      "giảm kích thích",
    ],
  },
  {
    id: "accessibility.vision",
    categoryId: "accessibility",
    keywords: [
      "contrast",
      "high contrast",
      "reduce transparency",
      "glass",
      "underline links",
      "links",
      "readable spacing",
      "font scale",
      "line height",
      "tương phản",
      "giảm trong suốt",
      "gạch chân liên kết",
      "giãn cách chữ",
      "cỡ chữ",
    ],
  },
  {
    id: "accessibility.motionAndFocus",
    categoryId: "accessibility",
    keywords: [
      "reduced motion",
      "motion",
      "animation",
      "focus",
      "focus ring",
      "target size",
      "hit area",
      "44px",
      "chuyển động",
      "viền focus",
      "vùng bấm",
    ],
  },
  {
    id: "accessibility.navigation",
    categoryId: "accessibility",
    keywords: [
      "breadcrumbs",
      "breadcrumb",
      "trail",
      "navigation",
      "shortcuts",
      "đường dẫn",
      "điều hướng",
      "phím tắt",
    ],
  },
  {
    id: "shortcuts.overview",
    categoryId: "shortcuts",
    keywords: [
      "shortcuts",
      "keybindings",
      "hotkey",
      "enable",
      "cheatsheet",
      "reset all",
      "phím tắt",
      "bật tắt",
      "bảng phím tắt",
      "đặt lại phím tắt",
    ],
  },
  {
    id: "shortcuts.table",
    categoryId: "shortcuts",
    keywords: [
      "shortcuts",
      "keybindings",
      "record",
      "edit",
      "unbind",
      "conflict",
      "override",
      "tổ hợp phím",
      "ghi phím",
      "chỉnh sửa",
      "gỡ gán",
    ],
  },
  {
    id: "runtime.scanRoots",
    categoryId: "runtime",
    requiresSnapshot: true,
    keywords: [
      "projects",
      "scan",
      "roots",
      "folders",
      "directories",
      "drives",
      "dự án",
      "quét",
      "thư mục gốc",
      "ổ đĩa",
    ],
  },
  {
    id: "runtime.shell",
    categoryId: "runtime",
    requiresSnapshot: true,
    keywords: [
      "shell",
      "powershell",
      "cmd",
      "terminal",
      "console",
      "runner",
      "scripts",
      "dòng lệnh",
      "terminal mặc định",
    ],
  },
  {
    id: "runtime.limits",
    categoryId: "runtime",
    advancedOnly: true,
    requiresSnapshot: true,
    keywords: [
      "depth",
      "timeout",
      "limits",
      "max scan depth",
      "npm timeout",
      "độ sâu",
      "thời gian chờ",
      "giới hạn",
    ],
  },
  {
    id: "plugins.foundation",
    categoryId: "plugins",
    keywords: [
      "plugins",
      "extensions",
      "enable",
      "restore defaults",
      "tiện ích",
      "mở rộng",
      "khôi phục mặc định",
    ],
  },
  {
    id: "plugins.store",
    categoryId: "plugins",
    keywords: [
      "store",
      "catalog",
      "browse",
      "install",
      "ecosystem",
      "wallpaper",
      "theme",
      "kho tiện ích",
      "danh mục",
      "hệ sinh thái",
      "cài đặt",
    ],
  },
  {
    id: "plugins.quickInstall",
    categoryId: "plugins",
    keywords: [
      "install",
      "zip",
      "tgz",
      "url",
      "github",
      "local",
      "folder",
      "upload",
      "file",
      "cài nhanh",
      "tải lên",
      "thư mục cục bộ",
    ],
  },
  {
    id: "plugins.security",
    categoryId: "plugins",
    advancedOnly: true,
    keywords: [
      "security",
      "plugins dir",
      "harness",
      "registry",
      "registries",
      "allowlist",
      "bảo mật",
      "thư mục tiện ích",
    ],
  },
  {
    id: "plugins.discovered",
    categoryId: "plugins",
    keywords: [
      "discovered",
      "installed",
      "manifest",
      "invalid",
      "uninstall",
      "đã phát hiện",
      "đã cài",
      "gỡ cài đặt",
    ],
  },
  {
    id: "plugins.trash",
    categoryId: "plugins",
    keywords: [
      "trash",
      "rollback",
      "restore",
      "recover",
      "removed",
      "thùng rác",
      "hoàn nguyên",
      "khôi phục",
    ],
  },
  {
    id: "backup.export",
    categoryId: "backup",
    keywords: [
      "export",
      "download",
      "backup",
      "json",
      "xuất",
      "sao lưu",
      "tải xuống",
    ],
  },
  {
    id: "backup.import",
    categoryId: "backup",
    keywords: [
      "import",
      "upload",
      "restore",
      "json",
      "nhập",
      "khôi phục",
    ],
  },
  {
    id: "backup.reset",
    categoryId: "backup",
    keywords: [
      "reset",
      "defaults",
      "factory",
      "clear",
      "đặt lại",
      "mặc định",
    ],
  },
  {
    id: "backup.recoveryLimits",
    categoryId: "backup",
    advancedOnly: true,
    requiresSnapshot: true,
    keywords: [
      "recovery",
      "limits",
      "trash",
      "rollback",
      "audit",
      "explorer",
      "timeout",
      "history",
      "giới hạn",
      "khôi phục",
      "thùng rác",
      "nhật ký",
    ],
  },
  {
    id: "backup.activityHistory",
    categoryId: "backup",
    keywords: [
      "activity",
      "history",
      "audit",
      "log",
      "recycle bin",
      "undo",
      "redo",
      "lịch sử",
      "hoạt động",
      "thùng rác",
      "hoàn tác",
    ],
  },
  {
    id: "server.updates",
    categoryId: "server",
    requiresSnapshot: true,
    keywords: [
      "updates",
      "update check",
      "check updates",
      "auto update",
      "auto check",
      "startup",
      "about",
      "version",
      "release",
      "npm",
      "github",
      "check now",
      "cập nhật",
      "giới thiệu",
      "phiên bản mới",
      "kiểm tra cập nhật",
      "tự động kiểm tra",
      "khởi động",
      "phát hành",
    ],
  },
  {
    id: "server.running",
    categoryId: "server",
    requiresSnapshot: true,
    keywords: [
      "server",
      "running",
      "address",
      "port",
      "mode",
      "version",
      "127.0.0.1",
      "about",
      "máy chủ",
      "địa chỉ",
      "cổng",
      "phiên bản",
      "giới thiệu",
    ],
  },
  {
    id: "server.systemPaths",
    categoryId: "server",
    advancedOnly: true,
    requiresSnapshot: true,
    keywords: [
      "paths",
      "data dir",
      "cache",
      "logs",
      "settings.json",
      "đường dẫn",
      "dữ liệu",
      "nhật ký",
    ],
  },
  {
    id: "endpoints.registries",
    categoryId: "endpoints",
    advancedOnly: true,
    keywords: [
      "network",
      "registry",
      "npm registry",
      "yarn registry",
      "npm web",
      "hosts",
      "mirror",
      "mạng",
      "nguồn gói",
      "máy chủ gói",
    ],
  },
  {
    id: "endpoints.sources",
    categoryId: "endpoints",
    advancedOnly: true,
    keywords: [
      "network",
      "github",
      "codeload",
      "advisory",
      "security",
      "sources",
      "endpoints",
      "urls",
      "mạng",
      "nguồn ngoài",
      "liên kết",
    ],
  },
]

const CATEGORY_ORDER = new Map<SettingsCategoryId, number>(
  SETTINGS_CATEGORIES.map((category, index) => [category.id, index]),
)

export function normalizeSearchText(value: string): string {
  return value
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

export function tokenizeSearchQuery(query: string): string[] {
  const normalized = normalizeSearchText(query)
  if (!normalized) return []
  const tokens: string[] = []
  const seen = new Set<string>()
  for (const part of normalized.split(" ")) {
    if (!part || seen.has(part)) continue
    seen.add(part)
    tokens.push(part)
  }
  return tokens
}

function buildNormalizedIndex(text: string): {
  normalized: string
  starts: number[]
  ends: number[]
} {
  let normalized = ""
  const starts: number[] = []
  const ends: number[] = []

  let index = 0
  while (index < text.length) {
    const codePoint = text.codePointAt(index)!
    const step = codePoint > 0xffff ? 2 : 1
    const nextIndex = index + step
    const char = String.fromCodePoint(codePoint)
    const piece = char
      .replace(/[đĐ]/g, "d")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()

    if (piece.length === 0) {
      if (ends.length > 0) {
        ends[ends.length - 1] = nextIndex
      }
    } else {
      for (let i = 0; i < piece.length; i += 1) {
        normalized += piece[i]
        starts.push(index)
        ends.push(nextIndex)
      }
    }

    index = nextIndex
  }

  return { normalized, starts, ends }
}

export function getHighlightSegments(text: string, query: string): HighlightSegment[] {
  if (!text) return []
  const tokens = tokenizeSearchQuery(query)
  if (tokens.length === 0) return [{ text, match: false }]

  const { normalized, starts, ends } = buildNormalizedIndex(text)
  if (!normalized) return [{ text, match: false }]

  const ranges: Array<[number, number]> = []
  for (const token of tokens) {
    if (token.length === 0) continue
    let fromIndex = 0
    while (fromIndex <= normalized.length - token.length) {
      const hit = normalized.indexOf(token, fromIndex)
      if (hit === -1) break
      const origStart = starts[hit]
      const origEnd = ends[hit + token.length - 1]
      if (origStart !== undefined && origEnd !== undefined && origEnd > origStart) {
        ranges.push([origStart, origEnd])
      }
      fromIndex = hit + Math.max(1, token.length)
    }
  }

  if (ranges.length === 0) return [{ text, match: false }]

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: Array<[number, number]> = [ranges[0]]
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = merged[merged.length - 1]
    const curr = ranges[i]
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1])
    } else {
      merged.push([curr[0], curr[1]])
    }
  }

  const segments: HighlightSegment[] = []
  let cursor = 0
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), match: false })
    }
    segments.push({ text: text.slice(start, end), match: true })
    cursor = end
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), match: false })
  }
  return segments
}

function scoreToken(
  token: string,
  titleNorm: string,
  titleWords: readonly string[],
  keywordsNorm: readonly string[],
  comboNorms: readonly string[],
  categoryNorm: string,
  descriptionNorm: string,
  idNorm: string,
): number {
  if (titleNorm === token) return 100
  if (titleNorm.startsWith(token)) return 80
  if (titleWords.some((word) => word.startsWith(token))) return 60
  if (titleNorm.includes(token)) return 45
  if (
    keywordsNorm.some((kw) => kw === token || kw.startsWith(token)) ||
    comboNorms.some((combo) => combo === token || combo.startsWith(token))
  ) {
    return 40
  }
  if (
    keywordsNorm.some((kw) => kw.includes(token)) ||
    comboNorms.some((combo) => combo.includes(token)) ||
    idNorm.includes(token)
  ) {
    return 30
  }
  if (categoryNorm.includes(token)) return 20
  if (descriptionNorm.includes(token)) return 10
  return 0
}

function scoreCandidate(
  tokens: readonly string[],
  fullQuery: string,
  titleNorm: string,
  keywordsNorm: readonly string[],
  comboNorms: readonly string[],
  categoryNorm: string,
  descriptionNorm: string,
  idNorm: string,
): number | null {
  const titleWords = titleNorm.split(" ").filter(Boolean)
  let total = 0
  for (const token of tokens) {
    const score = scoreToken(
      token,
      titleNorm,
      titleWords,
      keywordsNorm,
      comboNorms,
      categoryNorm,
      descriptionNorm,
      idNorm,
    )
    if (score === 0) return null
    total += score
  }
  if (tokens.length > 1 && titleNorm.includes(fullQuery)) {
    total += 25
  }
  return total
}

export function searchSettings(input: {
  query: string
  sections: readonly ResolvedSettingsSection[]
  shortcuts?: readonly ResolvedShortcutSearchEntry[]
  categoryFilter?: SettingsCategoryId | "all"
  isMac?: boolean
}): SettingsSearchOutput {
  const tokens = tokenizeSearchQuery(input.query)
  if (tokens.length === 0) {
    return {
      items: [],
      allItems: [],
      countsByCategory: {},
      totalMatches: 0,
    }
  }

  const fullQuery = normalizeSearchText(input.query)
  const scored: Array<{ result: SettingsSearchResult; kindOrder: number; order: number }> = []

  input.sections.forEach((section, index) => {
    const score = scoreCandidate(
      tokens,
      fullQuery,
      normalizeSearchText(section.title),
      section.keywords.map((kw) => normalizeSearchText(kw)),
      [],
      normalizeSearchText(section.categoryLabel),
      normalizeSearchText(section.description),
      normalizeSearchText(section.id),
    )
    if (score === null) return
    scored.push({
      result: {
        kind: "section",
        id: `section:${section.id}`,
        sectionId: section.id,
        categoryId: section.categoryId,
        categoryLabel: section.categoryLabel,
        title: section.title,
        description: section.description,
        advancedOnly: Boolean(section.advancedOnly),
        requiresSnapshot: Boolean(section.requiresSnapshot),
        score,
      },
      kindOrder: 0,
      order: index,
    })
  })

  ;(input.shortcuts ?? []).forEach((entry, index) => {
    const { shortcut } = entry
    const comboCandidates: string[] = []
    if (shortcut.combo) {
      const tokensList = formatComboTokens(shortcut.combo, { isMac: input.isMac })
      comboCandidates.push(
        normalizeSearchText(shortcut.combo),
        normalizeSearchText(tokensList.join(" ")),
        normalizeSearchText(tokensList.join("+")),
      )
    }
    const defaultTokens = formatComboTokens(shortcut.defaultCombo, { isMac: input.isMac })
    comboCandidates.push(
      normalizeSearchText(shortcut.defaultCombo),
      normalizeSearchText(defaultTokens.join(" ")),
      normalizeSearchText(defaultTokens.join("+")),
    )

    const score = scoreCandidate(
      tokens,
      fullQuery,
      normalizeSearchText(entry.title),
      shortcut.keywords.map((kw) => normalizeSearchText(kw)),
      comboCandidates,
      normalizeSearchText(entry.categoryLabel),
      normalizeSearchText(entry.description),
      normalizeSearchText(shortcut.id),
    )
    if (score === null) return
    scored.push({
      result: {
        kind: "shortcut",
        id: `shortcut:${shortcut.id}`,
        sectionId: "shortcuts.table",
        shortcutId: shortcut.id,
        categoryId: "shortcuts",
        categoryLabel: entry.categoryLabel,
        title: entry.title,
        description: entry.description,
        combo: shortcut.combo,
        source: shortcut.source,
        advancedOnly: false,
        requiresSnapshot: false,
        score,
      },
      kindOrder: 1,
      order: index,
    })
  })

  scored.sort((a, b) => {
    if (b.result.score !== a.result.score) return b.result.score - a.result.score
    if (a.kindOrder !== b.kindOrder) return a.kindOrder - b.kindOrder
    return a.order - b.order
  })

  const allItems = scored.map((entry) => entry.result)
  const countsByCategory: Partial<Record<SettingsCategoryId, number>> = {}
  for (const item of allItems) {
    countsByCategory[item.categoryId] = (countsByCategory[item.categoryId] ?? 0) + 1
  }

  const filter = input.categoryFilter ?? "all"
  const items = filter === "all" ? allItems : allItems.filter((item) => item.categoryId === filter)

  return {
    items,
    allItems,
    countsByCategory,
    totalMatches: allItems.length,
  }
}

export function groupSettingsResults(
  items: readonly SettingsSearchResult[],
): SettingsSearchGroup[] {
  const byCategory = new Map<SettingsCategoryId, SettingsSearchResult[]>()
  for (const item of items) {
    const existing = byCategory.get(item.categoryId)
    if (existing) existing.push(item)
    else byCategory.set(item.categoryId, [item])
  }

  return Array.from(byCategory.entries())
    .sort((a, b) => (CATEGORY_ORDER.get(a[0]) ?? 999) - (CATEGORY_ORDER.get(b[0]) ?? 999))
    .map(([categoryId, groupItems]) => ({
      categoryId,
      categoryLabel: groupItems[0]?.categoryLabel ?? categoryId,
      items: groupItems,
    }))
}
