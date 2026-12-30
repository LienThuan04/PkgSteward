import type { CSSProperties } from "react"

const RANGE_COMMIT_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
])

export function isRangeCommitKey(key: string): boolean {
  return RANGE_COMMIT_KEYS.has(key)
}

export function rangeProgressStyle(value: number, min: number, max: number): CSSProperties {
  const pct = max > min ? Math.round(((value - min) / (max - min)) * 100) : 0
  return { "--progress": `${Math.min(Math.max(pct, 0), 100)}%` } as CSSProperties
}

export function parseIntInBounds(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number(raw.trim())
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback
  return parsed
}
