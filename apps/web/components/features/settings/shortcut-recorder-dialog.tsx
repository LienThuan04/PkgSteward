"use client"

import { useCallback, useEffect, useState } from "react"
import {
  AlertTriangleIcon,
  EraserIcon,
  KeyboardIcon,
  RotateCcwIcon,
} from "lucide-react"
import { useTranslations } from "next-intl"

import { useSettingsActions } from "@/components/settings/settings-provider"
import { SHORTCUT_COMMAND_MESSAGE_KEYS } from "@/components/shortcuts/shortcut-i18n"
import { useShortcuts } from "@/components/shortcuts/shortcuts-provider"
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
  keyboardEventToCombo,
  validateAssignableCombo,
} from "@/lib/shortcuts/shortcut-keys"
import {
  findShortcutConflict,
  type ResolvedShortcut,
  type ShortcutId,
} from "@/lib/shortcuts/shortcut-registry"
import { cn } from "@/lib/utils"

const IGNORED_CAPTURE_KEYS = new Set([
  "control",
  "shift",
  "alt",
  "altgraph",
  "meta",
  "os",
  "capslock",
  "numlock",
  "scrolllock",
  "fn",
  "fnlock",
  "hyper",
  "super",
  "symbol",
  "dead",
  "process",
  "unidentified",
])

export function ShortcutRecorderDialog({
  target,
  resolvedShortcuts,
  onClose,
  onSave,
}: {
  target: ResolvedShortcut | null
  resolvedShortcuts: readonly ResolvedShortcut[]
  onClose: () => void
  onSave: (
    nextCombo: string | null | undefined,
    options?: { replaceConflictId?: ShortcutId | null }
  ) => Promise<void>
}) {
  const t = useTranslations("shortcuts")
  const tCommon = useTranslations("common")
  const { acquireRecordingLock } = useShortcuts()
  const { acquireModalBusy } = useSettingsActions()

  const [capturedCombo, setCapturedCombo] = useState<string | null>(
    () => target?.combo ?? null
  )
  const [bareKeyNotice, setBareKeyNotice] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const open = target !== null

  useEffect(() => {
    if (!open) return
    const releaseLock = acquireRecordingLock()
    const releaseBusy = acquireModalBusy()
    return () => {
      releaseBusy()
      releaseLock()
    }
  }, [acquireModalBusy, acquireRecordingLock, open])

  const validation = capturedCombo ? validateAssignableCombo(capturedCombo) : null
  const conflict =
    target && validation?.ok
      ? findShortcutConflict(resolvedShortcuts, validation.combo, target.id)
      : null

  const canSaveDirect =
    Boolean(target) &&
    Boolean(validation?.ok) &&
    !conflict &&
    validation?.ok &&
    validation.combo !== target?.combo &&
    !submitting

  const commitSave = useCallback(
    async (
      nextCombo: string | null | undefined,
      options?: { replaceConflictId?: ShortcutId | null }
    ) => {
      if (submitting) return
      setSubmitting(true)
      try {
        await onSave(nextCombo, options)
        onClose()
      } finally {
        setSubmitting(false)
      }
    },
    [onClose, onSave, submitting]
  )

  useEffect(() => {
    if (!open || !target) return

    const handleCapture = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return

      event.preventDefault()
      event.stopPropagation()

      if (submitting) return

      const hasModifiers = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey

      if (!hasModifiers && event.key === "Escape") {
        onClose()
        return
      }

      if (!hasModifiers && (event.key === "Backspace" || event.key === "Delete")) {
        setCapturedCombo(null)
        setBareKeyNotice(false)
        return
      }

      if (!hasModifiers && event.key === "Enter") {
        if (canSaveDirect && validation?.ok) {
          void commitSave(validation.combo)
        }
        return
      }

      const nextCombo = keyboardEventToCombo({
        key: event.key,
        code: event.code,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
      })

      if (nextCombo) {
        setCapturedCombo(nextCombo)
        setBareKeyNotice(false)
        return
      }

      const lowerKey = event.key.toLowerCase()
      if (!IGNORED_CAPTURE_KEYS.has(lowerKey)) {
        setCapturedCombo(null)
        setBareKeyNotice(true)
      }
    }

    window.addEventListener("keydown", handleCapture, true)
    return () => window.removeEventListener("keydown", handleCapture, true)
  }, [canSaveDirect, commitSave, onClose, open, submitting, target, validation])

  if (!target) return null

  const cmdKey = SHORTCUT_COMMAND_MESSAGE_KEYS[target.id]
  const conflictCmdKey = conflict ? SHORTCUT_COMMAND_MESSAGE_KEYS[conflict.id] : null

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) onClose()
      }}
    >
      <DialogContent
        data-slot="shortcut-recorder-dialog"
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => {
          event.stopPropagation()
        }}
        className="flex w-[calc(100vw-1rem)] max-w-md flex-col gap-5 p-5 sm:max-w-md sm:p-6"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyboardIcon className="size-5 shrink-0 text-primary" aria-hidden />
            <span>{t("recorder.title")}</span>
          </DialogTitle>
          <DialogDescription>
            {t("recorder.commandLabel", { command: t(`commands.${cmdKey}.title`) })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div
            role="status"
            aria-live="polite"
            className={cn(
              "flex min-h-20 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-4 text-center transition-colors",
              validation && !validation.ok
                ? "border-destructive/60 bg-destructive/5"
                : conflict
                  ? "border-warning/60 bg-warning-soft/50"
                  : "border-primary/50 bg-muted/35"
            )}
          >
            {capturedCombo ? (
              <ShortcutKeycaps combo={capturedCombo} size="md" />
            ) : (
              <span className="text-body-sm text-muted-foreground">
                {t("recorder.pressPrompt")}
              </span>
            )}
            <span className="text-caption text-muted-foreground">
              {t("recorder.hintKeys")}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-caption text-muted-foreground">
            <span>{t("recorder.defaultPrefix")}</span>
            <ShortcutKeycaps combo={target.defaultCombo} size="sm" />
          </div>

          {(bareKeyNotice || (validation && !validation.ok)) && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-body-sm text-destructive"
            >
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {bareKeyNotice || (validation && !validation.ok && validation.reason === "modifier-required")
                  ? t("recorder.errors.modifierRequired")
                  : validation && !validation.ok && validation.reason === "reserved"
                    ? t("recorder.errors.reserved", {
                        category: t(
                          `recorder.reservedCategories.${validation.reservedCategory ?? "browser-window"}`
                        ),
                      })
                    : t("recorder.errors.invalid")}
              </span>
            </div>
          )}

          {conflict && conflictCmdKey && validation?.ok && (
            <div
              role="status"
              className="flex flex-col gap-2.5 rounded-md border border-warning/40 bg-warning-soft p-3 text-body-sm text-warning"
            >
              <div className="flex items-start gap-2">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="text-foreground">
                  {t("recorder.conflictMessage", {
                    existing: t(`commands.${conflictCmdKey}.title`),
                  })}
                </span>
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={submitting}
                  onClick={() =>
                    void commitSave(validation.combo, { replaceConflictId: conflict.id })
                  }
                >
                  {t("recorder.overrideConflictCta")}
                </Button>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={submitting || target.source === "unbound"}
              onClick={() => void commitSave(null)}
            >
              <EraserIcon className="size-4" aria-hidden />
              {t("actions.unbind")}
            </Button>
            {target.isModified && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => void commitSave(undefined)}
              >
                <RotateCcwIcon className="size-4" aria-hidden />
                {t("actions.resetDefault")}
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="secondary" disabled={submitting} onClick={onClose}>
              {tCommon("cancel")}
            </Button>
            <Button
              type="button"
              variant="default"
              disabled={!canSaveDirect}
              onClick={() => {
                if (validation?.ok) void commitSave(validation.combo)
              }}
            >
              {t("recorder.saveCta")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
