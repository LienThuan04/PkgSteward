import { test } from "node:test"
import assert from "node:assert/strict"

import { buildBreadcrumbItems, extractPathBasename } from "./breadcrumbs.ts"

test("extractPathBasename handles Windows, POSIX, trailing separators, and roots cleanly", () => {
  assert.equal(extractPathBasename(null), null)
  assert.equal(extractPathBasename("   "), null)
  assert.equal(extractPathBasename("D:\\Coding\\PkgSteward"), "PkgSteward")
  assert.equal(extractPathBasename("D:\\Coding\\PkgSteward\\"), "PkgSteward")
  assert.equal(extractPathBasename("/home/dev/projects/my-app/"), "my-app")
  assert.equal(extractPathBasename("D:\\"), "D:")
  assert.equal(extractPathBasename("/"), "/")
})

test("buildBreadcrumbItems renders contextual trails for dashboard routes and project sub-routes", () => {
  assert.deepEqual(buildBreadcrumbItems("/"), [
    { id: "root", href: null, labelKey: "projects", current: true },
  ])

  assert.deepEqual(buildBreadcrumbItems("/disk-usage"), [
    { id: "root", href: "/", labelKey: "projects", current: false },
    { id: "disk-usage", href: null, labelKey: "diskUsage", current: true },
  ])

  assert.deepEqual(buildBreadcrumbItems("/disk-usage/"), [
    { id: "root", href: "/", labelKey: "projects", current: false },
    { id: "disk-usage", href: null, labelKey: "diskUsage", current: true },
  ])

  assert.deepEqual(buildBreadcrumbItems("/settings"), [
    { id: "root", href: "/", labelKey: "projects", current: false },
    { id: "settings", href: null, labelKey: "settings", current: true },
  ])

  assert.deepEqual(buildBreadcrumbItems("/projects", { path: "D:\\Work\\demo-app" }), [
    { id: "root", href: "/", labelKey: "projects", current: false },
    {
      id: "project",
      href: null,
      literalLabel: "demo-app",
      title: "D:\\Work\\demo-app",
      current: true,
    },
  ])

  assert.deepEqual(buildBreadcrumbItems("/projects"), [
    { id: "root", href: "/", labelKey: "projects", current: false },
    { id: "project", href: null, labelKey: "projectDetail", current: true },
  ])

  assert.deepEqual(buildBreadcrumbItems("/files", { path: "/Users/dev/app-x/" }), [
    { id: "root", href: "/", labelKey: "projects", current: false },
    {
      id: "project",
      href: "/projects?path=%2FUsers%2Fdev%2Fapp-x%2F",
      literalLabel: "app-x",
      title: "/Users/dev/app-x/",
      current: false,
    },
    { id: "files", href: null, labelKey: "fileManager", current: true },
  ])

  assert.deepEqual(buildBreadcrumbItems("/files", { path: "   " }), [
    { id: "root", href: "/", labelKey: "projects", current: false },
    { id: "files", href: null, labelKey: "fileManager", current: true },
  ])
})
