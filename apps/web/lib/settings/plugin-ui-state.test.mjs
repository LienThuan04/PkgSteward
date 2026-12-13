import { test } from "node:test"
import assert from "node:assert/strict"
import {
  buildPluginCliSnippets,
  extractAvailableEcosystems,
  filterBundledCatalog,
  resolveExtensionPointBadge,
  resolvePluginEntryDisabledReasonKey,
} from "./plugin-ui-state.ts"

test("resolveExtensionPointBadge maps schema-ready and planned statuses accurately", () => {
  assert.deepEqual(resolveExtensionPointBadge("schema-ready"), {
    labelKey: "schemaReady",
    variant: "secondary",
  })
  assert.deepEqual(resolveExtensionPointBadge("planned"), {
    labelKey: "plannedBadge",
    variant: "outline",
  })
})

test("resolvePluginEntryDisabledReasonKey prioritizes master switch before local plugin policy", () => {
  assert.equal(
    resolvePluginEntryDisabledReasonKey({ enabled: false, allowLocalPlugins: false }),
    "entryDisabledMasterOff",
  )
  assert.equal(
    resolvePluginEntryDisabledReasonKey({ enabled: false, allowLocalPlugins: true }),
    "entryDisabledMasterOff",
  )
  assert.equal(
    resolvePluginEntryDisabledReasonKey({ enabled: true, allowLocalPlugins: false }),
    "entryDisabledLocalOff",
  )
  assert.equal(
    resolvePluginEntryDisabledReasonKey({ enabled: true, allowLocalPlugins: true }),
    null,
  )
})

test("filterBundledCatalog filters by category, ecosystem, and free-text query", () => {
  const catalog = [
    {
      id: "python-ecosystem-kit",
      name: "Python Ecosystem & Virtualenv Kit",
      description: "Detects pyproject and .venv folders",
      category: "ecosystem",
      ecosystems: ["python"],
      tags: ["pip", "uv", "poetry"],
      capabilities: ["project-analyzer", "cleanup-rule"],
    },
    {
      id: "nordic-frost-theme",
      name: "Nordic Frost Theme",
      description: "Arctic slate CSS theme tokens",
      category: "appearance",
      ecosystems: ["multi"],
      tags: ["theme", "css-tokens"],
      capabilities: ["theme-preset"],
    },
  ]

  assert.deepEqual(
    filterBundledCatalog(catalog, { category: "ecosystem" }).map((i) => i.id),
    ["python-ecosystem-kit"]
  )
  assert.deepEqual(
    filterBundledCatalog(catalog, { ecosystem: "python" }).map((i) => i.id),
    ["python-ecosystem-kit"]
  )
  assert.deepEqual(
    filterBundledCatalog(catalog, { query: "arctic" }).map((i) => i.id),
    ["nordic-frost-theme"]
  )
  assert.deepEqual(
    filterBundledCatalog(catalog, { query: "uv" }).map((i) => i.id),
    ["python-ecosystem-kit"]
  )
  assert.equal(filterBundledCatalog(catalog, { category: "runner" }).length, 0)
})

test("extractAvailableEcosystems merges bundled and discovered ecosystems excluding multi", () => {
  const ecosystems = extractAvailableEcosystems(
    [
      { ecosystems: ["multi"] },
      { ecosystems: ["python", "Python"] },
    ],
    [{ ecosystems: ["rust", "node", "multi"] }]
  )
  assert.deepEqual(ecosystems, ["node", "python", "rust"])
})

test("buildPluginCliSnippets builds expected root workspace CLI commands", () => {
  assert.deepEqual(buildPluginCliSnippets(), {
    setup: "pnpm plugins:setup",
    doctor: "pnpm plugin doctor",
    list: "pnpm plugin list",
    install: "pnpm plugin install <plugin-id>",
  })
  assert.deepEqual(buildPluginCliSnippets("  python-ecosystem-kit "), {
    setup: "pnpm plugins:setup",
    doctor: "pnpm plugin doctor",
    list: "pnpm plugin list",
    install: "pnpm plugin install python-ecosystem-kit",
  })
})
