import assert from "node:assert/strict"
import test from "node:test"
import { auditLogPaths } from "./audit-log-paths.ts"

test("auditLogPaths.list builds bounded query strings cleanly", () => {
  assert.equal(auditLogPaths.list(), "/audit-log")
  assert.equal(auditLogPaths.list({ limit: 25 }), "/audit-log?limit=25")
  assert.equal(
    auditLogPaths.list({ limit: 10.9, phase: "result", operation: " settings. " }),
    "/audit-log?limit=10&phase=result&operation=settings."
  )
  assert.equal(
    auditLogPaths.list({ operation: "x".repeat(80) }),
    `/audit-log?operation=${"x".repeat(64)}`
  )
  assert.equal(
    auditLogPaths.list({ phase: "invalid" }),
    "/audit-log"
  )
})
