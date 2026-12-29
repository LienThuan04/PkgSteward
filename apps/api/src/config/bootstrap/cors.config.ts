import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  isAllowedOrigin,
  parseAllowedOrigins,
} from '@/common/middleware/host-origin.middleware';

export const setupCors = (app: INestApplication) => {
  const configService: ConfigService = app.get(ConfigService);
  const allowedOrigins = parseAllowedOrigins(
    configService.get<string>('LIST_ORIGIN_CORS'),
  );

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (origin === undefined) {
        callback(null, false);
        return;
      }
      callback(null, isAllowedOrigin(origin, allowedOrigins));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: false, // Không có cookie/auth (D6)
  });
};
