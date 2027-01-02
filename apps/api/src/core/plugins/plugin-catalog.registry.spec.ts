import { DEFAULT_PLUGINS_SETTINGS } from '@/config/settings/settings-schema';
import { PluginCatalogRegistry } from '@/core/plugins/plugin-catalog.registry';
import {
  PLUGIN_API_VERSION,
  type IActivePluginContributions,
  type IActivePluginContributionsProvider,
  type IPluginCatalogProvider,
  type IPluginsCatalog,
} from '@/core/plugins/plugin-catalog.types';

describe('PluginCatalogRegistry', () => {
  it('returns an empty fallback catalog when no provider is registered', async () => {
    const registry = new PluginCatalogRegistry();
    expect(registry.hasProvider()).toBe(false);

    const catalog = await registry.discover(
      { ...DEFAULT_PLUGINS_SETTINGS, enabled: true, allowLocalPlugins: false },
      'D:\\PkgSteward\\plugins',
    );
    expect(catalog).toEqual({
      apiVersion: PLUGIN_API_VERSION,
      runtimeMode: 'sandboxed-web',
      pluginsEnabled: true,
      allowLocalPlugins: false,
      preinstalledAvailable: false,
      pluginsDir: 'D:\\PkgSteward\\plugins',
      extensionPoints: [],
      discovered: [],
      invalid: [],
    });

    const customCatalog = await registry.discover(
      { ...DEFAULT_PLUGINS_SETTINGS, directory: 'D:\\CustomPlugins' },
      'D:\\PkgSteward\\plugins',
    );
    expect(customCatalog.pluginsDir).toBe('D:\\CustomPlugins');
  });

  it('delegates discovery to the registered provider and unregisters safely only on identity match', async () => {
    const registry = new PluginCatalogRegistry();
    const expected: IPluginsCatalog = {
      apiVersion: PLUGIN_API_VERSION,
      runtimeMode: 'sandboxed-web',
      pluginsEnabled: true,
      allowLocalPlugins: true,
      preinstalledAvailable: false,
      pluginsDir: 'D:\\Custom',
      extensionPoints: [],
      discovered: [],
      invalid: [],
    };
    const discoverMock = jest.fn(() => Promise.resolve(expected));
    const primary: IPluginCatalogProvider = {
      discover: discoverMock,
    };
    const other: IPluginCatalogProvider = {
      discover: jest.fn(() => Promise.resolve(expected)),
    };

    registry.register(primary);
    expect(registry.hasProvider()).toBe(true);

    const actual = await registry.discover(
      DEFAULT_PLUGINS_SETTINGS,
      'D:\\PkgSteward\\plugins',
    );
    expect(actual).toBe(expected);
    expect(discoverMock).toHaveBeenCalledTimes(1);

    registry.unregister(other);
    expect(registry.hasProvider()).toBe(true);

    registry.unregister(primary);
    expect(registry.hasProvider()).toBe(false);
  });

  it('returns empty active contributions by default and delegates when active contributions provider is registered', async () => {
    const registry = new PluginCatalogRegistry();
    await expect(registry.getActiveContributions()).resolves.toEqual({
      projectDetectors: [],
      cleanupTargets: [],
    });

    const sample: IActivePluginContributions = {
      projectDetectors: [
        {
          pluginId: 'py-kit',
          pluginName: 'Python Kit',
          ecosystem: 'python',
          label: 'Python',
          manifestFiles: ['pyproject.toml'],
        },
      ],
      cleanupTargets: [
        {
          pluginId: 'py-kit',
          pluginName: 'Python Kit',
          id: 'pytest-cache',
          label: 'Pytest',
          folderNames: ['.pytest_cache'],
          category: 'cache',
        },
      ],
    };
    const primary: IActivePluginContributionsProvider = {
      getActiveContributions: jest.fn(() => Promise.resolve(sample)),
    };
    const other: IActivePluginContributionsProvider = {
      getActiveContributions: jest.fn(() =>
        Promise.resolve({ projectDetectors: [], cleanupTargets: [] }),
      ),
    };

    registry.registerActiveContributionsProvider(primary);
    await expect(registry.getActiveContributions()).resolves.toEqual(sample);

    registry.unregisterActiveContributionsProvider(other);
    await expect(registry.getActiveContributions()).resolves.toEqual(sample);

    registry.unregisterActiveContributionsProvider(primary);
    await expect(registry.getActiveContributions()).resolves.toEqual({
      projectDetectors: [],
      cleanupTargets: [],
    });
  });
});
