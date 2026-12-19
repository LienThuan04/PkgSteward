import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  listenWithPortPolicy,
  MAX_PORT_PROBE_ATTEMPTS,
  parseApiCliArgs,
} from '@/config/server-port';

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
      const blocker = http.createServer();
      await new Promise<void>((resolve) =>
        blocker.listen(0, '127.0.0.1', resolve),
      );
      const busyPort = (blocker.address() as AddressInfo).port;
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
  });
});
