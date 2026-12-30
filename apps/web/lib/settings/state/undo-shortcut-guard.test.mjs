import assert from "node:assert/strict"
import test from "node:test"
import {
  resolveSettingsUndoAction,
  shouldHandleSettingsUndoShortcut,
} from "./undo-shortcut-guard.ts"

const baseEvent = {
  key: "z",
  ctrlKey: true,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  repeat: false,
  isComposing: false,
  defaultPrevented: false,
  target: { tagName: "DIV" },
}

const baseState = {
  canUndo: true,
  canRedo: true,
  busy: false,
  hasBlockingOverlay: false,
  isRecordingShortcut: false,
  isCheatsheetOpen: false,
}

test("resolveSettingsUndoAction maps Ctrl/Cmd+Z, Ctrl+Shift+Z, and Ctrl+Y cleanly", () => {
  assert.equal(resolveSettingsUndoAction(baseEvent), "undo")
  assert.equal(resolveSettingsUndoAction({ ...baseEvent, ctrlKey: false, metaKey: true }), "undo")
  assert.equal(resolveSettingsUndoAction({ ...baseEvent, shiftKey: true }), "redo")
  assert.equal(resolveSettingsUndoAction({ ...baseEvent, key: "y" }), "redo")
  assert.equal(resolveSettingsUndoAction({ ...baseEvent, key: "y", shiftKey: true }), null)
  assert.equal(resolveSettingsUndoAction({ ...baseEvent, altKey: true }), null)
  assert.equal(resolveSettingsUndoAction({ ...baseEvent, repeat: true }), null)
  assert.equal(resolveSettingsUndoAction({ ...baseEvent, isComposing: true }), null)
  assert.equal(resolveSettingsUndoAction({ ...baseEvent, defaultPrevented: true }), null)
})

test("shouldHandleSettingsUndoShortcut bails out on editable inputs, overlays, recorder, cheatsheet, and busy state", () => {
  assert.equal(shouldHandleSettingsUndoShortcut(baseEvent, baseState), "undo")
  assert.equal(
    shouldHandleSettingsUndoShortcut({ ...baseEvent, target: { tagName: "TEXTAREA" } }, baseState),
    null
  )
  assert.equal(
    shouldHandleSettingsUndoShortcut(
      { ...baseEvent, target: { tagName: "INPUT", type: "text" } },
      baseState
    ),
    null
  )
  assert.equal(
    shouldHandleSettingsUndoShortcut(
      { ...baseEvent, target: { tagName: "DIV", isContentEditable: true } },
      baseState
    ),
    null
  )
  assert.equal(
    shouldHandleSettingsUndoShortcut(baseEvent, { ...baseState, hasBlockingOverlay: true }),
    null
  )
  assert.equal(
    shouldHandleSettingsUndoShortcut(baseEvent, { ...baseState, isRecordingShortcut: true }),
    null
  )
  assert.equal(
    shouldHandleSettingsUndoShortcut(baseEvent, { ...baseState, isCheatsheetOpen: true }),
    null
  )
  assert.equal(shouldHandleSettingsUndoShortcut(baseEvent, { ...baseState, busy: true }), null)
  assert.equal(shouldHandleSettingsUndoShortcut(baseEvent, { ...baseState, canUndo: false }), null)
  assert.equal(
    shouldHandleSettingsUndoShortcut({ ...baseEvent, key: "y" }, { ...baseState, canRedo: false }),
    null
  )
})
