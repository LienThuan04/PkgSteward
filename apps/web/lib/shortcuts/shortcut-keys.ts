export const MAX_SHORTCUT_COMBO_LENGTH = 48

export type ReservedShortcutCategory =
  | "browser-window"
  | "browser-navigation"
  | "browser-devtools"
  | "os-editing"

export type ComboValidationResult =
  | { ok: true; combo: string }
  | {
      ok: false
      reason: "invalid" | "modifier-required" | "reserved"
      reservedCategory?: ReservedShortcutCategory
    }

const MODIFIER_ALIASES: Readonly<Record<string, "ctrl" | "alt" | "shift">> = {
  ctrl: "ctrl",
  control: "ctrl",
  meta: "ctrl",
  cmd: "ctrl",
  command: "ctrl",
  alt: "alt",
  option: "alt",
  shift: "shift",
}

const ALLOWED_KEY_TOKENS = new Set([
  "a",
  "b",
  "c",
  "d",
  "e",
  "f",
  "g",
  "h",
  "i",
  "j",
  "k",
  "l",
  "m",
  "n",
  "o",
  "p",
  "q",
  "r",
  "s",
  "t",
  "u",
  "v",
  "w",
  "x",
  "y",
  "z",
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "f1",
  "f2",
  "f3",
  "f4",
  "f5",
  "f6",
  "f7",
  "f8",
  "f9",
  "f10",
  "f11",
  "f12",
  ",",
  ".",
  "/",
  "?",
  ";",
  "'",
  "[",
  "]",
  "\\",
  "-",
  "=",
  "`",
  "space",
  "enter",
  "escape",
  "tab",
  "backspace",
  "delete",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  "home",
  "end",
  "pageup",
  "pagedown",
])

const RESERVED_COMBOS: Readonly<Record<string, ReservedShortcutCategory>> = {
  "ctrl+w": "browser-window",
  "ctrl+t": "browser-window",
  "ctrl+n": "browser-window",
  "ctrl+shift+n": "browser-window",
  "ctrl+shift+t": "browser-window",
  "ctrl+tab": "browser-window",
  "ctrl+shift+tab": "browser-window",
  "alt+f4": "browser-window",
  "ctrl+f4": "browser-window",
  f11: "browser-window",

  "ctrl+l": "browser-navigation",
  "alt+d": "browser-navigation",
  "ctrl+r": "browser-navigation",
  "ctrl+shift+r": "browser-navigation",
  f5: "browser-navigation",
  "alt+arrowleft": "browser-navigation",
  "alt+arrowright": "browser-navigation",
  "ctrl+1": "browser-navigation",
  "ctrl+2": "browser-navigation",
  "ctrl+3": "browser-navigation",
  "ctrl+4": "browser-navigation",
  "ctrl+5": "browser-navigation",
  "ctrl+6": "browser-navigation",
  "ctrl+7": "browser-navigation",
  "ctrl+8": "browser-navigation",
  "ctrl+9": "browser-navigation",
  "ctrl+h": "browser-navigation",
  "ctrl+j": "browser-navigation",

  f12: "browser-devtools",
  "ctrl+shift+i": "browser-devtools",
  "ctrl+shift+j": "browser-devtools",
  "ctrl+shift+c": "browser-devtools",

  "ctrl+c": "os-editing",
  "ctrl+v": "os-editing",
  "ctrl+x": "os-editing",
  "ctrl+a": "os-editing",
  "ctrl+z": "os-editing",
  "ctrl+y": "os-editing",
  "ctrl+shift+z": "os-editing",
  "ctrl+f": "os-editing",
  "ctrl+p": "os-editing",
  "ctrl+s": "os-editing",
  "ctrl+o": "os-editing",
  "ctrl+d": "os-editing",
}

const MODIFIER_OR_IME_KEYS = new Set([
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

const CODE_KEY_MAP: Readonly<Record<string, string>> = {
  Comma: ",",
  Period: ".",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Space: "space",
  Enter: "enter",
  NumpadEnter: "enter",
  Escape: "escape",
  Tab: "tab",
  Backspace: "backspace",
  Delete: "delete",
  ArrowUp: "arrowup",
  ArrowDown: "arrowdown",
  ArrowLeft: "arrowleft",
  ArrowRight: "arrowright",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
}

const TOKEN_DISPLAY_MAP: Readonly<Record<string, string>> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  escape: "Esc",
  enter: "Enter",
  space: "Space",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Del",
  pageup: "PgUp",
  pagedown: "PgDn",
  home: "Home",
  end: "End",
}

function parseRawShortcutCombo(raw: unknown): {
  status: "ok" | "invalid" | "modifier-required"
  combo?: string
} {
  if (typeof raw !== "string") return { status: "invalid" }
  const trimmed = raw.trim()
  if (trimmed === "" || trimmed.length > MAX_SHORTCUT_COMBO_LENGTH) {
    return { status: "invalid" }
  }

  const rawParts = trimmed.split("+")
  const mods = { ctrl: false, alt: false, shift: false }
  let keyToken: string | null = null

  for (const part of rawParts) {
    const token = part.trim().toLowerCase()
    if (token === "") return { status: "invalid" }

    const modifier = MODIFIER_ALIASES[token]
    if (modifier) {
      if (keyToken !== null || mods[modifier]) {
        return { status: "invalid" }
      }
      mods[modifier] = true
      continue
    }

    if (keyToken !== null || !ALLOWED_KEY_TOKENS.has(token)) {
      return { status: "invalid" }
    }
    keyToken = token
  }

  if (keyToken === null) return { status: "invalid" }

  if (!mods.ctrl && !mods.alt) {
    const isShiftQuestion = mods.shift && keyToken === "?"
    const isBareSlash = !mods.shift && keyToken === "/"
    if (!isShiftQuestion && !isBareSlash) {
      if (mods.shift && keyToken === "/") {
        return { status: "invalid" }
      }
      return { status: "modifier-required" }
    }
  }

  const ordered: string[] = []
  if (mods.ctrl) ordered.push("ctrl")
  if (mods.alt) ordered.push("alt")
  if (mods.shift) ordered.push("shift")
  ordered.push(keyToken)
  return { status: "ok", combo: ordered.join("+") }
}

export function normalizeShortcutCombo(raw: unknown): string | null {
  const parsed = parseRawShortcutCombo(raw)
  return parsed.status === "ok" ? (parsed.combo ?? null) : null
}

export function isValidShortcutCombo(raw: unknown): boolean {
  return normalizeShortcutCombo(raw) !== null
}

function resolveKeyTokenFromEvent(event: {
  key: string
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}): string | null {
  const rawKey = typeof event.key === "string" ? event.key : ""
  const lowerKey = rawKey.toLowerCase()
  if (MODIFIER_OR_IME_KEYS.has(lowerKey)) return null

  const hasCtrlOrAlt = event.ctrlKey || event.metaKey || event.altKey
  const code = typeof event.code === "string" ? event.code : ""

  if (code) {
    if (code === "Slash") {
      return !hasCtrlOrAlt && event.shiftKey ? "?" : "/"
    }
    if (/^Key[A-Z]$/.test(code)) {
      return code.slice(3).toLowerCase()
    }
    if (/^Digit[0-9]$/.test(code)) {
      return code.slice(5)
    }
    if (/^Numpad[0-9]$/.test(code)) {
      return code.slice(6)
    }
    if (/^F([1-9]|1[0-2])$/.test(code)) {
      return code.toLowerCase()
    }
    if (code in CODE_KEY_MAP) {
      return CODE_KEY_MAP[code]
    }
  }

  if (rawKey === " ") return "space"
  if (lowerKey === "esc") return "escape"
  if (rawKey === "?" && !hasCtrlOrAlt && event.shiftKey) return "?"
  if (ALLOWED_KEY_TOKENS.has(lowerKey)) return lowerKey
  return null
}

export function keyboardEventToCombo(event: {
  key: string
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}): string | null {
  const keyToken = resolveKeyTokenFromEvent(event)
  if (!keyToken) return null

  const parts: string[] = []
  if (event.ctrlKey || event.metaKey) parts.push("ctrl")
  if (event.altKey) parts.push("alt")
  if (event.shiftKey) parts.push("shift")
  parts.push(keyToken)

  return normalizeShortcutCombo(parts.join("+"))
}

export function getReservedShortcutReason(combo: string): ReservedShortcutCategory | null {
  const normalized = normalizeShortcutCombo(combo)
  if (!normalized) return null
  return RESERVED_COMBOS[normalized] ?? null
}

export function validateAssignableCombo(raw: unknown): ComboValidationResult {
  const parsed = parseRawShortcutCombo(raw)
  if (parsed.status !== "ok" || !parsed.combo) {
    return {
      ok: false,
      reason: parsed.status === "modifier-required" ? "modifier-required" : "invalid",
    }
  }

  const reservedCategory = getReservedShortcutReason(parsed.combo)
  if (reservedCategory) {
    return {
      ok: false,
      reason: "reserved",
      reservedCategory,
    }
  }

  return { ok: true, combo: parsed.combo }
}

export function formatComboTokens(combo: string, options?: { isMac?: boolean }): string[] {
  const normalized = normalizeShortcutCombo(combo)
  if (!normalized) return []
  const isMac = options?.isMac ?? false

  return normalized.split("+").map((token) => {
    if (token === "ctrl") return isMac ? "⌘" : "Ctrl"
    if (token === "alt") return isMac ? "⌥" : "Alt"
    if (token === "shift") return isMac ? "⇧" : "Shift"
    if (token in TOKEN_DISPLAY_MAP) return TOKEN_DISPLAY_MAP[token]
    if (/^([a-z]|f([1-9]|1[0-2]))$/.test(token)) return token.toUpperCase()
    return token
  })
}

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "submit",
  "reset",
  "checkbox",
  "radio",
  "file",
  "image",
  "color",
  "range",
])

interface EventTargetLike {
  tagName?: string
  type?: string
  isContentEditable?: boolean
  getAttribute?: (name: string) => string | null
  closest?: (selector: string) => unknown
}

export function isEditableEventTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") return false
  const el = target as EventTargetLike
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : ""

  if (tag === "TEXTAREA" || tag === "SELECT") return true
  if (tag === "INPUT") {
    const inputType = typeof el.type === "string" ? el.type.toLowerCase() : "text"
    return !NON_TEXT_INPUT_TYPES.has(inputType)
  }

  if (el.isContentEditable === true) return true

  if (typeof el.getAttribute === "function") {
    const ce = el.getAttribute("contenteditable")
    if (ce === "" || ce === "true" || ce === "plaintext-only") {
      return true
    }
    const role = el.getAttribute("role")
    if (role === "textbox" || role === "searchbox" || role === "combobox") {
      return true
    }
  }

  if (typeof el.closest === "function") {
    if (el.closest('[contenteditable="true"], [contenteditable=""], [role="textbox"]')) {
      return true
    }
  }

  return false
}
