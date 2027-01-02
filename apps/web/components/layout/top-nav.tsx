"use client"

import Link from "next/link"
import { useTranslations } from "next-intl"

import { LocaleSwitcher } from "@/components/i18n/locale-switcher"
import { Container } from "@/components/layout/container"
import { BrandWordmark, Logo } from "@/components/layout/logo"
import { MobileNav } from "@/components/layout/mobile-nav"
import { NavLinks } from "@/components/layout/nav-links"
import { SettingsNavButton } from "@/components/layout/settings-nav-button"
import { UpdateNavButton } from "@/components/layout/update-nav-button"
import { useSettingsLayout } from "@/components/settings/settings-provider"
import { ModeToggle } from "@/components/theme/mode-toggle"
import { cn } from "@/lib/utils"

/** Primary horizontal navigation bar supporting top/bottom edges and standard/floating-pill styles. */
export function TopNav({ edge = "top" }: { edge?: "top" | "bottom" } = {}) {
  const t = useTranslations("nav")
  const { headerStyle } = useSettingsLayout()
  const isFloatingPill = headerStyle === "floating-pill"
  const isBottom = edge === "bottom"
  const tooltipSide = isBottom ? "top" : "bottom"
  const menuSide = isBottom ? "top" : "bottom"
  const standardNavStyle = isBottom ? "overline" : "underline"

  const brandLink = (
    <Link
      href="/"
      data-underline-exempt="true"
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-heading-lg font-bold focus-ring sm:gap-2 lg:shrink-0",
        isFloatingPill ? "rounded-full px-1.5 py-1" : "rounded-sm"
      )}
    >
      <Logo className="size-7 shrink-0 sm:size-8" />
      <BrandWordmark label={t("brand")} className="truncate" />
    </Link>
  )

  const utilityControls = (
    <div
      data-slot="header-actions"
      className={cn(
        "ms-auto flex shrink-0 items-center",
        isFloatingPill ? "gap-1 sm:gap-1.5 lg:ms-0 lg:justify-self-end" : "gap-0.5 sm:gap-1"
      )}
    >
      <UpdateNavButton
        variant="pill"
        tooltipSide={tooltipSide}
        className={isFloatingPill ? "rounded-full" : undefined}
      />
      <LocaleSwitcher tooltipSide={tooltipSide} menuSide={menuSide} />
      <ModeToggle tooltipSide={tooltipSide} menuSide={menuSide} />
      <SettingsNavButton tooltipSide={tooltipSide} />
    </div>
  )

  if (isFloatingPill) {
    return (
      <header
        data-slot="app-header"
        data-nav-edge={edge}
        data-header-style="floating-pill"
        role={isBottom ? "region" : undefined}
        aria-label={isBottom ? t("bottomNavigation") : undefined}
        className={cn(
          "mx-auto w-[calc(100%-var(--app-header-float-inset)*2)] max-w-content rounded-full border border-border/80 bg-background/85 shadow-modal backdrop-blur-md supports-[backdrop-filter]:bg-background/72",
          isBottom
            ? "pointer-events-auto mt-2 mb-[calc(var(--app-header-float-top)+env(safe-area-inset-bottom))]"
            : "sticky top-[var(--app-header-float-top)] z-40 mt-[var(--app-header-float-top)]"
        )}
      >
        <div className="flex min-h-[var(--app-header-pill-height)] min-w-0 items-center justify-between gap-2 px-2.5 py-1.5 sm:gap-3 sm:px-4 lg:grid lg:grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] lg:items-center lg:gap-4">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 lg:justify-self-start">
            <MobileNav triggerClassName="lg:hidden" side="left" />
            {brandLink}
          </div>
          <nav
            aria-label={t("mainNavigation")}
            data-slot="floating-nav-track"
            className="hidden max-w-full min-w-0 items-center overflow-x-auto rounded-full border border-border/80 bg-muted/70 p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:flex lg:justify-self-center"
          >
            <NavLinks navStyle="pill" tooltipSide={tooltipSide} />
          </nav>
          {utilityControls}
        </div>
      </header>
    )
  }

  return (
    <header
      data-slot="app-header"
      data-nav-edge={edge}
      data-header-style="standard"
      role={isBottom ? "region" : undefined}
      aria-label={isBottom ? t("bottomNavigation") : undefined}
      className={cn(
        "border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60",
        isBottom
          ? "pointer-events-auto w-full border-t pb-[env(safe-area-inset-bottom)]"
          : "sticky top-0 z-40 border-b"
      )}
    >
      <Container className="flex h-[var(--app-header-height)] min-w-0 items-center gap-1.5 sm:gap-2 lg:gap-6 xl:gap-8">
        <MobileNav triggerClassName="lg:hidden" side="left" />
        {brandLink}
        <nav
          aria-label={t("mainNavigation")}
          className="hidden h-full min-w-0 flex-1 overflow-x-auto px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:flex"
        >
          <NavLinks navStyle={standardNavStyle} tooltipSide={tooltipSide} />
        </nav>
        {utilityControls}
      </Container>
    </header>
  )
}
