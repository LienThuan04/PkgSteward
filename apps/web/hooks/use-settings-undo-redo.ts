"use client"

import { useEffect, useRef } from "react"
import { useShortcutsOptional } from "@/components/shortcuts/shortcuts-provider"
import { shouldHandleSettingsUndoShortcut } from "@/lib/settings/state/undo-shortcut-guard"

function hasBlockingOverlayInDom(): boolean {
  if (typeof document === "undefined") return false
  if (
    document.querySelector(
      '[role="alertdialog"], [data-slot="shortcut-recorder-dialog"], [data-slot="select-content"], [role="listbox"], [role="menu"], [data-slot="popover-content"], [data-slot="dropdown-menu-content"]'
    )
  ) {
    return true
  }
  const dialogs = document.querySelectorAll('[role="dialog"]')
  for (const dialog of dialogs) {
    if (dialog.getAttribute("data-settings-window-modal") !== "true") {
      return true
    }
  }
  return false
}

export function useSettingsUndoRedo(options: {
  enabled: boolean
  canUndo: boolean
  canRedo: boolean
  busy: boolean
  onUndo: () => void
  onRedo: () => void
}): void {
  const shortcuts = useShortcutsOptional()
  const ref = useRef(options)
  useEffect(() => {
    ref.current = options
  })

  const isRecordingShortcut = shortcuts?.isRecording ?? false
  const isCheatsheetOpen = shortcuts?.helpOpen ?? false

  useEffect(() => {
    if (!options.enabled) return
    const handleKeyDown = (event: KeyboardEvent) => {
      const action = shouldHandleSettingsUndoShortcut(event, {
        canUndo: ref.current.canUndo,
        canRedo: ref.current.canRedo,
        busy: ref.current.busy,
        hasBlockingOverlay: hasBlockingOverlayInDom(),
        isRecordingShortcut,
        isCheatsheetOpen,
      })
      if (!action) return
      event.preventDefault()
      event.stopPropagation()
      if (action === "undo") ref.current.onUndo()
      else ref.current.onRedo()
    }
    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [options.enabled, isRecordingShortcut, isCheatsheetOpen])
}
