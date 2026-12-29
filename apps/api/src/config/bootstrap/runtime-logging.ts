import type { LogLevel } from '@nestjs/common';

const VERBOSE_LOG_LEVELS: readonly LogLevel[] = [
  'log',
  'fatal',
  'error',
  'warn',
  'debug',
  'verbose',
];

const QUIET_LOG_LEVELS: readonly LogLevel[] = ['fatal', 'error'];

/**
 * Returns true when verbose startup/request logging should be emitted
 * (explicit `PKGSTEWARD_VERBOSE=1`, `MODE=development`, or non-production fallback).
 */
export function isVerboseRuntimeLoggingEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.PKGSTEWARD_VERBOSE === '1') return true;
  const rawMode = env.MODE?.trim().toLowerCase();
  if (rawMode === 'development') return true;
  if (rawMode === 'production') return false;
  const rawNodeEnv = env.NODE_ENV?.trim().toLowerCase();
  return rawNodeEnv !== 'production';
}

/**
 * Selects NestJS logger severity levels for the current execution mode.
 */
export function resolveNestLoggerLevels(
  env: NodeJS.ProcessEnv = process.env,
): LogLevel[] {
  return isVerboseRuntimeLoggingEnabled(env)
    ? [...VERBOSE_LOG_LEVELS]
    : [...QUIET_LOG_LEVELS];
}
