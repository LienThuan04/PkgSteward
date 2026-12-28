import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"

const REPO_ROOT = resolve(import.meta.dirname, "../../../..")
const WEB_ROOT = resolve(REPO_ROOT, "apps/web")
const ASSETS_DIR = resolve(REPO_ROOT, ".github/assets")

function readPngHeader(buf) {
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "valid PNG signature")
  const ihdrLen = buf.readUInt32BE(8)
  assert.equal(ihdrLen, 13, "IHDR length")
  assert.equal(buf.subarray(12, 16).toString("ascii"), "IHDR")
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf.readUInt8(24),
    colorType: buf.readUInt8(25),
  }
}

test("app/icon.svg, .github/assets/logo.svg, and .github/assets/logo-dark.svg share borderless Steward Cradle geometry", () => {
  const lightSvg = readFileSync(resolve(ASSETS_DIR, "logo.svg"), "utf8")
  const darkSvg = readFileSync(resolve(ASSETS_DIR, "logo-dark.svg"), "utf8")
  const appSvg = readFileSync(resolve(WEB_ROOT, "app/icon.svg"), "utf8")

  const extractPaths = (svg) => [...svg.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1])

  for (const svg of [lightSvg, darkSvg, appSvg]) {
    assert.match(svg, /viewBox="0 0 256 256"/)
    assert.doesNotMatch(svg, /<rect\b/i)
    assert.match(svg, /id="core"/)
    assert.match(svg, /id="cradle"/)
    assert.doesNotMatch(svg, /#d92a2f/i)
    assert.doesNotMatch(svg, /stroke-width="40"/)
  }

  const lightPaths = extractPaths(lightSvg)
  assert.equal(lightPaths.length, 2)
  assert.deepEqual(extractPaths(darkSvg), lightPaths)
  assert.deepEqual(extractPaths(appSvg), lightPaths)

  assert.match(lightSvg, /id="core" fill="#e60023"/)
  assert.match(lightSvg, /id="cradle" fill="#0f1014"/)
  assert.match(darkSvg, /id="core" fill="#e60023"/)
  assert.match(darkSvg, /id="cradle" fill="#ffffff"/)

  assert.match(appSvg, /@media\s*\(prefers-color-scheme:\s*dark\)/)
  assert.match(appSvg, /#cradle\s*\{\s*fill:\s*#ffffff;\s*\}/)
})

test("wordmark SVGs are borderless outlines and retired pill badge asset is removed", () => {
  assert.equal(existsSync(resolve(ASSETS_DIR, "logo-wordmark-badge.svg")), false)

  const lightSvg = readFileSync(resolve(ASSETS_DIR, "logo-wordmark.svg"), "utf8")
  const darkSvg = readFileSync(resolve(ASSETS_DIR, "logo-wordmark-dark.svg"), "utf8")

  for (const svg of [lightSvg, darkSvg]) {
    assert.doesNotMatch(svg, /<text\b/i)
    assert.doesNotMatch(svg, /<rect\b/i)
    assert.match(svg, /viewBox="0 0 638 144"/)
    const gCloseIdx = svg.indexOf("</g>")
    assert.notEqual(gCloseIdx, -1)
    assert.match(svg.slice(0, gCloseIdx), /<g id="symbol">/)
    assert.match(svg.slice(0, gCloseIdx), /fill="#e60023"/)
    assert.match(svg.slice(gCloseIdx), /fill="#e60023"/)
  }

  const lightHead = lightSvg.slice(0, lightSvg.indexOf("</g>"))
  const lightTail = lightSvg.slice(lightSvg.indexOf("</g>"))
  assert.match(lightHead, /fill="#0f1014"/)
  assert.match(lightTail, /fill="#0f1014"/)

  const darkHead = darkSvg.slice(0, darkSvg.indexOf("</g>"))
  const darkTail = darkSvg.slice(darkSvg.indexOf("</g>"))
  assert.match(darkHead, /fill="#f5f5f5"/)
  assert.doesNotMatch(darkHead, /fill="(?:#0f1014|#111111)"/i)
  assert.match(darkTail, /fill="#f5f5f5"/)
  assert.doesNotMatch(darkTail, /fill="(?:#0f1014|#111111)"/i)
})

test("binary brand assets and favicons have expected dimensions and formats", () => {
  const logoPng = readPngHeader(readFileSync(resolve(ASSETS_DIR, "logo.png")))
  assert.deepEqual(logoPng, { width: 512, height: 512, bitDepth: 8, colorType: 6 })

  const wordmarkPng = readPngHeader(readFileSync(resolve(ASSETS_DIR, "logo-wordmark.png")))
  assert.equal(wordmarkPng.height, 288)
  assert.equal(wordmarkPng.bitDepth, 8)
  assert.equal(wordmarkPng.colorType, 6)
  assert.ok(wordmarkPng.width >= 1200)

  const applePng = readPngHeader(readFileSync(resolve(WEB_ROOT, "app/apple-icon.png")))
  assert.deepEqual(applePng, { width: 180, height: 180, bitDepth: 8, colorType: 2 })

  const ico = readFileSync(resolve(WEB_ROOT, "app/favicon.ico"))
  assert.equal(ico.readUInt16LE(0), 0)
  assert.equal(ico.readUInt16LE(2), 1)
  assert.equal(ico.readUInt16LE(4), 3)
  const sizes = []
  for (let i = 0; i < 3; i++) {
    const base = 6 + i * 16
    const w = ico.readUInt8(base) || 256
    const h = ico.readUInt8(base + 1) || 256
    const bpp = ico.readUInt16LE(base + 6)
    const size = ico.readUInt32LE(base + 8)
    const offset = ico.readUInt32LE(base + 12)
    sizes.push([w, h])
    assert.equal(bpp, 32)
    const entryPng = readPngHeader(ico.subarray(offset, offset + size))
    assert.deepEqual([entryPng.width, entryPng.height, entryPng.colorType], [w, h, 6])
  }
  assert.deepEqual(sizes, [
    [16, 16],
    [32, 32],
    [48, 48],
  ])
})

test("Logo and BrandWordmark components render borderless SVG with semantic tokens and no duplicate DOM ids", () => {
  const logoTsx = readFileSync(resolve(WEB_ROOT, "components/layout/logo.tsx"), "utf8")
  const iconSvg = readFileSync(resolve(WEB_ROOT, "app/icon.svg"), "utf8")
  const defaultCss = readFileSync(resolve(WEB_ROOT, "styles/themes/default.css"), "utf8")
  const tokensCss = readFileSync(resolve(WEB_ROOT, "styles/tokens.css"), "utf8")

  assert.match(logoTsx, /export function Logo\b/)
  assert.match(logoTsx, /export function BrandWordmark\b/)
  assert.match(logoTsx, /viewBox="0 0 256 256"/)
  assert.match(logoTsx, /fill-logo-core/)
  assert.match(logoTsx, /fill-logo-cradle/)
  assert.doesNotMatch(logoTsx, /<rect\b/i)
  assert.doesNotMatch(logoTsx, /fill-logo-surface/)
  assert.doesNotMatch(logoTsx, /\bid="(?:core|cradle)"/)
  assert.doesNotMatch(logoTsx, /fill-logo-cube/)
  assert.doesNotMatch(logoTsx, /#[0-9a-f]{3,8}\b/i)

  const iconPaths = [...iconSvg.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1])
  const componentPaths = [...logoTsx.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1])
  assert.equal(iconPaths.length, 2)
  assert.deepEqual(componentPaths, iconPaths)

  const [lightBlock = "", darkBlock = ""] = defaultCss.split(":root.dark")
  assert.doesNotMatch(defaultCss, /--logo-surface\b/)
  assert.doesNotMatch(defaultCss, /--logo-cube\b|#d92a2f/i)
  assert.match(lightBlock, /--logo-core:\s*#e60023;/)
  assert.match(lightBlock, /--logo-cradle:\s*#0f1014;/)
  assert.match(darkBlock, /--logo-core:\s*#e60023;/)
  assert.match(darkBlock, /--logo-cradle:\s*#ffffff;/)
  assert.doesNotMatch(tokensCss, /--color-logo-surface\b/)
  assert.doesNotMatch(tokensCss, /--color-logo-cube\b/)
  assert.match(tokensCss, /--color-logo-core:\s*var\(--logo-core\);/)
  assert.match(tokensCss, /--color-logo-cradle:\s*var\(--logo-cradle\);/)
})

test("README headers use borderless picture lockups without pill badges", () => {
  for (const file of ["README.md", "README.vi.md", "apps/api/README.md", "apps/web/README.md"]) {
    const md = readFileSync(resolve(REPO_ROOT, file), "utf8")
    assert.match(md, /<picture>/)
    assert.match(md, /<source media="\(prefers-color-scheme: dark\)"/)
    assert.doesNotMatch(md, /logo-wordmark-badge\.svg/)
  }
})
