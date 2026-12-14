import assert from "node:assert/strict"
import { test } from "node:test"
import { shouldAutoLoadGlobalInventory } from "./global-initial-load.ts"

const sampleSnapshot = {
  revision: "rev-1",
  asOf: "2026-12-14T00:00:00.000Z",
  stale: false,
  managers: [],
}

const sampleJob = {
  jobId: "job-1",
  requestId: "req-1",
  kind: "inventory",
  status: "running",
  phase: "executing",
  previewId: null,
  startedAt: "2026-12-14T00:00:00.000Z",
  finishedAt: null,
  exitCode: null,
  signal: null,
  stopReason: null,
  failureCode: null,
  mayHaveChanged: false,
  mutationSpawned: false,
  gateHeld: false,
  refreshRequired: false,
  versions: null,
  preview: null,
}

test("shouldAutoLoadGlobalInventory triggers once on a clean empty initial load only", () => {
  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: null,
      initialErrorCode: null,
      blocked: false,
      attempted: false,
    }),
    true,
  )

  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: sampleSnapshot,
      latest: null,
      initialErrorCode: null,
      blocked: false,
      attempted: false,
    }),
    false,
  )

  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: sampleJob,
      initialErrorCode: null,
      blocked: false,
      attempted: false,
    }),
    false,
  )

  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: null,
      initialErrorCode: "BACKEND_UNAVAILABLE",
      blocked: false,
      attempted: false,
    }),
    false,
  )

  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: null,
      initialErrorCode: null,
      blocked: true,
      attempted: false,
    }),
    false,
  )

  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: null,
      initialErrorCode: null,
      blocked: false,
      attempted: true,
    }),
    false,
  )
})
