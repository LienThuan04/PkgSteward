import { createRequire } from 'node:module';
import type * as NestSwagger from '@nestjs/swagger';

type SwaggerNamespace = typeof NestSwagger;

const MODULE_NOT_FOUND_CODES = new Set([
  'MODULE_NOT_FOUND',
  'ERR_MODULE_NOT_FOUND',
]);

const noopMethodDecorator: MethodDecorator = () => undefined;
const noopPropertyDecorator: PropertyDecorator = () => undefined;
const noopDualDecorator: MethodDecorator & ClassDecorator = () => undefined;

let cachedSwagger: SwaggerNamespace | null | undefined;

const isModuleNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  typeof (error as { code?: unknown }).code === 'string' &&
  MODULE_NOT_FOUND_CODES.has((error as { code: string }).code);

/**
 * Loads `@nestjs/swagger` lazily when installed (development/tests) without
 * requiring it or its transitive telemetry dependencies in production installs.
 */
export function loadOptionalSwagger(
  loader: NodeRequire = createRequire(__filename),
): SwaggerNamespace | null {
  try {
    return loader('@nestjs/swagger') as SwaggerNamespace;
  } catch (error) {
    if (isModuleNotFoundError(error)) return null;
    throw error;
  }
}

function getSwagger(): SwaggerNamespace | null {
  if (cachedSwagger === undefined) {
    cachedSwagger = loadOptionalSwagger();
  }
  return cachedSwagger;
}

function wrapDualDecorator<TArgs extends unknown[]>(
  pick: (
    mod: SwaggerNamespace,
  ) => (...args: TArgs) => MethodDecorator & ClassDecorator,
): (...args: TArgs) => MethodDecorator & ClassDecorator {
  return (...args) => {
    const mod = getSwagger();
    return mod ? pick(mod)(...args) : noopDualDecorator;
  };
}

export const ApiAcceptedResponse: SwaggerNamespace['ApiAcceptedResponse'] =
  wrapDualDecorator((mod) => mod.ApiAcceptedResponse);

export const ApiBadRequestResponse: SwaggerNamespace['ApiBadRequestResponse'] =
  wrapDualDecorator((mod) => mod.ApiBadRequestResponse);

export const ApiConflictResponse: SwaggerNamespace['ApiConflictResponse'] =
  wrapDualDecorator((mod) => mod.ApiConflictResponse);

export const ApiForbiddenResponse: SwaggerNamespace['ApiForbiddenResponse'] =
  wrapDualDecorator((mod) => mod.ApiForbiddenResponse);

export const ApiInternalServerErrorResponse: SwaggerNamespace['ApiInternalServerErrorResponse'] =
  wrapDualDecorator((mod) => mod.ApiInternalServerErrorResponse);

export const ApiNotFoundResponse: SwaggerNamespace['ApiNotFoundResponse'] =
  wrapDualDecorator((mod) => mod.ApiNotFoundResponse);

export const ApiOkResponse: SwaggerNamespace['ApiOkResponse'] =
  wrapDualDecorator((mod) => mod.ApiOkResponse);

export const ApiServiceUnavailableResponse: SwaggerNamespace['ApiServiceUnavailableResponse'] =
  wrapDualDecorator((mod) => mod.ApiServiceUnavailableResponse);

export const ApiTags: SwaggerNamespace['ApiTags'] = wrapDualDecorator(
  (mod) => mod.ApiTags,
);

export const ApiTooManyRequestsResponse: SwaggerNamespace['ApiTooManyRequestsResponse'] =
  wrapDualDecorator((mod) => mod.ApiTooManyRequestsResponse);

export const ApiExtraModels: SwaggerNamespace['ApiExtraModels'] = (
  ...models
) => {
  const mod = getSwagger();
  return mod ? mod.ApiExtraModels(...models) : noopDualDecorator;
};

export const ApiOperation: SwaggerNamespace['ApiOperation'] = (
  options,
  extra,
) => {
  const mod = getSwagger();
  return mod ? mod.ApiOperation(options, extra) : noopMethodDecorator;
};

export const ApiProperty: SwaggerNamespace['ApiProperty'] = (options) => {
  const mod = getSwagger();
  return mod ? mod.ApiProperty(options) : noopPropertyDecorator;
};

export const ApiPropertyOptional: SwaggerNamespace['ApiPropertyOptional'] = (
  options,
) => {
  const mod = getSwagger();
  return mod ? mod.ApiPropertyOptional(options) : noopPropertyDecorator;
};

export const getSchemaPath: SwaggerNamespace['getSchemaPath'] = (model) => {
  const mod = getSwagger();
  return mod ? mod.getSchemaPath(model) : '';
};
