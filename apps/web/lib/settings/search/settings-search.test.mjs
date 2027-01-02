import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { SETTINGS_CATEGORIES } from "./settings-registry.ts"
import {
  getHighlightSegments,
  groupSettingsResults,
  normalizeSearchText,
  searchSettings,
  SETTINGS_SEARCH_SECTIONS,
} from "./settings-search.ts"
import { resolveShortcuts } from "../../shortcuts/shortcut-registry.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SETTINGS_COMPONENTS_DIR = path.resolve(__dirname, "../../../components/features/settings")

function collectTsxFiles(dir) {
  const files = []
  for (const entry of readdirSync(dir)) {
    const fullPath = path.join(dir, entry)
    const st = statSync(fullPath)
    if (st.isDirectory()) {
      files.push(...collectTsxFiles(fullPath))
    } else if (entry.endsWith(".tsx")) {
      files.push(fullPath)
    }
  }
  return files
}

function makeSampleSections() {
  const overrides = {
    "appearance.wallpaper": {
      title: "Hình nền động",
      description: "Chọn hình nền tích hợp hoặc tải lên video/ảnh riêng",
      categoryLabel: "Giao diện",
    },
    "accessibility.presets": {
      title: "Mẫu trợ năng nhanh",
      description: "Áp dụng nhanh bộ thiết lập dễ đọc hoặc tối ưu bàn phím",
      categoryLabel: "Trợ năng",
    },
    "accessibility.vision": {
      title: "Hiển thị, Tương phản & Dễ đọc",
      description: "Giảm trong suốt, tăng tương phản viền, gạch chân liên kết",
      categoryLabel: "Trợ năng",
    },
    "accessibility.navigation": {
      title: "Định hướng & Phím tắt",
      description: "Hiển thị đường dẫn vị trí trang (Breadcrumbs)",
      categoryLabel: "Trợ năng",
    },
    "behavior.general": {
      title: "Ngôn ngữ & Thời gian",
      description: "Chọn ngôn ngữ hiển thị và cách định dạng thời gian trong toàn ứng dụng",
      categoryLabel: "Chung",
    },
    "behavior.workflow": {
      title: "Luồng làm việc & Điều hướng",
      description: "Tùy biến trải nghiệm khi chuyển trang hoặc quay lại cửa sổ ứng dụng",
      categoryLabel: "Chung",
    },
    "runtime.shell": {
      title: "Terminal mặc định",
      description: "Chọn shell dòng lệnh dùng khi chạy script hoặc lệnh trong dự án",
      categoryLabel: "Dự án & Quét",
    },
    "backup.reset": {
      title: "Đặt lại mặc định",
      description: "Khôi phục tùy chọn về trạng thái ban đầu",
      categoryLabel: "Sao lưu & Khôi phục",
    },
    "server.running": {
      title: "Máy chủ đang chạy",
      description: "Địa chỉ 127.0.0.1, cổng, chế độ và phiên bản",
      categoryLabel: "Cập nhật & Giới thiệu",
    },
    "server.updates": {
      title: "Phiên bản & Cập nhật",
      description: "Kiểm tra và theo dõi bản phát hành PkgSteward mới qua npm hoặc GitHub Releases",
      categoryLabel: "Cập nhật & Giới thiệu",
    },
    "shortcuts.table": {
      title: "Danh sách tổ hợp phím",
      description: "Tìm kiếm, ghi lại và đặt lại phím tắt",
      categoryLabel: "Shortcuts",
    },
  }

  return SETTINGS_SEARCH_SECTIONS.map((def) => ({
    ...def,
    title: overrides[def.id]?.title ?? def.id,
    description: overrides[def.id]?.description ?? `Description for ${def.id}`,
    categoryLabel: overrides[def.id]?.categoryLabel ?? def.categoryId,
  }))
}

test("normalizeSearchText folds Vietnamese diacritics and đ/Đ cleanly", () => {
  assert.equal(normalizeSearchText("Hình nền động"), "hinh nen dong")
  assert.equal(normalizeSearchText("Ngôn ngữ"), "ngon ngu")
  assert.equal(normalizeSearchText("Đặt lại mặc định"), "dat lai mac dinh")
  assert.equal(normalizeSearchText("  Cài   Đặt  "), "cai dat")
})

test("searchSettings handles empty query, Vietnamese diacritic-insensitive match, multi-token AND, and ranking", () => {
  const sections = makeSampleSections()

  const empty = searchSettings({ query: "   ", sections })
  assert.equal(empty.totalMatches, 0)
  assert.deepEqual(empty.items, [])
  assert.deepEqual(empty.countsByCategory, {})

  const wallpaper = searchSettings({ query: "hinh nen", sections })
  assert.equal(wallpaper.items[0]?.sectionId, "appearance.wallpaper")

  const locale = searchSettings({ query: "ngon ngu", sections })
  assert.equal(locale.items[0]?.sectionId, "behavior.general")

  const reset = searchSettings({ query: "dat lai", sections })
  assert.equal(reset.items[0]?.sectionId, "backup.reset")
  assert.equal(reset.items[0]?.advancedOnly, false)

  const shellHit = searchSettings({ query: "powershell", sections })
  assert.equal(shellHit.items[0]?.sectionId, "runtime.shell")
  assert.equal(shellHit.items[0]?.advancedOnly, false)

  const multiTokenMiss = searchSettings({ query: "hinh nen powershell", sections })
  assert.equal(multiTokenMiss.totalMatches, 0)

  const multiTokenHit = searchSettings({ query: "may chu port", sections })
  assert.equal(multiTokenHit.items[0]?.sectionId, "server.running")
  assert.equal(multiTokenHit.items[0]?.advancedOnly, false)
})

test("searchSettings ranks title prefix ahead of description match and preserves category counts under categoryFilter", () => {
  const sections = [
    {
      id: "behavior.workflow",
      categoryId: "behavior",
      keywords: [],
      title: "Workflow",
      description: "Contains theme word only in description",
      categoryLabel: "Behavior",
    },
    {
      id: "appearance.theme",
      categoryId: "appearance",
      keywords: ["color"],
      title: "Theme presets",
      description: "Choose light or dark mode",
      categoryLabel: "Appearance",
    },
  ]

  const unfiltered = searchSettings({ query: "theme", sections })
  assert.deepEqual(
    unfiltered.items.map((item) => item.sectionId),
    ["appearance.theme", "behavior.workflow"],
  )
  assert.equal(unfiltered.totalMatches, 2)
  assert.deepEqual(unfiltered.countsByCategory, { appearance: 1, behavior: 1 })

  const filtered = searchSettings({
    query: "theme",
    sections,
    categoryFilter: "behavior",
  })
  assert.deepEqual(
    filtered.items.map((item) => item.sectionId),
    ["behavior.workflow"],
  )
  assert.equal(filtered.totalMatches, 2)
  assert.deepEqual(filtered.countsByCategory, { appearance: 1, behavior: 1 })
})

test("searchSettings matches shortcut entries by title and active/default combo and groups in SETTINGS_CATEGORIES order", () => {
  const sections = makeSampleSections()
  const resolved = resolveShortcuts({
    enabled: true,
    bindings: { "view.toggleTheme": "ctrl+alt+t" },
  })
  const shortcuts = resolved.map((shortcut) => ({
    shortcut,
    title:
      shortcut.id === "view.toggleTheme"
        ? "Chuyển sáng / tối"
        : shortcut.id === "app.openSettings"
          ? "Mở cài đặt"
          : shortcut.id,
    description: `Run ${shortcut.id}`,
    categoryLabel: "Shortcuts",
  }))

  const byCustomCombo = searchSettings({ query: "ctrl+alt+t", sections, shortcuts })
  assert.equal(byCustomCombo.items[0]?.kind, "shortcut")
  assert.equal(byCustomCombo.items[0]?.shortcutId, "view.toggleTheme")

  const byDefaultCombo = searchSettings({ query: "ctrl+,", sections, shortcuts })
  assert.ok(
    byDefaultCombo.items.some(
      (item) => item.kind === "shortcut" && item.shortcutId === "app.openSettings",
    ),
  )

  const byMacSymbol = searchSettings({ query: "⌘ ,", sections, shortcuts, isMac: true })
  assert.ok(
    byMacSymbol.items.some(
      (item) => item.kind === "shortcut" && item.shortcutId === "app.openSettings",
    ),
  )

  const multi = searchSettings({ query: "shortcuts", sections, shortcuts })
  const groups = groupSettingsResults([
    {
      kind: "section",
      id: "section:endpoints.registries",
      sectionId: "endpoints.registries",
      categoryId: "endpoints",
      categoryLabel: "Network & Sources",
      title: "Registries",
      description: "",
      advancedOnly: true,
      requiresSnapshot: false,
      score: 50,
    },
    ...multi.items,
    {
      kind: "section",
      id: "section:behavior.general",
      sectionId: "behavior.general",
      categoryId: "behavior",
      categoryLabel: "General",
      title: "Language & Time",
      description: "",
      advancedOnly: false,
      requiresSnapshot: false,
      score: 50,
    },
  ])
  assert.equal(groups[0]?.categoryId, "behavior")
  assert.equal(groups[groups.length - 1]?.categoryId, "endpoints")
})

test("getHighlightSegments preserves original characters across NFC, NFD, đ/Đ, multi-token, and overlap", () => {
  assert.deepEqual(getHighlightSegments("Hình nền", "hinh"), [
    { text: "Hình", match: true },
    { text: " nền", match: false },
  ])

  const nfd = "Hình nền".normalize("NFD")
  const nfdSegs = getHighlightSegments(nfd, "hinh")
  assert.equal(nfdSegs.map((s) => s.text).join(""), nfd)
  assert.equal(nfdSegs[0]?.match, true)
  assert.equal(nfdSegs[0]?.text.normalize("NFC"), "Hình")

  assert.deepEqual(getHighlightSegments("Đặt lại mặc định", "dat dinh"), [
    { text: "Đặt", match: true },
    { text: " lại mặc ", match: false },
    { text: "định", match: true },
  ])

  // Overlapping matches merge into one highlight span
  assert.deepEqual(getHighlightSegments("settings", "set etti"), [
    { text: "setti", match: true },
    { text: "ngs", match: false },
  ])

  assert.deepEqual(getHighlightSegments("Plain text", ""), [{ text: "Plain text", match: false }])
  assert.deepEqual(getHighlightSegments("Plain text", "xyz"), [{ text: "Plain text", match: false }])
})

test("SETTINGS_SEARCH_SECTIONS has unique valid IDs and matches data-settings-section attributes in settings components", () => {
  const validCategories = new Set(SETTINGS_CATEGORIES.map((c) => c.id))
  const seenIds = new Set()
  for (const def of SETTINGS_SEARCH_SECTIONS) {
    assert.ok(!seenIds.has(def.id), `Duplicate section id: ${def.id}`)
    seenIds.add(def.id)
    assert.ok(validCategories.has(def.categoryId), `Unknown categoryId: ${def.categoryId}`)
  }

  const foundIds = new Set()
  const attrRegex = /<Card[^>]*data-settings-section="([a-z]+\.[a-zA-Z]+)"/g
  for (const file of collectTsxFiles(SETTINGS_COMPONENTS_DIR)) {
    const content = readFileSync(file, "utf8")
    let match
    while ((match = attrRegex.exec(content)) !== null) {
      assert.ok(
        !foundIds.has(match[1]),
        `Duplicate data-settings-section="${match[1]}" in ${file}`,
      )
      foundIds.add(match[1])
    }
  }

  const expectedSorted = [...seenIds].sort()
  const actualSorted = [...foundIds].sort()
  assert.deepEqual(actualSorted, expectedSorted)
  assert.equal(expectedSorted.length, 35)

  const sections = makeSampleSections()
  const a11yHit = searchSettings({ query: "tro nang tuong phan", sections })
  assert.ok(
    a11yHit.items.some(
      (item) =>
        item.kind === "section" &&
        item.categoryId === "accessibility" &&
        item.advancedOnly === false,
    ),
  )

  const breadcrumbsHit = searchSettings({ query: "breadcrumbs duong dan", sections })
  assert.ok(
    breadcrumbsHit.items.some(
      (item) =>
        item.kind === "section" &&
        item.sectionId === "accessibility.navigation" &&
        item.advancedOnly === false,
    ),
  )
  const recoveryHit = searchSettings({ query: "recovery khoi phuc", sections })
  assert.ok(
    recoveryHit.items.some(
      (item) =>
        item.kind === "section" &&
        item.sectionId === "backup.recoveryLimits" &&
        item.advancedOnly === true,
    ),
  )

  const updatesHit = searchSettings({ query: "cap nhat update", sections })
  assert.equal(updatesHit.items[0]?.kind, "section")
  assert.equal(updatesHit.items[0]?.sectionId, "server.updates")
  assert.equal(updatesHit.items[0]?.advancedOnly, false)
  assert.equal(
    updatesHit.items.some((item) => item.kind === "section" && item.sectionId === "behavior.workflow"),
    false,
  )

  const pathsHit = searchSettings({ query: "settings.json paths", sections })
  assert.ok(
    pathsHit.items.some(
      (item) =>
        item.kind === "section" &&
        item.sectionId === "server.systemPaths" &&
        item.advancedOnly === true,
    ),
  )

  for (const layoutQuery of [
    "floating pill",
    "vien thuoc",
    "dock",
    "bottombar",
    "sidebar-right",
    "thanh duoi",
    "thanh ben phai",
  ]) {
    const layoutHit = searchSettings({ query: layoutQuery, sections })
    assert.ok(
      layoutHit.items.some(
        (item) =>
          item.kind === "section" &&
          item.sectionId === "appearance.layout" &&
          item.advancedOnly === false,
      ),
      `Expected query "${layoutQuery}" to match Basic-mode appearance.layout`,
    )
  }
})
