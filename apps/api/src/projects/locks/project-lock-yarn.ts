import type { IExternalEndpoints } from '@/config/settings/external-endpoints';
import * as classicLock from '@yarnpkg/lockfile';
import { isAlias, isMap, isScalar, isSeq, parseDocument } from 'yaml';
import type {
  ILockInventory,
  ILockPackage,
  IManifestInput,
} from '@/projects/interfaces/projects.types';
import {
  emptyInventory,
  isLocalWorkspaceSpec,
  isLockedVersion,
  isProjectRecord,
  isRegistryPackageName,
  normalizeInventory,
  partialInventory,
  recordDirectResolution,
  PROJECT_LOCK_BYTES,
  PROJECT_LOCK_RECORDS,
  registrySourceName,
  registryTarget,
  unavailableInventory,
  versionMatchesTarget,
  yamlDepthWithinLimit,
  yieldProjectBatch,
} from '@/projects/locks/project-lock-common';

function safeYarnYamlTree(root: unknown): boolean {
  const pending: { node: unknown; depth: number }[] = [
    { node: root, depth: 1 },
  ];
  while (pending.length) {
    const item = pending.pop()!;
    if (item.depth > 100 || isAlias(item.node)) return false;
    if (isMap(item.node)) {
      if (item.node.tag || item.node.anchor) return false;
      for (const pair of item.node.items) {
        if (
          !isScalar(pair.key) ||
          typeof pair.key.value !== 'string' ||
          pair.key.tag ||
          ['__proto__', 'constructor', 'prototype', '<<'].includes(
            pair.key.value,
          )
        )
          return false;
        pending.push({ node: pair.value, depth: item.depth + 1 });
      }
    } else if (isSeq(item.node)) {
      if (item.node.tag || item.node.anchor) return false;
      for (const node of item.node.items)
        pending.push({ node, depth: item.depth + 1 });
    } else if (isScalar(item.node) && (item.node.tag || item.node.anchor))
      return false;
  }
  return true;
}

const isBerryLocalProtocol = (spec: string): boolean =>
  isLocalWorkspaceSpec(spec) || spec.startsWith('portal:');

function parseBerryDescriptorSpec(
  pkgName: string,
  rawProtocolSpec: string,
  resolvedName: string | null,
): { target: ReturnType<typeof registryTarget>; bareSpec: string } {
  if (!rawProtocolSpec.startsWith('npm:')) {
    return {
      target: registryTarget(pkgName, rawProtocolSpec),
      bareSpec: rawProtocolSpec,
    };
  }
  const inner = rawProtocolSpec.slice(4);
  if (inner.startsWith('npm:')) {
    return { target: registryTarget(pkgName, inner), bareSpec: inner };
  }
  if (resolvedName && inner === resolvedName && resolvedName !== pkgName) {
    return {
      target: registryTarget(pkgName, `${rawProtocolSpec}@*`),
      bareSpec: `${rawProtocolSpec}@*`,
    };
  }
  if (/^(@[^/@]+\/[^/@]+|[^/@]+)@.+$/.test(inner)) {
    return {
      target: registryTarget(pkgName, rawProtocolSpec),
      bareSpec: rawProtocolSpec,
    };
  }
  const direct = registryTarget(pkgName, inner);
  if (direct.kind !== 'unsupported') {
    return { target: direct, bareSpec: inner };
  }
  return {
    target: registryTarget(pkgName, rawProtocolSpec),
    bareSpec: rawProtocolSpec,
  };
}

async function readYarnBerryLock(
  text: string,
  manifest: IManifestInput,
  signal: AbortSignal,
): Promise<ILockInventory> {
  if (!yamlDepthWithinLimit(text))
    return unavailableInventory('INVALID_LOCKFILE');
  await yieldProjectBatch(signal);
  let records: unknown;
  try {
    const doc = parseDocument(text, {
      schema: 'core',
      uniqueKeys: true,
      merge: false,
      strict: true,
      customTags: [],
    });
    if (
      doc.errors.length ||
      doc.warnings.length ||
      !safeYarnYamlTree(doc.contents)
    )
      return unavailableInventory('INVALID_LOCKFILE');
    records = doc.toJS({ maxAliasCount: 0 }) as unknown;
  } catch {
    return unavailableInventory('INVALID_LOCKFILE');
  }
  signal.throwIfAborted();
  if (!isProjectRecord(records) || !isProjectRecord(records.__metadata))
    return unavailableInventory('INVALID_LOCKFILE');
  const keys = Object.keys(records).filter((key) => key !== '__metadata');
  if (keys.length > PROJECT_LOCK_RECORDS)
    return unavailableInventory('LIMIT_EXCEEDED');

  const result = emptyInventory();
  const byDescriptor = new Map<string, ILockPackage>();

  for (let index = 0; index < keys.length; index++) {
    if (index % 256 === 0) await yieldProjectBatch(signal);
    const headingKey = keys[index];
    const entry = records[headingKey];
    const descriptors = headingKey
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (!descriptors.length || !isProjectRecord(entry)) {
      partialInventory(result);
      continue;
    }
    const rawVersion = entry.version;
    const rawResolution = entry.resolution;
    const resMatch =
      typeof rawResolution === 'string'
        ? /^(@[^/]+\/[^@]+|[^@]+)@npm:([^:]+)(?:::.*)?$/.exec(rawResolution)
        : null;
    const resolvedName = resMatch?.[1] ?? null;

    for (const heading of descriptors) {
      const descriptor = /^(@[^/]+\/[^@]+|[^@]+)@(.+)$/.exec(heading);
      if (descriptor && isBerryLocalProtocol(descriptor[2])) continue;
      if (
        !descriptor ||
        typeof rawVersion !== 'string' ||
        !isLockedVersion(rawVersion) ||
        !resolvedName ||
        !isRegistryPackageName(resolvedName)
      ) {
        partialInventory(result);
        continue;
      }
      const { target, bareSpec } = parseBerryDescriptorSpec(
        descriptor[1],
        descriptor[2],
        resolvedName,
      );
      if (!target.registryName || target.registryName !== resolvedName) {
        partialInventory(result);
        continue;
      }
      const normalized = {
        name: resolvedName,
        version: rawVersion,
        direct: false,
      };
      result.packages.push(normalized);
      byDescriptor.set(heading, normalized);
      byDescriptor.set(`${descriptor[1]}@${bareSpec}`, normalized);
    }
  }

  for (let index = 0; index < manifest.dependencies.length; index++) {
    if (index % 256 === 0) await yieldProjectBatch(signal);
    const dependency = manifest.dependencies[index];
    for (const declaration of dependency.declarations) {
      if (isBerryLocalProtocol(declaration.spec)) continue;
      const target = registryTarget(dependency.name, declaration.spec);
      if (!target.registryName) {
        partialInventory(result);
        continue;
      }
      const npmDescriptor = `${dependency.name}@npm:${declaration.spec}`;
      const plainDescriptor = `${dependency.name}@${declaration.spec}`;
      const resolved =
        byDescriptor.get(npmDescriptor) ?? byDescriptor.get(plainDescriptor);
      if (!resolved) {
        if (declaration.group === 'peerDependencies') continue;
        return unavailableInventory('LOCKFILE_MISMATCH');
      }
      if (resolved.name !== target.registryName) {
        partialInventory(result);
        continue;
      }
      if (!versionMatchesTarget(resolved.version, target))
        return unavailableInventory('LOCKFILE_MISMATCH');
      recordDirectResolution(
        result,
        dependency.name,
        declaration.spec,
        resolved.version,
      );
    }
  }

  signal.throwIfAborted();
  return normalizeInventory(result, manifest);
}

export async function readYarnLock(
  text: string,
  manifest: IManifestInput,
  signal: AbortSignal,
  endpoints?: Pick<IExternalEndpoints, 'npmRegistryHost' | 'yarnRegistryHost'>,
): Promise<ILockInventory> {
  signal.throwIfAborted();
  if (Buffer.byteLength(text) > PROJECT_LOCK_BYTES)
    return unavailableInventory('LIMIT_EXCEEDED');
  if (text.includes('<<<<<<<')) return unavailableInventory('INVALID_LOCKFILE');
  if (/^[ \t]*(?:__metadata|"__metadata"|'__metadata')\s*:/m.test(text))
    return readYarnBerryLock(text, manifest, signal);
  if (!yamlDepthWithinLimit(text))
    return unavailableInventory('INVALID_LOCKFILE');
  await yieldProjectBatch(signal);
  // The parser's tokenizer never returns on a comment or quote left open at the
  // end of its input: it fills the heap and aborts the process. This trailer ends
  // both and reads as a comment otherwise. Its merge path drops the trailer, so
  // conflict markers are refused above.
  const boundedText = `${text}\n# "\n`;
  let parsed: unknown;
  try {
    parsed = classicLock.parse(boundedText);
  } catch {
    return unavailableInventory('INVALID_LOCKFILE');
  }
  signal.throwIfAborted();
  if (
    !isProjectRecord(parsed) ||
    parsed.type !== 'success' ||
    !isProjectRecord(parsed.object)
  ) {
    return unavailableInventory('INVALID_LOCKFILE');
  }
  const records = parsed.object;
  const headings = Object.keys(records);
  if (headings.length > PROJECT_LOCK_RECORDS)
    return unavailableInventory('LIMIT_EXCEEDED');
  const result = emptyInventory();
  const byDescriptor = new Map<string, ILockPackage>();
  for (let index = 0; index < headings.length; index++) {
    if (index % 256 === 0) await yieldProjectBatch(signal);
    const heading = headings[index];
    const descriptor = /^(@[^/]+\/[^@]+|[^@]+)@(.+)$/.exec(heading);
    if (descriptor && isLocalWorkspaceSpec(descriptor[2])) continue;
    const entry = records[heading];
    if (
      !descriptor ||
      !isProjectRecord(entry) ||
      !isLockedVersion(entry.version)
    ) {
      partialInventory(result);
      continue;
    }
    const target = registryTarget(descriptor[1], descriptor[2]);
    const name = registrySourceName(entry.resolved, true, endpoints);
    if (!name || target.registryName !== name) {
      partialInventory(result);
      continue;
    }
    const normalized = { name, version: entry.version, direct: false };
    result.packages.push(normalized);
    byDescriptor.set(heading, normalized);
  }
  for (let index = 0; index < manifest.dependencies.length; index++) {
    if (index % 256 === 0) await yieldProjectBatch(signal);
    const dependency = manifest.dependencies[index];
    for (const declaration of dependency.declarations) {
      if (isLocalWorkspaceSpec(declaration.spec)) continue;
      const descriptor = `${dependency.name}@${declaration.spec}`;
      if (!Object.hasOwn(records, descriptor)) {
        if (declaration.group === 'peerDependencies') continue;
        return unavailableInventory('LOCKFILE_MISMATCH');
      }
      const resolved = byDescriptor.get(descriptor);
      const target = registryTarget(dependency.name, declaration.spec);
      if (
        !target.registryName ||
        !resolved ||
        resolved.name !== target.registryName
      ) {
        partialInventory(result);
        continue;
      }
      if (!versionMatchesTarget(resolved.version, target))
        return unavailableInventory('LOCKFILE_MISMATCH');
      recordDirectResolution(
        result,
        dependency.name,
        declaration.spec,
        resolved.version,
      );
    }
  }
  signal.throwIfAborted();
  return normalizeInventory(result, manifest);
}
