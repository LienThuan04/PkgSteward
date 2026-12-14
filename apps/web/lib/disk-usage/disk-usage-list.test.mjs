import { test } from "node:test"
import assert from "node:assert/strict"
import {
  BUILD_CACHE_DIR_NAMES,
  diskCleanupHref,
  diskSizeKind,
  diskUsageHref,
  findOwningScannedProject,
  sortDiskRows,
} from "./disk-usage-list.ts"

// Dữ liệu TEST trong file này không phải yêu cầu nghiệp vụ.
const row = (name, path, sizeBytes) => ({
  name, path, sizeBytes, kind: "directory", canonicalPath: path, aliases: [],
  state: sizeBytes === null ? "pending" : "complete", fileCount: null, reason: null,
})

test("size descending with zero and null", () => {
  const rows = [row("TEST-a", "a", null), row("TEST-b", "b", 0), row("TEST-c", "c", 20), row("TEST-d", "d", 3)]
  assert.deepEqual(sortDiskRows(rows, "vi").map(({ sizeBytes }) => sizeBytes), [20, 3, 0, null])
})

test("locale tie path stable", () => {
  for (const locale of ["vi", "en", "sv"]) {
    for (const size of [5, null]) {
      const rows = [row("TEST-ä", "b", size), row("TEST-z", "a", size), row("TEST-ä", "a", size)]
      const expected = [...rows].sort((a, b) => a.name.localeCompare(b.name, locale) || a.path.localeCompare(b.path, locale))
      assert.deepEqual(sortDiskRows(rows, locale), expected)
    }
  }
})

test("sort immutable", () => {
  const rows = Object.freeze([Object.freeze(row("TEST-low", "a", 0)), Object.freeze(row("TEST-high", "b", 4))])
  const sorted = sortDiskRows(rows, "vi")
  assert.notEqual(sorted, rows)
  assert.equal(rows[0].sizeBytes, 0)
  assert.equal(sorted[0], rows[1])
})

test("href round trips Windows Unicode path", () => {
  for (const path of ["D:\\TEST\\Thư mục # & +%?\\node_modules", "\\\\TEST-server\\ổ đĩa\\dự án"]) {
    for (const view of ["directory", "packages"]) {
      const href = diskUsageHref(path, view)
      const url = new URL(href, "http://localhost")
      assert.equal(url.pathname, "/disk-usage")
      assert.equal(url.hash, "")
      assert.equal(url.searchParams.get("path"), path)
      assert.equal(url.searchParams.get("view"), view)
      assert.equal([...url.searchParams].length, 2)
    }
  }
})

test("partial never displayed as exact", () => {
  for (const partial of [false, true]) assert.equal(diskSizeKind(null, partial), "pending")
  for (const size of [0, 1, Number.MAX_SAFE_INTEGER]) {
    assert.equal(diskSizeKind(size, true), "lower_bound")
    assert.equal(diskSizeKind(size, false), "exact")
  }
})

test("findOwningScannedProject resolves case-insensitive Windows, trailing slash, monorepo longest prefix, and avoids sibling collisions", () => {
  const projects = [
    { path: "D:\\TEST\\mono\\" },
    { path: "D:\\TEST\\mono\\apps\\web" },
    { path: "D:\\TEST\\app" },
  ]
  assert.equal(findOwningScannedProject("d:/test/app/node_modules", projects), projects[2])
  assert.equal(findOwningScannedProject("D:\\TEST\\APP", projects), projects[2])
  assert.equal(findOwningScannedProject("D:\\TEST\\app2\\node_modules", projects), null)
  assert.equal(findOwningScannedProject("D:\\TEST\\mono\\apps\\web\\.next\\cache", projects), projects[1])
  assert.equal(findOwningScannedProject("D:\\TEST\\mono\\packages\\core\\.turbo", projects), projects[0])
})

test("diskCleanupHref covers node_modules and all 15 BUILD_CACHE_DIR_NAMES while excluding build_output dist/build/out", () => {
  assert.equal(BUILD_CACHE_DIR_NAMES.length, 15)

  const ownedModules = diskCleanupHref(row("node_modules", "D:\\TEST\\app\\node_modules", 10), "D:\\TEST\\app")
  const ownedUrl = new URL(ownedModules, "http://localhost")
  assert.equal(ownedUrl.pathname, "/cleanup")
  assert.equal(ownedUrl.searchParams.get("target"), "D:\\TEST\\app")
  assert.equal(ownedUrl.searchParams.get("preset"), "all-node-modules")

  const orphanModules = diskCleanupHref(row("node_modules", "D:\\TEST\\orphan\\node_modules", 10), null)
  const orphanUrl = new URL(orphanModules, "http://localhost")
  assert.equal(orphanUrl.pathname, "/cleanup")
  assert.equal(orphanUrl.searchParams.get("target"), null)
  assert.equal(orphanUrl.searchParams.get("preset"), "deep-clean")

  for (const cacheDir of BUILD_CACHE_DIR_NAMES) {
    const href = diskCleanupHref(row(cacheDir.toUpperCase(), `D:\\TEST\\app\\${cacheDir}`, 10), "D:\\TEST\\app")
    assert.ok(href, `expected href for cache dir ${cacheDir}`)
    const url = new URL(href, "http://localhost")
    assert.equal(url.pathname, "/cleanup")
    assert.equal(url.searchParams.get("target"), "D:\\TEST\\app")
    assert.equal(url.searchParams.get("preset"), "build-caches")
  }

  for (const excluded of ["dist", "build", "out", "src"]) {
    assert.equal(diskCleanupHref(row(excluded, `D:\\TEST\\app\\${excluded}`, 10), "D:\\TEST\\app"), null)
  }
  assert.equal(diskCleanupHref({ kind: "file", name: "node_modules" }, "D:\\TEST\\app"), null)
})
