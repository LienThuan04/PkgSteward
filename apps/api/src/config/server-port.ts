import {
  FIXED_LOOPBACK_HOST,
  MAX_SERVER_PORT,
  MIN_SERVER_PORT,
} from '@/config/environment/env.validation';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';

export const MAX_PORT_PROBE_ATTEMPTS =
  PKGSTEWARD_DEFAULTS.server.maxPortProbeAttempts;

const VALID_MODES = new Set(['development', 'production']);

export interface IParsedApiCliArgs {
  port?: number;
  mode?: 'development' | 'production';
}

const parsePortArgument = (raw: string, label: string): number => {
  const normalized = raw.trim();
  const parsed = Number(normalized);
  if (
    !/^\d+$/.test(normalized) ||
    !Number.isInteger(parsed) ||
    parsed < MIN_SERVER_PORT ||
    parsed > MAX_SERVER_PORT
  ) {
    throw new Error(
      `${label} must be an integer from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT} (got ${JSON.stringify(raw)})`,
    );
  }
  return parsed;
};

export const parseApiCliArgs = (argv: readonly string[]): IParsedApiCliArgs => {
  let port: number | undefined;
  let mode: 'development' | 'production' | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;

    if (arg === '--port' || arg === '-p') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new Error(
          `${arg} requires an integer from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT}`,
        );
      }
      port = parsePortArgument(next, '--port');
      i += 1;
      continue;
    }

    if (arg.startsWith('--port=') || arg.startsWith('-p=')) {
      port = parsePortArgument(arg.slice(arg.indexOf('=') + 1), '--port');
      continue;
    }

    if (arg === '--mode') {
      const next = argv[i + 1];
      const normalized = next?.trim().toLowerCase();
      if (!normalized || !VALID_MODES.has(normalized)) {
        throw new Error(
          `--mode must be either "development" or "production" (got ${JSON.stringify(next)})`,
        );
      }
      mode = normalized as 'development' | 'production';
      i += 1;
      continue;
    }

    if (arg.startsWith('--mode=')) {
      const rawVal = arg.slice('--mode='.length);
      const normalized = rawVal.trim().toLowerCase();
      if (!VALID_MODES.has(normalized)) {
        throw new Error(
          `--mode must be either "development" or "production" (got ${JSON.stringify(rawVal)})`,
        );
      }
      mode = normalized as 'development' | 'production';
    }
  }

  return { port, mode };
};

export interface IListenWithPortPolicyOptions {
  listen: (port: number, host: string) => Promise<unknown>;
  port: number;
  explicit: boolean;
  host?: string;
  maxAttempts?: number;
  platform?: NodeJS.Platform;
}

export interface IListenWithPortPolicyResult {
  port: number;
  requestedPort: number;
  shifted: boolean;
  attempts: number;
}

const getErrorCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : undefined;

/**
 * Allows sequential default-port retries on EADDRINUSE and non-privileged win32 EACCES ranges.
 */
export const isRetryableDefaultPortError = (
  code: string | undefined,
  candidatePort: number,
  platform: NodeJS.Platform = process.platform,
): boolean => {
  if (code === 'EADDRINUSE') return true;
  return (
    platform === 'win32' &&
    code === 'EACCES' &&
    candidatePort >= MIN_SERVER_PORT
  );
};

export const listenWithPortPolicy = async ({
  listen,
  port,
  explicit,
  host = FIXED_LOOPBACK_HOST,
  maxAttempts = MAX_PORT_PROBE_ATTEMPTS,
  platform = process.platform,
}: IListenWithPortPolicyOptions): Promise<IListenWithPortPolicyResult> => {
  if (explicit) {
    try {
      await listen(port, host);
      return { port, requestedPort: port, shifted: false, attempts: 1 };
    } catch (error) {
      if (getErrorCode(error) === 'EADDRINUSE') {
        throw new Error(
          `Port ${port} is already in use on ${host}. Stop the process using it or choose a different port.`,
          { cause: error },
        );
      }
      throw error;
    }
  }

  let candidate = port;
  let attempts = 0;

  while (attempts < maxAttempts && candidate <= MAX_SERVER_PORT) {
    attempts += 1;
    try {
      await listen(candidate, host);
      return {
        port: candidate,
        requestedPort: port,
        shifted: candidate !== port,
        attempts,
      };
    } catch (error) {
      if (
        !isRetryableDefaultPortError(getErrorCode(error), candidate, platform)
      ) {
        throw error;
      }
      candidate += 1;
    }
  }

  throw new Error(
    `Could not find an available port on ${host} starting from ${port} after ${attempts} attempts.`,
  );
};
