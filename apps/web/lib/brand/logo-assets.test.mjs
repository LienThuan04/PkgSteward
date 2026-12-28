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

test("app/icon.svg and .github/assets/logo.svg share borderless Steward Cradle geometry and dual-mode Steel Slate docs palette", () => {
  const docsSvg = readFileSync(resolve(ASSETS_DIR, "logo.svg"), "utf8")
  const appSvg = readFileSync(resolve(WEB_ROOT, "app/icon.svg"), "utf8")

  assert.equal(existsSync(resolve(ASSETS_DIR, "logo-dark.svg")), false)

  const extractPaths = (svg) => [...svg.matchAll(/\bd="([^"]+)"/g)].map((m) => m[1])

  for (const svg of [docsSvg, appSvg]) {
    assert.match(svg, /viewBox="0 0 256 256"/)
    assert.doesNotMatch(svg, /<rect\b/i)
    assert.match(svg, /id="core"/)
    assert.match(svg, /id="cradle"/)
    assert.doesNotMatch(svg, /#d92a2f/i)
    assert.doesNotMatch(svg, /stroke-width="40"/)
  }

  const docsPaths = extractPaths(docsSvg)
  assert.equal(docsPaths.length, 2)
  assert.deepEqual(extractPaths(appSvg), docsPaths)

  assert.match(docsSvg, /id="core" fill="#e60023"/)
  assert.match(docsSvg, /id="cradle" fill="#717680"/)
  assert.doesNotMatch(docsSvg, /fill="(?:#0f1014|#ffffff|#f5f5f5)"/i)

  assert.match(appSvg, /id="core" fill="#e60023"/)
  assert.match(appSvg, /id="cradle" fill="#0f1014"/)
  assert.match(appSvg, /@media\s*\(prefers-color-scheme:\s*dark\)/)
  assert.match(appSvg, /#cradle\s*\{\s*fill:\s*#ffffff;\s*\}/)
})

test("wordmark SVG uses borderless Steel Slate + Crimson outlines and dark-only/badge variants are removed", () => {
  assert.equal(existsSync(resolve(ASSETS_DIR, "logo-wordmark-badge.svg")), false)
  assert.equal(existsSync(resolve(ASSETS_DIR, "logo-wordmark-dark.svg")), false)

  const wordmarkSvg = readFileSync(resolve(ASSETS_DIR, "logo-wordmark.svg"), "utf8")
  assert.doesNotMatch(wordmarkSvg, /<text\b/i)
  assert.doesNotMatch(wordmarkSvg, /<rect\b/i)
  assert.match(wordmarkSvg, /viewBox="0 0 638 144"/)
  assert.match(wordmarkSvg, /id="core" fill="#e60023"/)
  assert.match(wordmarkSvg, /id="cradle" fill="#717680"/)
  assert.match(wordmarkSvg, /id="word-pkg" fill="#e60023"/)
  assert.match(wordmarkSvg, /id="word-steward" fill="#717680"/)
  assert.doesNotMatch(wordmarkSvg, /fill="(?:#0f1014|#111111|#f5f5f5|#ffffff)"/i)
})

test("dual-mode docs brand colors meet WCAG contrast across GitHub Light, Dark, Dimmed, and npm", () => {
  const lum = (hex) => {
    const clean = hex.replace(/^#/, "")
    const [r, g, b] = [0, 2, 4].map((i) => {
      const c = parseInt(clean.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a, b) => {
    const la = lum(a)
    const lb = lum(b)
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
  }

  const slate = "#717680"
  const crimson = "#e60023"
  assert.ok(ratio(slate, "#ffffff") >= 4.5, "Steel Slate vs GitHub Light / npm")
  assert.ok(ratio(slate, "#0d1117") >= 4.0, "Steel Slate vs GitHub Dark")
  assert.ok(ratio(slate, "#22272e") >= 3.0, "Steel Slate vs GitHub Dark Dimmed")
  assert.ok(ratio(crimson, "#ffffff") >= 4.5, "Crimson vs GitHub Light / npm")
  assert.ok(ratio(crimson, "#0d1117") >= 3.0, "Crimson vs GitHub Dark")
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

test("README headers use single dual-mode borderless img lockups without picture theme switches", () => {
  const expectations = [
    ["README.md", /\.github\/assets\/logo-wordmark\.svg/],
    ["README.vi.md", /\.github\/assets\/logo-wordmark\.svg/],
    ["apps/api/README.md", /\.\.\/\.\.\/\.github\/assets\/logo\.svg/],
    ["apps/web/README.md", /\.\.\/\.\.\/\.github\/assets\/logo\.svg/],
  ]

  for (const [file, expectedAsset] of expectations) {
    const md = readFileSync(resolve(REPO_ROOT, file), "utf8")
    assert.match(md, expectedAsset, `${file} should reference its single dual-mode logo SVG`)
    assert.doesNotMatch(md, /<picture>/i)
    assert.doesNotMatch(md, /prefers-color-scheme/i)
    assert.doesNotMatch(md, /logo-wordmark-badge\.svg/i)
    assert.doesNotMatch(md, /logo-(?:wordmark-)?dark\.svg/i)
  }
})
