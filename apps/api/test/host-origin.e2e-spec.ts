import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import type { OpenAPIObject } from '@nestjs/swagger';
import { mkdtempSync, readFileSync, rmSync } from 'fs';
import type { Server } from 'http';
import type { AddressInfo } from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import request from 'supertest';
import { AppModule } from '@/app.module';
import { configureApp } from '@/config/bootstrap/configure-app';
import { AppPathsService } from '@/core/app-paths/app-paths.service';
import { createTestAppPaths } from './create-test-app-paths';

describe('Host/Origin guard (e2e)', () => {
  let app: INestApplication<Server>;
  let port: number;
  let tmpInstallDir: string;

  beforeAll(async () => {
    tmpInstallDir = mkdtempSync(join(tmpdir(), 'pkgsteward-host-origin-e2e-'));
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AppPathsService)
      .useFactory({
        factory: (configService: ConfigService) =>
          createTestAppPaths(configService, tmpInstallDir),
        inject: [ConfigService],
      })
      .compile();
    app = moduleFixture.createNestApplication();
    app.get(ConfigService).set('EXPORT_SWAGGER_API_JSON', true);
    configureApp(app);
    // Test SSE route registered after configureApp so Host/Origin middleware protects it too.
    const httpAdapter = app.getHttpAdapter();
    httpAdapter.get(
      '/api/v1/test-stream',
      (
        _req: unknown,
        res: {
          setHeader: (name: string, value: string) => void;
          flushHeaders: () => void;
          write: (chunk: string) => void;
          end: () => void;
        },
      ) => {
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.flushHeaders();
        res.write('data: ok\n\n');
        res.end();
      },
    );
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  });

  afterAll(async () => {
    try {
      if (app) await app.close();
    } finally {
      if (tmpInstallDir)
        rmSync(tmpInstallDir, { recursive: true, force: true });
    }
  });

  const server = () => app.getHttpServer();

  it('exports the same versioned route paths as the live Swagger JSON', async () => {
    const file = join(tmpInstallDir, 'docs_API', 'swagger.json');
    const exported = JSON.parse(readFileSync(file, 'utf8')) as OpenAPIObject;
    const response = await request(server())
      .get('/swagger-json')
      .set('Host', `localhost:${port}`)
      .expect(200);
    const live = response.body as OpenAPIObject;
    const paths = Object.keys(exported.paths);

    expect(paths).toContain('/api/v1/scans');
    expect(paths.sort()).toEqual(Object.keys(live.paths).sort());
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])(
    'serves the API for Host %s:<port>',
    (name) =>
      request(server())
        .get('/api/v1')
        .set('Host', `${name}:${port}`)
        .expect(200),
  );

  it('rejects a foreign Host with the standard error body', () =>
    request(server())
      .get('/api/v1')
      .set('Host', 'evil.example:24681')
      .expect(403)
      .expect((res) => {
        expect(res.body).toEqual({
          statusCode: 403,
          message: 'Host not allowed',
          code: 'FORBIDDEN',
          timestamp: expect.any(String) as unknown,
          path: '/api/v1',
        });
      }));

  it('rejects a loopback Host on another port', () =>
    request(server())
      .get('/api/v1')
      .set('Host', `localhost:${port + 1}`)
      .expect(403));

  it('protects Swagger too (guard runs before Swagger)', async () => {
    await request(server())
      .get('/swagger')
      .set('Host', 'evil.example:24681')
      .expect(403);
    await request(server())
      .get('/swagger')
      .set('Host', `localhost:${port}`)
      .expect(200);
  });

  it.each(['/swagger-json', '/swagger-yaml', '/api/v1/does-not-exist'])(
    'rejects a foreign Host on %s',
    (path) =>
      request(server()).get(path).set('Host', 'evil.example:24681').expect(403),
  );

  it('rejects a foreign Host on OPTIONS before CORS', () =>
    request(server())
      .options('/api/v1')
      .set('Host', 'evil.example:24681')
      .set('Origin', 'http://localhost:24680')
      .set('Access-Control-Request-Method', 'POST')
      .expect(403));

  it('rejects a POST from a foreign Origin', () =>
    request(server())
      .post('/api/v1')
      .set('Host', `localhost:${port}`)
      .set('Origin', 'http://evil.example')
      .expect(403)
      .expect((res) =>
        expect((res.body as { message: string }).message).toBe(
          'Origin not allowed',
        ),
      ));

  it('lets a POST without Origin reach routing (no such route → 404, not 403)', () =>
    request(server())
      .post('/api/v1')
      .set('Host', `localhost:${port}`)
      .expect(404));

  it('lets a POST from the frontend Origin reach routing', () =>
    request(server())
      .post('/api/v1')
      .set('Host', `localhost:${port}`)
      .set('Origin', 'http://localhost:24680')
      .expect(404));

  it('rejects a foreign or spoofed Origin on GET, POST, and OPTIONS', async () => {
    for (const origin of [
      'http://evil.example',
      'null',
      'http://127.0.0.1.evil.com',
      'http://127.0.0.1.evil.com:24680',
    ]) {
      await request(server())
        .get('/api/v1')
        .set('Host', `localhost:${port}`)
        .set('Origin', origin)
        .expect(403);
      await request(server())
        .post('/api/v1')
        .set('Host', `localhost:${port}`)
        .set('Origin', origin)
        .expect(403);
      await request(server())
        .options('/api/v1')
        .set('Host', `localhost:${port}`)
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST')
        .expect(403);
    }
  });

  it('keeps polling and SSE streams working for valid loopback origins and rejects bad origins', async () => {
    for (const validOrigin of [
      undefined,
      'http://localhost:24680',
      'http://127.0.0.1:24680',
      'http://[::1]:24680',
    ]) {
      const pollReq = request(server())
        .get('/api/v1/scans/active')
        .set('Host', `127.0.0.1:${port}`);
      const auditReq = request(server())
        .get('/api/v1/audit-log')
        .set('Host', `127.0.0.1:${port}`);
      const sseReq = request(server())
        .get('/api/v1/test-stream')
        .set('Host', `127.0.0.1:${port}`)
        .set('Accept', 'text/event-stream');
      if (validOrigin) {
        pollReq.set('Origin', validOrigin);
        auditReq.set('Origin', validOrigin);
        sseReq.set('Origin', validOrigin);
      }
      await pollReq.expect(200);
      await auditReq.expect(200);
      const sseRes = await sseReq.expect(200);
      expect(sseRes.headers['content-type']).toContain('text/event-stream');
      expect(sseRes.text).toContain('data: ok');
    }

    for (const badOrigin of ['null', 'http://127.0.0.1.evil.com']) {
      await request(server())
        .get('/api/v1/test-stream')
        .set('Host', `127.0.0.1:${port}`)
        .set('Accept', 'text/event-stream')
        .set('Origin', badOrigin)
        .expect(403);
    }
  });

  it('answers CORS preflight without allowing credentials', () =>
    request(server())
      .options('/api/v1')
      .set('Host', `localhost:${port}`)
      .set('Origin', 'http://localhost:24680')
      .set('Access-Control-Request-Method', 'POST')
      .expect(204)
      .expect((res) => {
        expect(res.headers['access-control-allow-origin']).toBe(
          'http://localhost:24680',
        );
        expect(res.headers['access-control-allow-credentials']).toBeUndefined();
      }));

  it('rejects a foreign Origin in CORS preflight before CORS headers', () =>
    request(server())
      .options('/api/v1')
      .set('Host', `localhost:${port}`)
      .set('Origin', 'http://evil.example')
      .set('Access-Control-Request-Method', 'POST')
      .expect(403)
      .expect((res) => {
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
        expect(res.headers['access-control-allow-credentials']).toBeUndefined();
      }));
});
