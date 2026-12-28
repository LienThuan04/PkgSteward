import { createRunnerProcess } from '@/platform/processes/runner-process.factory';

describe('createRunnerProcess', () => {
  const snapshot = {
    capture: jest.fn(() =>
      Promise.resolve({ status: 'ok' as const, processes: [] }),
    ),
  };

  it.each<NodeJS.Platform>(['win32', 'linux', 'darwin'])(
    'creates a runner process adapter on %s without eagerly running commands',
    (platform) => {
      const adapter = createRunnerProcess(platform, snapshot);
      expect(adapter).not.toBeNull();
      expect(typeof adapter?.capture).toBe('function');
      expect(typeof adapter?.descendants).toBe('function');
      expect(typeof adapter?.stopTree).toBe('function');
      expect(typeof adapter?.verifyGone).toBe('function');
      expect(snapshot.capture).not.toHaveBeenCalled();
    },
  );

  it('returns null on unsupported platforms', () => {
    expect(createRunnerProcess('freebsd', snapshot)).toBeNull();
  });
});
