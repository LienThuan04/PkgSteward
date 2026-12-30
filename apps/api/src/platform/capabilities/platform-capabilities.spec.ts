import {
  resolvePlatformCapabilities,
  type IPlatformCapabilities,
} from '@/platform/capabilities/platform-capabilities';

describe('resolvePlatformCapabilities', () => {
  it('resolves Windows desktop, File Explorer, Recycle Bin, and native console capabilities', () => {
    const caps: IPlatformCapabilities = resolvePlatformCapabilities(
      'win32',
      {},
    );

    expect(caps).toEqual({
      os: 'win32',
      isWindows: true,
      isMacOs: false,
      isLinux: false,
      hasDesktopSession: true,
      fileManager: {
        kind: 'explorer',
        openSupported: true,
        reason: null,
      },
      trash: {
        kind: 'recycle-bin',
        supported: true,
        openSupported: true,
      },
      nativeConsole: {
        supported: true,
        shells: ['cmd', 'powershell'],
      },
      runner: {
        supported: true,
        mode: 'native_console',
        showShellSelector: true,
        showStreamedLogs: false,
      },
    });
    expect(Object.isFrozen(caps)).toBe(true);
    expect(Object.isFrozen(caps.fileManager)).toBe(true);
    expect(Object.isFrozen(caps.trash)).toBe(true);
    expect(Object.isFrozen(caps.nativeConsole.shells)).toBe(true);
    expect(Object.isFrozen(caps.runner)).toBe(true);
  });

  it('resolves macOS Finder, Trash, and streamed POSIX runner capabilities', () => {
    const caps = resolvePlatformCapabilities('darwin', {});

    expect(caps).toEqual({
      os: 'darwin',
      isWindows: false,
      isMacOs: true,
      isLinux: false,
      hasDesktopSession: true,
      fileManager: {
        kind: 'finder',
        openSupported: true,
        reason: null,
      },
      trash: {
        kind: 'trash',
        supported: true,
        openSupported: true,
      },
      nativeConsole: {
        supported: false,
        shells: [],
      },
      runner: {
        supported: true,
        mode: 'streamed',
        showShellSelector: false,
        showStreamedLogs: true,
      },
    });
  });

  it('resolves Linux desktop Files, Trash, and streamed runner when X11 DISPLAY is set', () => {
    const caps = resolvePlatformCapabilities('linux', { DISPLAY: ':0' });

    expect(caps.os).toBe('linux');
    expect(caps.isLinux).toBe(true);
    expect(caps.hasDesktopSession).toBe(true);
    expect(caps.fileManager).toEqual({
      kind: 'files',
      openSupported: true,
      reason: null,
    });
    expect(caps.trash).toEqual({
      kind: 'trash',
      supported: true,
      openSupported: true,
    });
    expect(caps.runner).toEqual({
      supported: true,
      mode: 'streamed',
      showShellSelector: false,
      showStreamedLogs: true,
    });
  });

  it('detects desktop Linux when WAYLAND_DISPLAY is set', () => {
    const caps = resolvePlatformCapabilities('linux', {
      WAYLAND_DISPLAY: 'wayland-0',
    });

    expect(caps.hasDesktopSession).toBe(true);
    expect(caps.fileManager.openSupported).toBe(true);
    expect(caps.trash.openSupported).toBe(true);
  });

  it('marks Linux open-in-file-manager unsupported with HEADLESS_ENVIRONMENT when no display env exists', () => {
    const blank = resolvePlatformCapabilities('linux', {
      DISPLAY: '   ',
      WAYLAND_DISPLAY: '',
    });

    expect(blank.os).toBe('linux');
    expect(blank.hasDesktopSession).toBe(false);
    expect(blank.fileManager).toEqual({
      kind: 'files',
      openSupported: false,
      reason: 'HEADLESS_ENVIRONMENT',
    });
    expect(blank.trash).toEqual({
      kind: 'trash',
      supported: true,
      openSupported: false,
    });
    expect(blank.nativeConsole).toEqual({
      supported: false,
      shells: [],
    });
    expect(blank.runner).toEqual({
      supported: true,
      mode: 'streamed',
      showShellSelector: false,
      showStreamedLogs: true,
    });
  });

  it('marks non-Windows/non-POSIX platforms unsupported cleanly', () => {
    const caps = resolvePlatformCapabilities('sunos', { DISPLAY: ':0' });

    expect(caps).toEqual({
      os: 'unsupported',
      isWindows: false,
      isMacOs: false,
      isLinux: false,
      hasDesktopSession: false,
      fileManager: {
        kind: 'unavailable',
        openSupported: false,
        reason: 'UNSUPPORTED_PLATFORM',
      },
      trash: {
        kind: 'unavailable',
        supported: false,
        openSupported: false,
      },
      nativeConsole: {
        supported: false,
        shells: [],
      },
      runner: {
        supported: false,
        mode: 'unsupported',
        showShellSelector: false,
        showStreamedLogs: false,
      },
    });
  });
});
