export type SettingsCategoryId =
  | "appearance"
  | "behavior"
  | "shortcuts"
  | "runtime"
  | "plugins"
  | "server"
  | "endpoints"
  | "backup"

export interface SettingsCategoryDefinition {
  id: SettingsCategoryId
  advancedOnly?: boolean
  keywords: readonly string[]
}

export const SETTINGS_CATEGORIES: readonly SettingsCategoryDefinition[] = [
  {
    id: "appearance",
    keywords: ["theme", "font", "wallpaper", "liquid glass", "giao diện", "chủ đề", "hình nền"],
  },
  {
    id: "behavior",
    keywords: ["locale", "shell", "pagination", "hành vi", "ngôn ngữ", "phân trang"],
  },
  {
    id: "shortcuts",
    keywords: ["shortcuts", "keybindings", "hotkey", "phím tắt", "tổ hợp phím"],
  },
  {
    id: "runtime",
    keywords: ["scan", "depth", "timeout", "quét", "thư mục gốc"],
  },
  {
    id: "plugins",
    keywords: ["plugin", "extension", "tiện ích", "kho mở rộng"],
  },
  {
    id: "server",
    advancedOnly: true,
    keywords: ["server", "address", "port", "mode", "version", "paths", "máy chủ", "địa chỉ", "cổng", "phiên bản", "đường dẫn"],
  },
  {
    id: "endpoints",
    advancedOnly: true,
    keywords: ["registry", "github", "advisory", "nguồn ngoài", "liên kết"],
  },
  {
    id: "backup",
    advancedOnly: true,
    keywords: ["export", "import", "reset", "sao lưu", "khôi phục"],
  },
]

const CATEGORY_MAP = new Map<SettingsCategoryId, SettingsCategoryDefinition>(
  SETTINGS_CATEGORIES.map((category) => [category.id, category]),
)

export function isSettingsCategoryId(value: unknown): value is SettingsCategoryId {
  return typeof value === "string" && CATEGORY_MAP.has(value as SettingsCategoryId)
}

export function resolveSettingsCategory(
  requested: unknown,
  advancedMode: boolean,
): SettingsCategoryId {
  if (!isSettingsCategoryId(requested)) return "appearance"
  const def = CATEGORY_MAP.get(requested)
  if (!def) return "appearance"
  if (def.advancedOnly && !advancedMode) return "appearance"
  return def.id
}
