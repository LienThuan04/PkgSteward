"use client"

import { useState, useTransition } from "react"
import { LanguagesIcon } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { useRouter } from "next/navigation"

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
import { isLocale, localeLabels, locales } from "@/i18n/config"
import { setUserLocale } from "@/i18n/locale"

/** Đổi ngôn ngữ giao diện và đồng bộ cookie + settings.json. */
export function LocaleSwitcher({
  tooltipSide = "bottom",
  menuSide = "bottom",
}: {
  tooltipSide?: "top" | "right" | "bottom" | "left"
  menuSide?: "top" | "right" | "bottom" | "left"
} = {}) {
  const t = useTranslations("locale")
  const locale = useLocale()
  const router = useRouter()
  const settingsActions = useSettingsActionsOptional()
  const [isPending, startTransition] = useTransition()
  const [menuOpen, setMenuOpen] = useState(false)

  function handleChange(value: string) {
    if (!isLocale(value) || value === locale) return
    startTransition(async () => {
      if (settingsActions) {
        await settingsActions.updatePreferences({ behavior: { locale: value } })
        return
      }
      await setUserLocale(value)
      router.refresh()
    })
  }

  return (
    <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
      <ShortcutTooltip
        label={t("label")}
        shortcutId="view.toggleLocale"
        side={tooltipSide}
        suppressed={menuOpen || isPending}
        delayDuration={250}
      >
        <span className="inline-flex">
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("label")}
              disabled={isPending}
            >
              <LanguagesIcon />
            </Button>
          </DropdownMenuTrigger>
        </span>
      </ShortcutTooltip>
      <DropdownMenuContent align="end" side={menuSide}>
        <DropdownMenuLabel>{t("label")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={locale} onValueChange={handleChange}>
          {locales.map((code) => (
            <DropdownMenuRadioItem key={code} value={code} lang={code}>
              {localeLabels[code]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
