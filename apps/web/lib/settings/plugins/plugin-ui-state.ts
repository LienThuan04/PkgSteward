import type {
  BundledCatalogPlugin,
  DiscoveredPlugin,
  PluginCategory,
  PluginExtensionPoint,
} from "../types.ts"

export interface ExtensionPointBadgeSpec {
  labelKey: "activeBadge" | "schemaReady" | "plannedBadge"
  variant: "success" | "secondary" | "outline"
}

export type PluginEntryDisabledReasonKey =
  | "entryDisabledMasterOff"
  | "entryDisabledLocalOff"

export interface CatalogFilterCriteria {
  category?: PluginCategory | "all"
  ecosystem?: string
  query?: string
}

export interface PluginCliSnippets {
  setup: string
  doctor: string
  list: string
  install: string
}

/** Maps backend extension-point readiness status to its displayed badge label key and variant. */
export function resolveExtensionPointBadge(
  status: PluginExtensionPoint["status"],
): ExtensionPointBadgeSpec {
  if (status === "active") {
    return { labelKey: "activeBadge", variant: "success" }
  }
  return status === "schema-ready"
    ? { labelKey: "schemaReady", variant: "secondary" }
    : { labelKey: "plannedBadge", variant: "outline" }
}

/** Returns an explanation i18n key when global/local plugin policy prevents toggling an individual plugin entry. */
export function resolvePluginEntryDisabledReasonKey(plugins: {
  enabled: boolean
  allowLocalPlugins: boolean
}): PluginEntryDisabledReasonKey | null {
  if (!plugins.enabled) return "entryDisabledMasterOff"
  if (!plugins.allowLocalPlugins) return "entryDisabledLocalOff"
  return null
}

/** Filters bundled catalog items by category, ecosystem, and free-text query across names, tags, and IDs. */
export function filterBundledCatalog(
  items: readonly BundledCatalogPlugin[],
  criteria: CatalogFilterCriteria = {},
): BundledCatalogPlugin[] {
  const category = criteria.category ?? "all"
  const ecosystem = criteria.ecosystem?.trim().toLowerCase() ?? "all"
  const query = criteria.query?.trim().toLowerCase() ?? ""

  return items.filter((item) => {
    if (category !== "all" && item.category !== category) {
      return false
    }
    if (
      ecosystem !== "" &&
      ecosystem !== "all" &&
      !item.ecosystems.some((eco) => eco.toLowerCase() === ecosystem)
    ) {
      return false
    }
    if (query) {
      const haystack = [
        item.id,
        item.name,
        item.description ?? "",
        item.category,
        ...item.ecosystems,
        ...item.tags,
        ...item.capabilities,
      ]
        .join(" ")
        .toLowerCase()
      if (!haystack.includes(query)) {
        return false
      }
    }
    return true
  })
}

/** Extracts sorted unique specific ecosystem IDs (`python`, `node`, etc.), excluding the generic `multi` tag. */
export function extractAvailableEcosystems(
  bundled: readonly BundledCatalogPlugin[],
  discovered: readonly DiscoveredPlugin[] = [],
): string[] {
  const set = new Set<string>()
  const addList = (list?: readonly string[]) => {
    for (const raw of list ?? []) {
      const clean = raw.trim().toLowerCase()
      if (clean && clean !== "multi") {
        set.add(clean)
      }
    }
  }
  for (const item of bundled) addList(item.ecosystems)
  for (const plugin of discovered) addList(plugin.ecosystems)
  return [...set].sort((a, b) => a.localeCompare(b, "en"))
}

/** Formats zero-friction root workspace CLI commands for copy buttons in the Plugins UI. */
export function buildPluginCliSnippets(catalogId?: string): PluginCliSnippets {
  const cleanId = catalogId?.trim()
  return {
    setup: "pnpm plugins:setup",
    doctor: "pnpm plugin doctor",
    list: "pnpm plugin list",
    install: cleanId ? `pnpm plugin install ${cleanId}` : "pnpm plugin install <plugin-id>",
  }
}
