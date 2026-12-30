import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
  getSchemaPath,
  loadOptionalSwagger,
} from '@/common/swagger';

describe('swagger optional wrapper', () => {
  it('loads the real @nestjs/swagger module when installed in dev/test', () => {
    const mod = loadOptionalSwagger();
    expect(mod).not.toBeNull();
    expect(typeof mod?.DocumentBuilder).toBe('function');
    expect(typeof mod?.SwaggerModule?.setup).toBe('function');

    class SampleDto {
      id!: string;
    }
    expect(getSchemaPath(SampleDto)).toBe('#/components/schemas/SampleDto');
  });

  it('returns null on MODULE_NOT_FOUND and rethrows unexpected loader errors', () => {
    const missingRequire = Object.assign(
      () => {
        const err = new Error('Cannot find module') as Error & { code: string };
        err.code = 'MODULE_NOT_FOUND';
        throw err;
      },
      {
        resolve: require.resolve,
        cache: {},
        extensions: require.extensions,
        main: undefined,
      },
    ) as unknown as NodeRequire;

    expect(loadOptionalSwagger(missingRequire)).toBeNull();

    const unexpectedRequire = Object.assign(
      () => {
        throw new SyntaxError('corrupt module');
      },
      {
        resolve: require.resolve,
        cache: {},
        extensions: require.extensions,
        main: undefined,
      },
    ) as unknown as NodeRequire;

    expect(() => loadOptionalSwagger(unexpectedRequire)).toThrow(SyntaxError);
  });

  it('exposes valid NestJS-compatible decorators', () => {
    @ApiTags('sample')
    class DemoController {
      @ApiOperation({ summary: 'demo' })
      @ApiOkResponse({ description: 'ok' })
      handle(): string {
        return 'ok';
      }
    }
    class DemoDto {
      @ApiProperty({ example: 'v' })
      value!: string;
    }
    expect(new DemoController().handle()).toBe('ok');
    expect(new DemoDto()).toBeInstanceOf(DemoDto);
  });
});
