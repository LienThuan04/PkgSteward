import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"

function createFixture(t, vi = { section: { title: "Tiêu đề" } }) {
  // Keep the fixture under the app so the copied checker can resolve its dependencies.
  const fixtureDir = join(import.meta.dirname, "..", "test-results")
  mkdirSync(fixtureDir, { recursive: true })
  const root = mkdtempSync(join(fixtureDir, "catalog-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const script = join(root, "scripts", "check-messages.mjs")
  const messages = join(root, "messages")
  mkdirSync(join(root, "scripts"))
  mkdirSync(join(root, "i18n"))
  mkdirSync(messages)
  copyFileSync(new URL("./check-messages.mjs", import.meta.url), script)
  writeFileSync(
    join(root, "i18n", "config.ts"),
    'export const locales = ["vi", "en"] as const\nexport const defaultLocale = "vi"\n',
  )
  writeFileSync(join(messages, "vi.json"), JSON.stringify(vi))

  return (en, { malformedFile } = {}) => {
    if (en !== undefined) writeFileSync(join(messages, "en.json"), JSON.stringify(en))
    if (malformedFile) writeFileSync(join(messages, malformedFile), '{"section":')
    const result = spawnSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--disable-warning=ExperimentalWarning",
        "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
        script,
      ],
      { encoding: "utf8", timeout: 5000 },
    )
    assert.equal(result.error, undefined)
    return result
  }
}

test("fails when a configured locale has no catalog file", (t) => {
  const result = createFixture(t)()
  assert.equal(result.status, 1)
  assert.match(result.stderr, /missing.+messages\/en\.json/i)
})

test("names the catalog with invalid JSON syntax", (t) => {
  for (const malformedFile of ["vi.json", "en.json"]) {
    const check = createFixture(t)
    const result = check({}, { malformedFile })
    assert.equal(result.status, 1)
    assert.ok(result.stderr.includes("Invalid JSON in messages/" + malformedFile))
    assert.match(result.stderr, /Unexpected end of JSON input/)
  }
})

test("reports every malformed ICU message across both catalogs in one run", (t) => {
  const check = createFixture(t, {
    section: {
      title: "Item count: {count",
      summary: "Valid: {count}",
      group: { label: "{name" },
    },
  })
  const result = check({
    section: {
      title: "Valid: {count}",
      summary: "{total",
      group: { label: "{item" },
    },
  })
  assert.equal(result.status, 1)
  const diagnostics = result.stderr.split(/\r?\n/).filter((line) => line.startsWith("Invalid ICU message"))
  assert.equal(diagnostics.length, 4, result.stderr)
  assert.match(diagnostics[0], /messages\/vi\.json at "section\.title"/)
  assert.match(diagnostics[1], /messages\/vi\.json at "section\.group\.label"/)
  assert.match(diagnostics[2], /messages\/en\.json at "section\.summary"/)
  assert.match(diagnostics[3], /messages\/en\.json at "section\.group\.label"/)
})

test("accepts valid ICU plurals, rich text, and quoted syntax characters", (t) => {
  const messages = {
    section: {
      title: "{count, plural, one {<strong># item</strong>} other {<strong># items</strong>}} '{example}'",
      manager: "Use '<name>@<exact version>'",
    },
  }
  const result = createFixture(t, messages)(messages)
  assert.equal(result.status, 0, result.stderr)
})

test("rejects translation values that are neither text nor a namespace", (t) => {
  const check = createFixture(t)
  for (const title of [5, true, null, ["Array"]]) {
    const result = check({ section: { title } })
    assert.equal(result.status, 1, JSON.stringify(title))
    assert.match(result.stderr, /en\.json.*section\.title/)
  }
})

test("rejects a catalog whose root is not a message object", (t) => {
  const check = createFixture(t, [])
  const result = check({})
  assert.equal(result.status, 1)
  assert.match(result.stderr, /vi\.json.*message object/)
})

test("rejects literal dots inside message keys", (t) => {
  const check = createFixture(t)
  for (const messages of [{ "section.title": "Flat" }, { section: { "group.title": "Nested" } }]) {
    const result = check(messages)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /en\.json.*section\.(?:group\.)?title.*dot/)
  }
})

test("rejects message and namespace conflicts with the default catalog", (t) => {
  const check = createFixture(t)
  for (const [messages, path] of [
    [{ section: { title: {} } }, /en\.json.*section\.title.*vi\.json/],
    [{ section: "Text" }, /en\.json.*"section".*vi\.json/],
  ]) {
    const result = check(messages)
    assert.equal(result.status, 1)
    assert.match(result.stderr, path)
  }
})

test("warns about missing keys and fails for extra keys", (t) => {
  const check = createFixture(t)
  const missing = check({})
  assert.equal(missing.status, 0, missing.stderr)
  assert.match(missing.stdout, /section\.title/)

  const emptyNamespace = check({ section: {} })
  assert.equal(emptyNamespace.status, 0, emptyNamespace.stderr)
  assert.match(emptyNamespace.stdout, /section\.title/)

  const extra = check({ section: { title: "Title" }, extra: "Unexpected key" })
  assert.equal(extra.status, 1)
  assert.match(extra.stdout, /\bextra\b/)
})

test("rejects internal engineering jargon and hardcoded developer paths in message values", (t) => {
  const forbiddenCases = [
    ["internal-tier", "Local Plugin Policy (Tier B)"],
    ["internal-module", "Validated by PathGuard and ScannerModule before NpmRunner runs."],
    ["internal-runner-slug", "Runner actions (npm-runner) cannot be undone automatically."],
    ["hot-reload-jargon", "Applies immediately (hot-reload) without restart."],
    ["hot-reload-vi", "Các cấu hình được nạp động và đổi nóng ngay lập tức."],
    ["electron-reference", "Optimized for future Electron window."],
    ["payload-jargon", "The submitted settings payload is invalid."],
    ["raw-env-var", "Custom scan roots (SCAN_ROOT_PATHS) and PKGSTEWARD_DATA_DIR override."],
    ["hardcoded-dev-path", "D:\\Coding\\MyPlugins\\my-plugin"],
    ["hardcoded-dev-path", "D:/Coding/Projects"],
    ["hardcoded-dev-path", "C:\\Users\\lient (sample)"],
  ]

  for (const [ruleId, badText] of forbiddenCases) {
    const check = createFixture(t, { section: { title: "Tiêu đề hợp lệ", item: badText } })
    const result = check({ section: { title: "Valid title", item: "Plain message" } })
    assert.equal(result.status, 1, `Expected failure for rule ${ruleId}: ${badText}`)
    assert.match(result.stderr, new RegExp(ruleId))
    assert.match(result.stderr, /messages\/vi\.json at "section\.item"/)
  }

  // Also checks non-default catalog (en.json) AND allows normal key names with clean values
  const checkEn = createFixture(t, {
    errorCodes: { PAYLOAD_TOO_LARGE: "Dữ liệu vượt quá giới hạn dung lượng." },
    effect: { "hot-reload": "Áp dụng ngay" },
  })
  const cleanResult = checkEn({
    errorCodes: { PAYLOAD_TOO_LARGE: "The uploaded file exceeds the size limit." },
    effect: { "hot-reload": "Applies immediately" },
  })
  assert.equal(cleanResult.status, 0, cleanResult.stderr)

  const dirtyEn = checkEn({
    errorCodes: { PAYLOAD_TOO_LARGE: "The uploaded payload exceeds the limit." },
    effect: { "hot-reload": "Applies immediately" },
  })
  assert.equal(dirtyEn.status, 1)
  assert.match(dirtyEn.stderr, /payload-jargon.*messages\/en\.json at "errorCodes\.PAYLOAD_TOO_LARGE"/)
})
