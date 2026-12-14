import { test } from "node:test"
import assert from "node:assert/strict"

import {
  formatComboTokens,
  getReservedShortcutReason,
  isEditableEventTarget,
  isValidShortcutCombo,
  keyboardEventToCombo,
  normalizeShortcutCombo,
  validateAssignableCombo,
} from "./shortcut-keys.ts"

test("normalizeShortcutCombo canonicalizes modifier order and validates allowed keys", () => {
  assert.equal(normalizeShortcutCombo("Ctrl + ,"), "ctrl+,")
  assert.equal(normalizeShortcutCombo("Shift+Alt+Ctrl+K"), "ctrl+alt+shift+k")
  assert.equal(normalizeShortcutCombo("Meta+B"), "ctrl+b")
  assert.equal(normalizeShortcutCombo("Shift+?"), "shift+?")
  assert.equal(normalizeShortcutCombo("/"), "/")
  assert.equal(normalizeShortcutCombo("alt+arrowleft"), "alt+arrowleft")

  assert.equal(normalizeShortcutCombo("a"), null)
  assert.equal(normalizeShortcutCombo("shift+a"), null)
  assert.equal(normalizeShortcutCombo("shift+/"), null)
  assert.equal(normalizeShortcutCombo("ctrl+ctrl+k"), null)
  assert.equal(normalizeShortcutCombo("ctrl+alt"), null)
  assert.equal(normalizeShortcutCombo("win+k"), null)

  assert.equal(isValidShortcutCombo("alt+1"), true)
  assert.equal(isValidShortcutCombo("enter"), false)
})

test("keyboardEventToCombo maps KeyboardEvent code/key and handles IME/modifiers", () => {
  assert.equal(
    keyboardEventToCombo({
      key: ",",
      code: "Comma",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    }),
    "ctrl+,",
  )

  assert.equal(
    keyboardEventToCombo({
      key: "?",
      code: "Slash",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: true,
    }),
    "shift+?",
  )

  assert.equal(
    keyboardEventToCombo({
      key: "/",
      code: "Slash",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: true,
    }),
    "ctrl+shift+/",
  )

  assert.equal(
    keyboardEventToCombo({
      key: "B",
      code: "KeyB",
      ctrlKey: false,
      metaKey: true,
      altKey: false,
      shiftKey: false,
    }),
    "ctrl+b",
  )

  assert.equal(
    keyboardEventToCombo({
      key: "!",
      code: "Digit1",
      ctrlKey: false,
      metaKey: false,
      altKey: true,
      shiftKey: false,
    }),
    "alt+1",
  )

  // Bare keys or modifier-only events return null
  assert.equal(
    keyboardEventToCombo({
      key: "Control",
      code: "ControlLeft",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    }),
    null,
  )
  assert.equal(
    keyboardEventToCombo({
      key: "a",
      code: "KeyA",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    }),
    null,
  )
  assert.equal(
    keyboardEventToCombo({
      key: "Dead",
      code: "KeyE",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    }),
    null,
  )
})

test("getReservedShortcutReason and validateAssignableCombo guard browser/OS shortcuts", () => {
  assert.equal(getReservedShortcutReason("ctrl+w"), "browser-window")
  assert.equal(getReservedShortcutReason("ctrl+r"), "browser-navigation")
  assert.equal(getReservedShortcutReason("ctrl+shift+i"), "browser-devtools")
  assert.equal(getReservedShortcutReason("ctrl+z"), "os-editing")
  assert.equal(getReservedShortcutReason("ctrl+c"), "os-editing")
  assert.equal(getReservedShortcutReason("alt+1"), null)
  assert.equal(getReservedShortcutReason("ctrl+k"), null)

  assert.deepEqual(validateAssignableCombo("Ctrl+Alt+P"), {
    ok: true,
    combo: "ctrl+alt+p",
  })
  assert.deepEqual(validateAssignableCombo("ctrl+w"), {
    ok: false,
    reason: "reserved",
    reservedCategory: "browser-window",
  })
  assert.deepEqual(validateAssignableCombo("a"), {
    ok: false,
    reason: "modifier-required",
  })
  assert.deepEqual(validateAssignableCombo("shift+a"), {
    ok: false,
    reason: "modifier-required",
  })
  assert.deepEqual(validateAssignableCombo("win+x"), {
    ok: false,
    reason: "invalid",
  })
})

test("formatComboTokens renders cross-platform keycap labels", () => {
  assert.deepEqual(formatComboTokens("ctrl+shift+k"), ["Ctrl", "Shift", "K"])
  assert.deepEqual(formatComboTokens("ctrl+shift+k", { isMac: true }), ["⌘", "⇧", "K"])
  assert.deepEqual(formatComboTokens("alt+,"), ["Alt", ","])
  assert.deepEqual(formatComboTokens("shift+?"), ["Shift", "?"])
  assert.deepEqual(formatComboTokens("ctrl+arrowdown"), ["Ctrl", "↓"])
})

test("isEditableEventTarget detects text inputs, contenteditable, and ARIA text roles", () => {
  assert.equal(isEditableEventTarget(null), false)
  assert.equal(isEditableEventTarget({ tagName: "BUTTON" }), false)
  assert.equal(isEditableEventTarget({ tagName: "INPUT", type: "checkbox" }), false)
  assert.equal(isEditableEventTarget({ tagName: "INPUT", type: "search" }), true)
  assert.equal(isEditableEventTarget({ tagName: "TEXTAREA" }), true)
  assert.equal(isEditableEventTarget({ tagName: "SELECT" }), true)
  assert.equal(isEditableEventTarget({ tagName: "DIV", isContentEditable: true }), true)
  assert.equal(
    isEditableEventTarget({
      tagName: "DIV",
      getAttribute: (name) => (name === "role" ? "combobox" : null),
    }),
    true,
  )
})
