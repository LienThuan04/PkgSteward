import assert from "node:assert/strict"
import { test } from "node:test"
import {
  resolveGlobalRefreshAction,
  shouldAutoLoadGlobalInventory,
} from "./global-initial-load.ts"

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

  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      snapshotError: "BACKEND_UNAVAILABLE",
      latest: null,
      initialErrorCode: null,
      blocked: false,
      attempted: false,
    }),
    false,
  )

  // Settling, stopping, and gate-held latest jobs must block auto-load.
  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: { ...sampleJob, status: "completed", phase: "postcondition", gateHeld: false },
      initialErrorCode: null,
      blocked: false,
      attempted: false,
    }),
    false,
  )

  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: { ...sampleJob, status: "stopping", phase: "executing", gateHeld: false },
      initialErrorCode: null,
      blocked: false,
      attempted: false,
    }),
    false,
  )

  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: { ...sampleJob, status: "failed", phase: "done", gateHeld: true },
      initialErrorCode: null,
      blocked: false,
      attempted: false,
    }),
    false,
  )

  // Terminal done jobs without a held gate allow auto-load when snapshot is empty.
  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: { ...sampleJob, status: "failed", phase: "done", gateHeld: false },
      initialErrorCode: null,
      blocked: false,
      attempted: false,
    }),
    true,
  )

  assert.equal(
    shouldAutoLoadGlobalInventory({
      snapshot: null,
      latest: { ...sampleJob, status: "completed", phase: "done", gateHeld: false },
      initialErrorCode: null,
      blocked: false,
      attempted: false,
    }),
    true,
  )
})

test("resolveGlobalRefreshAction aligns button and Alt+R shortcut across inventory, recover, and blocked states", () => {
  assert.equal(
    resolveGlobalRefreshAction({
      blocked: false,
      refreshing: false,
      cancelPending: false,
      phase: "idle",
      startUnknown: false,
      errorCode: null,
    }),
    "inventory",
  )

  for (const patch of [
    { startUnknown: true, errorCode: null },
    { startUnknown: false, errorCode: "RUNNING" },
    { startUnknown: false, errorCode: "READERS_RUNNING" },
  ]) {
    assert.equal(
      resolveGlobalRefreshAction({
        blocked: true,
        refreshing: false,
        cancelPending: false,
        phase: "idle",
        ...patch,
      }),
      "recover",
    )
  }

  for (const blockedPatch of [
    { refreshing: true, cancelPending: false, phase: "idle", startUnknown: true, errorCode: "RUNNING" },
    { refreshing: false, cancelPending: true, phase: "idle", startUnknown: true, errorCode: "RUNNING" },
    { refreshing: false, cancelPending: false, phase: "starting", startUnknown: true, errorCode: "RUNNING" },
    { refreshing: false, cancelPending: false, phase: "tracking", startUnknown: false, errorCode: null },
  ]) {
    assert.equal(
      resolveGlobalRefreshAction({
        blocked: true,
        ...blockedPatch,
      }),
      "blocked",
    )
  }
})
