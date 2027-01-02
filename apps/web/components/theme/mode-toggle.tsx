"use client"

import { useState } from "react"
import {
  type LucideIcon,
  MonitorIcon,
  MoonIcon,
  SunIcon,
  SunMoonIcon,
} from "lucide-react"
import { useTranslations } from "next-intl"
import { useTheme } from "next-themes"

import { useSettingsActionsOptional } from "@/components/settings/settings-provider"
import { ShortcutTooltip } from "@/components/shortcuts/shortcut-tooltip"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { type ThemeMode, themeModes } from "@/lib/theme/presets"

const MODE_ICONS = {
  light: SunIcon,
  dark: MoonIcon,
  system: MonitorIcon,
} satisfies Record<ThemeMode, LucideIcon>

/** Chọn chế độ Sáng / Tối / Theo hệ thống và đồng bộ về settings.json. */
export function ModeToggle({
  tooltipSide = "bottom",
  menuSide = "bottom",
}: {
  tooltipSide?: "top" | "right" | "bottom" | "left"
  menuSide?: "top" | "right" | "bottom" | "left"
} = {}) {
  const t = useTranslations("theme")
  const { theme, setTheme } = useTheme()
  const settingsActions = useSettingsActionsOptional()
  const [menuOpen, setMenuOpen] = useState(false)

  function handleChange(value: string) {
    if (!themeModes.includes(value as ThemeMode)) return
    const nextMode = value as ThemeMode
    setTheme(nextMode)
    if (settingsActions) {
      void settingsActions.updatePreferences({ appearance: { themeMode: nextMode } })
    }
  }

  return (
    <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
      <ShortcutTooltip
        label={t("label")}
        shortcutId="view.toggleTheme"
        side={tooltipSide}
        suppressed={menuOpen}
        delayDuration={250}
      >
        <span className="inline-flex">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t("label")}>
              <SunMoonIcon />
            </Button>
          </DropdownMenuTrigger>
        </span>
      </ShortcutTooltip>
      <DropdownMenuContent align="end" side={menuSide}>
        <DropdownMenuLabel>{t("label")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={handleChange}>
          {themeModes.map((mode) => {
            const Icon = MODE_ICONS[mode]
            return (
              <DropdownMenuRadioItem key={mode} value={mode}>
                <Icon />
                {t(mode)}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
