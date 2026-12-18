export type AuditRecoveryAction =
  | { kind: "recycle-bin" }
  | { kind: "reinstall-project"; projectPath: string }
  | null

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
  return operation.startsWith("npm-runner.") || operation.startsWith("global-packages.")
}
