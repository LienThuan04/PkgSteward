"use client"

import { Suspense, useEffect, useRef } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"

import { LocaleSwitcher } from "@/components/i18n/locale-switcher"
import { AppBreadcrumbs } from "@/components/layout/app-breadcrumbs"
import { BrandWordmark, Logo } from "@/components/layout/logo"
import { MobileNav } from "@/components/layout/mobile-nav"
import { SettingsNavButton } from "@/components/layout/settings-nav-button"
import { SidebarNav } from "@/components/layout/sidebar-nav"
import { TopNav } from "@/components/layout/top-nav"
import { UpdateNavButton } from "@/components/layout/update-nav-button"
import { useSettingsLayout } from "@/components/settings/settings-provider"
import { ModeToggle } from "@/components/theme/mode-toggle"
import { isSidebarNavigationLayout } from "@/lib/settings/appearance/appearance-prefs"
import { cn } from "@/lib/utils"

export function AppShell({
  topNav,
  dock,
  children,
}: {
  topNav: React.ReactNode
  dock?: React.ReactNode
  children: React.ReactNode
}) {
  const t = useTranslations("nav")
  const mainRef = useRef<HTMLElement>(null)
  const { navigationLayout, headerStyle } = useSettingsLayout()
  const isFloatingPill = headerStyle === "floating-pill"
  const isRightSidebar = navigationLayout === "sidebar-right"
  const useSidebar = isSidebarNavigationLayout(navigationLayout)
  const useBottomBar = navigationLayout === "bottombar"

  useEffect(() => {
    const root = document.documentElement
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => updateClearance()) : null

    const bindObservedTargets = () => {
      if (!resizeObserver) return
      resizeObserver.disconnect()
      for (const selector of [
        'header[data-slot="app-header"]',
        '[data-slot="bottom-chrome-stack"]',
        'aside[data-slot="runner-dock"]',
      ]) {
        const el = document.querySelector<HTMLElement>(selector)
        if (el) resizeObserver.observe(el)
      }
    }

    const updateClearance = () => {
      const topHeader = document.querySelector<HTMLElement>(
        'header[data-slot="app-header"]:not([data-nav-edge="bottom"])'
      )
      const bottomEl =
        document.querySelector<HTMLElement>('[data-slot="bottom-chrome-stack"]') ??
        document.querySelector<HTMLElement>('aside[data-slot="runner-dock"]')

      const topRect = topHeader?.getBoundingClientRect()
      if (topRect && topRect.height > 0) {
        root.style.setProperty("--app-top-clearance", `${Math.ceil(topRect.bottom + 24)}px`)
      } else {
        root.style.removeProperty("--app-top-clearance")
      }

      const bottomRect = bottomEl?.getBoundingClientRect()
      if (bottomRect && bottomRect.height > 0) {
        root.style.setProperty("--app-bottom-clearance", `${Math.ceil(bottomRect.height + 24)}px`)
      } else {
        root.style.removeProperty("--app-bottom-clearance")
      }
    }

    bindObservedTargets()
    updateClearance()

    const parentEl = mainRef.current?.parentElement
    const mutationObserver =
      parentEl && typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            bindObservedTargets()
            updateClearance()
          })
        : null
    if (parentEl && mutationObserver) {
      mutationObserver.observe(parentEl, { childList: true })
    }

    window.addEventListener("resize", updateClearance)

    return () => {
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      window.removeEventListener("resize", updateClearance)
      root.style.removeProperty("--app-top-clearance")
      root.style.removeProperty("--app-bottom-clearance")
    }
  }, [navigationLayout, headerStyle])

  if (useBottomBar) {
    return (
      <>
        <main ref={mainRef} id="main-content" tabIndex={-1} className="flex flex-1 flex-col outline-none">
          <Suspense fallback={null}>
            <AppBreadcrumbs />
          </Suspense>
          {children}
        </main>
        <div
          data-slot="bottom-chrome-stack"
          className="pointer-events-none sticky bottom-0 z-40 mt-auto flex flex-col"
        >
          {dock}
          <TopNav edge="bottom" />
        </div>
      </>
    )
  }

  if (!useSidebar) {
    return (
      <>
        {topNav}
        <main ref={mainRef} id="main-content" tabIndex={-1} className="flex flex-1 flex-col outline-none">
          <Suspense fallback={null}>
            <AppBreadcrumbs />
          </Suspense>
          {children}
        </main>{dock}
      </>
    )
  }

  const sidebarSide = isRightSidebar ? "right" : "left"

  return (
    <div className="flex min-h-full flex-1">
      {!isRightSidebar && <SidebarNav side="left" />}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          data-slot="app-header"
          data-header-style={isFloatingPill ? "floating-pill" : "standard"}
          className={cn(
            "z-40 flex items-center gap-2 md:hidden",
            isFloatingPill
              ? "sticky top-[var(--app-header-float-top)] mx-auto mt-[var(--app-header-float-top)] min-h-[var(--app-header-pill-height)] w-[calc(100%-var(--app-header-float-inset)*2)] rounded-full border border-border/80 bg-background/85 px-3 py-1.5 shadow-modal backdrop-blur-md supports-[backdrop-filter]:bg-background/72"
              : "sticky top-0 h-14 border-b border-border bg-background px-3 sm:px-4"
          )}
        >
          {!isRightSidebar && <MobileNav side={sidebarSide} />}
          <Link
            href="/"
            data-underline-exempt="true"
            className="flex min-w-0 items-center gap-1.5 rounded-sm text-heading-lg font-bold focus-ring sm:gap-2"
          >
            <Logo className="size-7 shrink-0" />
            <BrandWordmark label={t("brand")} className="truncate" />
          </Link>
          <div
            data-slot="header-actions"
            className="ms-auto flex shrink-0 items-center gap-0.5 sm:gap-1"
          >
            <UpdateNavButton
              variant="compact"
              tooltipSide="bottom"
              className={isFloatingPill ? "rounded-full" : undefined}
            />
            <LocaleSwitcher tooltipSide="bottom" menuSide="bottom" />
            <ModeToggle tooltipSide="bottom" menuSide="bottom" />
            <SettingsNavButton tooltipSide="bottom" />
            {isRightSidebar && <MobileNav side={sidebarSide} />}
          </div>
        </header>
        <main ref={mainRef} id="main-content" tabIndex={-1} className="flex flex-1 flex-col outline-none">
          <Suspense fallback={null}>
            <AppBreadcrumbs />
          </Suspense>
          {children}
        </main>{dock}
      </div>
      {isRightSidebar && <SidebarNav side="right" />}
    </div>
  )
}
