import { isRunActive } from "../npm-runner/runner-policy.ts"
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
