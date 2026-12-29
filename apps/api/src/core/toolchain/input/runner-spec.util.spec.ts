import {
  isRunnerPath,
  parseRunnerPackageSpec,
} from '@/core/toolchain/input/runner-spec.util';

describe('runner-spec.util cross-OS path and package specs', () => {
  it('validates win32 and posix paths explicitly and rejects traversal or control chars', () => {
    expect(isRunnerPath('D:\\TEST\\app', 'win32')).toBe(true);
    expect(isRunnerPath('/workspace/app', 'win32')).toBe(false);
    expect(isRunnerPath('/workspace/app', 'posix')).toBe(true);
    expect(isRunnerPath('D:\\TEST\\app', 'posix')).toBe(false);

    for (const bad of [
      '',
      'relative/path',
      '/workspace/../escape',
      '/workspace/bad\0char',
      '/workspace/bad\nline',
    ]) {
      expect(isRunnerPath(bad, 'posix')).toBe(false);
    }

    // class-validator may pass ValidationArguments as a 2nd argument at runtime.
    const validatorRef = isRunnerPath as unknown as (
      v: unknown,
      extra?: unknown,
    ) => boolean;
    expect(
      validatorRef(
        process.platform === 'win32' ? 'D:\\TEST\\app' : '/workspace/app',
        { property: 'path' },
      ),
    ).toBe(true);
  });

  it('parses valid npm package specs and rejects shell metacharacters', () => {
    expect(parseRunnerPackageSpec('@scope/pkg@1.2.3', true)).toEqual({
      name: '@scope/pkg',
      version: '1.2.3',
      spec: '@scope/pkg@1.2.3',
    });
    expect(() => parseRunnerPackageSpec('bad;rm -rf /', true)).toThrow();
  });
});
