import { isEditableEventTarget } from "../../shortcuts/shortcut-keys.ts"

export type SettingsUndoAction = "undo" | "redo"

export interface UndoKeyEventLike {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  repeat?: boolean
  isComposing?: boolean
  defaultPrevented?: boolean
  target?: unknown
}

export interface SettingsUndoGuardState {
  canUndo: boolean
  canRedo: boolean
  busy: boolean
  hasBlockingOverlay: boolean
  isRecordingShortcut: boolean
  isCheatsheetOpen: boolean
}

export function resolveSettingsUndoAction(
  event: UndoKeyEventLike
): SettingsUndoAction | null {
  if (event.altKey || event.repeat || event.isComposing || event.defaultPrevented) {
    return null
  }
  const hasPrimary = event.ctrlKey || event.metaKey
  if (!hasPrimary) return null
  const lower = typeof event.key === "string" ? event.key.toLowerCase() : ""
  if (lower === "z") return event.shiftKey ? "redo" : "undo"
  if (lower === "y" && !event.shiftKey) return "redo"
  return null
}

export function shouldHandleSettingsUndoShortcut(
  event: UndoKeyEventLike,
  state: SettingsUndoGuardState
): SettingsUndoAction | null {
  const action = resolveSettingsUndoAction(event)
  if (!action) return null
  if (
    state.busy ||
    state.hasBlockingOverlay ||
    state.isRecordingShortcut ||
    state.isCheatsheetOpen
  ) {
    return null
  }
  if (isEditableEventTarget(event.target)) return null
  if (action === "undo" && !state.canUndo) return null
  if (action === "redo" && !state.canRedo) return null
  return action
}
