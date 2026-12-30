import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stopProcessTree } from './package-manager.mjs';

test('stopProcessTree tears down POSIX process groups (-pid) with single-pid fallback cleanly', () => {
  const calls = [];
  const posixChild = { pid: 4321, exitCode: null, signalCode: null, kill: (sig) => calls.push(['child.kill', sig]) };

  stopProcessTree(posixChild, {
    platform: 'linux',
    killImpl: (target, sig) => calls.push(['kill', target, sig]),
  });
  assert.deepEqual(calls, [['kill', -4321, 'SIGTERM']]);

  const fallbackCalls = [];
  stopProcessTree(
    { pid: 999, exitCode: null, signalCode: null, kill: (sig) => fallbackCalls.push(['child.kill', sig]) },
    {
      platform: 'darwin',
      killImpl: () => {
        const err = new Error('No such process group');
        err.code = 'EPERM';
        throw err;
      },
    },
  );
  assert.deepEqual(fallbackCalls, [['child.kill', 'SIGTERM']]);

  const winCalls = [];
  stopProcessTree(
    { pid: 777, exitCode: null, signalCode: null, kill: () => {} },
    {
      platform: 'win32',
      spawnSyncImpl: (cmd, args, opts) => winCalls.push({ cmd, args, opts }),
    },
  );
  assert.deepEqual(winCalls, [
    { cmd: 'taskkill', args: ['/PID', '777', '/T', '/F'], opts: { stdio: 'ignore', windowsHide: true } },
  ]);

  const invalidPidCalls = [];
  for (const invalidPid of [undefined, null, 0, -5]) {
    stopProcessTree(
      { pid: invalidPid, exitCode: null, signalCode: null, kill: () => invalidPidCalls.push('kill') },
      { platform: 'linux', killImpl: () => invalidPidCalls.push('pgid') },
    );
  }
  assert.deepEqual(invalidPidCalls, []);

  const exitedCalls = [];
  stopProcessTree(
    { pid: 555, exitCode: 0, signalCode: null, kill: () => exitedCalls.push('kill') },
    { platform: 'linux', killImpl: () => exitedCalls.push('pgid') },
  );
  assert.deepEqual(exitedCalls, []);
});
