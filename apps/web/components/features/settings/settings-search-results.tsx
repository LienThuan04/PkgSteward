"use client"

import { Fragment, useEffect, useMemo, useRef } from "react"
import { ChevronRightIcon, KeyboardIcon, SearchXIcon, XIcon } from "lucide-react"
import { useTranslations } from "next-intl"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ShortcutKeycaps } from "@/components/ui/kbd"
import {
  SETTINGS_CATEGORIES,
  type SettingsCategoryId,
} from "@/lib/settings/search/settings-registry"
import {
  getHighlightSegments,
  groupSettingsResults,
  SETTINGS_SEARCH_SECTIONS,
  type ResolvedSettingsSection,
  type SettingsSearchResult,
  type SettingsSearchSectionId,
} from "@/lib/settings/search/settings-search"
import { cn } from "@/lib/utils"

function HighlightedText({ text, query }: { text: string; query: string }) {
  const segments = getHighlightSegments(text, query)
  return (
    <>
      {segments.map((segment, index) =>
        segment.match ? (
          <mark
            key={index}
            className="rounded-xs bg-primary/15 px-0.5 text-foreground"
          >
            {segment.text}
          </mark>
        ) : (
          <Fragment key={index}>{segment.text}</Fragment>
        )
      )}
    </>
  )
}

export function useSettingsSearchSections(): ResolvedSettingsSection[] {
  const t = useTranslations("settings")
  const tShortcuts = useTranslations("shortcuts")

  return useMemo(() => {
    const labels: Record<SettingsSearchSectionId, { title: string; description: string }> = {
      "appearance.preview": {
        title: t("appearance.previewTitle"),
        description: t("appearance.previewDescription"),
      },
      "appearance.theme": {
        title: t("appearance.themeSectionTitle"),
        description: t("appearance.themeSectionDescription"),
      },
      "appearance.surface": {
        title: t("appearance.surfaceSectionTitle"),
        description: t("appearance.surfaceSectionDescription"),
      },
      "appearance.text": {
        title: t("appearance.textSectionTitle"),
        description: t("appearance.textSectionDescription"),
      },
      "appearance.wallpaper": {
        title: t("appearance.wallpaperTitle"),
        description: t("appearance.wallpaperDescription"),
      },
      "appearance.typography": {
        title: t("appearance.typographySectionTitle"),
        description: t("appearance.typographySectionDescription"),
      },
      "appearance.layout": {
        title: t("appearance.layoutSectionTitle"),
        description: t("appearance.layoutSectionDescription"),
      },
      "accessibility.presets": {
        title: t("accessibility.presetsTitle"),
        description: t("accessibility.presetsDescription"),
      },
      "accessibility.vision": {
        title: t("accessibility.visionTitle"),
        description: t("accessibility.visionDescription"),
      },
      "accessibility.motionAndFocus": {
        title: t("accessibility.motionAndFocusTitle"),
        description: t("accessibility.motionAndFocusDescription"),
      },
      "accessibility.navigation": {
        title: t("accessibility.navigationTitle"),
        description: t("accessibility.navigationDescription"),
      },
      "behavior.general": {
        title: t("behavior.generalTitle"),
        description: t("behavior.generalDescription"),
      },
      "behavior.workflow": {
        title: t("behavior.workflowTitle"),
        description: t("behavior.workflowDescription"),
      },
      "behavior.pagination": {
        title: t("behavior.paginationTitle"),
        description: t("behavior.paginationDescription"),
      },
      "shortcuts.overview": {
        title: tShortcuts("manager.overviewTitle"),
        description: tShortcuts("manager.overviewDescription"),
      },
      "shortcuts.table": {
        title: tShortcuts("manager.tableTitle"),
        description: tShortcuts("manager.tableDescription"),
      },
      "runtime.scanRoots": {
        title: t("runtime.scanRootsTitle"),
        description: t("runtime.scanRootsDescription"),
      },
      "runtime.shell": {
        title: t("runtime.shellTitle"),
        description: t("runtime.shellDescription"),
      },
      "runtime.limits": {
        title: t("runtime.limitsTitle"),
        description: t("runtime.limitsDescription"),
      },
      "plugins.foundation": {
        title: t("plugins.foundationTitle"),
        description: t("plugins.foundationDescription"),
      },
      "plugins.store": {
        title: t("plugins.storeTitle"),
        description: t("plugins.storeDescription"),
      },
      "plugins.quickInstall": {
        title: t("plugins.quickInstallTitle"),
        description: t("plugins.quickInstallDescription"),
      },
      "plugins.security": {
        title: t("plugins.securityTitle"),
        description: t("plugins.securityDescription"),
      },
      "plugins.discovered": {
        title: t("search.items.pluginsDiscoveredTitle"),
        description: t("search.items.pluginsDiscoveredDescription"),
      },
      "plugins.trash": {
        title: t("search.items.pluginsTrashTitle"),
        description: t("plugins.trashDescription"),
      },
      "server.running": {
        title: t("server.runningTitle"),
        description: t("server.runningDescription"),
      },
      "server.updates": {
        title: t("server.updates.title"),
        description: t("server.updates.description"),
      },
      "server.systemPaths": {
        title: t("server.systemPathsTitle"),
        description: t("server.systemPathsDescription"),
      },
      "endpoints.registries": {
        title: t("endpoints.registriesTitle"),
        description: t("endpoints.registriesDescription"),
      },
      "endpoints.sources": {
        title: t("endpoints.sourcesTitle"),
        description: t("endpoints.sourcesDescription"),
      },
      "backup.export": {
        title: t("backup.exportTitle"),
        description: t("backup.exportDescription"),
      },
      "backup.import": {
        title: t("backup.importTitle"),
        description: t("backup.importDescription"),
      },
      "backup.reset": {
        title: t("backup.resetTitle"),
        description: t("backup.resetDescription"),
      },
      "backup.recoveryLimits": {
        title: t("backup.recoveryLimits.title"),
        description: t("backup.recoveryLimits.description"),
      },
      "backup.activityHistory": {
        title: t("activityHistory.title"),
        description: t("activityHistory.description"),
      },
    }

    return SETTINGS_SEARCH_SECTIONS.map((def) => ({
      ...def,
      title: labels[def.id].title,
      description: labels[def.id].description,
      categoryLabel: t(`tabs.${def.categoryId}`),
    }))
  }, [t, tShortcuts])
}

export function SettingsSearchResults({
  query,
  results,
  totalMatches,
  countsByCategory,
  categoryFilter,
  advancedMode,
  activeIndex,
  onCategoryFilterChange,
  onSelectResult,
  onActiveIndexChange,
  onClearSearch,
  onApplySuggestion,
}: {
  query: string
  results: readonly SettingsSearchResult[]
  totalMatches: number
  countsByCategory: Partial<Record<SettingsCategoryId, number>>
  categoryFilter: SettingsCategoryId | "all"
  advancedMode: boolean
  activeIndex: number
  onCategoryFilterChange: (next: SettingsCategoryId | "all") => void
  onSelectResult: (result: SettingsSearchResult) => void
  onActiveIndexChange: (index: number) => void
  onClearSearch: () => void
  onApplySuggestion: (suggestion: string) => void
}) {
  const t = useTranslations("settings")
  const tShortcuts = useTranslations("shortcuts")
  const activeOptionRef = useRef<HTMLButtonElement | null>(null)

  const groups = useMemo(() => groupSettingsResults(results), [results])
  const matchingCategories = useMemo(
    () => SETTINGS_CATEGORIES.filter((cat) => (countsByCategory[cat.id] ?? 0) > 0),
    [countsByCategory]
  )
  const indexById = useMemo(() => {
    const map = new Map<string, number>()
    results.forEach((item, idx) => map.set(item.id, idx))
    return map
  }, [results])

  useEffect(() => {
    activeOptionRef.current?.scrollIntoView({ block: "nearest" })
  }, [activeIndex, results.length])

  const suggestions = [
    t("search.suggestions.updates"),
    t("search.suggestions.theme"),
    t("search.suggestions.shortcuts"),
    t("search.suggestions.scan"),
    t("search.suggestions.backup"),
  ]

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3">
        <p role="status" aria-live="polite" className="text-body-sm font-medium text-foreground">
          {t("search.resultsCount", { count: totalMatches, query: query.trim() })}
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={onClearSearch}>
          <XIcon className="size-4" aria-hidden />
          {t("search.clear")}
        </Button>
      </div>

      {matchingCategories.length >= 2 && (
        <div
          role="group"
          aria-label={t("navCategoriesLabel")}
          className="flex flex-wrap items-center gap-1.5"
        >
          <Button
            type="button"
            size="sm"
            variant={categoryFilter === "all" ? "secondary" : "ghost"}
            aria-pressed={categoryFilter === "all"}
            onClick={() => onCategoryFilterChange("all")}
            className={cn(
              "h-8 rounded-full px-3",
              categoryFilter === "all" && "border border-border bg-foreground text-background hover:bg-foreground/90"
            )}
          >
            <span>{t("search.allCategories")}</span>
            <Badge
              variant={categoryFilter === "all" ? "outline" : "secondary"}
              className={cn(
                "ml-1",
                categoryFilter === "all" && "border-background/30 text-background"
              )}
            >
              {totalMatches}
            </Badge>
          </Button>
          {matchingCategories.map((cat) => {
            const count = countsByCategory[cat.id] ?? 0
            const selected = categoryFilter === cat.id
            return (
              <Button
                key={cat.id}
                type="button"
                size="sm"
                variant={selected ? "secondary" : "ghost"}
                aria-pressed={selected}
                onClick={() => onCategoryFilterChange(selected ? "all" : cat.id)}
                className={cn(
                  "h-8 rounded-full px-3",
                  selected && "border border-border bg-foreground text-background hover:bg-foreground/90"
                )}
              >
                <span>{t(`tabs.${cat.id}`)}</span>
                <Badge
                  variant={selected ? "outline" : "secondary"}
                  className={cn("ml-1", selected && "border-background/30 text-background")}
                >
                  {count}
                </Badge>
              </Button>
            )
          })}
        </div>
      )}

      {results.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-md border border-border bg-card px-6 py-10 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <SearchXIcon className="size-6" aria-hidden />
          </div>
          <div className="max-w-md space-y-1.5">
            <h3 className="text-heading-md text-foreground">{t("search.emptyTitle")}</h3>
            <p className="text-body-sm text-muted-foreground">
              {t("search.emptyDescription", { query: query.trim() })}
            </p>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={onClearSearch}>
            {t("search.clear")}
          </Button>
          <div className="flex flex-col items-center gap-2 pt-1">
            <span className="text-caption font-medium text-muted-foreground">
              {t("search.suggestionsTitle")}
            </span>
            <div className="flex flex-wrap justify-center gap-2">
              {suggestions.map((suggestion) => (
                <Button
                  key={suggestion}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-full px-3"
                  onClick={() => onApplySuggestion(suggestion)}
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div id="settings-search-listbox" role="listbox" className="flex flex-col gap-6">
          {groups.map((group) => (
            <section key={group.categoryId} className="flex flex-col gap-2">
              <div className="flex items-center gap-2 px-1">
                <h3 className="text-caption font-semibold tracking-wide text-muted-foreground uppercase">
                  {group.categoryLabel}
                </h3>
                <Badge variant="secondary">{group.items.length}</Badge>
              </div>
              <div className="divide-y divide-border/70 overflow-hidden rounded-md border border-border bg-card">
                {group.items.map((item) => {
                  const flatIndex = indexById.get(item.id) ?? 0
                  const isActive = flatIndex === activeIndex
                  return (
                    <button
                      key={item.id}
                      ref={isActive ? activeOptionRef : null}
                      id={`settings-search-option-${flatIndex}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => onActiveIndexChange(flatIndex)}
                      onClick={() => onSelectResult(item)}
                      className={cn(
                        "group flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors duration-150 focus-ring",
                        isActive ? "bg-muted/80" : "hover:bg-muted/50"
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {item.kind === "shortcut" && (
                            <KeyboardIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                          )}
                          <span className="text-body-sm font-semibold text-foreground">
                            <HighlightedText text={item.title} query={query} />
                          </span>
                          {item.advancedOnly && !advancedMode && (
                            <Badge variant="outline" className="text-caption">
                              {t("search.advancedBadge")}
                            </Badge>
                          )}
                        </div>
                        <p className="line-clamp-2 text-caption text-muted-foreground">
                          <HighlightedText text={item.description} query={query} />
                        </p>
                        {item.advancedOnly && !advancedMode && (
                          <p className="text-caption text-muted-foreground/90">
                            {t("search.advancedHint")}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2 self-center">
                        {item.kind === "shortcut" && (
                          <ShortcutKeycaps
                            combo={item.combo}
                            emptyLabel={tShortcuts("sources.unbound")}
                            size="sm"
                          />
                        )}
                        <ChevronRightIcon
                          className={cn(
                            "size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5",
                            isActive && "translate-x-0.5 text-foreground"
                          )}
                          aria-hidden
                        />
                      </div>
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
