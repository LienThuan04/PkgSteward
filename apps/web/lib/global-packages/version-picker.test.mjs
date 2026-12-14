import assert from "node:assert/strict"
import { test } from "node:test"
import {
  defaultIncludePrerelease,
  filterGlobalVersionPicker,
  isPrereleaseVersion,
  VERSION_PICKER_PAGE_SIZE,
} from "./version-picker.ts"

test("isPrereleaseVersion and defaultIncludePrerelease detect prereleases and hide bulk nightlies when stables exist", () => {
  assert.equal(isPrereleaseVersion("0.169.0"), false)
  assert.equal(isPrereleaseVersion("0.170.0-alpha.42"), true)
  assert.equal(isPrereleaseVersion("1.2.3-rc.1"), true)

  const smallMixed = ["0.170.0-alpha.1", "0.169.0"]
  assert.equal(defaultIncludePrerelease(smallMixed), true)

  const largeMixed = [
    ...Array.from({ length: 120 }, (_, i) => `0.170.0-alpha.${120 - i}`),
    "0.169.0",
    "0.168.0",
  ]
  assert.equal(defaultIncludePrerelease(largeMixed), false)

  const largePrereleaseOnly = Array.from(
    { length: 60 },
    (_, i) => `0.1.0-nightly.${60 - i}`,
  )
  assert.equal(defaultIncludePrerelease(largePrereleaseOnly), true)
})

test("filterGlobalVersionPicker prioritizes latest tag, matches tag searches, keeps pinned prereleases, and caps render window", () => {
  const nightlies = Array.from(
    { length: 3000 },
    (_, i) => `0.170.0-alpha.${3000 - i}`,
  )
  const stables = Array.from({ length: 85 }, (_, i) => `0.${85 - i}.0`)
  const versions = [...nightlies, ...stables]
  const tags = {
    beta: "0.85.0",
    alpha: "0.170.0-alpha.3000",
    latest: "0.85.0",
  }

  const initial = filterGlobalVersionPicker({
    versions,
    tags,
    query: "",
    includePrerelease: false,
    limit: VERSION_PICKER_PAGE_SIZE,
    currentVersion: "0.170.0-alpha.1",
  })

  assert.deepEqual(
    initial.tags.map((item) => item.tag),
    ["latest", "alpha", "beta"],
  )
  assert.equal(initial.prereleaseCount, 3000)
  assert.equal(initial.hiddenMatchingPrereleaseCount, 2999)
  assert.equal(initial.totalMatchingVersions, 86)
  assert.equal(initial.visibleVersions.length, 40)
  assert.equal(initial.remainingVersions, 46)
  assert.equal(initial.visibleVersions.includes("0.170.0-alpha.1"), true)

  const searchByTag = filterGlobalVersionPicker({
    versions,
    tags,
    query: "alpha",
    includePrerelease: false,
    limit: VERSION_PICKER_PAGE_SIZE,
    selectedValue: "0.170.0-alpha.3000",
  })
  assert.deepEqual(searchByTag.tags, [{ tag: "alpha", version: "0.170.0-alpha.3000" }])
  assert.deepEqual(searchByTag.visibleVersions, ["0.170.0-alpha.3000"])
  assert.equal(searchByTag.hiddenMatchingPrereleaseCount, 2999)

  const withPrereleases = filterGlobalVersionPicker({
    versions,
    tags,
    query: "alpha.29",
    includePrerelease: true,
    limit: VERSION_PICKER_PAGE_SIZE,
  })
  assert.equal(withPrereleases.hiddenMatchingPrereleaseCount, 0)
  assert.equal(withPrereleases.totalMatchingVersions, 111)
  assert.equal(withPrereleases.visibleVersions.length, 40)
  assert.equal(withPrereleases.remainingVersions, 71)
})
