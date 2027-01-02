"use client"

import Link from "next/link"
import {
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
} from "lucide-react"
import { useTranslations } from "next-intl"

import { LocaleSwitcher } from "@/components/i18n/locale-switcher"
import { BrandWordmark, Logo } from "@/components/layout/logo"
import { NavLinks } from "@/components/layout/nav-links"
import { SettingsNavButton } from "@/components/layout/settings-nav-button"
import { UpdateNavButton } from "@/components/layout/update-nav-button"
import { useSettingsActions, useSettingsLayout } from "@/components/settings/settings-provider"
import { useUpdateStatusOptional } from "@/components/settings/update-status-provider"
import { ShortcutTooltip } from "@/components/shortcuts/shortcut-tooltip"
import { ModeToggle } from "@/components/theme/mode-toggle"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { shouldShowProactiveUpdateButton } from "@/lib/settings/runtime/update-status"
import { cn } from "@/lib/utils"

/** Thanh điều hướng dọc trái/phải kiểu ứng dụng desktop, hỗ trợ thu gọn và Floating Pill. */
export function SidebarNav({ side = "left" }: { side?: "left" | "right" } = {}) {
  const t = useTranslations("nav")
  const { sidebarCollapsed: collapsed, headerStyle } = useSettingsLayout()
  const { updatePreferences } = useSettingsActions()
  const updateCtx = useUpdateStatusOptional()
  const hasUpdate = shouldShowProactiveUpdateButton(updateCtx?.updateStatus)
  const isFloatingPill = headerStyle === "floating-pill"
  const isRight = side === "right"
  const tooltipSide = isRight ? "left" : "right"
  const menuSide = isRight ? "left" : "right"
  const CollapseIcon = isRight ? PanelRightCloseIcon : PanelLeftCloseIcon
  const ExpandIcon = isRight ? PanelRightOpenIcon : PanelLeftOpenIcon

  return (
    <aside
      aria-label={t("mainNavigation")}
      data-slot="app-sidebar"
      data-sidebar-side={side}
      data-header-style={isFloatingPill ? "floating-pill" : "standard"}
      className={cn(
        "sticky z-30 hidden shrink-0 flex-col transition-[width] duration-150 md:flex",
        isFloatingPill
          ? cn(
              "top-[var(--app-header-float-top)] my-[var(--app-header-float-top)] h-[calc(100dvh-var(--app-header-float-top)*2)] rounded-xl border border-border/80 bg-background/85 shadow-modal backdrop-blur-md supports-[backdrop-filter]:bg-background/72",
              isRight ? "me-[var(--app-header-float-inset)]" : "ms-[var(--app-header-float-inset)]",
              collapsed ? "w-[4.5rem]" : "w-64"
            )
          : cn(
              "top-0 h-dvh bg-card/50",
              isRight ? "border-s border-border" : "border-e border-border",
              collapsed ? "w-16" : "w-60"
            )
      )}
    >
      <div
        className={cn(
          "flex items-center",
          isFloatingPill ? "border-b border-border/60" : "border-b border-border",
          collapsed
            ? "flex-col gap-2 px-2 py-3"
            : cn(
                "h-[var(--app-header-height)] justify-between px-3",
                isRight && "flex-row-reverse"
              )
        )}
      >
        {collapsed ? (
          <>
            <Tooltip delayDuration={150}>
              <TooltipTrigger asChild>
                <Link
                  href="/"
                  data-underline-exempt="true"
                  aria-label={t("brand")}
                  className={cn(
                    "flex size-10 items-center justify-center text-primary transition-colors hover:bg-muted focus-ring",
                    isFloatingPill ? "rounded-full" : "rounded-md"
                  )}
                >
                  <Logo className="size-7 shrink-0" />
                </Link>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide}>{t("brand")}</TooltipContent>
            </Tooltip>
            <ShortcutTooltip
              label={t("expandSidebar")}
              shortcutId="view.toggleSidebar"
              side={tooltipSide}
              delayDuration={150}
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={isFloatingPill ? "rounded-full" : undefined}
                aria-label={t("expandSidebar")}
                onClick={() => {
                  void updatePreferences({ appearance: { sidebarCollapsed: false } })
                }}
              >
                <ExpandIcon />
              </Button>
            </ShortcutTooltip>
          </>
        ) : (
          <>
            <Link
              href="/"
              data-underline-exempt="true"
              className="flex min-w-0 items-center gap-2 rounded-sm text-heading-lg font-bold focus-ring"
            >
              <Logo className="size-7 shrink-0" />
              <BrandWordmark label={t("brand")} className="truncate" />
            </Link>
            <ShortcutTooltip
              label={t("collapseSidebar")}
              shortcutId="view.toggleSidebar"
              side="bottom"
              delayDuration={300}
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={isFloatingPill ? "rounded-full" : undefined}
                aria-label={t("collapseSidebar")}
                onClick={() => {
                  void updatePreferences({ appearance: { sidebarCollapsed: true } })
                }}
              >
                <CollapseIcon />
              </Button>
            </ShortcutTooltip>
          </>
        )}
      </div>

      <nav
        aria-label={t("mainNavigation")}
        className={cn("flex-1 overflow-y-auto", isFloatingPill ? "p-1.5" : "p-2.5")}
      >
        {isFloatingPill ? (
          <div
            data-slot="floating-nav-track"
            className={cn(
              "flex flex-col gap-1 border border-border/65 bg-muted/45",
              collapsed ? "items-center rounded-xl px-1 py-1.5" : "rounded-xl p-1.5"
            )}
          >
            <NavLinks
              orientation="vertical"
              navStyle="pill"
              collapsed={collapsed}
              showIcons
              tooltipSide={tooltipSide}
            />
          </div>
        ) : (
          <NavLinks
            orientation="vertical"
            navStyle="underline"
            collapsed={collapsed}
            showIcons
            tooltipSide={tooltipSide}
          />
        )}
      </nav>

      {!collapsed && hasUpdate && (
        <div
          className={cn(
            "px-2.5 pt-2.5",
            isFloatingPill ? "border-t border-border/60" : "border-t border-border"
          )}
        >
          <UpdateNavButton
            variant="pill"
            tooltipSide={tooltipSide}
            className={cn("w-full justify-center", isFloatingPill && "rounded-full")}
          />
        </div>
      )}

      <div
        data-slot="header-actions"
        className={cn(
          "flex items-center gap-1 p-2.5",
          (collapsed || !hasUpdate) &&
            (isFloatingPill ? "border-t border-border/60" : "border-t border-border"),
          collapsed ? "flex-col" : "justify-between"
        )}
      >
        {collapsed && (
          <UpdateNavButton
            variant="compact"
            tooltipSide={tooltipSide}
            className={isFloatingPill ? "rounded-full" : undefined}
          />
        )}
        <LocaleSwitcher tooltipSide={collapsed ? tooltipSide : "top"} menuSide={menuSide} />
        <ModeToggle tooltipSide={collapsed ? tooltipSide : "top"} menuSide={menuSide} />
        <SettingsNavButton tooltipSide={collapsed ? tooltipSide : "top"} />
      </div>
    </aside>
  )
}
