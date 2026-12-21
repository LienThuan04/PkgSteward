import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';

// D6: chặn DNS rebinding — API không auth nên chỉ nhận Host loopback đúng cổng đang lắng nghe.
const LOOPBACK_HOSTNAMES = PKGSTEWARD_DEFAULTS.server.loopbackHostnames;
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const isAllowedHost = (
  host: string | undefined,
  port: number | undefined,
): boolean => {
  if (!host || port === undefined) return false;
  const value = host.trim().toLowerCase();
  return LOOPBACK_HOSTNAMES.some((name) => value === `${name}:${port}`);
};

export interface IParsedLoopbackOrigin {
  protocol: 'http:';
  hostname: string;
  port: string;
}

const trimAsciiOws = (value: string): string => {
  let start = 0;
  let end = value.length;
  while (start < end && (value[start] === ' ' || value[start] === '\t')) {
    start += 1;
  }
  while (end > start && (value[end - 1] === ' ' || value[end - 1] === '\t')) {
    end -= 1;
  }
  return value.slice(start, end);
};

// Vòng lặp thay regex /\/+$/: regex đó chạy O(n²) với Origin gồm nhiều '/' rồi ký tự khác.
const trimTrailingSlashes = (value: string): string => {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end -= 1;
  return value.slice(0, end);
};

const hasForbiddenOriginChars = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || code === 0xa0) return true;
  }
  return false;
};

export const parseStrictLoopbackOrigin = (
  raw: string,
): IParsedLoopbackOrigin | null => {
  const trimmed = trimTrailingSlashes(trimAsciiOws(raw));
  if (trimmed === '' || hasForbiddenOriginChars(trimmed)) return null;
  if (trimmed.toLowerCase() === 'null') return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== 'http:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.pathname !== '/' ||
    parsed.port === '' ||
    !LOOPBACK_HOSTNAMES.includes(parsed.hostname)
  ) {
    return null;
  }

  const canonical = `http://${parsed.hostname}:${parsed.port}`;
  if (trimmed.toLowerCase() !== canonical) return null;

  return {
    protocol: 'http:',
    hostname: parsed.hostname,
    port: parsed.port,
  };
};

export const isAllowedOrigin = (
  origin: string,
  allowedOrigins: readonly string[],
): boolean => {
  const candidate = parseStrictLoopbackOrigin(origin);
  if (!candidate) return false;
  return allowedOrigins.some((rawAllowed) => {
    const allowed = parseStrictLoopbackOrigin(rawAllowed);
    return (
      allowed !== null &&
      allowed.protocol === candidate.protocol &&
      allowed.hostname === candidate.hostname &&
      allowed.port === candidate.port
    );
  });
};

export const isWriteMethod = (method: string): boolean =>
  WRITE_METHODS.has(method.toUpperCase());

export const parseAllowedOrigins = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((origin) => parseStrictLoopbackOrigin(origin))
    .filter((parsed): parsed is IParsedLoopbackOrigin => parsed !== null)
    .map((parsed) => `${parsed.protocol}//${parsed.hostname}:${parsed.port}`);

export interface IHostOriginGuardOptions {
  allowedOrigins: readonly string[];
}

// Middleware Express chạy ngoài pipeline Nest → tự trả body lỗi chuẩn (AllExceptionsFilter không bắt).
export const createHostOriginMiddleware = ({
  allowedOrigins,
}: IHostOriginGuardOptions) => {
  const logger = new Logger('HostOriginGuard');
  const reject = (req: Request, res: Response, message: string) => {
    logger.warn(
      `${req.method} ${req.originalUrl} → 403 ${message} (host=${req.headers.host ?? '-'}, origin=${req.headers.origin ?? '-'})`,
    );
    res.status(403).json({
      statusCode: 403,
      message,
      code: 'FORBIDDEN',
      timestamp: new Date().toISOString(),
      path: req.originalUrl,
    });
  };

  return (req: Request, res: Response, next: NextFunction): void => {
    // Cổng thật của socket nhận request: chạy thật = PORT, supertest = cổng ngẫu nhiên.
    if (!isAllowedHost(req.headers.host, req.socket.localPort)) {
      return reject(req, res, 'Host not allowed');
    }
    const origin = req.headers.origin;
    if (
      origin !== undefined &&
      (typeof origin !== 'string' || !isAllowedOrigin(origin, allowedOrigins))
    ) {
      return reject(req, res, 'Origin not allowed');
    }
    next();
  };
};
