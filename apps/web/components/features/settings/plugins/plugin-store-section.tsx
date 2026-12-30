"use client"

import { CopyIcon, PackagePlusIcon, SearchIcon, TerminalIcon } from "lucide-react"
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import { DisabledTooltip } from "@/components/shared/disabled-tooltip"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  buildPluginCliSnippets,
  extractAvailableEcosystems,
  filterBundledCatalog,
} from "@/lib/settings/plugins/plugin-ui-state"
import type {
  BundledCatalogPlugin,
  DiscoveredPlugin,
  PluginCategory,
} from "@/lib/settings/types"

const CATEGORY_ORDER: readonly PluginCategory[] = [
  "ecosystem",
  "appearance",
  "analyzer",
  "cleanup",
  "runner",
  "integration",
  "utility",
]

export function PluginStoreSection({
  bundledCatalog,
  discovered,
  harnessDir,
  advancedMode,
  busy,
  disabledReason = null,
  onPreviewInstallCatalog,
}: {
  bundledCatalog: BundledCatalogPlugin[]
  discovered: DiscoveredPlugin[]
  harnessDir?: string | null
  advancedMode: boolean
  busy: boolean
  disabledReason?: string | null
  onPreviewInstallCatalog: (catalogId: string) => Promise<void>
}) {
  const t = useTranslations("settings.plugins")
  const [selectedCategory, setSelectedCategory] = useState<PluginCategory | "all">("all")
  const [selectedEcosystem, setSelectedEcosystem] = useState<string>("all")
  const [searchQuery, setSearchQuery] = useState("")

  const availableCategories = useMemo(() => {
    const present = new Set(bundledCatalog.map((item) => item.category))
    return CATEGORY_ORDER.filter((cat) => present.has(cat))
  }, [bundledCatalog])

  const availableEcosystems = useMemo(
    () => extractAvailableEcosystems(bundledCatalog, discovered),
    [bundledCatalog, discovered]
  )

  const filteredCatalog = useMemo(
    () =>
      filterBundledCatalog(bundledCatalog, {
        category: selectedCategory,
        ecosystem: selectedEcosystem,
        query: searchQuery,
      }),
    [bundledCatalog, searchQuery, selectedCategory, selectedEcosystem]
  )

  const workspaceCli = useMemo(() => buildPluginCliSnippets(), [])

  const copyCli = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command)
      toast.success(t("storeCliCopied", { command }))
    } catch {
      toast.error(t("storeCliCopyFailed"))
    }
  }

  return (
    <Card data-settings-section="plugins.store">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackagePlusIcon className="size-5 text-primary" aria-hidden />
            <CardTitle>{t("storeTitle")}</CardTitle>
          </div>
          <Badge variant="secondary">
            {t("storeCountBadge", { count: bundledCatalog.length })}
          </Badge>
        </div>
        <CardDescription>{t("storeDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {/* CLI quick-copy bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/35 p-3">
          <div className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
            <TerminalIcon className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="[overflow-wrap:anywhere]">{t("storeCliHint")}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void copyCli(workspaceCli.setup)}
            >
              <CopyIcon className="size-3.5" aria-hidden />
              <span className="font-mono">{workspaceCli.setup}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void copyCli(workspaceCli.doctor)}
            >
              <CopyIcon className="size-3.5" aria-hidden />
              <span className="font-mono">{workspaceCli.doctor}</span>
            </Button>
          </div>
        </div>

        {advancedMode && harnessDir && (
          <p className="font-mono text-caption text-muted-foreground [overflow-wrap:anywhere]">
            {t("storeHarnessDirLabel", { path: harnessDir })}
          </p>
        )}

        {/* Filter bar */}
        <div className="flex flex-col gap-3">
          <div className="relative">
            <SearchIcon
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="plugin-store-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("storeSearchPlaceholder")}
              aria-label={t("storeSearchPlaceholder")}
              className="pl-9"
            />
          </div>

          {(availableCategories.length > 0 || availableEcosystems.length > 0) && (
            <div className="flex flex-col gap-2">
              {availableCategories.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-caption font-medium text-muted-foreground">
                    {t("storeCategoryFilterLabel")}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={selectedCategory === "all" ? "secondary" : "outline"}
                    aria-pressed={selectedCategory === "all"}
                    onClick={() => setSelectedCategory("all")}
                  >
                    {t("storeFilterAll")}
                  </Button>
                  {availableCategories.map((cat) => (
                    <Button
                      key={cat}
                      type="button"
                      size="sm"
                      variant={selectedCategory === cat ? "secondary" : "outline"}
                      aria-pressed={selectedCategory === cat}
                      onClick={() => setSelectedCategory(cat)}
                    >
                      {t(`categories.${cat}`)}
                    </Button>
                  ))}
                </div>
              )}

              {availableEcosystems.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-caption font-medium text-muted-foreground">
                    {t("storeEcosystemFilterLabel")}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant={selectedEcosystem === "all" ? "secondary" : "outline"}
                    aria-pressed={selectedEcosystem === "all"}
                    onClick={() => setSelectedEcosystem("all")}
                  >
                    {t("storeFilterAll")}
                  </Button>
                  {availableEcosystems.map((eco) => (
                    <Button
                      key={eco}
                      type="button"
                      size="sm"
                      variant={selectedEcosystem === eco ? "secondary" : "outline"}
                      aria-pressed={selectedEcosystem === eco}
                      onClick={() => setSelectedEcosystem(eco)}
                    >
                      {eco}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Catalog grid */}
        {bundledCatalog.length === 0 ? (
          <p className="rounded-md border border-border bg-background p-4 text-body-sm text-muted-foreground">
            {t("storeEmptyCatalog")}
          </p>
        ) : filteredCatalog.length === 0 ? (
          <p className="rounded-md border border-border bg-background p-4 text-body-sm text-muted-foreground">
            {t("storeNoFilterMatches")}
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {filteredCatalog.map((item) => {
              const cliSnippets = buildPluginCliSnippets(item.id)
              const actionLabel = item.updateAvailable
                ? t("storeUpdateCta")
                : item.installed
                  ? t("storeReinstallCta")
                  : t("storeInstallCta")

              return (
                <div
                  key={item.id}
                  className="flex flex-col justify-between gap-3 rounded-md border border-border bg-background p-4"
                >
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="text-body-md font-semibold text-foreground [overflow-wrap:anywhere]">
                          {item.name}
                        </span>
                        <Badge variant="outline" className="font-mono">
                          v{item.version}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.installed ? (
                          <Badge variant="success">{t("storeInstalledBadge")}</Badge>
                        ) : item.removedByUser ? (
                          <Badge variant="outline">{t("storeRemovedByUserBadge")}</Badge>
                        ) : null}
                        {item.updateAvailable && (
                          <Badge variant="warning">{t("storeUpdateAvailableBadge")}</Badge>
                        )}
                        {item.featured && !item.installed && (
                          <Badge variant="secondary">{t("storeFeaturedBadge")}</Badge>
                        )}
                      </div>
                    </div>

                    {item.description && (
                      <p className="text-body-sm text-muted-foreground">{item.description}</p>
                    )}

                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="secondary">{t(`categories.${item.category}`)}</Badge>
                      {item.ecosystems.map((eco) => (
                        <Badge key={eco} variant="outline">
                          {eco}
                        </Badge>
                      ))}
                      {advancedMode && (
                        <Badge variant="outline" className="font-mono">
                          {item.entryKind}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {item.capabilities.map((cap) => (
                        <Badge key={cap} variant="secondary" className="font-mono">
                          {cap}
                        </Badge>
                      ))}
                      {item.permissions.map((perm) => (
                        <Badge key={perm} variant="outline" className="font-mono">
                          {perm}
                        </Badge>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void copyCli(cliSnippets.install)}
                      aria-label={t("storeCopyInstallCliAria", { id: item.id })}
                    >
                      <CopyIcon className="size-3.5" aria-hidden />
                      <span className="font-mono text-caption">{t("storeCopyCliCta")}</span>
                    </Button>
                    <DisabledTooltip reason={disabledReason}>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={busy || disabledReason !== null}
                        onClick={() => void onPreviewInstallCatalog(item.id)}
                      >
                        {actionLabel}
                      </Button>
                    </DisabledTooltip>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
