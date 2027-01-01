import {
  PROJECT_LOCK_BYTES,
  PROJECT_LOCK_RECORDS,
} from '@/core/npm-registry/registry-spec.util';

const MAX_LOCK_DEPTH = 100;
const FORBIDDEN_LOCK_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface IYarnClassicParseOptions {
  maxBytes?: number;
  maxRecords?: number;
}

export interface IYarnClassicParseSuccess {
  type: 'success';
  object: Record<string, Record<string, unknown>>;
}

export interface IYarnClassicParseError {
  type: 'error';
  reason: 'INVALID_LOCKFILE' | 'LIMIT_EXCEEDED';
}

export type YarnClassicParseResult =
  IYarnClassicParseSuccess | IYarnClassicParseError;

interface IBlockFrame {
  containerIndent: number;
  propIndent: number | null;
  map: Record<string, unknown>;
}

function createSafeRecord<T extends Record<string, unknown>>(): T {
  return Object.create(null) as T;
}

function isSafeKey(key: string): boolean {
  return key.length > 0 && !FORBIDDEN_LOCK_KEYS.has(key);
}

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function skipSpaces(line: string, start: number): number {
  let pos = start;
  while (pos < line.length && line.charCodeAt(pos) === 32) {
    pos += 1;
  }
  return pos;
}

function isEndOrComment(
  line: string,
  pos: number,
  allowAdjacentHash = false,
): boolean {
  if (pos >= line.length) return true;
  if (line[pos] === '#') return allowAdjacentHash;
  const afterSpaces = skipSpaces(line, pos);
  if (afterSpaces >= line.length) return true;
  return afterSpaces > pos && line[afterSpaces] === '#';
}

function scanQuotedString(
  line: string,
  start: number,
): { value: string; nextIndex: number } | null {
  if (line[start] !== '"') return null;
  let value = '';
  let i = start + 1;
  while (i < line.length) {
    const ch = line[i];
    const code = line.charCodeAt(i);
    if (code < 32 || code === 127) return null;
    if (ch === '"') {
      return { value, nextIndex: i + 1 };
    }
    if (ch === '\\') {
      i += 1;
      if (i >= line.length) return null;
      const esc = line[i];
      switch (esc) {
        case '"':
          value += '"';
          break;
        case '\\':
          value += '\\';
          break;
        case '/':
          value += '/';
          break;
        case 'b':
          value += '\b';
          break;
        case 'f':
          value += '\f';
          break;
        case 'n':
          value += '\n';
          break;
        case 'r':
          value += '\r';
          break;
        case 't':
          value += '\t';
          break;
        case 'u': {
          const hex = line.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
          value += String.fromCharCode(Number.parseInt(hex, 16));
          i += 4;
          break;
        }
        default:
          return null;
      }
      i += 1;
      continue;
    }
    value += ch;
    i += 1;
  }
  return null;
}

function scanUnquotedHeaderToken(
  line: string,
  start: number,
): { value: string; nextIndex: number } | null {
  let i = start;
  while (i < line.length) {
    const ch = line[i];
    const code = line.charCodeAt(i);
    if (
      code <= 32 ||
      code === 127 ||
      ch === ',' ||
      ch === ':' ||
      ch === '"' ||
      ch === '#'
    ) {
      break;
    }
    i += 1;
  }
  if (i === start) return null;
  return { value: line.slice(start, i), nextIndex: i };
}

function scanUnquotedPropertyToken(
  line: string,
  start: number,
): { value: string; nextIndex: number } | null {
  let i = start;
  while (i < line.length) {
    const ch = line[i];
    const code = line.charCodeAt(i);
    if (
      code <= 32 ||
      code === 127 ||
      ch === ':' ||
      ch === '"' ||
      ch === ',' ||
      ch === '#'
    ) {
      break;
    }
    i += 1;
  }
  if (i === start) return null;
  return { value: line.slice(start, i), nextIndex: i };
}

function parseUnquotedScalar(raw: string): string | boolean | number {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^(?:0|[1-9]\d*)$/.test(raw)) {
    const parsed = Number(raw);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return raw;
}

function parseHeaderLine(line: string): string[] | null {
  const keys: string[] = [];
  let pos = 0;

  while (pos < line.length) {
    pos = skipSpaces(line, pos);
    if (pos >= line.length) return null;

    const token =
      line[pos] === '"'
        ? scanQuotedString(line, pos)
        : scanUnquotedHeaderToken(line, pos);
    if (!token || !isSafeKey(token.value) || hasControlChars(token.value)) {
      return null;
    }
    keys.push(token.value);
    pos = skipSpaces(line, token.nextIndex);
    if (pos >= line.length) return null;

    const sep = line[pos];
    if (sep === ',') {
      pos += 1;
      continue;
    }
    if (sep === ':') {
      if (!isEndOrComment(line, pos + 1, true)) return null;
      return keys;
    }
    return null;
  }
  return null;
}

type ParsedPropertyLine =
  | { kind: 'section'; key: string }
  | { kind: 'scalar'; key: string; value: unknown };

function parsePropertyLine(content: string): ParsedPropertyLine | null {
  let pos = 0;
  const keyToken =
    content[pos] === '"'
      ? scanQuotedString(content, pos)
      : scanUnquotedPropertyToken(content, pos);
  if (
    !keyToken ||
    !isSafeKey(keyToken.value) ||
    hasControlChars(keyToken.value)
  ) {
    return null;
  }

  pos = skipSpaces(content, keyToken.nextIndex);
  if (pos >= content.length) return null;

  if (content[pos] === ':') {
    if (!isEndOrComment(content, pos + 1, true)) return null;
    return { kind: 'section', key: keyToken.value };
  }

  if (pos === keyToken.nextIndex) {
    return null;
  }

  if (content[pos] === '"') {
    const valToken = scanQuotedString(content, pos);
    if (!valToken || !isEndOrComment(content, valToken.nextIndex, false)) {
      return null;
    }
    return { kind: 'scalar', key: keyToken.value, value: valToken.value };
  }

  if (content[pos] === '#') {
    return null;
  }

  const valToken = scanUnquotedPropertyToken(content, pos);
  if (!valToken || !isEndOrComment(content, valToken.nextIndex, false)) {
    return null;
  }
  return {
    kind: 'scalar',
    key: keyToken.value,
    value: parseUnquotedScalar(valToken.value),
  };
}

/**
 * Parses a Yarn Classic (v1) lockfile in bounded linear time without invoking
 * external unmaintained packages or allowing prototype pollution / unbounded recursion.
 */
export function parseYarnClassicLockfile(
  text: string,
  options: IYarnClassicParseOptions = {},
): YarnClassicParseResult {
  const maxBytes = options.maxBytes ?? PROJECT_LOCK_BYTES;
  const maxRecords = options.maxRecords ?? PROJECT_LOCK_RECORDS;

  if (typeof text !== 'string') {
    return { type: 'error', reason: 'INVALID_LOCKFILE' };
  }
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    return { type: 'error', reason: 'LIMIT_EXCEEDED' };
  }

  const cleanText = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (cleanText.includes('<<<<<<<')) {
    return { type: 'error', reason: 'INVALID_LOCKFILE' };
  }

  const root = createSafeRecord<Record<string, Record<string, unknown>>>();
  let descriptorCount = 0;
  let stack: IBlockFrame[] = [];

  const lines = cleanText.split(/\r?\n/);
  for (const rawLine of lines) {
    if (
      rawLine.startsWith('<<<<<<<') ||
      rawLine.startsWith('=======') ||
      rawLine.startsWith('>>>>>>>')
    ) {
      return { type: 'error', reason: 'INVALID_LOCKFILE' };
    }

    let indent = 0;
    while (indent < rawLine.length) {
      const ch = rawLine[indent];
      if (ch === ' ') {
        indent += 1;
      } else if (ch === '\t') {
        return { type: 'error', reason: 'INVALID_LOCKFILE' };
      } else {
        break;
      }
    }

    if (indent === rawLine.length || rawLine[indent] === '#') {
      continue;
    }

    if (indent === 0) {
      const descriptors = parseHeaderLine(rawLine);
      if (!descriptors) {
        return { type: 'error', reason: 'INVALID_LOCKFILE' };
      }
      const entryObj = createSafeRecord<Record<string, unknown>>();
      for (const descriptor of descriptors) {
        if (!Object.hasOwn(root, descriptor)) {
          descriptorCount += 1;
          if (descriptorCount > maxRecords) {
            return { type: 'error', reason: 'LIMIT_EXCEEDED' };
          }
        }
        root[descriptor] = entryObj;
      }
      stack = [{ containerIndent: 0, propIndent: null, map: entryObj }];
      continue;
    }

    if (stack.length === 0) {
      return { type: 'error', reason: 'INVALID_LOCKFILE' };
    }

    while (
      stack.length > 1 &&
      stack[stack.length - 1].containerIndent >= indent
    ) {
      stack.pop();
    }

    const active = stack[stack.length - 1];
    if (indent <= active.containerIndent) {
      return { type: 'error', reason: 'INVALID_LOCKFILE' };
    }
    if (active.propIndent === null) {
      active.propIndent = indent;
    } else if (active.propIndent !== indent) {
      return { type: 'error', reason: 'INVALID_LOCKFILE' };
    }

    const parsedProp = parsePropertyLine(rawLine.slice(indent));
    if (!parsedProp) {
      return { type: 'error', reason: 'INVALID_LOCKFILE' };
    }

    if (parsedProp.kind === 'section') {
      if (stack.length + 1 > MAX_LOCK_DEPTH) {
        return { type: 'error', reason: 'INVALID_LOCKFILE' };
      }
      const subMap = createSafeRecord<Record<string, unknown>>();
      active.map[parsedProp.key] = subMap;
      stack.push({
        containerIndent: indent,
        propIndent: null,
        map: subMap,
      });
    } else {
      active.map[parsedProp.key] = parsedProp.value;
    }
  }

  return { type: 'success', object: root };
}
