import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..', '..');

function readRepoFile(relPath) {
  return readFileSync(join(repoRoot, relPath), 'utf8');
}

test('root READMEs keep end-user npx progressive disclosure without internal monorepo or port details', () => {
  const forbiddenRootPatterns = [
    /--api-port\b/,
    /\b24681\b/,
    /\bAPI_BASE_URL\b/,
    /\bFRONTEND_PORT\b/,
    /\bGLOBAL_PREFIX\b/,
    /\bLIST_ORIGIN_CORS\b/,
    /\bapps\/api\b/,
    /\bapps\/web\b/,
    /scripts\/(?:runtime\/)?run-apps\.mjs/,
    /\bNestJS\b/i,
    /\bNext\.js\b/i,
    /\bTailwind\b/i,
    /shadcn\/ui/i,
    /next-intl/i,
    /App Router/i,
    /\bSwagger\b/i,
  ];

  for (const relPath of ['README.md', 'README.vi.md']) {
    const content = readRepoFile(relPath);
    for (const pattern of forbiddenRootPatterns) {
      assert.doesNotMatch(content, pattern, `${relPath} must not match ${pattern}`);
    }
  }
});

test('public docs and package READMEs stay decoupled from internal endpoints, ports, and plumbing', () => {
  const forbiddenInternalPatterns = [
    /\/api\/v1\//,
    /\b24681\b/,
    /\bAPI_BASE_URL\b/,
    /\bFRONTEND_PORT\b/,
    /\bLIST_ORIGIN_CORS\b/,
    /\bswagger\b/i,
    /\bMutationGate\b/,
  ];

  for (const relPath of [
    'apps/api/README.md',
    'apps/web/README.md',
    'apps/plugins/README.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
  ]) {
    const content = readRepoFile(relPath);
    for (const pattern of forbiddenInternalPatterns) {
      assert.doesNotMatch(content, pattern, `${relPath} must not match ${pattern}`);
    }
  }

  for (const relPath of ['apps/api/README.md', 'apps/web/README.md']) {
    const lineCount = readRepoFile(relPath).split(/\r?\n/).length;
    assert.ok(lineCount <= 80, `${relPath} exceeded 80 lines (${lineCount})`);
  }
});
