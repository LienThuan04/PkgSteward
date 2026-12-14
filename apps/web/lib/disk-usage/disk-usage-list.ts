import type { DiskUsageRow, DiskView } from "@/lib/api/types"

export function sortDiskRows(rows: readonly DiskUsageRow[], locale: string): DiskUsageRow[] {
  return [...rows].sort((a, b) => {
    if (a.sizeBytes === null && b.sizeBytes !== null) return 1
    if (a.sizeBytes !== null && b.sizeBytes === null) return -1
    return (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)
      || a.name.localeCompare(b.name, locale)
      || a.path.localeCompare(b.path, locale)
  })
}

export function diskSizeKind(sizeBytes: number | null, partial: boolean): "pending" | "lower_bound" | "exact" {
  if (sizeBytes === null) return "pending"
  return partial ? "lower_bound" : "exact"
}

export const BUILD_CACHE_DIR_NAMES = [
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".parcel-cache",
  ".angular",
  "coverage",
  ".nyc_output",
  ".vite",
  ".cache",
  ".astro",
  ".output",
  ".nx",
  ".swc",
  ".webpack",
] as const

const BUILD_CACHE_DIR_SET: ReadonlySet<string> = new Set(BUILD_CACHE_DIR_NAMES)

function normalizeComparablePath(path: string): string {
  const unified = path.trim().replaceAll("\\", "/")
  if (!unified) return ""
  if (unified === "/" || /^[a-zA-Z]:\/$/.test(unified)) {
    return unified.toLowerCase()
  }
  return unified.replace(/\/+$/, "").toLowerCase()
}

export function diskUsageHref(path: string, view: DiskView): string {
  return `/disk-usage?${new URLSearchParams({ path, view })}`
}

export function findOwningScannedProject<T extends { path: string }>(
  rowPath: string,
  projects: readonly T[],
): T | null {
  const target = normalizeComparablePath(rowPath)
  if (!target) return null
  let best: T | null = null
  let bestLength = -1
  for (const project of projects) {
    const candidate = normalizeComparablePath(project.path)
    if (!candidate) continue
    const candidatePrefix = candidate.endsWith("/") ? candidate : `${candidate}/`
    if (target === candidate || target.startsWith(candidatePrefix)) {
      if (candidate.length > bestLength) {
        best = project
        bestLength = candidate.length
      }
    }
  }
  return best
}

export function diskCleanupHref(
  row: Pick<DiskUsageRow, "kind" | "name">,
  ownerProjectPath?: string | null,
): string | null {
  if (row.kind !== "directory") return null
  const lower = row.name.trim().toLowerCase()
  const trimmedOwner = ownerProjectPath?.trim() || null
  if (lower === "node_modules") {
    const params = new URLSearchParams(
      trimmedOwner
        ? { target: trimmedOwner, preset: "all-node-modules" }
        : { preset: "deep-clean" },
    )
    return `/cleanup?${params}`
  }
  if (BUILD_CACHE_DIR_SET.has(lower)) {
    const params = new URLSearchParams(
      trimmedOwner
        ? { target: trimmedOwner, preset: "build-caches" }
        : { preset: "build-caches" },
    )
    return `/cleanup?${params}`
  }
  return null
}
