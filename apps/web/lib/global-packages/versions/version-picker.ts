import { createListTextMatcher } from "../../ui/lists/list-discovery.ts"

export const VERSION_PICKER_PAGE_SIZE = 40
export const VERSION_PICKER_PRERELEASE_HIDE_THRESHOLD = 40

export interface GlobalVersionTagEntry {
  tag: string
  version: string
}

export interface GlobalVersionPickerInput {
  versions: readonly string[]
  tags: Readonly<Record<string, string>>
  query: string
  includePrerelease: boolean
  limit: number
  currentVersion?: string | null
  selectedValue?: string
}

export interface GlobalVersionPickerResult {
  tags: GlobalVersionTagEntry[]
  visibleVersions: string[]
  totalMatchingVersions: number
  remainingVersions: number
  prereleaseCount: number
  hiddenMatchingPrereleaseCount: number
}

const PRERELEASE_RE = /^\d+\.\d+\.\d+-/

export function isPrereleaseVersion(version: string): boolean {
  return PRERELEASE_RE.test(version.trim())
}

export function defaultIncludePrerelease(versions: readonly string[]): boolean {
  if (versions.length <= VERSION_PICKER_PRERELEASE_HIDE_THRESHOLD) return true
  return !versions.some((ver) => !isPrereleaseVersion(ver))
}

export function filterGlobalVersionPicker(
  input: GlobalVersionPickerInput,
): GlobalVersionPickerResult {
  const limit = Math.max(1, Math.floor(input.limit))
  const matchesText = createListTextMatcher(input.query)
  const tagsByVersion = new Map<string, string[]>()
  const tags: GlobalVersionTagEntry[] = []

  for (const [tag, version] of Object.entries(input.tags)) {
    const list = tagsByVersion.get(version)
    if (list) list.push(tag)
    else tagsByVersion.set(version, [tag])
    if (matchesText(tag, version)) {
      tags.push({ tag, version })
    }
  }

  tags.sort((a, b) => {
    if (a.tag === "latest" && b.tag !== "latest") return -1
    if (b.tag === "latest" && a.tag !== "latest") return 1
    return a.tag.localeCompare(b.tag)
  })

  const pinned = new Set<string>()
  if (input.currentVersion?.trim()) pinned.add(input.currentVersion.trim())
  if (input.selectedValue?.trim()) pinned.add(input.selectedValue.trim())

  let prereleaseCount = 0
  let hiddenMatchingPrereleaseCount = 0
  const matchingVersions: string[] = []

  for (const version of input.versions) {
    const isPre = isPrereleaseVersion(version)
    if (isPre) prereleaseCount += 1

    const versionTags = tagsByVersion.get(version) ?? []
    if (!matchesText(version, ...versionTags)) continue

    if (isPre && !input.includePrerelease && !pinned.has(version)) {
      hiddenMatchingPrereleaseCount += 1
      continue
    }

    matchingVersions.push(version)
  }

  const visibleVersions = matchingVersions.slice(0, limit)
  const totalMatchingVersions = matchingVersions.length
  const remainingVersions = Math.max(
    0,
    totalMatchingVersions - visibleVersions.length,
  )

  return {
    tags,
    visibleVersions,
    totalMatchingVersions,
    remainingVersions,
    prereleaseCount,
    hiddenMatchingPrereleaseCount,
  }
}
