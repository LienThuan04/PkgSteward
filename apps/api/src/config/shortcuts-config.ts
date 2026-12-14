import defaultShortcutsJson from '@/config/shortcuts-defaults.config.json';

export const MAX_SETTINGS_SHORTCUT_BINDINGS = 100;
export const MAX_SHORTCUT_COMBO_LENGTH = 48;
export const SHORTCUT_ID_REGEX =
  /^[a-z][a-z0-9-]{0,31}\.[a-zA-Z][a-zA-Z0-9-]{0,47}$/;

export interface IShortcutsSettings {
  enabled: boolean;
  bindings: Record<string, string | null>;
}

const MODIFIER_ALIASES: Readonly<Record<string, 'ctrl' | 'alt' | 'shift'>> =
  Object.freeze({
    ctrl: 'ctrl',
    control: 'ctrl',
    meta: 'ctrl',
    cmd: 'ctrl',
    command: 'ctrl',
    alt: 'alt',
    option: 'alt',
    shift: 'shift',
  });

const ALLOWED_KEY_TOKENS: ReadonlySet<string> = new Set([
  // Letters a-z
  'a',
  'b',
  'c',
  'd',
  'e',
  'f',
  'g',
  'h',
  'i',
  'j',
  'k',
  'l',
  'm',
  'n',
  'o',
  'p',
  'q',
  'r',
  's',
  't',
  'u',
  'v',
  'w',
  'x',
  'y',
  'z',
  // Digits 0-9
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  // Function keys F1-F12
  'f1',
  'f2',
  'f3',
  'f4',
  'f5',
  'f6',
  'f7',
  'f8',
  'f9',
  'f10',
  'f11',
  'f12',
  // Punctuation
  ',',
  '.',
  '/',
  '?',
  ';',
  "'",
  '[',
  ']',
  '\\',
  '-',
  '=',
  '`',
  // Named keys
  'space',
  'enter',
  'escape',
  'tab',
  'backspace',
  'delete',
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
  'home',
  'end',
  'pageup',
  'pagedown',
]);

export function normalizeShortcutCombo(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.length > MAX_SHORTCUT_COMBO_LENGTH) {
    return null;
  }

  const rawParts = trimmed.split('+');
  if (rawParts.length === 0) return null;

  const mods = { ctrl: false, alt: false, shift: false };
  let keyToken: string | null = null;

  for (const part of rawParts) {
    const token = part.trim().toLowerCase();
    if (token === '') return null;

    const modifier = MODIFIER_ALIASES[token];
    if (modifier) {
      if (keyToken !== null || mods[modifier]) {
        return null;
      }
      mods[modifier] = true;
      continue;
    }

    if (keyToken !== null || !ALLOWED_KEY_TOKENS.has(token)) {
      return null;
    }
    keyToken = token;
  }

  if (keyToken === null) return null;

  if (!mods.ctrl && !mods.alt) {
    const isShiftQuestion = mods.shift && keyToken === '?';
    const isBareSlash = !mods.shift && keyToken === '/';
    if (!isShiftQuestion && !isBareSlash) {
      return null;
    }
  }

  const ordered: string[] = [];
  if (mods.ctrl) ordered.push('ctrl');
  if (mods.alt) ordered.push('alt');
  if (mods.shift) ordered.push('shift');
  ordered.push(keyToken);
  return ordered.join('+');
}

export function isValidShortcutCombo(raw: unknown): boolean {
  return normalizeShortcutCombo(raw) !== null;
}

export const RESERVED_SHORTCUT_COMBOS: ReadonlySet<string> = new Set([
  // browser-window
  'ctrl+w',
  'ctrl+t',
  'ctrl+n',
  'ctrl+shift+n',
  'ctrl+shift+t',
  'ctrl+tab',
  'ctrl+shift+tab',
  'alt+f4',
  'ctrl+f4',
  'f11',
  // browser-navigation
  'ctrl+l',
  'alt+d',
  'ctrl+r',
  'ctrl+shift+r',
  'f5',
  'alt+arrowleft',
  'alt+arrowright',
  'ctrl+1',
  'ctrl+2',
  'ctrl+3',
  'ctrl+4',
  'ctrl+5',
  'ctrl+6',
  'ctrl+7',
  'ctrl+8',
  'ctrl+9',
  'ctrl+h',
  'ctrl+j',
  // browser-devtools
  'f12',
  'ctrl+shift+i',
  'ctrl+shift+j',
  'ctrl+shift+c',
  // os-editing
  'ctrl+c',
  'ctrl+v',
  'ctrl+x',
  'ctrl+a',
  'ctrl+z',
  'ctrl+y',
  'ctrl+shift+z',
  'ctrl+f',
  'ctrl+p',
  'ctrl+s',
  'ctrl+o',
  'ctrl+d',
]);

export function isReservedShortcutCombo(raw: unknown): boolean {
  const normalized = normalizeShortcutCombo(raw);
  return normalized !== null && RESERVED_SHORTCUT_COMBOS.has(normalized);
}

export function isAssignableShortcutCombo(raw: unknown): boolean {
  const normalized = normalizeShortcutCombo(raw);
  return normalized !== null && !RESERVED_SHORTCUT_COMBOS.has(normalized);
}

function loadDefaultsFromJson(): {
  enabled: boolean;
  defaults: Readonly<Record<string, string>>;
} {
  const raw = defaultShortcutsJson as unknown;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('shortcuts-defaults.config.json must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.enabled !== 'boolean') {
    throw new Error('shortcuts-defaults.config.json "enabled" must be boolean');
  }
  if (
    typeof obj.defaults !== 'object' ||
    obj.defaults === null ||
    Array.isArray(obj.defaults)
  ) {
    throw new Error(
      'shortcuts-defaults.config.json "defaults" must be an object',
    );
  }
  const defaultsRecord = obj.defaults as Record<string, unknown>;
  const out: Record<string, string> = {};
  const seenCombos = new Set<string>();

  for (const id of Object.getOwnPropertyNames(defaultsRecord)) {
    if (!SHORTCUT_ID_REGEX.test(id)) {
      throw new Error(`Invalid default shortcut id "${id}"`);
    }
    const normalized = normalizeShortcutCombo(defaultsRecord[id]);
    if (!normalized) {
      throw new Error(
        `Invalid default shortcut combo for "${id}": ${String(defaultsRecord[id])}`,
      );
    }
    if (RESERVED_SHORTCUT_COMBOS.has(normalized)) {
      throw new Error(
        `Reserved default shortcut combo "${normalized}" for "${id}" in shortcuts-defaults.config.json`,
      );
    }
    if (seenCombos.has(normalized)) {
      throw new Error(
        `Duplicate default shortcut combo "${normalized}" in shortcuts-defaults.config.json`,
      );
    }
    seenCombos.add(normalized);
    out[id] = normalized;
  }

  return {
    enabled: obj.enabled,
    defaults: Object.freeze(out),
  };
}

const LOADED_SHORTCUTS_DEFAULTS = loadDefaultsFromJson();

export const DEFAULT_SHORTCUTS_ENABLED: boolean =
  LOADED_SHORTCUTS_DEFAULTS.enabled;

export const DEFAULT_SHORTCUTS_BINDINGS: Readonly<Record<string, string>> =
  LOADED_SHORTCUTS_DEFAULTS.defaults;

export const DEFAULT_SHORTCUTS_SETTINGS: Readonly<IShortcutsSettings> =
  Object.freeze({
    enabled: DEFAULT_SHORTCUTS_ENABLED,
    bindings: Object.freeze({}),
  });

export function createDefaultShortcutsSettings(): IShortcutsSettings {
  return {
    enabled: DEFAULT_SHORTCUTS_ENABLED,
    bindings: {},
  };
}
