import type { GlobalJob, GlobalSnapshot } from "@/lib/global-packages/global-types"

export type InitialGlobalPackagesState =
  | { kind: "ready"; snapshot: GlobalSnapshot | null; latest: GlobalJob | null }
  | { kind: "error"; code: string }

export interface AutoLoadGlobalInventoryCheck {
  snapshot: GlobalSnapshot | null
  latest: GlobalJob | null
  initialErrorCode: string | null
  blocked: boolean
  attempted: boolean
}

export function shouldAutoLoadGlobalInventory(
  input: AutoLoadGlobalInventoryCheck,
): boolean {
  return (
    input.initialErrorCode === null &&
    input.snapshot === null &&
    input.latest === null &&
    !input.blocked &&
    !input.attempted
  )
}
