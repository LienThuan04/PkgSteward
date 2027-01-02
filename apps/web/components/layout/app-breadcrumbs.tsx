"use client"

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { ChevronRightIcon } from "lucide-react"
import { useTranslations } from "next-intl"

import { Container } from "@/components/layout/container"
import { useSettingsLayout } from "@/components/settings/settings-provider"
import { buildBreadcrumbItems } from "@/lib/ui/navigation/breadcrumbs"

/**
 * Renders optional contextual navigation breadcrumbs below the primary app chrome when enabled in Accessibility settings.
 */
export function AppBreadcrumbs() {
  const { showBreadcrumbs, navigationLayout, headerStyle } = useSettingsLayout()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const t = useTranslations("nav")

  if (!showBreadcrumbs) {
    return null
  }

  const items = buildBreadcrumbItems(pathname, { path: searchParams.get("path") })
  const isFloatingTopbar = navigationLayout === "topbar" && headerStyle === "floating-pill"

  return (
    <div
      data-slot="app-breadcrumbs"
      className={isFloatingTopbar ? "bg-transparent pt-2" : "border-b border-border bg-background"}
    >
      <Container className="py-[calc(var(--app-density-pad)*0.35)]">
        <nav aria-label={t("breadcrumbsLabel")}>
          <ol className="flex flex-wrap items-center gap-1.5 text-caption text-muted-foreground">
            {items.map((item, idx) => {
              const label = item.literalLabel ?? (item.labelKey ? t(item.labelKey) : "")
              return (
                <li key={item.id} className="inline-flex min-w-0 items-center gap-1.5">
                  {idx > 0 && <ChevronRightIcon className="size-3.5 shrink-0" aria-hidden />}
                  {item.current || !item.href ? (
                    <span
                      aria-current={item.current ? "page" : undefined}
                      title={item.title}
                      className="max-w-64 truncate font-medium text-foreground"
                    >
                      {label}
                    </span>
                  ) : (
                    <Link
                      href={item.href}
                      title={item.title}
                      className="inline-flex max-w-64 items-center rounded-xs transition-colors hover:text-foreground focus-ring"
                    >
                      <span className="truncate">{label}</span>
                    </Link>
                  )}
                </li>
              )
            })}
          </ol>
        </nav>
      </Container>
    </div>
  )
}
