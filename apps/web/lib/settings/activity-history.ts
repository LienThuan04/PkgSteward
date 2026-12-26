export type AuditRecoveryAction =
  | { kind: "recycle-bin" }
  | { kind: "reinstall-project"; projectPath: string }
  | null

export type AuditHistoryFilter =
  | "all"
  | "settings"
  | "file-ops"
  | "packages"
  | "plugins"
  | "failed"

export const AUDIT_HISTORY_FILTERS: readonly AuditHistoryFilter[] = [
  "all",
  "settings",
  "file-ops",
  "packages",
  "plugins",
  "failed",
]

export interface AuditEntryLike {
  operation: string
  phase: "intent" | "result"
  method?: string
  targets: string[]
}

const NODE_MODULES_SUFFIX_REGEX = /[\\/]+node_modules$/i

/** Returns a safe read-only recovery assist action for an audit log entry. */
export function resolveAuditRecoveryAction(entry: AuditEntryLike): AuditRecoveryAction {
  if (entry.phase !== "result") return null
  if (entry.operation === "file-ops.delete") {
    if (entry.method === "recycle") {
      return { kind: "recycle-bin" }
    }
    for (const target of entry.targets) {
      if (NODE_MODULES_SUFFIX_REGEX.test(target)) {
        const parent = target.replace(NODE_MODULES_SUFFIX_REGEX, "").trim()
        if (parent) {
          return { kind: "reinstall-project", projectPath: parent }
        }
      }
    }
  }
  return null
}

/** Returns true for operations belonging to permanently non-undoable Tier 4 domains. */
export function isNonUndoableOperation(operation: string): boolean {
  return (
    operation === "settings.self-update" ||
    operation.startsWith("npm-runner.") ||
    operation.startsWith("global-packages.")
  )
}

/** Matches an audit log entry against a client-side Activity History category filter. */
export function matchesAuditHistoryFilter(
  entry: Pick<AuditEntryLike, "operation"> & { errorCode?: string | null },
  filter: AuditHistoryFilter,
): boolean {
  switch (filter) {
    case "all":
      return true
    case "settings":
      return entry.operation.startsWith("settings.")
    case "file-ops":
      return entry.operation.startsWith("file-ops.")
    case "packages":
      return (
        entry.operation.startsWith("npm-runner.") ||
        entry.operation.startsWith("global-packages.") ||
        entry.operation.startsWith("package-managers.")
      )
    case "plugins":
      return entry.operation.startsWith("plugins.")
    case "failed":
      return Boolean(entry.errorCode)
  }
}

/** Counts audit log entries per client-side Activity History filter bucket. */
export function countAuditHistoryByFilter(
  entries: ReadonlyArray<Pick<AuditEntryLike, "operation"> & { errorCode?: string | null }>,
): Record<AuditHistoryFilter, number> {
  const counts: Record<AuditHistoryFilter, number> = {
    all: entries.length,
    settings: 0,
    "file-ops": 0,
    packages: 0,
    plugins: 0,
    failed: 0,
  }
  for (const entry of entries) {
    if (matchesAuditHistoryFilter(entry, "settings")) counts.settings += 1
    if (matchesAuditHistoryFilter(entry, "file-ops")) counts["file-ops"] += 1
    if (matchesAuditHistoryFilter(entry, "packages")) counts.packages += 1
    if (matchesAuditHistoryFilter(entry, "plugins")) counts.plugins += 1
    if (matchesAuditHistoryFilter(entry, "failed")) counts.failed += 1
  }
  return counts
}
