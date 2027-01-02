import 'reflect-metadata';
import {
  applyOverridesToDocument,
  createDefaultSettingsDocument,
  MAX_PLUGIN_CONFIG_STRING_LENGTH,
  MAX_TIMEOUT_MS,
  migrateLegacyFlatSettings,
  parseStructuredSettingsDocument,
  parseStructuredSettingsOverrides,
  projectStructuredSettingsToEnvMap,
} from '@/config/settings/settings-schema';

describe('settings.schema', () => {
  it('creates a valid complete default document', () => {
    const doc = createDefaultSettingsDocument();
    expect(doc.schemaVersion).toBe(1);
    expect(doc.runtime).toEqual({
      scanRootPaths: '*',
      maxScanDepth: 0,
      scanTimeoutMs: null,
      npmCommandTimeoutMs: null,
    });
    expect(doc.appearance.themePreset).toBe('default');
    expect(doc.appearance.navigationLayout).toBe('topbar');
    expect(doc.appearance.headerStyle).toBe('standard');
    expect(doc.appearance.headerDensity).toBe('inherit');
    expect(doc.appearance.dockDensity).toBe('inherit');
    expect(doc.appearance.reduceTransparency).toBe('system');
    expect(doc.appearance.focusRingStyle).toBe('default');
    expect(doc.appearance.underlineLinks).toBe(false);
    expect(doc.appearance.largeTargets).toBe(false);
    expect(doc.appearance.readableSpacing).toBe(false);
    expect(doc.appearance.showBreadcrumbs).toBe(false);
    expect(doc.appearance.surfaceStyle).toBe('solid');
    expect(doc.appearance.surfaceOpacity).toBe(100);
    expect(doc.appearance.surfaceBlurPx).toBe(0);
    expect(doc.appearance.surfaceSaturation).toBe(100);
    expect(doc.appearance.surfaceSpecularBorder).toBe(false);
    expect(doc.appearance.textReadabilityMode).toBe('auto');
    expect(doc.appearance.textColorMode).toBe('theme');
    expect(doc.appearance.textCustomColor).toBeNull();
    expect(doc.appearance.textShadowStrength).toBe('auto');
    expect(doc.appearance.textShadowBlurPx).toBe(8);
    expect(doc.appearance.textShadowOpacity).toBe(78);
    expect(doc.appearance.textOutlineWidthPx).toBe(0);
    expect(doc.appearance.textBoostMuted).toBe(true);
    expect(doc.appearance.textEffectScope).toBe('wallpaper-only');
    expect(doc.behavior.paginationEnabled).toBe(true);
    expect(doc.behavior.showPageSizeSelector).toBe(true);
    expect(doc.behavior.scrollToTopOnPageChange).toBe(true);
    expect(doc.behavior.showDesignSystemInNav).toBe(false);
    expect(doc.behavior.advancedMode).toBe(false);
    expect(doc.behavior.checkForUpdates).toBe(true);
    expect(doc.shortcuts).toEqual({ enabled: true, bindings: {} });
    expect(doc.endpoints).toEqual({
      npmRegistryOrigin: 'https://registry.npmjs.org',
      yarnRegistryOrigin: 'https://registry.yarnpkg.com',
      npmWebHosts: ['npmjs.com', 'www.npmjs.com'],
      githubOrigin: 'https://github.com',
      githubCodeloadOrigin: 'https://codeload.github.com',
      advisoryAllowedHosts: ['github.com', 'www.npmjs.com'],
    });
    expect(doc.plugins.enabled).toBe(true);
    expect(doc.plugins.allowLocalPlugins).toBe(true);
    expect(doc.plugins.removedPreinstalled).toEqual([]);
  });

  it('parses partial structured overrides without injecting unrelated defaults', () => {
    const overrides = parseStructuredSettingsOverrides(
      {
        schemaVersion: 1,
        appearance: { themePreset: 'ocean', fontFamily: 'be-vietnam-pro' },
        runtime: { scanTimeoutMs: null },
      },
      { platform: 'win32' },
    );
    expect(overrides).toEqual({
      schemaVersion: 1,
      appearance: { themePreset: 'ocean', fontFamily: 'be-vietnam-pro' },
      runtime: { scanTimeoutMs: null },
    });
    expect(projectStructuredSettingsToEnvMap(overrides)).toEqual({
      SCAN_TIMEOUT_MS: '',
    });
  });

  it('projects runtime structured settings into flat env keys and silently drops legacy server section', () => {
    const overrides = parseStructuredSettingsOverrides(
      {
        schemaVersion: 1,
        runtime: {
          scanRootPaths: 'D:\\Work',
          maxScanDepth: 4,
          scanTimeoutMs: 5000,
          npmCommandTimeoutMs: null,
        },
        server: {
          mode: 'production',
          host: '0.0.0.0',
          port: 80,
          globalPrefix: 'bad/prefix',
          version: '2',
          listOriginCors: '*',
          exportSwaggerApiJson: 'invalid',
        },
      },
      { platform: 'win32' },
    );
    expect(overrides).not.toHaveProperty('server');
    expect(projectStructuredSettingsToEnvMap(overrides)).toEqual({
      SCAN_ROOT_PATHS: 'D:\\Work',
      MAX_SCAN_DEPTH: 4,
      SCAN_TIMEOUT_MS: 5000,
      NPM_COMMAND_TIMEOUT_MS: '',
    });
  });

  it('rejects prototype pollution keys, PKGSTEWARD_DATA_DIR, and unknown fields', () => {
    const protoJson = JSON.parse(
      '{"schemaVersion":1,"__proto__":{"polluted":true}}',
    ) as unknown;
    expect(() => parseStructuredSettingsOverrides(protoJson)).toThrow(
      /forbidden key "__proto__"/,
    );

    const desktopProto = JSON.parse(
      '{"schemaVersion":1,"desktop":{"constructor":"bad"}}',
    ) as unknown;
    expect(() => parseStructuredSettingsOverrides(desktopProto)).toThrow(
      /forbidden key "constructor"/,
    );

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        PKGSTEWARD_DATA_DIR: 'D:\\data',
      }),
    ).toThrow(/PKGSTEWARD_DATA_DIR cannot be set/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { fontScale: 999 },
      }),
    ).toThrow(/appearance\.fontScale/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 2,
      }),
    ).toThrow(/unsupported schemaVersion/);
  });

  it('rejects relative plugin paths and untrusted registries while silently ignoring legacy server section', () => {
    expect(
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        server: { host: '0.0.0.0', port: 9999, mode: 'invalid' },
      }),
    ).toEqual({ schemaVersion: 1 });
    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        unknownSection: { foo: 1 },
      }),
    ).toThrow(/unknown key "unknownSection"/);
    expect(() =>
      parseStructuredSettingsOverrides(
        {
          schemaVersion: 1,
          plugins: { directory: 'relative-plugins' },
        },
        { platform: 'win32' },
      ),
    ).toThrow(/plugins\.directory/);
    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        plugins: {
          trustedRegistries: ['http://evil.example.com'],
        },
      }),
    ).toThrow(/trustedRegistries/);
  });

  it('validates plugin entries and enforces safe plugin IDs', () => {
    const parsed = parseStructuredSettingsDocument(
      {
        schemaVersion: 1,
        plugins: {
          enabled: true,
          allowLocalPlugins: true,
          directory: 'D:\\Plugins',
          trustedRegistries: ['https://registry.npmjs.org'],
          entries: {
            'my.plugin-1': {
              enabled: true,
              version: '1.0.0',
              source: 'local',
              config: { maxItems: 10, compact: true },
            },
          },
        },
      },
      { platform: 'win32' },
    );
    expect(parsed.plugins.entries['my.plugin-1']).toEqual({
      enabled: true,
      version: '1.0.0',
      source: 'local',
      config: { maxItems: 10, compact: true },
    });

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        plugins: {
          entries: {
            '../escape': { enabled: true, config: {} },
          },
        },
      }),
    ).toThrow(/invalid plugin id/);
  });

  it('migrates legacy flat settings.json records while silently omitting legacy server keys', () => {
    const migrated = migrateLegacyFlatSettings(
      {
        SCAN_ROOT_PATHS: 'D:\\Projects',
        MAX_SCAN_DEPTH: 3,
        SCAN_TIMEOUT_MS: '',
        HOST: '0.0.0.0',
        PORT: 24688,
        MODE: 'production',
        EXPORT_SWAGGER_API_JSON: 'false',
      },
      { platform: 'win32' },
    );
    expect(migrated).toEqual({
      schemaVersion: 1,
      runtime: {
        scanRootPaths: 'D:\\Projects',
        maxScanDepth: 3,
        scanTimeoutMs: null,
      },
    });
    const full = applyOverridesToDocument(
      createDefaultSettingsDocument(),
      migrated,
    );
    expect(full).not.toHaveProperty('server');
    expect(full.runtime.scanRootPaths).toBe('D:\\Projects');
  });

  it('normalizes comma-only scanRootPaths to "*" and enforces timeout / traversal limits', () => {
    const parsed = parseStructuredSettingsOverrides(
      {
        schemaVersion: 1,
        runtime: { scanRootPaths: ' , , ' },
      },
      { platform: 'win32' },
    );
    expect(parsed.runtime?.scanRootPaths).toBe('*');

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        runtime: { scanTimeoutMs: MAX_TIMEOUT_MS + 1 },
      }),
    ).toThrow(/between 1000 and/);

    expect(() =>
      parseStructuredSettingsOverrides(
        {
          schemaVersion: 1,
          plugins: { directory: 'D:\\Plugins\\..\\Escape' },
        },
        { platform: 'win32' },
      ),
    ).toThrow(/path traversal/);

    const longUrl = `https://example.com/${'a'.repeat(1500)}.jpg`;
    const withLongConfig = parseStructuredSettingsOverrides({
      schemaVersion: 1,
      plugins: {
        entries: {
          'wallpaper-engine': {
            enabled: true,
            config: { mediaUrl: longUrl, mediaSource: 'url' },
          },
        },
      },
    });
    expect(
      withLongConfig.plugins?.entries?.['wallpaper-engine']?.config.mediaUrl,
    ).toBe(longUrl);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        plugins: {
          entries: {
            'wallpaper-engine': {
              enabled: true,
              config: {
                mediaUrl: `https://example.com/${'a'.repeat(MAX_PLUGIN_CONFIG_STRING_LENGTH)}`,
              },
            },
          },
        },
      }),
    ).toThrow(/exceeds 2048 characters/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        plugins: { trustedRegistries: ['not a url'] },
      }),
    ).toThrow(/trustedRegistries.*contains invalid URL/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        behavior: { paginationEnabled: 'yes' },
      }),
    ).toThrow(/behavior\.paginationEnabled/);

    const withLiquidGlass = parseStructuredSettingsOverrides({
      schemaVersion: 1,
      appearance: {
        surfaceStyle: 'liquid-glass',
        surfaceOpacity: 68,
        surfaceBlurPx: 24,
        surfaceSaturation: 185,
        surfaceSpecularBorder: true,
      },
    });
    expect(withLiquidGlass.appearance).toEqual({
      surfaceStyle: 'liquid-glass',
      surfaceOpacity: 68,
      surfaceBlurPx: 24,
      surfaceSaturation: 185,
      surfaceSpecularBorder: true,
    });

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { surfaceStyle: 'acrylic-bad' },
      }),
    ).toThrow(/appearance\.surfaceStyle/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { surfaceOpacity: 34 },
      }),
    ).toThrow(/appearance\.surfaceOpacity/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { surfaceOpacity: 101 },
      }),
    ).toThrow(/appearance\.surfaceOpacity/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { surfaceBlurPx: 41 },
      }),
    ).toThrow(/appearance\.surfaceBlurPx/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { surfaceSaturation: 99 },
      }),
    ).toThrow(/appearance\.surfaceSaturation/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { surfaceSpecularBorder: 'true' },
      }),
    ).toThrow(/appearance\.surfaceSpecularBorder/);

    const withTextReadability = parseStructuredSettingsOverrides({
      schemaVersion: 1,
      appearance: {
        textReadabilityMode: 'custom',
        textColorMode: 'custom',
        textCustomColor: '#FDE68A',
        textShadowStrength: 'halo',
        textShadowBlurPx: 14,
        textShadowOpacity: 90,
        textOutlineWidthPx: 2,
        textBoostMuted: true,
        textEffectScope: 'always',
      },
    });
    expect(withTextReadability.appearance).toEqual({
      textReadabilityMode: 'custom',
      textColorMode: 'custom',
      textCustomColor: '#fde68a',
      textShadowStrength: 'halo',
      textShadowBlurPx: 14,
      textShadowOpacity: 90,
      textOutlineWidthPx: 2,
      textBoostMuted: true,
      textEffectScope: 'always',
    });

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { textReadabilityMode: 'invalid-mode' },
      }),
    ).toThrow(/appearance\.textReadabilityMode/);

    const withAccessibility = parseStructuredSettingsOverrides({
      schemaVersion: 1,
      appearance: {
        reducedMotion: 'reduce',
        reduceTransparency: 'reduce',
        highContrastBorders: true,
        focusRingStyle: 'enhanced',
        underlineLinks: true,
        largeTargets: true,
        readableSpacing: true,
        showBreadcrumbs: true,
      },
    });
    expect(withAccessibility.appearance).toEqual({
      reducedMotion: 'reduce',
      reduceTransparency: 'reduce',
      highContrastBorders: true,
      focusRingStyle: 'enhanced',
      underlineLinks: true,
      largeTargets: true,
      readableSpacing: true,
      showBreadcrumbs: true,
    });

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { reduceTransparency: 'invalid-mode' },
      }),
    ).toThrow(/appearance\.reduceTransparency/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { focusRingStyle: 'neon' },
      }),
    ).toThrow(/appearance\.focusRingStyle/);

    const withWave1bLayout = parseStructuredSettingsOverrides({
      schemaVersion: 1,
      appearance: {
        radius: 'pill',
        headerStyle: 'floating-pill',
        headerDensity: 'compact',
        dockDensity: 'spacious',
      },
    });
    expect(withWave1bLayout.appearance).toEqual({
      radius: 'pill',
      headerStyle: 'floating-pill',
      headerDensity: 'compact',
      dockDensity: 'spacious',
    });

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { radius: 'capsule-bad' },
      }),
    ).toThrow(/appearance\.radius/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { headerStyle: 'floating-bad' },
      }),
    ).toThrow(/appearance\.headerStyle/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { headerDensity: 'ultra' },
      }),
    ).toThrow(/appearance\.headerDensity/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { dockDensity: 'ultra' },
      }),
    ).toThrow(/appearance\.dockDensity/);
    expect(
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: {
          navigationLayout: 'bottombar',
          headerStyle: 'floating-pill',
        },
      }).appearance,
    ).toEqual({
      navigationLayout: 'bottombar',
      headerStyle: 'floating-pill',
    });
    expect(
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: {
          navigationLayout: 'sidebar-right',
          sidebarCollapsed: true,
        },
      }).appearance,
    ).toEqual({
      navigationLayout: 'sidebar-right',
      sidebarCollapsed: true,
    });
    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { navigationLayout: 'leftbar' },
      }),
    ).toThrow(/appearance\.navigationLayout/);

    for (const boolKey of [
      'highContrastBorders',
      'underlineLinks',
      'largeTargets',
      'readableSpacing',
      'showBreadcrumbs',
    ]) {
      expect(() =>
        parseStructuredSettingsOverrides({
          schemaVersion: 1,
          appearance: { [boolKey]: 'yes' },
        }),
      ).toThrow(new RegExp(`appearance\\.${boolKey}`));
    }

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { textCustomColor: 'red' },
      }),
    ).toThrow(/appearance\.textCustomColor/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { textCustomColor: '#fff' },
      }),
    ).toThrow(/appearance\.textCustomColor/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { textCustomColor: 'javascript:1' },
      }),
    ).toThrow(/appearance\.textCustomColor/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { textShadowBlurPx: 25 },
      }),
    ).toThrow(/appearance\.textShadowBlurPx/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { textShadowOpacity: 101 },
      }),
    ).toThrow(/appearance\.textShadowOpacity/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { textOutlineWidthPx: 4 },
      }),
    ).toThrow(/appearance\.textOutlineWidthPx/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        appearance: { textBoostMuted: 'yes' },
      }),
    ).toThrow(/appearance\.textBoostMuted/);
  });

  it('parses, projects, migrates, and strictly validates endpoints section', () => {
    const overrides = parseStructuredSettingsOverrides({
      schemaVersion: 1,
      endpoints: {
        npmRegistryOrigin: 'https://npm.corp.example/',
        yarnRegistryOrigin: 'https://yarn.corp.example/',
        npmWebHosts: ['Web.Corp.Example', 'web.corp.example'],
        githubOrigin: 'https://git.corp.example/',
        githubCodeloadOrigin: 'https://codeload.corp.example/',
        advisoryAllowedHosts: ['Adv.Corp.Example'],
      },
    });
    expect(overrides.endpoints).toEqual({
      npmRegistryOrigin: 'https://npm.corp.example',
      yarnRegistryOrigin: 'https://yarn.corp.example',
      npmWebHosts: ['web.corp.example'],
      githubOrigin: 'https://git.corp.example',
      githubCodeloadOrigin: 'https://codeload.corp.example',
      advisoryAllowedHosts: ['adv.corp.example'],
    });
    expect(projectStructuredSettingsToEnvMap(overrides)).toEqual({
      NPM_REGISTRY_URL: 'https://npm.corp.example',
      YARN_REGISTRY_URL: 'https://yarn.corp.example',
      NPM_WEB_HOSTS: 'web.corp.example',
      GITHUB_WEB_URL: 'https://git.corp.example',
      GITHUB_CODELOAD_URL: 'https://codeload.corp.example',
      ADVISORY_ALLOWED_HOSTS: 'adv.corp.example',
    });

    const migrated = migrateLegacyFlatSettings({
      NPM_REGISTRY_URL: 'https://npm.legacy.example',
      NPM_WEB_HOSTS: 'npm.legacy.example, www.npm.legacy.example',
    });
    expect(migrated.endpoints).toEqual({
      npmRegistryOrigin: 'https://npm.legacy.example',
      npmWebHosts: ['npm.legacy.example', 'www.npm.legacy.example'],
    });

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        endpoints: { npmRegistryOrigin: 'http://registry.npmjs.org' },
      }),
    ).toThrow(/https:\/\//);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        endpoints: { npmWebHosts: [] },
      }),
    ).toThrow(/host list must not be empty/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        endpoints: { advisoryAllowedHosts: 'github.com' },
      }),
    ).toThrow(/must be an array/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        endpoints: { unknownKey: 'https://x.example' },
      }),
    ).toThrow(/unknown key "unknownKey"/);
  });

  it('validates shortcuts section, normalizes bindings, and blocks duplicates, invalid ids, and prototype keys', () => {
    const parsed = parseStructuredSettingsOverrides({
      schemaVersion: 1,
      shortcuts: {
        enabled: false,
        bindings: {
          'app.openSettings': 'Shift+Ctrl+O',
          'view.toggleTheme': null,
          'app.showShortcutsHelp': '/',
        },
      },
    });
    expect(parsed.shortcuts).toEqual({
      enabled: false,
      bindings: {
        'app.openSettings': 'ctrl+shift+o',
        'view.toggleTheme': null,
        'app.showShortcutsHelp': '/',
      },
    });

    const mergedDoc = applyOverridesToDocument(
      createDefaultSettingsDocument(),
      parsed,
    );
    expect(mergedDoc.shortcuts.enabled).toBe(false);
    expect(mergedDoc.shortcuts.bindings['app.openSettings']).toBe(
      'ctrl+shift+o',
    );
    expect(mergedDoc.shortcuts.bindings['view.toggleTheme']).toBeNull();

    const protoBindings = JSON.parse(
      '{"schemaVersion":1,"shortcuts":{"bindings":{"__proto__":"ctrl+k"}}}',
    ) as unknown;
    expect(() => parseStructuredSettingsOverrides(protoBindings)).toThrow(
      /forbidden key "__proto__"/,
    );

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        shortcuts: { bindings: { badid: 'ctrl+k' } },
      }),
    ).toThrow(/invalid shortcut id/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        shortcuts: { bindings: { 'app.openSettings': 'a' } },
      }),
    ).toThrow(/invalid shortcut binding/);

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        shortcuts: {
          bindings: {
            'app.openSettings': 'ctrl+k',
            'view.toggleTheme': 'Ctrl+K',
          },
        },
      }),
    ).toThrow(/duplicate shortcut binding "ctrl\+k"/);

    for (const reserved of ['Ctrl+Z', 'ctrl+w', 'ctrl+c', 'Alt+F4']) {
      expect(() =>
        parseStructuredSettingsOverrides({
          schemaVersion: 1,
          shortcuts: {
            bindings: {
              'app.openSettings': reserved,
            },
          },
        }),
      ).toThrow(/reserved shortcut binding/);
    }
  });

  it('parses, projects, migrates, and strictly validates recovery section', () => {
    const parsed = parseStructuredSettingsOverrides({
      schemaVersion: 1,
      recovery: {
        settingsHistoryMaxEntries: 40,
        pluginTrashMaxEntries: 10,
        pluginTrashMaxBytes: 2_097_152,
        pmRollbackMaxEntries: 30,
        pmRollbackMaxTotalBytes: 8_388_608,
        auditLogDefaultLimit: 75,
        auditLogMaxLimit: 300,
        auditLogTailReadBytes: 1_048_576,
        explorerLaunchTimeoutMs: 12_000,
      },
    });
    expect(parsed.recovery).toEqual({
      settingsHistoryMaxEntries: 40,
      pluginTrashMaxEntries: 10,
      pluginTrashMaxBytes: 2_097_152,
      pmRollbackMaxEntries: 30,
      pmRollbackMaxTotalBytes: 8_388_608,
      auditLogDefaultLimit: 75,
      auditLogMaxLimit: 300,
      auditLogTailReadBytes: 1_048_576,
      explorerLaunchTimeoutMs: 12_000,
    });
    expect(projectStructuredSettingsToEnvMap(parsed)).toEqual({
      PKGSTEWARD_SETTINGS_HISTORY_MAX: 40,
      PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES: 10,
      PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES: 2_097_152,
      PKGSTEWARD_PM_ROLLBACK_MAX_ENTRIES: 30,
      PKGSTEWARD_PM_ROLLBACK_MAX_BYTES: 8_388_608,
      PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT: 75,
      PKGSTEWARD_AUDIT_LOG_MAX_LIMIT: 300,
      PKGSTEWARD_AUDIT_LOG_TAIL_BYTES: 1_048_576,
      PKGSTEWARD_EXPLORER_TIMEOUT_MS: 12_000,
    });

    const migrated = migrateLegacyFlatSettings({
      PKGSTEWARD_SETTINGS_HISTORY_MAX: 15,
      PKGSTEWARD_EXPLORER_TIMEOUT_MS: '8000',
    });
    expect(migrated.recovery).toEqual({
      settingsHistoryMaxEntries: 15,
      explorerLaunchTimeoutMs: 8_000,
    });

    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        recovery: { settingsHistoryMaxEntries: 0 },
      }),
    ).toThrow(/recovery\.settingsHistoryMaxEntries/);
    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        recovery: { pluginTrashMaxBytes: 1024.5 },
      }),
    ).toThrow(/recovery\.pluginTrashMaxBytes/);
    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        recovery: {
          auditLogDefaultLimit: 250,
          auditLogMaxLimit: 100,
        },
      }),
    ).toThrow(/auditLogDefaultLimit.*auditLogMaxLimit/);
    expect(() =>
      parseStructuredSettingsOverrides({
        schemaVersion: 1,
        recovery: { unknownLimit: 1 },
      }),
    ).toThrow(/unknown key "unknownLimit"/);

    expect(() =>
      migrateLegacyFlatSettings({
        PKGSTEWARD_SETTINGS_HISTORY_MAX: true,
      }),
    ).toThrow(/PKGSTEWARD_SETTINGS_HISTORY_MAX.*must be an integer/);
  });
});
