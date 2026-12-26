"use client"

import { useTranslations } from "next-intl"

import { SettingsWorkspace } from "@/components/features/settings/settings-workspace"
import { useSettingsModal } from "@/components/settings/settings-provider"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"

function isTargetInsideNestedDialog(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest(
      '[data-slot="alert-dialog-content"], [data-slot="alert-dialog-overlay"], [data-slot="shortcut-recorder-dialog"], [data-slot="update-restart-dialog"], [data-update-restarting-overlay="true"]'
    )
  )
}

export function SettingsWindowModal() {
  const t = useTranslations("settings")
  const { settingsOpen, setSettingsOpen, closeSettings, isModalDismissBlocked } = useSettingsModal()

  return (
    <Dialog
      open={settingsOpen}
      onOpenChange={(open) => {
        if (!open && isModalDismissBlocked()) return
        setSettingsOpen(open)
      }}
    >
      <DialogContent
        data-settings-window-modal="true"
        showCloseButton={false}
        onPointerDownOutside={(event) => {
          if (isTargetInsideNestedDialog(event.target) || isModalDismissBlocked()) {
            event.preventDefault()
          }
        }}
        onInteractOutside={(event) => {
          if (isTargetInsideNestedDialog(event.target) || isModalDismissBlocked()) {
            event.preventDefault()
          }
        }}
        onEscapeKeyDown={(event) => {
          if (isModalDismissBlocked()) {
            event.preventDefault()
          }
        }}
        className="flex h-[min(90dvh,860px)] w-[calc(100vw-1rem)] max-w-[min(1160px,calc(100vw-1rem))] min-w-0 flex-col gap-0 overflow-hidden rounded-xl border border-border bg-background p-0 shadow-modal sm:w-[92vw] sm:max-w-[min(1160px,92vw)]"
      >
        <DialogTitle className="sr-only">{t("title")}</DialogTitle>
        <DialogDescription className="sr-only">{t("description")}</DialogDescription>
        {settingsOpen && (
          <SettingsWorkspace variant="modal" initialSnapshot={null} onClose={closeSettings} />
        )}
      </DialogContent>
    </Dialog>
  )
}
