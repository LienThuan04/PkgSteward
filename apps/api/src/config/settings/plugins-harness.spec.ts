import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_PLUGINS_HARNESS_CONFIG,
  resolvePluginsHarnessDir,
} from '@/config/settings/plugins-harness';

describe('plugins-harness config', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'pkgsteward-harness-cfg-'));
  });

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('resolves plugins harness directory using settings -> env -> root default precedence', () => {
    const rootDefault = join(tmpRoot, 'repo', 'apps', 'plugins');
    mkdirSync(rootDefault, { recursive: true });
    writeFileSync(join(rootDefault, 'catalog.json'), '{}');

    expect(DEFAULT_PLUGINS_HARNESS_CONFIG.defaultHarnessRelativeDir).toBe(
      'apps/plugins',
    );
    expect(DEFAULT_PLUGINS_HARNESS_CONFIG.maxLocalDirectoryFiles).toBe(250);

    expect(
      resolvePluginsHarnessDir({
        settingsHarnessDir: join(tmpRoot, 'custom-settings-harness'),
        envHarnessDir: join(tmpRoot, 'custom-env-harness'),
        sourceCheckoutDir: join(tmpRoot, 'repo'),
        siblingFallbackDir: null,
      }),
    ).toBe(join(tmpRoot, 'custom-settings-harness'));

    expect(
      resolvePluginsHarnessDir({
        settingsHarnessDir: null,
        envHarnessDir: join(tmpRoot, 'custom-env-harness'),
        sourceCheckoutDir: join(tmpRoot, 'repo'),
        siblingFallbackDir: null,
      }),
    ).toBe(join(tmpRoot, 'custom-env-harness'));

    expect(
      resolvePluginsHarnessDir({
        settingsHarnessDir: null,
        envHarnessDir: undefined,
        sourceCheckoutDir: join(tmpRoot, 'repo'),
        siblingFallbackDir: null,
      }),
    ).toBe(rootDefault);

    expect(
      resolvePluginsHarnessDir({
        settingsHarnessDir: null,
        envHarnessDir: undefined,
        sourceCheckoutDir: join(tmpRoot, 'missing-repo'),
        siblingFallbackDir: null,
      }),
    ).toBeNull();

    const packagedPlugins = join(tmpRoot, 'pkg-root', 'plugins');
    mkdirSync(packagedPlugins, { recursive: true });
    writeFileSync(join(packagedPlugins, 'catalog.json'), '{}');

    expect(
      resolvePluginsHarnessDir({
        settingsHarnessDir: null,
        envHarnessDir: undefined,
        appRootDir: join(tmpRoot, 'pkg-root'),
        sourceCheckoutDir: null,
        siblingFallbackDir: null,
      }),
    ).toBe(packagedPlugins);
  });
});
