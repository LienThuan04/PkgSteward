import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import {
  listenWithPortPolicy,
  MAX_PORT_PROBE_ATTEMPTS,
  parseApiCliArgs,
} from '@/config/bootstrap/server-port';

const probeLoopbackPortFree = (port: number): Promise<boolean> =>
  new Promise<boolean>((resolve) => {
    const server = net.createServer();
    let settled = false;
    const finish = (free: boolean) => {
      if (settled) return;
      settled = true;
      resolve(free);
    };
    server.unref();
    server.once('error', () => finish(false));
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      server.close((closeErr) => finish(!closeErr));
    });
  });

const occupyPortWithFreeFollower = async (
  startPort = 39400,
  endPort = 42000,
): Promise<{ blocker: http.Server; busyPort: number }> => {
  for (let base = startPort; base < endPort; base += 1) {
    if (!(await probeLoopbackPortFree(base))) continue;
    if (!(await probeLoopbackPortFree(base + 1))) continue;
    const blocker = http.createServer();
    try {
      await new Promise<void>((resolve, reject) => {
        blocker.once('error', reject);
        blocker.listen(
          { host: '127.0.0.1', port: base, exclusive: true },
          () => {
            blocker.removeListener('error', reject);
            resolve();
          },
        );
      });
      return { blocker, busyPort: base };
    } catch {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  }
  throw new Error(
    `Could not find an unoccupied loopback pair between ${startPort} and ${endPort}.`,
  );
};

describe('server-port', () => {
  describe('parseApiCliArgs', () => {
    it('parses --port, -p, --mode, and bare -- separator', () => {
      expect(parseApiCliArgs(['--port', '25000'])).toEqual({
        port: 25000,
        mode: undefined,
      });
      expect(parseApiCliArgs(['--port=25001'])).toEqual({
        port: 25001,
        mode: undefined,
      });
      expect(parseApiCliArgs(['-p', '25002'])).toEqual({
        port: 25002,
        mode: undefined,
      });
      expect(
        parseApiCliArgs(['--', '--port', '25003', '--mode', 'production']),
      ).toEqual({
        port: 25003,
        mode: 'production',
      });
      expect(parseApiCliArgs(['--mode=development'])).toEqual({
        port: undefined,
        mode: 'development',
      });
    });

    it.each([
      ['--port', '80'],
      ['--port', '70000'],
      ['--port', 'abc'],
      ['--port'],
      ['--mode', 'staging'],
    ])('rejects invalid CLI args %p', (...args) => {
      expect(() => parseApiCliArgs(args)).toThrow(/--port|--mode/);
    });
  });

  describe('listenWithPortPolicy', () => {
    it('fails immediately on occupied explicit port without auto-switching', async () => {
      const blocker = http.createServer();
      await new Promise<void>((resolve) =>
        blocker.listen(0, '127.0.0.1', resolve),
      );
      const busyPort = (blocker.address() as AddressInfo).port;
      const attempt = http.createServer();

      try {
        await expect(
          listenWithPortPolicy({
            port: busyPort,
            explicit: true,
            listen: (p, h) =>
              new Promise<void>((resolve, reject) => {
                attempt.once('error', reject);
                attempt.listen(p, h, () => resolve());
              }),
          }),
        ).rejects.toThrow(new RegExp(`Port ${busyPort} is already in use`));
      } finally {
        await new Promise<void>((resolve) => blocker.close(() => resolve()));
      }
    });

    it('auto-probes the next free port when default port is occupied', async () => {
      const { blocker, busyPort } = await occupyPortWithFreeFollower();
      let boundServer: http.Server | undefined;

      try {
        const result = await listenWithPortPolicy({
          port: busyPort,
          explicit: false,
          listen: (p, h) =>
            new Promise<void>((resolve, reject) => {
              const s = http.createServer();
              s.once('error', reject);
              s.listen(p, h, () => {
                boundServer = s;
                resolve();
              });
            }),
        });
        expect(result.shifted).toBe(true);
        expect(result.port).toBeGreaterThan(busyPort);
        expect(result.attempts).toBeGreaterThanOrEqual(2);
      } finally {
        if (boundServer) {
          await new Promise<void>((resolve) =>
            boundServer!.close(() => resolve()),
          );
        }
        await new Promise<void>((resolve) => blocker.close(() => resolve()));
      }
    });

    it('stops after 20 consecutive EADDRINUSE errors', async () => {
      const tried: number[] = [];
      await expect(
        listenWithPortPolicy({
          port: 30000,
          explicit: false,
          listen: (p) => {
            tried.push(p);
            return Promise.reject(
              Object.assign(new Error('in use'), { code: 'EADDRINUSE' }),
            );
          },
        }),
      ).rejects.toThrow(/after 20 attempts/);
      expect(tried).toHaveLength(MAX_PORT_PROBE_ATTEMPTS);
    });

    it('skips win32 EACCES on default auto-probe but fails fast on explicit port, POSIX, or privileged port', async () => {
      const winDefaultTried: number[] = [];
      const winDefault = await listenWithPortPolicy({
        port: 24681,
        explicit: false,
        platform: 'win32',
        listen: (p) => {
          winDefaultTried.push(p);
          if (p === 24681) {
            return Promise.reject(
              Object.assign(new Error('permission denied'), { code: 'EACCES' }),
            );
          }
          if (p === 24682) {
            return Promise.reject(
              Object.assign(new Error('in use'), { code: 'EADDRINUSE' }),
            );
          }
          return Promise.resolve();
        },
      });
      expect(winDefaultTried).toEqual([24681, 24682, 24683]);
      expect(winDefault).toEqual({
        port: 24683,
        requestedPort: 24681,
        shifted: true,
        attempts: 3,
      });

      const winExplicitTried: number[] = [];
      await expect(
        listenWithPortPolicy({
          port: 24681,
          explicit: true,
          platform: 'win32',
          listen: (p) => {
            winExplicitTried.push(p);
            return Promise.reject(
              Object.assign(new Error('permission denied'), { code: 'EACCES' }),
            );
          },
        }),
      ).rejects.toThrow('permission denied');
      expect(winExplicitTried).toEqual([24681]);

      const posixDefaultTried: number[] = [];
      await expect(
        listenWithPortPolicy({
          port: 24681,
          explicit: false,
          platform: 'linux',
          listen: (p) => {
            posixDefaultTried.push(p);
            return Promise.reject(
              Object.assign(new Error('permission denied'), { code: 'EACCES' }),
            );
          },
        }),
      ).rejects.toThrow('permission denied');
      expect(posixDefaultTried).toEqual([24681]);

      const privTried: number[] = [];
      await expect(
        listenWithPortPolicy({
          port: 80,
          explicit: false,
          platform: 'win32',
          listen: (p) => {
            privTried.push(p);
            return Promise.reject(
              Object.assign(new Error('permission denied'), { code: 'EACCES' }),
            );
          },
        }),
      ).rejects.toThrow('permission denied');
      expect(privTried).toEqual([80]);
    });

    it('stops after 20 consecutive win32 EACCES errors on default auto-probe', async () => {
      const tried: number[] = [];
      await expect(
        listenWithPortPolicy({
          port: 30000,
          explicit: false,
          platform: 'win32',
          listen: (p) => {
            tried.push(p);
            return Promise.reject(
              Object.assign(new Error('permission denied'), { code: 'EACCES' }),
            );
          },
        }),
      ).rejects.toThrow(/after 20 attempts/);
      expect(tried).toHaveLength(MAX_PORT_PROBE_ATTEMPTS);
    });
  });
});
