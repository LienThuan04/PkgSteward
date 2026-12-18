"use client"

import { usePathname } from "next/navigation"
import { SettingsIcon } from "lucide-react"
import { useTranslations } from "next-intl"

import { getNavCurrent } from "@/components/layout/nav-items"
import { useSettingsModalOptional } from "@/components/settings/settings-provider"
import { ShortcutTooltip } from "@/components/shortcuts/shortcut-tooltip"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** Nút biểu tượng Cài đặt mở cửa sổ Settings nổi ngay trong ứng dụng. */
export function SettingsNavButton({
  tooltipSide = "bottom",
}: {
  tooltipSide?: "top" | "right" | "bottom" | "left"
}) {
  const t = useTranslations("nav")
  const pathname = usePathname()
  const modal = useSettingsModalOptional()

  const onSettingsRoute = Boolean(getNavCurrent(pathname, "/settings"))
  const isOpen = Boolean(modal?.settingsOpen)
  const isActive = onSettingsRoute || isOpen
  const hasRestartPending = Boolean(modal?.hasRestartPending)
  const label = t("settings")
  const restartBadge = t("restartBadge")
  const accessibleLabel = hasRestartPending ? `${label} — ${restartBadge}` : label
  const tooltipLabel = hasRestartPending ? `${label} (${restartBadge})` : label

  return (
    <ShortcutTooltip
      label={tooltipLabel}
      shortcutId={onSettingsRoute ? undefined : "app.openSettings"}
      side={tooltipSide}
      delayDuration={200}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={accessibleLabel}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-current={onSettingsRoute ? "page" : undefined}
        onClick={() => {
          if (!onSettingsRoute) {
            modal?.openSettings()
          }
        }}
        className={cn("relative", isActive && "bg-muted text-foreground")}
      >
        <SettingsIcon aria-hidden />
        {hasRestartPending && (
          <span
            className="absolute top-1.5 right-1.5 size-2 rounded-full bg-warning"
            aria-hidden
          />
        )}
      </Button>
    </ShortcutTooltip>
  )
}
