import { EventEmitter } from 'node:events';
import { win32 } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { execa } from 'execa';
import { DomainEventsService } from '@/core/events/domain-events.service';
import { MutationGateService } from '@/core/mutation-gate/mutation-gate.service';
import { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';
import type { IProcessSnapshot } from '@/platform/interfaces/process-snapshot.interface';
import type { IWindowsRunnerProcess } from '@/platform/interfaces/runner-process.interface';
import { createNpmRunnerRuntime } from '@/npm-runner/npm-runner.module';
import {
  fsFixture,
  nodeFile,
  root,
} from '@/npm-runner/__fixtures__/runner-test.fixture';

jest.mock('execa', () => ({ execa: jest.fn() }));

// TEST only; không phải yêu cầu nghiệp vụ.
describe('createNpmRunnerRuntime native staging wiring', () => {
  const baseBindings = (
    appInstallDir = 'C:\\PkgSteward\\apps\\api',
    entryRelativeSegments: readonly string[] = [
      'dist',
      'npm-runner',
      'native-session',
    ],
  ) => {
    const input = fsFixture();
    input.put(nodeFile, 'TEST node');
    input.put(
      win32.join(
        appInstallDir,
        ...entryRelativeSegments,
        'native-console-supervisor.js',
      ),
      'TEST supervisor',
    );
    input.put(
      win32.join(
        appInstallDir,
        ...entryRelativeSegments,
        'native-console-entry.js',
      ),
      'TEST entry',
    );
    input.put('C:\\Windows\\System32\\cmd.exe', 'TEST cmd');
    const processes: IWindowsRunnerProcess = {
      capture: jest.fn(),
      descendants: jest.fn(),
      stopTree: jest.fn(),
      verifyGone: jest.fn(),
    };
    const snapshot: IProcessSnapshot = {
      capture: jest.fn().mockResolvedValue({ status: 'ok', processes: [] }),
    };
    const invalidateAllAfterMutation = jest.fn();
    const events = new DomainEventsService();
    events.on('npm-runner.stale-analysis', (event) => {
      if (event.scope === 'all') invalidateAllAfterMutation();
    });
    return {
      input,
      appInstallDir,
      processes,
      snapshot,
      events,
      invalidateAllAfterMutation,
      bindings: {
        fs: input.deps.fs,
        processes,
        scanner: {
          getLatest: jest.fn(),
        },
        gate: new MutationGateService(),
        events,
        audit: { append: jest.fn().mockResolvedValue(undefined) },
        guard: {
          assertAllowed: jest.fn((p: string) =>
            Promise.resolve({
              inputPath: p,
              resolvedPath: p,
              realPath: p,
              isSymbolicLink: false,
            }),
          ),
        },
        config: { get: jest.fn(() => undefined) } as unknown as ConfigService,
        host: {
          platform: 'win32' as const,
          execPath: nodeFile,
          env: { SystemRoot: 'C:\\Windows', PATH: 'C:\\Windows\\System32' },
        },
      },
    };
  };

  it('keeps runtime.native disabled until a durable journal binding is supplied', () => {
    const f = baseBindings();
    const runtime = createNpmRunnerRuntime(f.bindings);
    expect(runtime.native).toBeUndefined();
  });

  it('wires native capability, preflight and whole-analysis invalidation when durable binding is supplied', async () => {
    const f = baseBindings();
    const persist = jest.fn().mockResolvedValue(undefined);
    const runtime = createNpmRunnerRuntime({
      ...f.bindings,
      native: {
        appInstallDir: f.appInstallDir,
        snapshot: f.snapshot,
        persist,
      },
    });
    expect(runtime.native).toBeDefined();
    await expect(runtime.native!.capability()).resolves.toBe(true);
    await expect(runtime.native!.preflight('cmd')).resolves.toMatchObject({
      status: 'ok',
      value: { shell: 'cmd', shellFile: 'C:\\Windows\\System32\\cmd.exe' },
    });
    runtime.invalidation.staleAllAnalyses?.();
    expect(f.invalidateAllAfterMutation).toHaveBeenCalledTimes(1);
    const readToken = f.bindings.gate.enterRead();
    expect(runtime.hasActiveReaders()).toBe(true);
    f.bindings.gate.leaveRead(readToken);
    expect(runtime.hasActiveReaders()).toBe(false);
    await runtime.audit.writeRecoveryIntent?.('op-1', {
      active: true,
      reason: 'UNRESOLVED_NATIVE_SESSION',
      journalPath: 'D:\\TEST\\data\\native-project-terminal-session.json',
    });
    await runtime.audit.writeRecoveryResult?.(
      'op-1',
      {
        active: true,
        reason: 'UNRESOLVED_NATIVE_SESSION',
        journalPath: 'D:\\TEST\\data\\native-project-terminal-session.json',
      },
      'cleared',
      null,
    );
    expect(f.bindings.audit.append).toHaveBeenCalledTimes(2);
    void root;
  });

  it.each(['linux', 'darwin'] as const)(
    'retains POSIX process adapter, omits native/recovery, and launches detached process groups on %s',
    async (posixPlatform) => {
      const f = baseBindings();
      const stdout = Object.assign(new EventEmitter(), { destroy: jest.fn() });
      const stderr = Object.assign(new EventEmitter(), { destroy: jest.fn() });
      const child = Object.assign(new EventEmitter(), {
        pid: 4321,
        stdout,
        stderr,
        catch: jest.fn(() => undefined),
        then: (resolve: (v: unknown) => void) =>
          Promise.resolve({ exitCode: 0 }).then(resolve),
      });
      jest.mocked(execa).mockReturnValueOnce(child as never);

      const runtime = createNpmRunnerRuntime({
        ...f.bindings,
        host: {
          platform: posixPlatform,
          execPath: '/usr/bin/node',
          env: { PATH: '/usr/bin' },
        },
        native: {
          appInstallDir: f.appInstallDir,
          snapshot: f.snapshot,
          persist: jest.fn().mockResolvedValue(undefined),
        },
      });
      expect(runtime.hostPlatform).toBe(posixPlatform);
      expect(runtime.input.platform).toBe('posix');
      expect(runtime.processes).toBe(f.processes);
      expect(runtime.native).toBeUndefined();
      expect(runtime.recovery).toBeUndefined();

      const run = runtime.launch(
        {
          file: '/usr/bin/node',
          args: ['/usr/bin/npm', 'ci'],
          cwd: '/workspace/demo',
          manager: 'npm',
          version: '11.6.0',
        },
        { PATH: '/usr/bin' },
        {
          onOutput: jest.fn(),
          onExit: jest.fn(),
          signal: new AbortController().signal,
        },
      );
      expect(jest.mocked(execa)).toHaveBeenCalledWith(
        '/usr/bin/node',
        ['/usr/bin/npm', 'ci'],
        expect.objectContaining({ detached: true, shell: false }),
      );
      child.emit('exit', 0, null);
      stdout.emit('close');
      stderr.emit('close');
      child.emit('close', 0, null);
      await run.settled;
    },
  );

  it('drops process and native adapters on unsupported platforms such as sunos', () => {
    const f = baseBindings();
    const runtime = createNpmRunnerRuntime({
      ...f.bindings,
      host: {
        platform: 'sunos',
        execPath: '/usr/bin/node',
        env: { PATH: '/usr/bin' },
      },
      native: {
        appInstallDir: f.appInstallDir,
        snapshot: f.snapshot,
        persist: jest.fn().mockResolvedValue(undefined),
      },
    });
    expect(runtime.hostPlatform).toBe('sunos');
    expect(runtime.processes).toBeNull();
    expect(runtime.native).toBeUndefined();
  });

  it('reads updated scanRoots and timeoutMs dynamically from RuntimeConfigService', () => {
    const f = baseBindings();
    const runtimeConfig = new RuntimeConfigService(
      new ConfigService({
        SCAN_ROOT_PATHS: 'D:\\Initial',
        NPM_COMMAND_TIMEOUT_MS: 2500,
      }),
    );
    const runtime = createNpmRunnerRuntime({
      ...f.bindings,
      runtimeConfig,
    });
    expect(runtime.input.scanRoots).toEqual(['D:\\Initial']);
    expect(runtime.timeoutMs).toBe(2500);

    runtimeConfig.applyRuntimeUpdate({
      scanRootPaths: 'E:\\Updated',
      maxScanDepth: 0,
      scanTimeoutMs: null,
      npmCommandTimeoutMs: 6500,
    });
    expect(runtime.input.scanRoots).toEqual(['E:\\Updated']);
    expect(runtime.timeoutMs).toBe(6500);
  });

  it('wires native capability and preflight for packaged single-package api/dist layout', async () => {
    const packagedRoot = 'C:\\node_modules\\pkgsteward';
    const f = baseBindings(packagedRoot, [
      'api',
      'dist',
      'npm-runner',
      'native-session',
    ]);
    const persist = jest.fn().mockResolvedValue(undefined);
    const runtime = createNpmRunnerRuntime({
      ...f.bindings,
      native: {
        appInstallDir: packagedRoot,
        snapshot: f.snapshot,
        persist,
      },
    });
    expect(runtime.native).toBeDefined();
    await expect(runtime.native!.capability()).resolves.toBe(true);
    await expect(runtime.native!.preflight('cmd')).resolves.toMatchObject({
      status: 'ok',
      value: {
        shell: 'cmd',
        supervisorFile: win32.join(
          packagedRoot,
          'api',
          'dist',
          'npm-runner',
          'native-session',
          'native-console-supervisor.js',
        ),
        bridgeFile: win32.join(
          packagedRoot,
          'api',
          'dist',
          'npm-runner',
          'native-session',
          'native-console-entry.js',
        ),
        shellFile: 'C:\\Windows\\System32\\cmd.exe',
      },
    });
  });
});
