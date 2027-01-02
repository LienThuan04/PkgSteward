export type SettingsCategoryId =
  | "appearance"
  | "accessibility"
  | "behavior"
  | "shortcuts"
  | "runtime"
  | "plugins"
  | "server"
  | "endpoints"
  | "backup"

export const DEFAULT_SETTINGS_CATEGORY: SettingsCategoryId = "behavior"

export interface SettingsCategoryDefinition {
  id: SettingsCategoryId
  advancedOnly?: boolean
  keywords: readonly string[]
}

export const SETTINGS_CATEGORIES: readonly SettingsCategoryDefinition[] = [
  {
    id: "behavior",
    keywords: ["general", "locale", "language", "date", "time", "pagination", "workflow", "chung", "ngôn ngữ", "thời gian", "phân trang", "hành vi"],
  },
  {
    id: "appearance",
    keywords: ["theme", "font", "wallpaper", "liquid glass", "giao diện", "chủ đề", "hình nền"],
  },
  {
    id: "accessibility",
    keywords: [
      "accessibility",
      "a11y",
      "contrast",
      "motion",
      "transparency",
      "focus",
      "underline",
      "target",
      "spacing",
      "breadcrumbs",
      "trợ năng",
      "tương phản",
      "chuyển động",
      "trong suốt",
      "gạch chân",
      "vùng bấm",
      "đường dẫn",
      "dễ đọc",
    ],
  },
  {
    id: "shortcuts",
    keywords: ["shortcuts", "keybindings", "hotkey", "phím tắt", "tổ hợp phím"],
  },
  {
    id: "runtime",
    keywords: ["projects", "scan", "roots", "depth", "timeout", "shell", "cmd", "powershell", "terminal", "dự án", "quét", "thư mục gốc", "dòng lệnh"],
  },
  {
    id: "plugins",
    keywords: ["plugin", "extension", "tiện ích", "kho mở rộng"],
  },
  {
    id: "backup",
    keywords: ["export", "import", "reset", "history", "activity", "sao lưu", "khôi phục", "lịch sử"],
  },
  {
    id: "server",
    keywords: ["updates", "about", "version", "release", "check now", "server", "address", "port", "mode", "paths", "cập nhật", "giới thiệu", "phiên bản", "máy chủ", "địa chỉ", "cổng", "đường dẫn"],
  },
  {
    id: "endpoints",
    advancedOnly: true,
    keywords: ["network", "registry", "github", "advisory", "sources", "mạng", "nguồn gói", "nguồn ngoài", "liên kết"],
  },
]

const CATEGORY_MAP = new Map<SettingsCategoryId, SettingsCategoryDefinition>(
  SETTINGS_CATEGORIES.map((category) => [category.id, category]),
)

const CATEGORY_ALIASES: Readonly<Record<string, SettingsCategoryId>> = {
  general: "behavior",
  a11y: "accessibility",
  "tro-nang": "accessibility",
  projects: "runtime",
  updates: "server",
  about: "server",
  network: "endpoints",
}

export function isSettingsCategoryId(value: unknown): value is SettingsCategoryId {
  return typeof value === "string" && CATEGORY_MAP.has(value as SettingsCategoryId)
}

export function normalizeSettingsCategoryId(value: unknown): SettingsCategoryId | null {
  if (typeof value !== "string") return null
  const normalized = value.trim().toLowerCase()
  if (!normalized) return null
  if (isSettingsCategoryId(normalized)) return normalized
  return CATEGORY_ALIASES[normalized] ?? null
}

export function resolveSettingsCategory(
  requested: unknown,
  advancedMode: boolean,
): SettingsCategoryId {
  const normalized = normalizeSettingsCategoryId(requested)
  if (!normalized) return DEFAULT_SETTINGS_CATEGORY
  const def = CATEGORY_MAP.get(normalized)
  if (!def) return DEFAULT_SETTINGS_CATEGORY
  if (def.advancedOnly && !advancedMode) return DEFAULT_SETTINGS_CATEGORY
  return def.id
}
