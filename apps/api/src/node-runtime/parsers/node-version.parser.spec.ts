import {
  buildSafeManagerCommands,
  evaluateProjectNodeCompatibility,
  normalizeNodeRequirement,
  parseAsdfListNodejs,
  parseFnmList,
  parseMiseLsNodeJson,
  parseNvmWindowsList,
  parseVoltaListNode,
  resolvePosixNvmAlias,
} from '@/node-runtime/parsers/node-version.parser';
import type { INodeManagerInfo } from '@/node-runtime/interfaces/node-runtime.types';

describe('node-version.parser', () => {
  describe('parseNvmWindowsList', () => {
    it('parses active and installed versions sorted descending', () => {
      const stdout = [
        '',
        '    20.18.1',
        '  * 24.19.0 (Currently using 64-bit executable)',
        '    22.18.0',
        '    22.18.0',
      ].join('\n');

      expect(parseNvmWindowsList(stdout)).toEqual({
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0', '22.18.0', '20.18.1'],
      });
    });

    it('strips UTF-16LE NUL bytes, BOM, and CRLF', () => {
      const raw =
        '\uFEFF' +
        '  * 24.19.0 (Currently)\r\n  22.18.0\r\n'.split('').join('\u0000');

      expect(parseNvmWindowsList(raw)).toEqual({
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0', '22.18.0'],
      });
    });

    it('handles No installations recognized cleanly', () => {
      expect(parseNvmWindowsList('No installations recognized.\r\n')).toEqual({
        activeVersion: null,
        installedVersions: [],
      });
    });
  });

  describe('parseFnmList', () => {
    it('parses versions and strips leading v while ignoring system alias', () => {
      const stdout = [
        '* v20.18.1',
        '* v24.19.0 default',
        '* v22.18.0',
        '* system',
      ].join('\n');

      expect(parseFnmList(stdout)).toEqual({
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0', '22.18.0', '20.18.1'],
      });
    });

    it('detects active version marked with leading asterisk', () => {
      const stdout = ['  v24.19.0 default', '* v22.18.0'].join('\n');

      expect(parseFnmList(stdout)).toEqual({
        activeVersion: '22.18.0',
        installedVersions: ['24.19.0', '22.18.0'],
      });
    });

    it('strips ANSI CSI color sequences before parsing', () => {
      const esc = String.fromCharCode(27);
      const stdout = `${esc}[32m*${esc}[0m ${esc}[1mv24.19.0${esc}[0m default\n  ${esc}[36mv22.18.0${esc}[0m\n`;

      expect(parseFnmList(stdout)).toEqual({
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0', '22.18.0'],
      });
    });
  });

  describe('parseVoltaListNode', () => {
    it('parses installed versions and prefers current over default for activeVersion', () => {
      const stdout = [
        'runtime node@22.18.0 (default)',
        'runtime node@20.19.0 (current @ D:\\Projects\\app\\package.json)',
        'runtime node@24.19.0',
      ].join('\n');

      expect(parseVoltaListNode(stdout)).toEqual({
        activeVersion: '20.19.0',
        installedVersions: ['24.19.0', '22.18.0', '20.19.0'],
      });
    });

    it('falls back to default when no current marker is present', () => {
      const stdout = 'runtime node@22.18.0 (default)\n';

      expect(parseVoltaListNode(stdout)).toEqual({
        activeVersion: '22.18.0',
        installedVersions: ['22.18.0'],
      });
    });
  });

  describe('normalizeNodeRequirement', () => {
    it('normalizes exact, partial, and range expressions and strips comments', () => {
      expect(normalizeNodeRequirement('v20 # pin major\n')).toEqual({
        normalizedRange: '>=20.0.0 <21.0.0-0',
        suggestedVersion: '20.0.0',
        symbolicHint: null,
      });
      expect(normalizeNodeRequirement('20.11')).toEqual({
        normalizedRange: '>=20.11.0 <20.12.0-0',
        suggestedVersion: '20.11.0',
        symbolicHint: null,
      });
      expect(normalizeNodeRequirement('20.11.1')).toEqual({
        normalizedRange: '20.11.1',
        suggestedVersion: '20.11.1',
        symbolicHint: null,
      });
      expect(normalizeNodeRequirement('>=22.18')).toEqual({
        normalizedRange: '>=22.18.0',
        suggestedVersion: '22.18.0',
        symbolicHint: null,
      });
      expect(normalizeNodeRequirement('^20.17.0 || >=22.9.0')).toEqual({
        normalizedRange: '>=20.17.0 <21.0.0-0||>=22.9.0',
        suggestedVersion: '20.17.0',
        symbolicHint: null,
      });
    });

    it('returns null range and captures symbolicHint for symbolic aliases', () => {
      for (const alias of ['lts/*', 'lts/iron', 'lts/jod', 'node', 'latest']) {
        expect(normalizeNodeRequirement(alias)).toEqual({
          normalizedRange: null,
          suggestedVersion: null,
          symbolicHint: alias,
        });
      }
      for (const empty of ['', '   # only comment']) {
        expect(normalizeNodeRequirement(empty)).toEqual({
          normalizedRange: null,
          suggestedVersion: null,
          symbolicHint: null,
        });
      }
    });
  });

  describe('buildSafeManagerCommands', () => {
    const managers: INodeManagerInfo[] = [
      {
        id: 'nvm-windows',
        label: 'nvm-windows',
        detected: true,
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0', '20.18.1'],
      },
      {
        id: 'fnm',
        label: 'fnm',
        detected: true,
        activeVersion: null,
        installedVersions: ['22.18.0'],
      },
      {
        id: 'volta',
        label: 'Volta',
        detected: false,
        activeVersion: null,
        installedVersions: [],
      },
    ];

    it('rejects any shell metacharacter or non-numeric version input', () => {
      for (const unsafe of [
        null,
        '',
        'v20.0.0',
        '20.0.0 && calc.exe',
        '`whoami`',
        '20;del',
        '20.0.0 | dir',
        '20.0.0\nwhoami',
      ]) {
        expect(buildSafeManagerCommands(unsafe, managers)).toEqual([]);
      }
    });

    it('builds safe install and switch commands only for detected managers', () => {
      expect(buildSafeManagerCommands('20.18.1', managers)).toEqual([
        {
          managerId: 'nvm-windows',
          managerLabel: 'nvm-windows',
          targetVersion: '20.18.1',
          alreadyInstalled: true,
          installCommand: null,
          switchCommand: 'nvm use 20.18.1',
        },
        {
          managerId: 'fnm',
          managerLabel: 'fnm',
          targetVersion: '20.18.1',
          alreadyInstalled: false,
          installCommand: 'fnm install 20.18.1',
          switchCommand: 'fnm use 20.18.1',
        },
      ]);
    });

    it('builds volta install and pin commands when volta is detected', () => {
      const voltaOnly: INodeManagerInfo[] = [
        {
          id: 'volta',
          label: 'Volta',
          detected: true,
          activeVersion: '24.19.0',
          installedVersions: ['24.19.0'],
        },
      ];

      expect(buildSafeManagerCommands('22.18.0', voltaOnly)).toEqual([
        {
          managerId: 'volta',
          managerLabel: 'Volta',
          targetVersion: '22.18.0',
          alreadyInstalled: false,
          installCommand: 'volta install node@22.18.0',
          switchCommand: 'volta pin node@22.18.0',
        },
      ]);
    });

    it('builds safe commands for POSIX nvm, mise, and asdf when detected', () => {
      const posixManagers: INodeManagerInfo[] = [
        {
          id: 'nvm',
          label: 'nvm',
          detected: true,
          activeVersion: '24.19.0',
          installedVersions: ['24.19.0', '22.18.0'],
        },
        {
          id: 'mise',
          label: 'mise',
          detected: true,
          activeVersion: null,
          installedVersions: ['24.19.0'],
        },
        {
          id: 'asdf',
          label: 'asdf',
          detected: true,
          activeVersion: null,
          installedVersions: ['20.18.1'],
        },
      ];

      expect(buildSafeManagerCommands('22.18.0', posixManagers)).toEqual([
        {
          managerId: 'nvm',
          managerLabel: 'nvm',
          targetVersion: '22.18.0',
          alreadyInstalled: true,
          installCommand: null,
          switchCommand: 'nvm use 22.18.0',
        },
        {
          managerId: 'mise',
          managerLabel: 'mise',
          targetVersion: '22.18.0',
          alreadyInstalled: false,
          installCommand: 'mise install node@22.18.0',
          switchCommand: 'mise use node@22.18.0',
        },
        {
          managerId: 'asdf',
          managerLabel: 'asdf',
          targetVersion: '22.18.0',
          alreadyInstalled: false,
          installCommand: 'asdf install nodejs 22.18.0',
          switchCommand: 'asdf set nodejs 22.18.0',
        },
      ]);
    });
  });

  describe('POSIX manager parsers (mise, asdf, nvm aliases)', () => {
    it('parses mise ls node --json array and object shapes and ignores uninstalled entries', () => {
      const stdout = JSON.stringify([
        { version: '20.18.1', installed: true, active: false },
        { version: '24.19.0', installed: true, active: true },
        { version: '22.18.0', installed: false, active: false },
      ]);
      expect(parseMiseLsNodeJson(stdout)).toEqual({
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0', '20.18.1'],
      });

      const wrapped = JSON.stringify({
        node: [
          { version: '22.18.0', installed: true, requested_version: '22' },
        ],
      });
      expect(parseMiseLsNodeJson(wrapped)).toEqual({
        activeVersion: '22.18.0',
        installedVersions: ['22.18.0'],
      });

      expect(parseMiseLsNodeJson('{invalid')).toEqual({
        activeVersion: null,
        installedVersions: [],
      });
    });

    it('parses asdf list nodejs output with asterisk active marker', () => {
      const stdout = ['  20.18.1', ' *22.18.0', '  24.19.0', ''].join('\n');
      expect(parseAsdfListNodejs(stdout)).toEqual({
        activeVersion: '22.18.0',
        installedVersions: ['24.19.0', '22.18.0', '20.18.1'],
      });

      expect(parseAsdfListNodejs('No compatible versions installed\n')).toEqual(
        {
          activeVersion: null,
          installedVersions: [],
        },
      );
    });

    it('resolves nvm symbolic alias chains safely and prevents cycles', () => {
      const installed = ['24.19.0', '22.18.0', '22.14.0', '20.18.1'];
      const aliases = new Map<string, string>([
        ['default', 'lts/*'],
        ['lts/*', 'lts/jod'],
        ['lts/jod', 'v22'],
        ['cycle-a', 'cycle-b'],
        ['cycle-b', 'cycle-a'],
      ]);
      expect(resolvePosixNvmAlias('default', installed, aliases)).toBe(
        '22.18.0',
      );
      expect(resolvePosixNvmAlias('node', installed, aliases)).toBe('24.19.0');
      expect(resolvePosixNvmAlias('20.18.1', installed, aliases)).toBe(
        '20.18.1',
      );
      expect(resolvePosixNvmAlias('cycle-a', installed, aliases)).toBeNull();
    });
  });

  describe('evaluateProjectNodeCompatibility', () => {
    const managers: INodeManagerInfo[] = [
      {
        id: 'nvm-windows',
        label: 'nvm-windows',
        detected: true,
        activeVersion: '24.19.0',
        installedVersions: ['24.19.0', '20.18.1'],
      },
    ];

    it('returns undeclared when no requirements exist', () => {
      expect(
        evaluateProjectNodeCompatibility({
          projectPath: 'D:\\Projects\\app',
          projectName: 'app',
          activeVersion: '24.19.0',
          requirements: [],
          installedVersions: ['24.19.0', '20.18.1'],
          managers,
        }),
      ).toEqual({
        path: 'D:\\Projects\\app',
        name: 'app',
        status: 'undeclared',
        manifestState: 'ok',
        activeNodeVersion: '24.19.0',
        effectiveRequirement: null,
        requirements: [],
        matchedInstalledVersion: null,
        suggestedVersion: null,
        commands: [],
      });
    });

    it('preserves explicit manifestState on evaluated compatibility results', () => {
      const missing = evaluateProjectNodeCompatibility({
        projectPath: 'D:\\Projects\\no-pkg',
        projectName: null,
        manifestState: 'missing_manifest',
        activeVersion: '24.19.0',
        requirements: [],
        installedVersions: ['24.19.0'],
        managers,
      });
      expect(missing.status).toBe('undeclared');
      expect(missing.manifestState).toBe('missing_manifest');

      const invalidWithNvmrc = evaluateProjectNodeCompatibility({
        projectPath: 'D:\\Projects\\bad-pkg',
        projectName: 'bad-pkg',
        manifestState: 'invalid_manifest',
        activeVersion: '24.19.0',
        requirements: [
          {
            source: '.nvmrc',
            raw: '20.18.1',
            ...normalizeNodeRequirement('20.18.1'),
          },
        ],
        installedVersions: ['24.19.0', '20.18.1'],
        managers,
      });
      expect(invalidWithNvmrc.status).toBe('mismatch');
      expect(invalidWithNvmrc.manifestState).toBe('invalid_manifest');
    });

    it('applies precedence .nvmrc > .node-version > package.json#engines.node and evaluates mismatch', () => {
      const result = evaluateProjectNodeCompatibility({
        projectPath: 'D:\\Projects\\legacy',
        projectName: 'legacy',
        activeVersion: '24.19.0',
        requirements: [
          {
            source: 'package.json#engines.node',
            raw: '>=22.0.0',
            ...normalizeNodeRequirement('>=22.0.0'),
          },
          {
            source: '.node-version',
            raw: '22.18.0',
            ...normalizeNodeRequirement('22.18.0'),
          },
          {
            source: '.nvmrc',
            raw: 'v20',
            ...normalizeNodeRequirement('v20'),
          },
        ],
        installedVersions: ['24.19.0', '20.18.1'],
        managers,
      });

      expect(result.status).toBe('mismatch');
      expect(result.effectiveRequirement?.source).toBe('.nvmrc');
      expect(result.matchedInstalledVersion).toBe('20.18.1');
      expect(result.suggestedVersion).toBe('20.18.1');
      expect(result.commands).toEqual([
        {
          managerId: 'nvm-windows',
          managerLabel: 'nvm-windows',
          targetVersion: '20.18.1',
          alreadyInstalled: true,
          installCommand: null,
          switchCommand: 'nvm use 20.18.1',
        },
      ]);
    });

    it('returns compatible with empty commands when active Node satisfies effective requirement', () => {
      const result = evaluateProjectNodeCompatibility({
        projectPath: 'D:\\Projects\\modern',
        projectName: 'modern',
        activeVersion: '24.19.0',
        requirements: [
          {
            source: 'package.json#engines.node',
            raw: '>=22.18',
            ...normalizeNodeRequirement('>=22.18'),
          },
        ],
        installedVersions: ['24.19.0'],
        managers,
      });

      expect(result.status).toBe('compatible');
      expect(result.matchedInstalledVersion).toBe('24.19.0');
      expect(result.commands).toEqual([]);
    });

    it('returns unknown when effective requirement is a symbolic alias', () => {
      const result = evaluateProjectNodeCompatibility({
        projectPath: 'D:\\Projects\\lts-app',
        projectName: 'lts-app',
        activeVersion: '24.19.0',
        requirements: [
          {
            source: '.nvmrc',
            raw: 'lts/*',
            ...normalizeNodeRequirement('lts/*'),
          },
        ],
        installedVersions: ['24.19.0'],
        managers,
      });

      expect(result.status).toBe('unknown');
      expect(result.effectiveRequirement?.symbolicHint).toBe('lts/*');
      expect(result.suggestedVersion).toBeNull();
      expect(result.commands).toEqual([]);
    });
  });
});
