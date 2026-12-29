import {
  createDefaultShortcutsSettings,
  DEFAULT_SHORTCUTS_BINDINGS,
  DEFAULT_SHORTCUTS_ENABLED,
  DEFAULT_SHORTCUTS_SETTINGS,
  isAssignableShortcutCombo,
  isReservedShortcutCombo,
  isValidShortcutCombo,
  normalizeShortcutCombo,
  SHORTCUT_ID_REGEX,
} from '@/config/settings/shortcuts-config';

describe('shortcuts-config', () => {
  it('loads valid default bindings from pkgsteward.defaults.json without duplicate combos', () => {
    expect(DEFAULT_SHORTCUTS_ENABLED).toBe(true);
    expect(DEFAULT_SHORTCUTS_SETTINGS).toEqual({
      enabled: true,
      bindings: {},
    });
    expect(createDefaultShortcutsSettings()).toEqual({
      enabled: true,
      bindings: {},
    });

    const entries = Object.entries(DEFAULT_SHORTCUTS_BINDINGS);
    expect(entries.length).toBe(14);
    expect(DEFAULT_SHORTCUTS_BINDINGS['app.openSettings']).toBe('ctrl+,');
    expect(DEFAULT_SHORTCUTS_BINDINGS['app.showShortcutsHelp']).toBe('shift+?');
    expect(DEFAULT_SHORTCUTS_BINDINGS['page.focusSearch']).toBe('ctrl+k');

    const seenCombos = new Set<string>();
    for (const [id, combo] of entries) {
      expect(SHORTCUT_ID_REGEX.test(id)).toBe(true);
      expect(normalizeShortcutCombo(combo)).toBe(combo);
      expect(isReservedShortcutCombo(combo)).toBe(false);
      expect(seenCombos.has(combo)).toBe(false);
      seenCombos.add(combo);
    }
  });

  it('normalizes canonical modifier ordering and maps meta/cmd to ctrl', () => {
    expect(normalizeShortcutCombo('Ctrl + ,')).toBe('ctrl+,');
    expect(normalizeShortcutCombo('Shift+Alt+Ctrl+K')).toBe('ctrl+alt+shift+k');
    expect(normalizeShortcutCombo('Meta+B')).toBe('ctrl+b');
    expect(normalizeShortcutCombo('Shift+?')).toBe('shift+?');
    expect(normalizeShortcutCombo('/')).toBe('/');
    expect(normalizeShortcutCombo('ctrl+arrowdown')).toBe('ctrl+arrowdown');
    expect(normalizeShortcutCombo('alt+f2')).toBe('alt+f2');

    expect(isValidShortcutCombo('ctrl+k')).toBe(true);
    expect(isValidShortcutCombo('shift+?')).toBe(true);
    expect(isValidShortcutCombo('/')).toBe(true);
  });

  it('rejects bare unmodified keys, duplicate modifiers, empty tokens, and overlong strings', () => {
    expect(normalizeShortcutCombo('')).toBeNull();
    expect(normalizeShortcutCombo('   ')).toBeNull();
    expect(normalizeShortcutCombo('a')).toBeNull();
    expect(normalizeShortcutCombo('shift+a')).toBeNull();
    expect(normalizeShortcutCombo('shift+enter')).toBeNull();
    expect(normalizeShortcutCombo('shift+/')).toBeNull();
    expect(normalizeShortcutCombo('ctrl+')).toBeNull();
    expect(normalizeShortcutCombo('ctrl+ctrl+k')).toBeNull();
    expect(normalizeShortcutCombo('ctrl+alt')).toBeNull();
    expect(normalizeShortcutCombo('win+k')).toBeNull();
    expect(normalizeShortcutCombo('a+b')).toBeNull();
    expect(normalizeShortcutCombo('ctrl+escape+k')).toBeNull();
    expect(normalizeShortcutCombo(`ctrl+${'a'.repeat(50)}`)).toBeNull();
    expect(isValidShortcutCombo('enter')).toBe(false);
  });

  it('flags reserved OS/browser combos while preserving syntax normalization', () => {
    for (const combo of [
      'Ctrl+Z',
      'ctrl+y',
      'Shift+Ctrl+Z',
      'Ctrl+W',
      'ctrl+c',
      'Alt+F4',
    ]) {
      expect(normalizeShortcutCombo(combo)).not.toBeNull();
      expect(isReservedShortcutCombo(combo)).toBe(true);
      expect(isAssignableShortcutCombo(combo)).toBe(false);
    }

    for (const allowed of ['ctrl+k', 'alt+1', 'shift+?', '/']) {
      expect(isReservedShortcutCombo(allowed)).toBe(false);
      expect(isAssignableShortcutCombo(allowed)).toBe(true);
    }
  });
});
