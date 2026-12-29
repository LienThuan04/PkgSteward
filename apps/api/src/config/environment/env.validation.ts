import 'reflect-metadata';
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  validateSync,
} from 'class-validator';
import { isFullyQualifiedPath, toPathPlatform } from '@/common/utils/path.util';
import type { PathPlatform } from '@/common/utils/path.util';
import {
  EXTERNAL_ENDPOINTS_ENV_KEYS,
  resolveExternalEndpoints,
} from '@/config/settings/external-endpoints';
import { PKGSTEWARD_DEFAULTS } from '@/config/pkgsteward-defaults';
import { RECOVERY_CONFIG_ENV_KEYS } from '@/config/settings/recovery-config';
import {
  parseScanRootPaths,
  SCAN_ALL_FIXED_DRIVES,
} from '@/config/environment/scan-roots';

// D6: API has no auth → always bind to IPv4 loopback (127.0.0.1).
export const FIXED_LOOPBACK_HOST = PKGSTEWARD_DEFAULTS.server
  .loopbackHost as '127.0.0.1';

// Legacy server env keys removed from settings.json (ignored silently if present in old files).
export const IGNORED_LEGACY_SERVER_ENV_KEYS: ReadonlySet<string> = new Set(
  PKGSTEWARD_DEFAULTS.legacySettings.ignoredServerEnvKeys,
);

// D4: allowed keys in settings.json = env var names except PKGSTEWARD_DATA_DIR and internal server keys.
export const SETTINGS_FILE_KEYS: readonly string[] = [
  'SCAN_ROOT_PATHS',
  'MAX_SCAN_DEPTH',
  'SCAN_TIMEOUT_MS',
  'NPM_COMMAND_TIMEOUT_MS',
  EXTERNAL_ENDPOINTS_ENV_KEYS.npmRegistryOrigin,
  EXTERNAL_ENDPOINTS_ENV_KEYS.yarnRegistryOrigin,
  EXTERNAL_ENDPOINTS_ENV_KEYS.npmWebHosts,
  EXTERNAL_ENDPOINTS_ENV_KEYS.githubOrigin,
  EXTERNAL_ENDPOINTS_ENV_KEYS.githubCodeloadOrigin,
  EXTERNAL_ENDPOINTS_ENV_KEYS.advisoryAllowedHosts,
  ...Object.values(RECOVERY_CONFIG_ENV_KEYS),
];

export const MIN_SERVER_PORT = PKGSTEWARD_DEFAULTS.server.minPort;
export const MAX_SERVER_PORT = PKGSTEWARD_DEFAULTS.server.maxPort;
export const DEFAULT_FRONTEND_PORT = PKGSTEWARD_DEFAULTS.server.webPort;
export const DEFAULT_API_PORT = PKGSTEWARD_DEFAULTS.server.apiPort;

export const buildLoopbackOrigins = (port: number): string =>
  PKGSTEWARD_DEFAULTS.server.loopbackHostnames
    .map((host) => `http://${host}:${port}`)
    .join(',');

const parseStrictPort = (
  raw: unknown,
  field: string,
  fallback: number,
): { ok: true; value: number } | { ok: false; message: string } => {
  if (raw === undefined || raw === null) return { ok: true, value: fallback };
  const normalized =
    typeof raw === 'number'
      ? String(raw)
      : typeof raw === 'string'
        ? raw.trim()
        : '';
  if (normalized === '' && typeof raw === 'string') {
    return { ok: true, value: fallback };
  }
  const parsed = Number(normalized);
  if (
    !/^\d+$/.test(normalized) ||
    !Number.isInteger(parsed) ||
    parsed < MIN_SERVER_PORT ||
    parsed > MAX_SERVER_PORT
  ) {
    return {
      ok: false,
      message: `${field} must be an integer from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT} (got ${JSON.stringify(raw)})`,
    };
  }
  return { ok: true, value: parsed };
};

const blankToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

// Kiểm giá trị gốc: chuyển kiểu số biến chuỗi trống thành 0 trước @Transform.
const toOptionalTimeout = ({
  obj,
  key,
  value,
}: {
  obj: Record<string, unknown>;
  key: string;
  value: unknown;
}) => (blankToUndefined({ value: obj[key] }) === undefined ? undefined : value);

// Đọc giá trị gốc: implicit conversion biến "false" thành true trước khi @Transform chạy.
const toBooleanFlag = ({
  obj,
  key,
}: {
  obj: Record<string, unknown>;
  key: string;
}) => {
  const raw = obj[key];
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const value = raw.trim().toLowerCase();
    if (value === 'true') return true;
    if (value === 'false') return false;
  }
  return raw; // để @IsBoolean báo lỗi
};

export enum AppMode {
  Development = 'development',
  Production = 'production',
}

export class EnvironmentVariables {
  @Transform(
    ({ obj, value }: { obj: Record<string, unknown>; value: unknown }) => {
      if (typeof value === 'string' && value.trim() !== '') {
        return value.trim().toLowerCase();
      }
      if (value !== undefined && value !== null && value !== '') {
        return value;
      }
      const nodeEnv =
        typeof obj.NODE_ENV === 'string'
          ? obj.NODE_ENV.trim().toLowerCase()
          : '';
      return nodeEnv === 'production'
        ? AppMode.Production
        : AppMode.Development;
    },
  )
  @IsEnum(AppMode, {
    message: 'MODE must be either "development" or "production"',
  })
  @IsOptional()
  MODE?: AppMode = AppMode.Development;

  // Hardcoded loopback bind host; ignores any external HOST value.
  @Transform(() => FIXED_LOOPBACK_HOST)
  @IsOptional()
  HOST?: string = FIXED_LOOPBACK_HOST;

  @Type(() => Number)
  @IsInt({
    message: `PORT must be an integer from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT}`,
  })
  @Min(MIN_SERVER_PORT, {
    message: `PORT must be an integer from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT}`,
  })
  @Max(MAX_SERVER_PORT, {
    message: `PORT must be an integer from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT}`,
  })
  @IsOptional()
  PORT?: number = DEFAULT_API_PORT;

  @Type(() => Number)
  @IsInt({
    message: `FRONTEND_PORT must be an integer from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT}`,
  })
  @Min(MIN_SERVER_PORT, {
    message: `FRONTEND_PORT must be an integer from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT}`,
  })
  @Max(MAX_SERVER_PORT, {
    message: `FRONTEND_PORT must be an integer from ${MIN_SERVER_PORT} to ${MAX_SERVER_PORT}`,
  })
  @IsOptional()
  FRONTEND_PORT?: number = DEFAULT_FRONTEND_PORT;

  @IsString()
  @IsOptional()
  GLOBAL_PREFIX?: string = PKGSTEWARD_DEFAULTS.server.apiPrefix;

  @IsString()
  @IsOptional()
  VERSION?: string = PKGSTEWARD_DEFAULTS.server.apiVersion;

  // Always auto-derived from the resolved FRONTEND_PORT; external overrides are ignored.
  @Transform(({ obj }: { obj: Record<string, unknown> }) => {
    const parsed = parseStrictPort(
      obj.FRONTEND_PORT,
      'FRONTEND_PORT',
      DEFAULT_FRONTEND_PORT,
    );
    return buildLoopbackOrigins(
      parsed.ok ? parsed.value : DEFAULT_FRONTEND_PORT,
    );
  })
  @IsString()
  @IsOptional()
  LIST_ORIGIN_CORS?: string = buildLoopbackOrigins(DEFAULT_FRONTEND_PORT);

  @Transform(toBooleanFlag)
  @IsBoolean({ message: 'EXPORT_SWAGGER_API_JSON must be true or false' })
  @IsOptional()
  EXPORT_SWAGGER_API_JSON?: boolean = true;

  // D5: trống hoặc không đặt = "*" (mọi ổ cố định); "*" đứng một mình và path tuyệt đối kiểm ở validatePathSettings.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === ''
      ? SCAN_ALL_FIXED_DRIVES
      : value,
  )
  @IsString()
  @IsOptional()
  SCAN_ROOT_PATHS?: string = SCAN_ALL_FIXED_DRIVES;

  @Transform(toOptionalTimeout)
  @Type(() => Number)
  @IsInt({ message: 'SCAN_TIMEOUT_MS must be an integer' })
  @Min(1000, {
    message:
      'SCAN_TIMEOUT_MS must be at least 1000 (1 second); leave it empty for no time limit',
  })
  @IsOptional()
  SCAN_TIMEOUT_MS?: number;

  // D3: 3-tier resolution — explicit override, else PkgStewardLog in a source
  // checkout or portable mode, else OS user data dir (%LOCALAPPDATA%\PkgSteward).
  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_DATA_DIR?: string;

  // 0 = no depth limit
  @Type(() => Number)
  @IsInt({ message: 'MAX_SCAN_DEPTH must be an integer' })
  @Min(0, {
    message: 'MAX_SCAN_DEPTH must be 0 (no limit) or a positive integer',
  })
  @IsOptional()
  MAX_SCAN_DEPTH?: number = 0;

  @Transform(toOptionalTimeout)
  @Type(() => Number)
  @IsInt({ message: 'NPM_COMMAND_TIMEOUT_MS must be an integer' })
  @Min(1000, {
    message:
      'NPM_COMMAND_TIMEOUT_MS must be at least 1000 (1 second); leave it empty for no time limit',
  })
  @IsOptional()
  NPM_COMMAND_TIMEOUT_MS?: number;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_PLUGINS_HARNESS_DIR?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  NPM_REGISTRY_URL?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  YARN_REGISTRY_URL?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  NPM_WEB_HOSTS?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  GITHUB_WEB_URL?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  GITHUB_CODELOAD_URL?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  ADVISORY_ALLOWED_HOSTS?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_SETTINGS_HISTORY_MAX?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_PLUGIN_TRASH_MAX_ENTRIES?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_PLUGIN_TRASH_MAX_BYTES?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_PM_ROLLBACK_MAX_ENTRIES?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_PM_ROLLBACK_MAX_BYTES?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_AUDIT_LOG_DEFAULT_LIMIT?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_AUDIT_LOG_MAX_LIMIT?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_AUDIT_LOG_TAIL_BYTES?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_EXPLORER_TIMEOUT_MS?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_NO_UPDATE_CHECK?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_UPDATE_CHECK_GITHUB_API_URL?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_UPDATE_CHECK_NPM_REGISTRY_URL?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_UPDATE_CHECK_ALLOWED_HOSTS?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_UPDATE_CHECK_GITHUB_REPO?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_UPDATE_CHECK_PACKAGE_NAME?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_UPDATE_CHECK_CACHE_TTL_MS?: string;

  @Transform(blankToUndefined)
  @IsString()
  @IsOptional()
  PKGSTEWARD_UPDATE_CHECK_TIMEOUT_MS?: string;
}

type FieldErrors = { field: string; messages: string[] }[];

// Kiểm path phụ thuộc nền tảng (Windows cần "X:\"), nên không viết bằng decorator.
const validatePathSettings = (
  config: EnvironmentVariables,
  platform: PathPlatform,
): FieldErrors => {
  const errors: FieldErrors = [];
  if (typeof config.SCAN_ROOT_PATHS === 'string') {
    try {
      parseScanRootPaths(config.SCAN_ROOT_PATHS, platform);
    } catch (error) {
      errors.push({
        field: 'SCAN_ROOT_PATHS',
        messages: [(error as Error).message],
      });
    }
  }
  if (
    typeof config.PKGSTEWARD_DATA_DIR === 'string' &&
    !isFullyQualifiedPath(config.PKGSTEWARD_DATA_DIR, platform)
  ) {
    errors.push({
      field: 'PKGSTEWARD_DATA_DIR',
      messages: ['PKGSTEWARD_DATA_DIR must be an absolute path'],
    });
  }
  if (typeof config.PKGSTEWARD_PLUGINS_HARNESS_DIR === 'string') {
    const rawHarness = config.PKGSTEWARD_PLUGINS_HARNESS_DIR;
    if (
      rawHarness.includes('\0') ||
      rawHarness.split(/[\\/]+/).includes('..') ||
      !isFullyQualifiedPath(rawHarness, platform)
    ) {
      errors.push({
        field: 'PKGSTEWARD_PLUGINS_HARNESS_DIR',
        messages: [
          'PKGSTEWARD_PLUGINS_HARNESS_DIR must be a clean absolute path without ".." segments',
        ],
      });
    }
  }
  try {
    resolveExternalEndpoints({
      [EXTERNAL_ENDPOINTS_ENV_KEYS.npmRegistryOrigin]: config.NPM_REGISTRY_URL,
      [EXTERNAL_ENDPOINTS_ENV_KEYS.yarnRegistryOrigin]:
        config.YARN_REGISTRY_URL,
      [EXTERNAL_ENDPOINTS_ENV_KEYS.npmWebHosts]: config.NPM_WEB_HOSTS,
      [EXTERNAL_ENDPOINTS_ENV_KEYS.githubOrigin]: config.GITHUB_WEB_URL,
      [EXTERNAL_ENDPOINTS_ENV_KEYS.githubCodeloadOrigin]:
        config.GITHUB_CODELOAD_URL,
      [EXTERNAL_ENDPOINTS_ENV_KEYS.advisoryAllowedHosts]:
        config.ADVISORY_ALLOWED_HOSTS,
    });
  } catch (error) {
    errors.push({
      field: 'EXTERNAL_ENDPOINTS',
      messages: [(error as Error).message],
    });
  }
  return errors;
};

export const validateEnv = (
  config: Record<string, unknown>,
  platform: PathPlatform = toPathPlatform(),
) => {
  const normalizedConfig: Record<string, unknown> = { ...config };
  // class-transformer applies class defaults before @Transform when keys are absent.
  if (
    normalizedConfig.MODE === undefined ||
    normalizedConfig.MODE === null ||
    (typeof normalizedConfig.MODE === 'string' &&
      normalizedConfig.MODE.trim() === '')
  ) {
    const nodeEnv =
      typeof normalizedConfig.NODE_ENV === 'string'
        ? normalizedConfig.NODE_ENV.trim().toLowerCase()
        : '';
    normalizedConfig.MODE =
      nodeEnv === 'production' ? AppMode.Production : AppMode.Development;
  }
  const portErrors: FieldErrors = [];
  const parsedPort = parseStrictPort(
    normalizedConfig.PORT,
    'PORT',
    DEFAULT_API_PORT,
  );
  if (!parsedPort.ok) {
    portErrors.push({ field: 'PORT', messages: [parsedPort.message] });
  } else {
    normalizedConfig.PORT = parsedPort.value;
  }

  const parsedFrontendPort = parseStrictPort(
    normalizedConfig.FRONTEND_PORT,
    'FRONTEND_PORT',
    DEFAULT_FRONTEND_PORT,
  );
  if (!parsedFrontendPort.ok) {
    portErrors.push({
      field: 'FRONTEND_PORT',
      messages: [parsedFrontendPort.message],
    });
  } else {
    normalizedConfig.FRONTEND_PORT = parsedFrontendPort.value;
    // LIST_ORIGIN_CORS is strictly auto-derived from FRONTEND_PORT and not configurable.
    normalizedConfig.LIST_ORIGIN_CORS = buildLoopbackOrigins(
      parsedFrontendPort.value,
    );
  }

  if (portErrors.length > 0) {
    throw new Error(
      `Environment validation failed: ${JSON.stringify(portErrors)}`,
    );
  }
  const validatedConfig = plainToInstance(
    EnvironmentVariables,
    normalizedConfig,
    {
      enableImplicitConversion: true,
    },
  );

  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  const errorMessages: FieldErrors = errors.map((error) => ({
    field: error.property,
    messages: Object.values(error.constraints || {}),
  }));
  errorMessages.push(...validatePathSettings(validatedConfig, platform));

  if (errorMessages.length > 0) {
    throw new Error(
      `Environment validation failed: ${JSON.stringify(errorMessages)}`,
    );
  }

  return validatedConfig;
};
