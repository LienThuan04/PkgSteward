import '@/node-runtime-check';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '@/app.module';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { configureApp } from '@/config/bootstrap/configure-app';
import {
  DEFAULT_API_PORT,
  FIXED_LOOPBACK_HOST,
} from '@/config/environment/env.validation';
import {
  listenWithPortPolicy,
  parseApiCliArgs,
} from '@/config/bootstrap/server-port';
import {
  isVerboseRuntimeLoggingEnabled,
  resolveNestLoggerLevels,
} from '@/config/bootstrap/runtime-logging';
import { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const hasProcessEnvPort =
    typeof process.env.PORT === 'string' && process.env.PORT.trim() !== '';
  const cli = parseApiCliArgs(process.argv.slice(2));
  if (cli.port !== undefined) process.env.PORT = String(cli.port);
  if (cli.mode !== undefined) process.env.MODE = cli.mode;
  const initialVerboseLogs = isVerboseRuntimeLoggingEnabled(process.env);

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: resolveNestLoggerLevels(process.env),
  });
  const configService = app.get(ConfigService);

  // Cho phép đóng app an toàn và giải phóng tài nguyên khi có tín hiệu terminate
  app.enableShutdownHooks();

  const { globalPrefix, version, swaggerEnabled } = configureApp(app);

  const host = FIXED_LOOPBACK_HOST;
  const port = configService.get<number>('PORT') ?? DEFAULT_API_PORT;
  const explicitPort =
    cli.port !== undefined ||
    hasProcessEnvPort ||
    process.env.PKGSTEWARD_ROOT_MANAGED === '1' ||
    port !== DEFAULT_API_PORT;

  const bound = await listenWithPortPolicy({
    listen: (p, h) => app.listen(p, h),
    port,
    explicit: explicitPort,
    host,
  });

  const serverAddress = app.getHttpServer().address();
  const actualPort =
    typeof serverAddress === 'object' && serverAddress !== null
      ? serverAddress.port
      : bound.port;
  app.get(RuntimeConfigService).setActualBoundPort(actualPort);

  const verboseLogs = isVerboseRuntimeLoggingEnabled(process.env);
  const canUseNestLogger = initialVerboseLogs && verboseLogs;
  if (bound.shifted) {
    const shiftMessage = `Default port ${bound.requestedPort} is in use on ${host}; listening on http://${host}:${actualPort} instead.`;
    if (canUseNestLogger) {
      logger.warn(shiftMessage);
    } else {
      process.stdout.write(`${shiftMessage}\n`);
    }
  }

  const baseUrl = `http://${host}:${actualPort}`;
  const readyMessage = `Application is running on: ${baseUrl}/${globalPrefix}/v${version}`;
  if (canUseNestLogger) {
    logger.log(readyMessage);
    if (swaggerEnabled) {
      logger.log(`Swagger is running on: ${baseUrl}/swagger`);
    }
  } else {
    // Always write readiness directly to stdout when Nest info/warn levels were muted before ConfigModule loaded .env.
    process.stdout.write(`${readyMessage}\n`);
    if (swaggerEnabled) {
      process.stdout.write(`Swagger is running on: ${baseUrl}/swagger\n`);
    }
  }
}

bootstrap().catch((err) => {
  new Logger('Bootstrap').error('Failed to start application', err);
  process.exit(1);
});
