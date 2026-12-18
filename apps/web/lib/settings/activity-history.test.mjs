import assert from "node:assert/strict"
import test from "node:test"
import { isNonUndoableOperation, resolveAuditRecoveryAction } from "./activity-history.ts"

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
  assert.equal(isNonUndoableOperation("npm-runner.install"), true)
  assert.equal(isNonUndoableOperation("global-packages.uninstall"), true)
  assert.equal(isNonUndoableOperation("settings.undo"), false)
})
