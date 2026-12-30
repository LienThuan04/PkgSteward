"use client"

import { useId, useMemo, useRef, useState } from "react"
import { CheckIcon, ChevronDownIcon, ChevronUpIcon, SearchIcon, XIcon } from "lucide-react"
import { useFormatter, useTranslations } from "next-intl"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  defaultIncludePrerelease,
  filterGlobalVersionPicker,
  VERSION_PICKER_PAGE_SIZE,
} from "@/lib/global-packages/versions/version-picker"
import { cn } from "@/lib/utils"

interface GlobalVersionPickerProps {
  id: string
  versions: readonly string[]
  tags: Readonly<Record<string, string>>
  deprecatedVersions?: readonly string[]
  value: string
  currentVersion?: string | null
  disabled?: boolean
  placeholder: string
  onValueChange(value: string): void
}

export function GlobalVersionPicker({
  id,
  versions,
  tags,
  deprecatedVersions = [],
  value,
  currentVersion = null,
  disabled = false,
  placeholder,
  onValueChange,
}: GlobalVersionPickerProps) {
  const t = useTranslations("globalPackages")
  const format = useFormatter()
  const panelId = useId()
  const searchId = useId()
  const prereleaseId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [includePrerelease, setIncludePrerelease] = useState(() =>
    defaultIncludePrerelease(versions),
  )
  const [limit, setLimit] = useState(VERSION_PICKER_PAGE_SIZE)

  const deprecatedSet = useMemo(
    () => new Set(deprecatedVersions),
    [deprecatedVersions],
  )

  const filtered = useMemo(() => {
    if (!open) return null
    return filterGlobalVersionPicker({
      versions,
      tags,
      query,
      includePrerelease,
      limit,
      currentVersion,
      selectedValue: value,
    })
  }, [
    currentVersion,
    includePrerelease,
    limit,
    open,
    query,
    tags,
    value,
    versions,
  ])

  function openPicker() {
    if (disabled) return
    setOpen(true)
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
  }

  function closePicker(restoreFocus = true) {
    setOpen(false)
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        triggerRef.current?.focus()
      })
    }
  }

  function choose(nextValue: string) {
    onValueChange(nextValue)
    closePicker(true)
  }

  const selectedTagVersion =
    value && Object.hasOwn(tags, value) ? tags[value] : null
  const triggerText = selectedTagVersion
    ? `${value} → ${selectedTagVersion}`
    : value || placeholder

  return (
    <div className="min-w-0 space-y-2">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? closePicker(false) : openPicker())}
        className={cn(
          "flex min-h-10 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-left font-mono text-body-sm transition-colors focus-ring hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50",
          value ? "text-foreground" : "text-muted-foreground",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{triggerText}</span>
        {open ? (
          <ChevronUpIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
      </button>

      {open && filtered ? (
        <div
          id={panelId}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault()
              event.stopPropagation()
              closePicker(true)
            }
          }}
          className="min-w-0 space-y-2.5 rounded-md border border-border bg-popover p-2.5 text-popover-foreground shadow-sm"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <SearchIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                ref={searchInputRef}
                id={searchId}
                value={query}
                placeholder={t("versionPicker.searchPlaceholder")}
                aria-label={t("versionPicker.searchAria")}
                autoComplete="off"
                spellCheck={false}
                className="h-9 min-w-0 pl-8 pr-8 font-mono text-body-sm"
                onChange={(event) => {
                  setQuery(event.target.value)
                  setLimit(VERSION_PICKER_PAGE_SIZE)
                }}
              />
              {query ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("versionPicker.clearSearch")}
                  className="absolute top-1/2 right-1 size-7 -translate-y-1/2"
                  onClick={() => {
                    setQuery("")
                    setLimit(VERSION_PICKER_PAGE_SIZE)
                    searchInputRef.current?.focus()
                  }}
                >
                  <XIcon className="size-3.5" aria-hidden="true" />
                </Button>
              ) : null}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("versionPicker.closeList")}
              onClick={() => closePicker(true)}
            >
              <XIcon className="size-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground">
            <span className="tabular-nums">
              {t("versionPicker.showingCount", {
                visible: format.number(filtered.visibleVersions.length),
                total: format.number(filtered.totalMatchingVersions),
              })}
            </span>
            {filtered.prereleaseCount > 0 ? (
              <Label
                htmlFor={prereleaseId}
                className="flex cursor-pointer items-center gap-2 text-caption font-normal text-foreground"
              >
                <Checkbox
                  id={prereleaseId}
                  checked={includePrerelease}
                  onCheckedChange={(checked) => {
                    setIncludePrerelease(checked === true)
                    setLimit(VERSION_PICKER_PAGE_SIZE)
                  }}
                />
                <span>
                  {t("versionPicker.showPrereleases", {
                    formattedCount: format.number(filtered.prereleaseCount),
                  })}
                </span>
              </Label>
            ) : null}
          </div>

          <div
            role="listbox"
            aria-labelledby={id}
            className="max-h-64 min-w-0 space-y-2 overflow-y-auto rounded-sm border border-border bg-background p-1"
          >
            {filtered.tags.length > 0 ? (
              <div className="space-y-0.5">
                <p className="px-2 py-1 text-caption font-semibold text-muted-foreground">
                  {t("tags")}
                </p>
                {filtered.tags.map(({ tag, version: tagVersion }) => {
                  const isCurrent =
                    currentVersion !== null && tagVersion === currentVersion
                  const isSelected = value === tag
                  return (
                    <button
                      key={`tag:${tag}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={isCurrent}
                      onClick={() => choose(tag)}
                      className={cn(
                        "flex w-full min-w-0 items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-left font-mono text-body-sm transition-colors focus-ring hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50",
                        isSelected && "bg-muted font-semibold text-foreground",
                      )}
                    >
                      <span className="min-w-0 truncate">
                        {tag} →{" "}
                        {isCurrent
                          ? t("currentVersion", { version: tagVersion })
                          : tagVersion}
                      </span>
                      {isSelected ? (
                        <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
                      ) : null}
                    </button>
                  )
                })}
              </div>
            ) : null}

            {filtered.visibleVersions.length > 0 ? (
              <div className="space-y-0.5">
                <p className="px-2 py-1 text-caption font-semibold text-muted-foreground">
                  {t("versions")}
                </p>
                {filtered.visibleVersions.map((ver) => {
                  const isCurrent =
                    currentVersion !== null && ver === currentVersion
                  const isSelected = value === ver
                  const isDeprecated = deprecatedSet.has(ver)
                  return (
                    <button
                      key={ver}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={isCurrent}
                      onClick={() => choose(ver)}
                      className={cn(
                        "flex w-full min-w-0 items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-left font-mono text-body-sm transition-colors focus-ring hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50",
                        isSelected && "bg-muted font-semibold text-foreground",
                      )}
                    >
                      <span className="min-w-0 truncate">
                        {isCurrent
                          ? t("currentVersion", { version: ver })
                          : ver}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {isDeprecated ? (
                          <Badge variant="outline" className="text-caption">
                            {t("versionPicker.deprecatedTag")}
                          </Badge>
                        ) : null}
                        {isSelected ? (
                          <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" />
                        ) : null}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : null}

            {filtered.tags.length === 0 && filtered.visibleVersions.length === 0 ? (
              <div className="space-y-2 p-3 text-center text-body-sm text-muted-foreground">
                <p>{t("versionPicker.noMatches")}</p>
                {filtered.hiddenMatchingPrereleaseCount > 0 ? (
                  <div className="space-y-2">
                    <p className="text-caption">
                      {t("versionPicker.hiddenPrereleaseMatches", {
                        count: filtered.hiddenMatchingPrereleaseCount,
                      })}
                    </p>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setIncludePrerelease(true)
                        setLimit(VERSION_PICKER_PAGE_SIZE)
                      }}
                    >
                      {t("versionPicker.enablePrereleases")}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {filtered.remainingVersions > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              onClick={() =>
                setLimit((prev) => prev + VERSION_PICKER_PAGE_SIZE)
              }
            >
              {t("versionPicker.showMore", {
                next: format.number(
                  Math.min(VERSION_PICKER_PAGE_SIZE, filtered.remainingVersions),
                ),
                remaining: format.number(filtered.remainingVersions),
              })}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
