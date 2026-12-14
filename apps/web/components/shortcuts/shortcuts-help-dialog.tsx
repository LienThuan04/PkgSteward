"use client"

import { AlertTriangleIcon, KeyboardIcon, Settings2Icon } from "lucide-react"
import { useTranslations } from "next-intl"

import { IS_DEV_ENVIRONMENT } from "@/components/layout/nav-items"
import { useSettingsBehavior, useSettingsModal, useSettingsShortcuts } from "@/components/settings/settings-provider"
import { SHORTCUT_COMMAND_MESSAGE_KEYS } from "@/components/shortcuts/shortcut-i18n"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ShortcutKeycaps } from "@/components/ui/kbd"
import {
  resolveShortcuts,
  SHORTCUT_CATEGORIES,
} from "@/lib/shortcuts/shortcut-registry"

export function ShortcutsHelpDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslations("shortcuts")
  const behavior = useSettingsBehavior()
  const shortcuts = useSettingsShortcuts()
  const { openSettings } = useSettingsModal()

  const includeDevOnly = IS_DEV_ENVIRONMENT && behavior.showDesignSystemInNav
  const resolved = resolveShortcuts(shortcuts, { includeDevOnly })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100vw-1rem)] max-w-2xl flex-col gap-5 overflow-hidden p-5 sm:max-w-2xl sm:p-6">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle className="flex items-center gap-2">
            <KeyboardIcon className="size-5 shrink-0 text-primary" aria-hidden />
            <span>{t("helpDialog.title")}</span>
          </DialogTitle>
          <DialogDescription>{t("helpDialog.description")}</DialogDescription>
        </DialogHeader>

        {!shortcuts.enabled && (
          <div
            role="status"
            className="flex shrink-0 items-start gap-2.5 rounded-md border border-warning/40 bg-warning-soft p-3 text-body-sm text-warning"
          >
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{t("helpDialog.disabledNotice")}</span>
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pr-1">
          {SHORTCUT_CATEGORIES.map((category) => {
            const items = resolved.filter((item) => item.category === category)
            if (items.length === 0) return null
            return (
              <section key={category} className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-1.5">
                  <h3 className="text-body-sm font-semibold text-foreground">
                    {t(`categories.${category}`)}
                  </h3>
                  <Badge variant="secondary">{items.length}</Badge>
                </div>
                <ul className="divide-y divide-border/70 rounded-md border border-border bg-card">
                  {items.map((item) => {
                    const key = SHORTCUT_COMMAND_MESSAGE_KEYS[item.id]
                    return (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-body-sm font-medium text-foreground">
                              {t(`commands.${key}.title`)}
                            </span>
                            {item.source === "custom" && (
                              <Badge variant="outline">{t("sources.custom")}</Badge>
                            )}
                          </div>
                          <p className="text-caption text-muted-foreground">
                            {t(`commands.${key}.description`)}
                          </p>
                        </div>
                        <ShortcutKeycaps
                          combo={item.combo}
                          emptyLabel={t("sources.unbound")}
                          size="sm"
                          className="shrink-0"
                        />
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>

        <DialogFooter className="shrink-0 border-t border-border pt-4" showCloseButton>
          <Button
            type="button"
            variant="default"
            onClick={() => {
              onOpenChange(false)
              openSettings({ tab: "shortcuts" })
            }}
          >
            <Settings2Icon className="size-4" aria-hidden />
            {t("helpDialog.manageCta")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
