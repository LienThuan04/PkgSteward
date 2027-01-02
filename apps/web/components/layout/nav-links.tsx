"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cva, type VariantProps } from "class-variance-authority"
import {
  CpuIcon,
  FolderGit2Icon,
  GlobeIcon,
  HardDriveIcon,
  type LucideIcon,
  PaletteIcon,
  Trash2Icon,
} from "lucide-react"
import { useTranslations } from "next-intl"

import { getNavCurrent, IS_DEV_ENVIRONMENT, type NavIconKey, navItems } from "@/components/layout/nav-items"
import { useSettingsBehaviorOptional } from "@/components/settings/settings-provider"
import { ShortcutTooltip } from "@/components/shortcuts/shortcut-tooltip"
import type { ShortcutId } from "@/lib/shortcuts/shortcut-registry"
import { cn } from "@/lib/utils"

const NAV_ICONS = {
  projects: FolderGit2Icon,
  diskUsage: HardDriveIcon,
  cleanup: Trash2Icon,
  globalPackages: GlobeIcon,
  nodeRuntime: CpuIcon,
  designSystem: PaletteIcon,
} satisfies Record<NavIconKey, LucideIcon>

const NAV_SHORTCUT_IDS: Readonly<Record<NavIconKey, ShortcutId>> = {
  projects: "nav.projects",
  diskUsage: "nav.diskUsage",
  cleanup: "nav.cleanup",
  globalPackages: "nav.globalPackages",
  nodeRuntime: "nav.nodeRuntime",
  designSystem: "nav.designSystem",
}

// Mục đang chọn có gạch chân đỏ (topbar chuẩn), viên thuốc nổi (topbar floating-pill) hoặc nền nổi (sidebar/mobile).
const navLinkVariants = cva(
  "text-button text-muted-foreground transition-colors focus-ring hover:text-foreground",
  {
    variants: {
      orientation: {
        horizontal: "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap",
        vertical:
          "flex h-11 w-full items-center gap-2.5 rounded-md px-3 hover:bg-muted data-active:bg-muted data-active:text-foreground",
      },
      navStyle: {
        underline: "",
        overline: "",
        pill: "",
      },
    },
    compoundVariants: [
      {
        orientation: "horizontal",
        navStyle: "underline",
        className:
          "relative h-full rounded-sm data-active:text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:rounded-full after:bg-primary after:opacity-0 data-active:after:opacity-100",
      },
      {
        orientation: "horizontal",
        navStyle: "overline",
        className:
          "relative h-full rounded-sm data-active:text-foreground after:absolute after:inset-x-0 after:top-0 after:h-[3px] after:rounded-full after:bg-primary after:opacity-0 data-active:after:opacity-100",
      },
      {
        orientation: "horizontal",
        navStyle: "pill",
        className:
          "min-h-9 rounded-full px-[var(--app-header-pill-pad-x)] py-1.5 hover:bg-background/70 data-active:bg-primary data-active:text-primary-foreground data-active:hover:bg-primary data-active:hover:text-primary-foreground",
      },
      {
        orientation: "vertical",
        navStyle: "pill",
        className:
          "rounded-full hover:bg-background/70 data-active:bg-primary data-active:text-primary-foreground data-active:hover:bg-primary data-active:hover:text-primary-foreground",
      },
    ],
    defaultVariants: {
      orientation: "horizontal",
      navStyle: "underline",
    },
  }
)

export function NavLinks({
  orientation = "horizontal",
  navStyle = "underline",
  collapsed = false,
  showIcons = false,
  showShortcutTooltips = true,
  tooltipSide,
  onNavigate,
}: VariantProps<typeof navLinkVariants> & {
  collapsed?: boolean
  showIcons?: boolean
  showShortcutTooltips?: boolean
  tooltipSide?: "top" | "right" | "bottom" | "left"
  /** Gọi khi bấm 1 link — VD: đóng menu mobile. */
  onNavigate?: () => void
}) {
  const t = useTranslations("nav")
  const pathname = usePathname()
  const behavior = useSettingsBehaviorOptional()
  const showDesignSystem =
    IS_DEV_ENVIRONMENT && (behavior ? behavior.showDesignSystemInNav : false)
  const resolvedTooltipSide = tooltipSide ?? (orientation === "horizontal" ? "bottom" : "right")

  const visibleItems = navItems.filter((item) => item.href !== "/design-system" || showDesignSystem)

  return (
    <ul
      className={cn(
        "flex",
        orientation === "vertical"
          ? "flex-col gap-1"
          : navStyle === "pill"
            ? "items-center gap-[var(--app-header-pill-nav-gap)]"
            : "h-full gap-[var(--app-header-nav-gap)]"
      )}
    >
      {visibleItems.map((item) => {
        const current = getNavCurrent(pathname, item.href)
        const Icon = NAV_ICONS[item.iconKey]
        const label = t(item.labelKey)
        const shortcutId = showShortcutTooltips ? NAV_SHORTCUT_IDS[item.iconKey] : undefined

        const link = (
          <Link
            href={item.href}
            aria-current={current}
            aria-label={collapsed ? label : undefined}
            data-slot="nav-link"
            data-orientation={orientation ?? "horizontal"}
            data-collapsed={collapsed && orientation === "vertical" ? "true" : undefined}
            data-active={current ? "" : undefined}
            onClick={onNavigate}
            className={cn(
              navLinkVariants({ orientation, navStyle }),
              collapsed && orientation === "vertical" && "justify-center px-0",
              collapsed && orientation === "vertical" && navStyle === "pill" && "size-10 mx-auto"
            )}
          >
            {(showIcons || collapsed) && <Icon className="size-4 shrink-0" aria-hidden />}
            {!collapsed && <span>{label}</span>}
          </Link>
        )

        return (
          <li key={item.href} className={cn("flex", orientation === "vertical" && "w-full")}>
            {collapsed && orientation === "vertical" ? (
              <ShortcutTooltip
                label={label}
                shortcutId={shortcutId}
                side={resolvedTooltipSide}
                delayDuration={150}
              >
                <div className="flex w-full justify-center">{link}</div>
              </ShortcutTooltip>
            ) : showShortcutTooltips ? (
              <ShortcutTooltip
                label={label}
                shortcutId={shortcutId}
                side={resolvedTooltipSide}
                onlyWhenBound
                delayDuration={350}
              >
                {link}
              </ShortcutTooltip>
            ) : (
              link
            )}
          </li>
        )
      })}
    </ul>
  )
}
