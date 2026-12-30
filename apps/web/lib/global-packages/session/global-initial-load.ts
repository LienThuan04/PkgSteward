import { isRunActive } from "../../npm-runner/runner-policy.ts"
import type { GlobalJob, GlobalSnapshot } from "@/lib/global-packages/global-types"

export type InitialGlobalPackagesState =
  | { kind: "ready"; snapshot: GlobalSnapshot | null; latest: GlobalJob | null }
  | { kind: "error"; code: string }

export interface AutoLoadGlobalInventoryCheck {
  snapshot: GlobalSnapshot | null
  snapshotError?: string | null
  latest: GlobalJob | null
  initialErrorCode: string | null
  blocked: boolean
  attempted: boolean
}

export function shouldAutoLoadGlobalInventory(
  input: AutoLoadGlobalInventoryCheck,
): boolean {
  const hasActiveLatest =
    input.latest !== null &&
    (isRunActive(input.latest) || input.latest.phase !== "done")
  return (
    input.initialErrorCode === null &&
    (input.snapshotError ?? null) === null &&
    input.snapshot === null &&
    !hasActiveLatest &&
    !input.blocked &&
    !input.attempted
  )
}

export type GlobalRefreshAction = "inventory" | "recover" | "blocked"

export interface GlobalRefreshActionInput {
  blocked: boolean
  refreshing: boolean
  cancelPending: boolean
  phase: string
  startUnknown: boolean
  errorCode?: string | null
}

/** Shared refresh policy for /global-packages Refresh button and Alt+R shortcut. */
export function resolveGlobalRefreshAction(
  input: GlobalRefreshActionInput,
): GlobalRefreshAction {
  if (!input.blocked) return "inventory"
  const canRecoverStatus =
    !input.refreshing &&
    !input.cancelPending &&
    input.phase !== "starting" &&
    (input.startUnknown ||
      input.errorCode === "RUNNING" ||
      input.errorCode === "READERS_RUNNING")
  return canRecoverStatus ? "recover" : "blocked"
}
