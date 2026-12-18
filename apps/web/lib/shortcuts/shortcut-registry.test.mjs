import { test } from "node:test"
import assert from "node:assert/strict"

import {
  buildBindingsForUpdate,
  DEFAULT_SHORTCUTS_SETTINGS,
  filterShortcuts,
  findShortcutConflict,
  getActiveShortcutCombo,
  matchShortcutEvent,
  resolveShortcuts,
  sanitizeShortcutsSettings,
  shortcutsEquals,
} from "./shortcut-registry.ts"

test("resolveShortcuts merges overrides, preserves defaults, and detects modified/unbound entries", () => {
  const resolved = resolveShortcuts({
    enabled: true,
    bindings: {
      "app.openSettings": "alt+o",
      "view.toggleTheme": null,
    },
  })

  const openSettings = resolved.find((s) => s.id === "app.openSettings")
  const toggleTheme = resolved.find((s) => s.id === "view.toggleTheme")
  const focusSearch = resolved.find((s) => s.id === "page.focusSearch")

  assert.equal(openSettings?.combo, "alt+o")
  assert.equal(openSettings?.source, "custom")
  assert.equal(openSettings?.isModified, true)

  assert.equal(toggleTheme?.combo, null)
  assert.equal(toggleTheme?.source, "unbound")
  assert.equal(toggleTheme?.isModified, true)

  assert.equal(focusSearch?.combo, "ctrl+k")
  assert.equal(focusSearch?.source, "default")
  assert.equal(focusSearch?.isModified, false)
})

test("buildBindingsForUpdate removes key when restoring default and atomically unbinds conflict on override", () => {
  const afterConflictOverride = buildBindingsForUpdate({}, "app.openSettings", "ctrl+k", {
    replaceConflictId: "page.focusSearch",
  })
  assert.deepEqual(afterConflictOverride, {
    "app.openSettings": "ctrl+k",
    "page.focusSearch": null,
  })

  const resolvedAfter = resolveShortcuts({ enabled: true, bindings: afterConflictOverride })
  assert.equal(findShortcutConflict(resolvedAfter, "ctrl+k", "app.openSettings"), null)

  // Resetting target back to default deletes its key cleanly
  const afterResetDefault = buildBindingsForUpdate(
    afterConflictOverride,
    "app.openSettings",
    undefined,
  )
  assert.deepEqual(afterResetDefault, {
    "page.focusSearch": null,
  })
})

test("matchShortcutEvent enforces enabled flag, IME/repeat/AlertDialog/busy/input/route guards", () => {
  const settings = { enabled: true, bindings: {} }
  const ctrlComma = {
    key: ",",
    code: "Comma",
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
  }
  const alt2 = {
    key: "2",
    code: "Digit2",
    ctrlKey: false,
    metaKey: false,
    altKey: true,
    shiftKey: false,
  }
  const alt6 = {
    key: "6",
    code: "Digit6",
    ctrlKey: false,
    metaKey: false,
    altKey: true,
    shiftKey: false,
  }

  const baseInput = {
    shortcuts: settings,
    event: ctrlComma,
    repeat: false,
    isComposing: false,
    keyCode: 188,
    isRecording: false,
    hasOpenAlertDialog: false,
    isModalBusy: false,
    isEditableTarget: false,
    pathname: "/",
    includeDevOnly: false,
  }

  assert.equal(matchShortcutEvent(baseInput), "app.openSettings")
  // allowInInput: true lets Ctrl+, work even in an input
  assert.equal(matchShortcutEvent({ ...baseInput, isEditableTarget: true }), "app.openSettings")
  // allowInInput: false blocks Alt+2 inside input
  assert.equal(
    matchShortcutEvent({ ...baseInput, event: alt2, isEditableTarget: true }),
    null,
  )
  assert.equal(matchShortcutEvent({ ...baseInput, event: alt2 }), "nav.diskUsage")

  // Disabled globally
  assert.equal(
    matchShortcutEvent({ ...baseInput, shortcuts: { enabled: false, bindings: {} } }),
    null,
  )
  // Recording lock, repeat, IME composing, Windows keyCode 229, AlertDialog, modal busy, /settings route
  assert.equal(matchShortcutEvent({ ...baseInput, isRecording: true }), null)
  assert.equal(matchShortcutEvent({ ...baseInput, repeat: true }), null)
  assert.equal(matchShortcutEvent({ ...baseInput, isComposing: true }), null)
  assert.equal(matchShortcutEvent({ ...baseInput, keyCode: 229 }), null)
  assert.equal(matchShortcutEvent({ ...baseInput, hasOpenAlertDialog: true }), null)
  assert.equal(matchShortcutEvent({ ...baseInput, isModalBusy: true }), null)
  assert.equal(matchShortcutEvent({ ...baseInput, pathname: "/settings" }), null)

  // devOnly nav.designSystem respects includeDevOnly
  assert.equal(matchShortcutEvent({ ...baseInput, event: alt6, includeDevOnly: false }), null)
  assert.equal(matchShortcutEvent({ ...baseInput, event: alt6, includeDevOnly: true }), "nav.designSystem")

  // Modifier-based page.refresh (Alt+R) works inside editable inputs,
  // while rebinding it to bare "/" never hijacks typing in editable inputs.
  const altR = {
    key: "r",
    code: "KeyR",
    ctrlKey: false,
    metaKey: false,
    altKey: true,
    shiftKey: false,
  }
  const bareSlash = {
    key: "/",
    code: "Slash",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
  }
  assert.equal(
    matchShortcutEvent({ ...baseInput, event: altR, keyCode: 82, isEditableTarget: true }),
    "page.refresh",
  )
  assert.equal(
    matchShortcutEvent({
      ...baseInput,
      shortcuts: { enabled: true, bindings: { "page.refresh": "/" } },
      event: bareSlash,
      keyCode: 191,
      isEditableTarget: true,
    }),
    null,
  )
})

test("sanitizeShortcutsSettings and shortcutsEquals handle malformed input and order-insensitive map equality", () => {
  const sanitized = sanitizeShortcutsSettings({
    enabled: "yes",
    bindings: {
      "app.openSettings": "Alt + O",
      "unknown.cmd": "alt+u",
      "view.toggleTheme": "a",
      "nav.projects": "alt+o",
    },
  })
  assert.deepEqual(sanitized, {
    enabled: true,
    bindings: {
      "app.openSettings": "alt+o",
    },
  })

  assert.equal(
    shortcutsEquals(
      { enabled: true, bindings: { "a.b": "alt+1", "c.d": null } },
      { enabled: true, bindings: { "c.d": null, "a.b": "alt+1" } },
    ),
    true,
  )
  assert.equal(
    shortcutsEquals(DEFAULT_SHORTCUTS_SETTINGS, { enabled: false, bindings: {} }),
    false,
  )
})

test("filterShortcuts supports text search, keyComboFilter, category, and custom/unbound filters", () => {
  const resolved = resolveShortcuts({
    enabled: true,
    bindings: {
      "view.toggleTheme": "ctrl+alt+t",
      "nav.cleanup": null,
    },
  })

  const customOnly = filterShortcuts(resolved, { mode: "custom" })
  assert.deepEqual(
    customOnly.map((s) => s.id),
    ["view.toggleTheme", "nav.cleanup"],
  )

  const unboundOnly = filterShortcuts(resolved, { mode: "unbound" })
  assert.deepEqual(
    unboundOnly.map((s) => s.id),
    ["nav.cleanup"],
  )

  const byKey = filterShortcuts(resolved, { keyComboFilter: "Ctrl+Alt+T" })
  assert.deepEqual(
    byKey.map((s) => s.id),
    ["view.toggleTheme"],
  )

  const byLabel = filterShortcuts(resolved, {
    query: "thu gọn thanh bên",
    labelsById: {
      "view.toggleSidebar": { title: "Thu gọn thanh bên", description: "Đóng mở sidebar" },
    },
  })
  assert.deepEqual(
    byLabel.map((s) => s.id),
    ["view.toggleSidebar"],
  )
})

test("reserved combos are dropped by sanitizeShortcutsSettings, resolveShortcuts, buildBindingsForUpdate, and matchShortcutEvent", () => {
  const sanitized = sanitizeShortcutsSettings({
    enabled: true,
    bindings: {
      "app.openSettings": "ctrl+z",
      "view.toggleTheme": "Ctrl+W",
      "nav.projects": "ctrl+c",
      "nav.diskUsage": "alt+f4",
      "page.refresh": "ctrl+alt+r",
    },
  })
  assert.deepEqual(sanitized, {
    enabled: true,
    bindings: {
      "page.refresh": "ctrl+alt+r",
    },
  })

  const resolved = resolveShortcuts({
    enabled: true,
    bindings: {
      "app.openSettings": "ctrl+z",
    },
  })
  const openSettings = resolved.find((s) => s.id === "app.openSettings")
  assert.equal(openSettings?.combo, "ctrl+,")
  assert.equal(openSettings?.source, "default")

  const updated = buildBindingsForUpdate(
    { "page.refresh": "ctrl+alt+r" },
    "app.openSettings",
    "ctrl+z",
  )
  assert.deepEqual(updated, { "page.refresh": "ctrl+alt+r" })

  assert.equal(
    matchShortcutEvent({
      shortcuts: { enabled: true, bindings: { "app.openSettings": "ctrl+z" } },
      event: {
        key: "z",
        code: "KeyZ",
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        shiftKey: false,
      },
      repeat: false,
      isComposing: false,
      keyCode: 90,
      isRecording: false,
      hasOpenAlertDialog: false,
      isModalBusy: false,
      isEditableTarget: true,
      pathname: "/",
      includeDevOnly: false,
    }),
    null,
  )
})

test("buildBindingsForUpdate automatically unbinds hidden custom duplicates such as devOnly nav.designSystem", () => {
  const result = buildBindingsForUpdate(
    { "nav.designSystem": "alt+p" },
    "view.toggleTheme",
    "alt+p",
  )
  assert.deepEqual(result, {
    "nav.designSystem": null,
    "view.toggleTheme": "alt+p",
  })
})

test("getActiveShortcutCombo returns null when disabled, unbound, missing, or yielded, and returns custom/default combos", () => {
  assert.equal(getActiveShortcutCombo(null, "app.openSettings"), null)
  assert.equal(getActiveShortcutCombo(undefined, "app.openSettings"), null)
  assert.equal(
    getActiveShortcutCombo({ enabled: false, bindings: {} }, "app.openSettings"),
    null,
  )
  assert.equal(
    getActiveShortcutCombo({ enabled: true, bindings: {} }, "app.openSettings"),
    "ctrl+,",
  )
  assert.equal(
    getActiveShortcutCombo(
      { enabled: true, bindings: { "app.openSettings": "alt+o" } },
      "app.openSettings",
    ),
    "alt+o",
  )
  assert.equal(
    getActiveShortcutCombo(
      { enabled: true, bindings: { "view.toggleTheme": null } },
      "view.toggleTheme",
    ),
    null,
  )
  // Yielded default when another command claims "alt+t"
  assert.equal(
    getActiveShortcutCombo(
      { enabled: true, bindings: { "nav.projects": "alt+t" } },
      "view.toggleTheme",
    ),
    null,
  )
  assert.equal(
    getActiveShortcutCombo(
      { enabled: true, bindings: { "nav.projects": "alt+t" } },
      "nav.projects",
    ),
    "alt+t",
  )
})
