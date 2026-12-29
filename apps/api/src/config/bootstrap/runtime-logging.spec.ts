import {
  isVerboseRuntimeLoggingEnabled,
  resolveNestLoggerLevels,
} from '@/config/bootstrap/runtime-logging';

describe('runtime-logging', () => {
  it('suppresses verbose logging in MODE=production and NODE_ENV=production', () => {
    expect(isVerboseRuntimeLoggingEnabled({ MODE: 'production' })).toBe(false);
    expect(isVerboseRuntimeLoggingEnabled({ MODE: '  PRODUCTION  ' })).toBe(
      false,
    );
    expect(isVerboseRuntimeLoggingEnabled({ NODE_ENV: 'production' })).toBe(
      false,
    );
    expect(
      isVerboseRuntimeLoggingEnabled({ MODE: '', NODE_ENV: 'production' }),
    ).toBe(false);

    expect(resolveNestLoggerLevels({ MODE: 'production' })).toEqual([
      'fatal',
      'error',
    ]);
    expect(resolveNestLoggerLevels({ NODE_ENV: 'production' })).toEqual([
      'fatal',
      'error',
    ]);
  });

  it('enables full logging in development mode even if NODE_ENV=production', () => {
    expect(
      isVerboseRuntimeLoggingEnabled({
        MODE: 'development',
        NODE_ENV: 'production',
      }),
    ).toBe(true);
    expect(isVerboseRuntimeLoggingEnabled({ MODE: 'development' })).toBe(true);
    expect(isVerboseRuntimeLoggingEnabled({})).toBe(true);
    expect(isVerboseRuntimeLoggingEnabled({ NODE_ENV: 'test' })).toBe(true);

    expect(
      resolveNestLoggerLevels({ MODE: 'development', NODE_ENV: 'production' }),
    ).toEqual(['log', 'fatal', 'error', 'warn', 'debug', 'verbose']);
  });

  it('honors PKGSTEWARD_VERBOSE=1 override in production mode', () => {
    expect(
      isVerboseRuntimeLoggingEnabled({
        MODE: 'production',
        NODE_ENV: 'production',
        PKGSTEWARD_VERBOSE: '1',
      }),
    ).toBe(true);
    expect(
      resolveNestLoggerLevels({
        MODE: 'production',
        NODE_ENV: 'production',
        PKGSTEWARD_VERBOSE: '1',
      }),
    ).toEqual(['log', 'fatal', 'error', 'warn', 'debug', 'verbose']);
  });
});
