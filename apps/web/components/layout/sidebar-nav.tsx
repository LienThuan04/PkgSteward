"use client"

import Link from "next/link"
import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react"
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

/** Thanh điều hướng dọc kiểu ứng dụng desktop (có thu gọn). */
export function SidebarNav() {
  const t = useTranslations("nav")
  const { sidebarCollapsed: collapsed } = useSettingsLayout()
  const { updatePreferences } = useSettingsActions()
  const updateCtx = useUpdateStatusOptional()
  const hasUpdate = shouldShowProactiveUpdateButton(updateCtx?.updateStatus)

  return (
    <aside
      aria-label={t("mainNavigation")}
      className={cn(
        "sticky top-0 z-30 hidden h-dvh shrink-0 flex-col border-r border-border bg-card/50 transition-[width] duration-150 md:flex",
        collapsed ? "w-16" : "w-60"
      )}
    >
      <div
        className={cn(
          "flex items-center border-b border-border",
          collapsed ? "flex-col gap-2 px-2 py-3" : "h-[var(--app-header-height)] justify-between px-3"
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
                  className="flex size-10 items-center justify-center rounded-md text-primary transition-colors hover:bg-muted focus-ring"
                >
                  <Logo className="size-7 shrink-0" />
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right">{t("brand")}</TooltipContent>
            </Tooltip>
            <ShortcutTooltip
              label={t("expandSidebar")}
              shortcutId="view.toggleSidebar"
              side="right"
              delayDuration={150}
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("expandSidebar")}
                onClick={() => {
                  void updatePreferences({ appearance: { sidebarCollapsed: false } })
                }}
              >
                <PanelLeftOpenIcon />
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
                aria-label={t("collapseSidebar")}
                onClick={() => {
                  void updatePreferences({ appearance: { sidebarCollapsed: true } })
                }}
              >
                <PanelLeftCloseIcon />
              </Button>
            </ShortcutTooltip>
          </>
        )}
      </div>

      <nav aria-label={t("mainNavigation")} className="flex-1 overflow-y-auto p-2.5">
        <NavLinks orientation="vertical" collapsed={collapsed} showIcons />
      </nav>

      {!collapsed && hasUpdate && (
        <div className="border-t border-border px-2.5 pt-2.5">
          <UpdateNavButton
            variant="pill"
            tooltipSide="right"
            className="w-full justify-center"
          />
        </div>
      )}

      <div
        className={cn(
          "flex items-center gap-1 p-2.5",
          (collapsed || !hasUpdate) && "border-t border-border",
          collapsed ? "flex-col" : "justify-between"
        )}
      >
        {collapsed && <UpdateNavButton variant="compact" tooltipSide="right" />}
        <LocaleSwitcher tooltipSide={collapsed ? "right" : "top"} />
        <ModeToggle tooltipSide={collapsed ? "right" : "top"} />
        <SettingsNavButton tooltipSide={collapsed ? "right" : "top"} />
      </div>
    </aside>
  )
}
