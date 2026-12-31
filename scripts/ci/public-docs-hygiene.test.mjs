import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PKGSTEWARD_DEFAULTS } from '../runtime/defaults-loader.mjs';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptsDir, '..', '..');

function readRepoFile(relPath) {
  return readFileSync(join(repoRoot, relPath), 'utf8');
}

function stripFencedAndInlineCode(markdown) {
  const lines = [];
  let inFence = false;
  for (const line of String(markdown).split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) {
      lines.push(line.replace(/`[^`]*`/g, ' '));
    }
  }
  return lines.join('\n');
}

function stripInlineHtmlTags(input) {
  const text = String(input);
  const lastGt = text.lastIndexOf('>');
  if (lastGt === -1) return text;
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '<' && i < lastGt) {
      const next = text[i + 1];
      if (
        next === '/' ||
        next === '!' ||
        (next >= 'A' && next <= 'Z') ||
        (next >= 'a' && next <= 'z')
      ) {
        const close = text.indexOf('>', i + 2);
        if (close !== -1) {
          i = close + 1;
          continue;
        }
      }
    }
    out += text[i];
    i += 1;
  }
  return out;
}

function githubHeadingSlug(rawHeading) {
  const withoutLinks = rawHeading
    .replace(/\s+#+\s*$/, '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  const cleaned = stripInlineHtmlTags(withoutLinks)
    .replace(/[`*~]/g, '')
    .replace(/(^|\s)_+/g, '$1')
    .replace(/_+(?=\s|$)/g, '')
    .trim()
    .toLowerCase();
  return cleaned.replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/ /g, '-');
}

function extractRelativeMarkdownTargets(markdown) {
  const scanned = stripFencedAndInlineCode(markdown);
  const scannedLinksOnly = scanned.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1');
  const rawTargets = [
    ...Array.from(scanned.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g), (m) => m[1]),
    ...Array.from(scannedLinksOnly.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g), (m) => m[1]),
    ...Array.from(scanned.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi), (m) => m[1]),
  ];
  return rawTargets
    .map((target) => target.trim())
    .filter((target) => target && !/^(?:https?:|mailto:|data:)/i.test(target));
}

function extractHeadingSlugs(markdown) {
  const slugs = new Set();
  const counts = new Map();
  let inFence = false;
  for (const line of String(markdown).split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^\s{0,3}#{1,6}\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const base = githubHeadingSlug(match[1]);
    if (!base) continue;
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    slugs.add(seen === 0 ? base : `${base}-${seen}`);
  }
  return slugs;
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

test('all workspace manifests declare canonical homepageUrl from pkgsteward.defaults.json', () => {
  const expectedHomepage = PKGSTEWARD_DEFAULTS.endpoints.homepageUrl;
  assert.doesNotMatch(expectedHomepage, /pkgsteward\.vercel\.app/i);
  for (const manifestRel of [
    'package.json',
    'apps/api/package.json',
    'apps/web/package.json',
    'apps/plugins/package.json',
  ]) {
    const manifest = JSON.parse(readRepoFile(manifestRel));
    assert.equal(
      manifest.homepage,
      expectedHomepage,
      `${manifestRel} homepage must match PKGSTEWARD_DEFAULTS.endpoints.homepageUrl`,
    );
  }
});

test('public documentation and issue config advertise the canonical landing-page URL', () => {
  const expectedHomepage = PKGSTEWARD_DEFAULTS.endpoints.homepageUrl;
  for (const docRel of [
    'README.md',
    'README.vi.md',
    'CONTRIBUTING.md',
    'apps/api/README.md',
    'apps/web/README.md',
    'apps/plugins/README.md',
    '.github/ISSUE_TEMPLATE/config.yml',
  ]) {
    const content = readRepoFile(docRel);
    assert.ok(
      content.includes(expectedHomepage),
      `${docRel} must reference canonical homepage ${expectedHomepage}`,
    );
    assert.doesNotMatch(
      content,
      /pkgsteward\.vercel\.app/i,
      `${docRel} must not reference retired landing-page host`,
    );
  }
});

test('relative markdown links and same-repo heading anchors in public docs resolve to real targets', () => {
  const checkedDocs = [
    'README.md',
    'README.vi.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'apps/api/README.md',
    'apps/web/README.md',
    'apps/plugins/README.md',
    'apps/plugins/packages/nordic-frost-theme/README.md',
    'apps/plugins/packages/wallpaper-engine/README.md',
  ];

  for (const docRel of checkedDocs) {
    const sourceAbs = join(repoRoot, docRel);
    const sourceDir = dirname(sourceAbs);

    for (const rawTarget of extractRelativeMarkdownTargets(readRepoFile(docRel))) {
      const hashIndex = rawTarget.indexOf('#');
      const rawPath = hashIndex === -1 ? rawTarget : rawTarget.slice(0, hashIndex);
      const rawAnchor = hashIndex === -1 ? '' : decodeURIComponent(rawTarget.slice(hashIndex + 1));

      const targetAbs = rawPath ? resolve(sourceDir, rawPath) : sourceAbs;
      const relFromRoot = relative(repoRoot, targetAbs);
      assert.ok(
        relFromRoot && !relFromRoot.startsWith('..') && !isAbsolute(relFromRoot),
        `${docRel}: relative link "${rawTarget}" escapes repository root`,
      );
      assert.equal(
        existsSync(targetAbs),
        true,
        `${docRel}: broken relative link target "${rawTarget}" (resolved ${targetAbs})`,
      );

      if (rawAnchor && targetAbs.toLowerCase().endsWith('.md')) {
        const targetSlugs = extractHeadingSlugs(readFileSync(targetAbs, 'utf8'));
        assert.ok(
          targetSlugs.has(rawAnchor.toLowerCase()),
          `${docRel}: broken heading anchor "#${rawAnchor}" in target "${rawTarget}"`,
        );
      }
    }
  }
});

test('markdown link & slug helpers catch backtick-wrapped links, empty-alt badges, and underscore headings', () => {
  const sampleMd = [
    '- [`SECURITY.md`](SECURITY.md)',
    '- [`apps/web/README.md`](apps/web/README.md#ui--safety-rules)',
    '- [![](.github/assets/logo.svg)](LICENSE)',
    '- Inline code example `[ignored](does-not-exist.md)`',
  ].join('\n');

  assert.deepEqual(extractRelativeMarkdownTargets(sampleMd), [
    '.github/assets/logo.svg',
    'SECURITY.md',
    'apps/web/README.md#ui--safety-rules',
    'LICENSE',
  ]);

  const slugs = extractHeadingSlugs(
    '## <span>UI</span> & Safety Rules\n### Clean `node_modules` _Safely_\n## Node < 22 & > 18\n',
  );
  assert.equal(slugs.has('ui--safety-rules'), true);
  assert.equal(slugs.has('clean-node_modules-safely'), true);
  assert.equal(slugs.has('node--22---18'), true);
});

test('public docs advertise canonical Node floor from pkgsteward.defaults.json without stale 22.18', () => {
  const expectedNodeRange = PKGSTEWARD_DEFAULTS.runtime.supportedNodeRange;
  assert.equal(expectedNodeRange, '>=22.12');

  for (const docRel of [
    'README.md',
    'README.vi.md',
    'CONTRIBUTING.md',
    'apps/api/README.md',
    'apps/web/README.md',
  ]) {
    const content = readRepoFile(docRel);
    assert.ok(
      content.includes(expectedNodeRange),
      `${docRel} must document Node requirement ${expectedNodeRange}`,
    );
    assert.doesNotMatch(
      content,
      /\b22\.18\b/,
      `${docRel} must not contain stale Node 22.18 requirement`,
    );
  }
});

test('root README quick CLI examples use OS-portable paths rather than Windows drive letters', () => {
  const sections = [
    {
      path: 'README.md',
      start: '## Everyday terminal commands',
      end: '## Key capabilities',
    },
    {
      path: 'README.vi.md',
      start: '## Lệnh CLI nhanh hằng ngày',
      end: '## Tính năng chính',
    },
  ];

  for (const { path: docRel, start, end } of sections) {
    const content = readRepoFile(docRel);
    const startIdx = content.indexOf(start);
    const endIdx = content.indexOf(end, startIdx);
    assert.notEqual(startIdx, -1, `${docRel}: missing section "${start}"`);
    assert.notEqual(endIdx, -1, `${docRel}: missing section "${end}"`);
    const snippet = content.slice(startIdx, endIdx);
    assert.doesNotMatch(
      snippet,
      /[A-Za-z]:\\/,
      `${docRel}: quick CLI examples must use portable paths instead of Windows drive letters`,
    );
  }
});
