import assert from "node:assert/strict"
import test from "node:test"
import {
  AUDIT_HISTORY_FILTERS,
  countAuditHistoryByFilter,
  isNonUndoableOperation,
  matchesAuditHistoryFilter,
  resolveAuditRecoveryAction,
} from "./activity-history.ts"

test("resolveAuditRecoveryAction maps recycled deletes, node_modules reinstalls, and non-actionable entries", () => {
  assert.deepEqual(
    resolveAuditRecoveryAction({
      operation: "file-ops.delete",
      phase: "result",
      method: "recycle",
      targets: ["D:\\Projects\\app\\node_modules"],
    }),
    { kind: "recycle-bin" }
  )
  assert.deepEqual(
    resolveAuditRecoveryAction({
      operation: "file-ops.delete",
      phase: "result",
      method: "permanent",
      targets: ["D:\\Projects\\app\\node_modules"],
    }),
    { kind: "reinstall-project", projectPath: "D:\\Projects\\app" }
  )
  assert.equal(
    resolveAuditRecoveryAction({
      operation: "file-ops.delete",
      phase: "intent",
      method: "recycle",
      targets: ["D:\\Projects\\app\\node_modules"],
    }),
    null
  )
  assert.equal(
    resolveAuditRecoveryAction({
      operation: "settings.undo",
      phase: "result",
      targets: ["D:\\data\\settings.json"],
    }),
    null
  )
  assert.equal(isNonUndoableOperation("npm-runner.run"), true)
  assert.equal(isNonUndoableOperation("npm-runner.recovery-clear"), true)
  assert.equal(isNonUndoableOperation("global-packages.install"), true)
  assert.equal(isNonUndoableOperation("global-packages.change"), true)
  assert.equal(isNonUndoableOperation("global-packages.remove"), true)
  assert.equal(isNonUndoableOperation("global-packages.repair"), true)
  assert.equal(isNonUndoableOperation("global-packages.cancel"), true)
  assert.equal(isNonUndoableOperation("settings.self-update"), true)
  assert.equal(isNonUndoableOperation("package-managers.cancel"), false)
  assert.equal(isNonUndoableOperation("settings.preferences"), false)
  assert.equal(isNonUndoableOperation("settings.undo"), false)
  assert.equal(isNonUndoableOperation("plugins.restore-defaults"), false)
  assert.equal(isNonUndoableOperation("plugins.wallpaper-media"), false)
})

test("AUDIT_HISTORY_FILTERS, matchesAuditHistoryFilter, and countAuditHistoryByFilter cover all backend audit operations", () => {
  assert.deepEqual(AUDIT_HISTORY_FILTERS, [
    "all",
    "settings",
    "file-ops",
    "packages",
    "plugins",
    "failed",
  ])

  const entries = [
    { operation: "settings.preferences", errorCode: null },
    { operation: "settings.undo", errorCode: null },
    { operation: "file-ops.delete", errorCode: "TARGET_LOCKED" },
    { operation: "npm-runner.run", errorCode: null },
    { operation: "npm-runner.recovery-clear", errorCode: null },
    { operation: "global-packages.install", errorCode: null },
    { operation: "global-packages.change", errorCode: "COMMAND_FAILED" },
    { operation: "global-packages.remove", errorCode: null },
    { operation: "global-packages.repair", errorCode: null },
    { operation: "global-packages.cancel", errorCode: null },
    { operation: "package-managers.project-pin", errorCode: null },
    { operation: "package-managers.project-pin-rollback", errorCode: null },
    { operation: "package-managers.cancel", errorCode: null },
    { operation: "plugins.install", errorCode: null },
    { operation: "plugins.restore-defaults", errorCode: null },
    { operation: "plugins.wallpaper-media", errorCode: null },
  ]

  assert.equal(matchesAuditHistoryFilter(entries[0], "all"), true)
  assert.equal(matchesAuditHistoryFilter(entries[0], "settings"), true)
  assert.equal(matchesAuditHistoryFilter(entries[0], "packages"), false)
  assert.equal(matchesAuditHistoryFilter(entries[2], "file-ops"), true)
  assert.equal(matchesAuditHistoryFilter(entries[2], "failed"), true)
  assert.equal(matchesAuditHistoryFilter(entries[3], "packages"), true)
  assert.equal(matchesAuditHistoryFilter(entries[5], "packages"), true)
  assert.equal(matchesAuditHistoryFilter(entries[10], "packages"), true)
  assert.equal(matchesAuditHistoryFilter(entries[12], "packages"), true)
  assert.equal(matchesAuditHistoryFilter(entries[14], "plugins"), true)
  assert.equal(matchesAuditHistoryFilter(entries[15], "plugins"), true)
  assert.equal(matchesAuditHistoryFilter(entries[15], "failed"), false)

  assert.deepEqual(countAuditHistoryByFilter(entries), {
    all: 16,
    settings: 2,
    "file-ops": 1,
    packages: 10,
    plugins: 3,
    failed: 2,
  })
})
