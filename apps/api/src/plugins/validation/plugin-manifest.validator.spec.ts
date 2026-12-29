import {
  normalizeStandardPluginManifest,
  sanitizeRelativeAssetRef,
  validatePluginManifest,
} from '@/plugins/validation/plugin-manifest.validator';

describe('validatePluginManifest', () => {
  const valid = {
    id: 'sample.theme-kit',
    name: 'Sample Theme Kit',
    version: '1.0.0',
    apiVersion: 1,
    description: 'Adds custom read-only metadata',
    author: 'PkgSteward Team',
    homepage: 'https://github.com/LienThuan04/PkgSteward',
    capabilities: ['theme-preset', 'dashboard-widget'],
    minAppVersion: '1.0.0',
    settingsSchema: [
      {
        key: 'accentLabel',
        label: 'Accent label',
        type: 'string',
        defaultValue: 'Default',
      },
      {
        key: 'compactMode',
        label: 'Compact mode',
        type: 'boolean',
        defaultValue: false,
      },
      {
        key: 'blurPx',
        label: 'Backdrop blur',
        type: 'number',
        defaultValue: 8,
        unit: 'px',
      },
    ],
  };

  it('validates a well-formed manifest', () => {
    expect(validatePluginManifest(valid)).toEqual(valid);
  });

  it('rejects unsupported apiVersion, prototype keys, javascript URLs, overly long unit, and unknown keys', () => {
    expect(() => validatePluginManifest({ ...valid, apiVersion: 2 })).toThrow(
      /apiVersion/,
    );

    expect(() =>
      validatePluginManifest({
        ...valid,
        settingsSchema: [
          {
            key: 'interval',
            label: 'Interval',
            type: 'number',
            defaultValue: 10,
            unit: 'x'.repeat(17),
          },
        ],
      }),
    ).toThrow(/unit.*exceeds 16/);

    expect(() =>
      validatePluginManifest({ ...valid, entry: './malicious.js' }),
    ).toThrow(/Unknown key "entry"/);

    const protoManifest = JSON.parse(
      JSON.stringify({ ...valid, __proto__: { admin: true } }),
    ) as Record<string, unknown>;
    // Assign own __proto__ explicitly to simulate JSON.parse payload with __proto__
    const crafted = JSON.parse(
      `{"id":"a","name":"A","version":"1.0.0","apiVersion":1,"capabilities":["theme-preset"],"__proto__":{"bad":1}}`,
    ) as unknown;
    expect(protoManifest).toBeDefined();
    expect(() => validatePluginManifest(crafted)).toThrow(
      /Forbidden key "__proto__"/,
    );

    expect(() =>
      validatePluginManifest({ ...valid, homepage: 'javascript:alert(1)' }),
    ).toThrow(/https:\/\/ or http:\/\//);

    expect(() => validatePluginManifest({ ...valid, id: '../evil' })).toThrow(
      /Manifest "id"/,
    );
  });

  it('normalizes standard manifest.json, package.json, and Wallpaper Engine project.json safely', () => {
    const webExt = normalizeStandardPluginManifest('manifest.json', {
      name: 'Neon Matrix',
      version: '2.1.0',
      main: 'index.html',
    });
    expect(webExt).toMatchObject({
      id: 'neon-matrix',
      name: 'Neon Matrix',
      version: '2.1.0',
      format: 'manifest.json',
      entry: { kind: 'web-sandbox', file: 'index.html' },
      capabilities: ['live-wallpaper'],
    });

    const npmPkg = normalizeStandardPluginManifest('package.json', {
      name: '@community/pkgsteward-shader-bg',
      version: '1.0.4',
      main: 'dist/wall.html',
      author: { name: 'Community Dev' },
    });
    expect(npmPkg).toMatchObject({
      id: 'community.pkgsteward-shader-bg',
      name: '@community/pkgsteward-shader-bg',
      author: 'Community Dev',
      format: 'package.json',
      entry: { kind: 'web-sandbox', file: 'dist/wall.html' },
    });

    const weProject = normalizeStandardPluginManifest(
      'project.json',
      {
        title: 'Cyber City Rain',
        type: 'web',
        file: './scene.html',
        general: {
          properties: {
            rainSpeed: { type: 'slider', text: 'Rain Speed', value: 1.5 },
            showClock: { type: 'bool', text: 'Show Clock', value: true },
          },
        },
      },
      'cyber-city',
    );
    expect(weProject).toMatchObject({
      id: 'cyber-city',
      name: 'Cyber City Rain',
      format: 'project.json',
      entry: { kind: 'web-sandbox', file: 'scene.html' },
      capabilities: ['live-wallpaper'],
    });
    expect(weProject.settingsSchema).toHaveLength(2);

    expect(() => sanitizeRelativeAssetRef('../secret.js')).toThrow(/traversal/);
    expect(() => sanitizeRelativeAssetRef('https://evil.example/x.js')).toThrow(
      /URL scheme/,
    );
    expect(() =>
      normalizeStandardPluginManifest('project.json', {
        title: 'Evil',
        type: 'web',
        file: '../../Windows/win.ini',
      }),
    ).toThrow(/traversal/);
  });

  it('validates multi-ecosystem category, ecosystems, permissions, contributes, and typed settingsSchema constraints', () => {
    const normalized = normalizeStandardPluginManifest('manifest.json', {
      id: 'sample-ecosystem-kit',
      name: 'Sample Ecosystem Kit',
      version: '0.1.0',
      apiVersion: 1,
      category: 'ecosystem',
      ecosystems: ['python'],
      tags: ['python', 'pypi', 'venv'],
      capabilities: ['project-analyzer', 'cleanup-rule', 'package-ecosystem'],
      permissions: ['filesystem-read', 'cleanup-targets', 'network-registry'],
      entry: { kind: 'declarative', file: 'ecosystem.json' },
      contributes: {
        projectDetectors: [
          {
            ecosystem: 'python',
            label: 'Python',
            manifestFiles: ['pyproject.toml', 'requirements.txt'],
            lockfiles: ['uv.lock', 'poetry.lock'],
            envDirs: ['.venv', 'venv'],
          },
        ],
        cleanupTargets: [
          {
            id: 'python-venv',
            label: 'Python virtualenvs',
            folderNames: ['.venv', 'venv'],
            category: 'dependency_store',
            ecosystems: ['python'],
            requiresSignal: true,
          },
        ],
        registries: [
          {
            id: 'pypi',
            label: 'PyPI Index',
            ecosystem: 'python',
            defaultUrl: 'https://pypi.org/',
            settingKey: 'pypiIndexUrl',
          },
        ],
      },
      settingsSchema: [
        {
          key: 'pypiIndexUrl',
          label: 'PyPI Index URL',
          type: 'string',
          format: 'https-url',
          defaultValue: 'https://pypi.org/simple',
        },
        {
          key: 'accentHex',
          label: 'Accent Color',
          type: 'string',
          format: 'hex-color',
          defaultValue: '#38bdf8',
        },
        {
          key: 'scanDepth',
          label: 'Scan Depth',
          type: 'number',
          min: 1,
          max: 5,
          integer: true,
          defaultValue: 2,
        },
        {
          key: 'preferredTool',
          label: 'Preferred Tool',
          type: 'string',
          options: [
            { value: 'uv', label: 'uv' },
            { value: 'pip', label: 'pip' },
          ],
          defaultValue: 'uv',
        },
      ],
    });

    expect(normalized.category).toBe('ecosystem');
    expect(normalized.ecosystems).toEqual(['python']);
    expect(normalized.permissions).toEqual([
      'filesystem-read',
      'cleanup-targets',
      'network-registry',
    ]);
    expect(normalized.contributes?.registries?.[0]).toEqual({
      id: 'pypi',
      label: 'PyPI Index',
      ecosystem: 'python',
      defaultUrl: 'https://pypi.org',
      settingKey: 'pypiIndexUrl',
    });
    expect(normalized.settingsSchema).toHaveLength(4);

    // Rejects invalid permission, non-https registry defaultUrl, min > max, non-integer default, and out-of-options default
    expect(() =>
      normalizeStandardPluginManifest('manifest.json', {
        id: 'bad-perm',
        name: 'Bad Perm',
        version: '1.0.0',
        capabilities: ['package-ecosystem'],
        permissions: ['shell-exec'],
      }),
    ).toThrow(/Unsupported plugin permission/);

    expect(() =>
      normalizeStandardPluginManifest('manifest.json', {
        id: 'bad-reg',
        name: 'Bad Reg',
        version: '1.0.0',
        capabilities: ['package-ecosystem'],
        contributes: {
          registries: [
            {
              id: 'insecure',
              label: 'Insecure',
              ecosystem: 'python',
              defaultUrl: 'http://pypi.org',
            },
          ],
        },
      }),
    ).toThrow(/https:\/\//);

    expect(() =>
      normalizeStandardPluginManifest('manifest.json', {
        id: 'bad-range',
        name: 'Bad Range',
        version: '1.0.0',
        capabilities: ['dashboard-widget'],
        settingsSchema: [
          { key: 'n', label: 'N', type: 'number', min: 10, max: 2 },
        ],
      }),
    ).toThrow(/min.*cannot exceed/);

    expect(() =>
      normalizeStandardPluginManifest('manifest.json', {
        id: 'bad-int',
        name: 'Bad Int',
        version: '1.0.0',
        capabilities: ['dashboard-widget'],
        settingsSchema: [
          {
            key: 'n',
            label: 'N',
            type: 'number',
            integer: true,
            defaultValue: 1.5,
          },
        ],
      }),
    ).toThrow(/safe integer/);

    expect(() =>
      normalizeStandardPluginManifest('manifest.json', {
        id: 'bad-opt',
        name: 'Bad Opt',
        version: '1.0.0',
        capabilities: ['dashboard-widget'],
        settingsSchema: [
          {
            key: 'tool',
            label: 'Tool',
            type: 'string',
            options: [{ value: 'uv', label: 'uv' }],
            defaultValue: 'pip',
          },
        ],
      }),
    ).toThrow(/declared options/);

    expect(() =>
      normalizeStandardPluginManifest('manifest.json', {
        id: 'bad-hex',
        name: 'Bad Hex',
        version: '1.0.0',
        capabilities: ['theme-preset'],
        settingsSchema: [
          {
            key: 'accent',
            label: 'Accent',
            type: 'string',
            format: 'hex-color',
            defaultValue: 'red',
          },
        ],
      }),
    ).toThrow(/#RRGGBB/);

    expect(() =>
      normalizeStandardPluginManifest('manifest.json', {
        id: 'bad-option-url',
        name: 'Bad Option URL',
        version: '1.0.0',
        capabilities: ['package-ecosystem'],
        settingsSchema: [
          {
            key: 'indexUrl',
            label: 'Index URL',
            type: 'string',
            format: 'https-url',
            options: [{ value: 'http://insecure.example', label: 'Insecure' }],
          },
        ],
      }),
    ).toThrow(/https:\/\//);

    expect(() =>
      normalizeStandardPluginManifest('manifest.json', {
        id: 'bad-homepage-creds',
        name: 'Bad Homepage Creds',
        version: '1.0.0',
        homepage: 'https://user:pass@example.com/plugin',
        capabilities: ['dashboard-widget'],
      }),
    ).toThrow(/embedded credentials/);
  });
});
