import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hasGraphicalSession,
  isLoopbackHttpUrl,
  openLoopbackUrlInBrowser,
} from './loopback-browser.mjs';

test('isLoopbackHttpUrl accepts clean loopback HTTP URLs and rejects credentials or remote hosts', () => {
  assert.equal(isLoopbackHttpUrl('http://127.0.0.1:24680/')?.hostname, '127.0.0.1');
  assert.equal(isLoopbackHttpUrl('http://localhost:3000/settings')?.port, '3000');
  assert.equal(isLoopbackHttpUrl('http://[::1]:24680')?.hostname, '[::1]');

  assert.equal(isLoopbackHttpUrl('https://127.0.0.1:24680/'), undefined);
  assert.equal(isLoopbackHttpUrl('http://user:pass@localhost:24680/'), undefined);
  assert.equal(isLoopbackHttpUrl('http://user@127.0.0.1:24680/'), undefined);
  assert.equal(isLoopbackHttpUrl('http://example.com:24680/'), undefined);
  assert.equal(isLoopbackHttpUrl('not a url'), undefined);
});

test('hasGraphicalSession handles Windows, macOS, and Linux X11/Wayland sessions', () => {
  assert.equal(hasGraphicalSession('win32', {}), true);
  assert.equal(hasGraphicalSession('darwin', {}), true);
  assert.equal(hasGraphicalSession('linux', {}), false);
  assert.equal(hasGraphicalSession('linux', { DISPLAY: ' ' }), false);
  assert.equal(hasGraphicalSession('linux', { DISPLAY: ':0' }), true);
  assert.equal(hasGraphicalSession('linux', { WAYLAND_DISPLAY: 'wayland-0' }), true);
});

test('openLoopbackUrlInBrowser skips non-loopback or headless Linux and spawns OS opener safely', () => {
  const logs = [];
  let spawned = null;
  const mockSpawn = (cmd, args, opts) => {
    spawned = { cmd, args, opts };
    return { once() {}, unref() {} };
  };

  assert.equal(
    openLoopbackUrlInBrowser('http://user:pass@127.0.0.1:24680/', {
      spawnImpl: mockSpawn,
      onInfo: (msg) => logs.push(msg),
    }),
    false,
  );
  assert.equal(spawned, null);

  assert.equal(
    openLoopbackUrlInBrowser('http://127.0.0.1:24680/', {
      platform: 'linux',
      env: {},
      spawnImpl: mockSpawn,
      onInfo: (msg) => logs.push(msg),
    }),
    false,
  );
  assert.equal(spawned, null);
  assert.match(logs[0] ?? '', /Headless Linux session detected/);

  assert.equal(
    openLoopbackUrlInBrowser('http://127.0.0.1:24680', {
      platform: 'linux',
      env: { DISPLAY: ':0' },
      spawnImpl: mockSpawn,
      onInfo: (msg) => logs.push(msg),
    }),
    true,
  );
  assert.deepEqual(spawned, {
    cmd: 'xdg-open',
    args: ['http://127.0.0.1:24680/'],
    opts: { detached: true, stdio: 'ignore', windowsHide: true, shell: false },
  });
});
