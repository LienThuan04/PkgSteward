import {
  loadDefaultUpdateCheckConfig,
  parseGitHubRepoSlug,
  resolveUpdateCheckConfig,
  UPDATE_CHECK_ENV_KEYS,
} from '@/config/settings/update-check-config';

describe('update-check-config', () => {
  it('loads valid JSON defaults and env key constants', () => {
    const defaults = loadDefaultUpdateCheckConfig();
    expect(defaults.githubOrigin).toBe('https://github.com');
    expect(defaults.githubApiOrigin).toBe('https://api.github.com');
    expect(defaults.npmRegistryOrigin).toBe('https://registry.npmjs.org');
    expect(defaults.npmWebOrigin).toBe('https://www.npmjs.com');
    expect(defaults.allowedHosts).toEqual([
      'api.github.com',
      'github.com',
      'registry.npmjs.org',
      'npmjs.com',
      'www.npmjs.com',
    ]);
    expect(defaults.cacheTtlMs).toBe(86_400_000);
    expect(defaults.timeoutMs).toBe(2_500);
    expect(defaults.maxResponseBytes).toBe(262_144);
    expect(defaults.preferPrereleaseChannelForPrereleaseVersion).toBe(true);

    expect(Object.isFrozen(UPDATE_CHECK_ENV_KEYS)).toBe(true);
    expect(UPDATE_CHECK_ENV_KEYS.disabled).toBe('PKGSTEWARD_NO_UPDATE_CHECK');
    expect(UPDATE_CHECK_ENV_KEYS.githubOrigin).toBe(
      'PKGSTEWARD_UPDATE_CHECK_GITHUB_WEB_URL',
    );
  });

  it('extracts GitHub repo slugs safely and clamps/validates env and live endpoints overrides', () => {
    expect(parseGitHubRepoSlug('git+https://github.com/Acme/App.git')).toBe(
      'Acme/App',
    );
    expect(parseGitHubRepoSlug({ url: 'https://github.com/Acme/App' })).toBe(
      'Acme/App',
    );
    expect(parseGitHubRepoSlug('https://gitlab.com/Acme/App.git')).toBeNull();
    expect(
      parseGitHubRepoSlug(
        'https://git.corp.example/Acme/App.git',
        'git.corp.example',
      ),
    ).toBe('Acme/App');

    const resolved = resolveUpdateCheckConfig(
      {
        PKGSTEWARD_NO_UPDATE_CHECK: '1',
        PKGSTEWARD_UPDATE_CHECK_CACHE_TTL_MS: '1000',
        PKGSTEWARD_UPDATE_CHECK_TIMEOUT_MS: '999999',
        PKGSTEWARD_UPDATE_CHECK_GITHUB_REPO: 'Acme/Pkg',
      },
      { packageName: 'pkgsteward', repository: null },
    );
    expect(resolved.disabledByEnv).toBe(true);
    expect(resolved.cacheTtlMs).toBe(60_000);
    expect(resolved.timeoutMs).toBe(15_000);
    expect(resolved.githubRepoSlug).toBe('Acme/Pkg');

    const fromEndpoints = resolveUpdateCheckConfig(
      {},
      {
        packageName: 'pkgsteward',
        repository: 'https://git.corp.example/Acme/Pkg.git',
      },
      undefined,
      {
        npmRegistryOrigin: 'https://npm.corp.example',
        githubOrigin: 'https://git.corp.example',
        npmWebHosts: ['web.npm.corp.example'],
        advisoryAllowedHosts: ['git.corp.example'],
      },
    );
    expect(fromEndpoints.npmRegistryOrigin).toBe('https://npm.corp.example');
    expect(fromEndpoints.githubOrigin).toBe('https://git.corp.example');
    expect(fromEndpoints.npmWebOrigin).toBe('https://web.npm.corp.example');
    expect(fromEndpoints.githubRepoSlug).toBe('Acme/Pkg');
    expect(fromEndpoints.allowedHosts).toContain('npm.corp.example');
    expect(fromEndpoints.allowedHosts).toContain('git.corp.example');
    expect(fromEndpoints.allowedHosts).toContain('web.npm.corp.example');

    expect(() =>
      resolveUpdateCheckConfig({
        PKGSTEWARD_UPDATE_CHECK_NPM_REGISTRY_URL: 'http://registry.npmjs.org',
      }),
    ).toThrow(/https:\/\//);

    expect(() =>
      resolveUpdateCheckConfig({
        PKGSTEWARD_UPDATE_CHECK_GITHUB_API_URL: 'https://untrusted.example',
      }),
    ).toThrow(/allowedHosts/);
  });
});
