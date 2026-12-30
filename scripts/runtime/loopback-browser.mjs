import { spawn } from 'node:child_process';
import { isLoopbackHostname, PKGSTEWARD_DEFAULTS } from './defaults-loader.mjs';

/**
 * Validates that a URL uses plain `http:`, embeds no credentials, and targets a configured loopback host.
 */
export function isLoopbackHttpUrl(rawUrl, defaults = PKGSTEWARD_DEFAULTS) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (
    url.protocol !== 'http:' ||
    url.username ||
    url.password ||
    !isLoopbackHostname(url.hostname, defaults)
  ) {
    return undefined;
  }
  return url;
}

/**
 * Reports whether desktop GUI launchers are available (`DISPLAY` or `WAYLAND_DISPLAY` on Linux).
 */
export function hasGraphicalSession(platform = process.platform, env = process.env) {
  if (platform !== 'linux') return true;
  return Boolean(env?.DISPLAY?.trim() || env?.WAYLAND_DISPLAY?.trim());
}

/**
 * Launches a validated loopback HTTP URL in the OS default browser with shell disabled.
 */
export function openLoopbackUrlInBrowser(
  rawUrl,
  {
    defaults = PKGSTEWARD_DEFAULTS,
    platform = process.platform,
    env = process.env,
    spawnImpl = spawn,
    onInvalid = null,
    onInfo = null,
    onSpawnError = null,
  } = {},
) {
  const url = isLoopbackHttpUrl(rawUrl, defaults);
  if (!url) {
    onInvalid?.();
    return false;
  }
  if (!hasGraphicalSession(platform, env)) {
    onInfo?.(`Headless Linux session detected — open ${url.href} in your browser.`);
    return false;
  }
  const [opener, args] =
    platform === 'win32'
      ? ['explorer.exe', [url.href]]
      : [platform === 'darwin' ? 'open' : 'xdg-open', [url.href]];
  onInfo?.(`Opening ${url.href} in your browser.`, url.href);
  const child = spawnImpl(opener, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    shell: false,
  });
  child.once('error', () => {
    onSpawnError?.(url.href);
  });
  child.unref();
  return true;
}
