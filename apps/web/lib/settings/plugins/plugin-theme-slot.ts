import type { SettingsSnapshot } from "../types.ts"

export interface ActiveCssThemePlugin {
  pluginId: string
  pluginName: string
  assetPath: string
  version: string
}

export interface ParsedPluginCssTokens {
  light: Record<string, string>
  dark: Record<string, string>
}

export const PLUGIN_THEME_STYLE_ELEMENT_ID = "pkgsteward-plugin-theme-slot"

const ALLOWED_CSS_TOKENS = new Set([
  "--background",
  "--foreground",
  "--body",
  "--ink-soft",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--primary-pressed",
  "--secondary",
  "--secondary-foreground",
  "--secondary-pressed",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--border",
  "--input",
  "--ring",
  "--focus-inner",
  "--radius",
  "--radius-sm",
  "--radius-md",
  "--radius-lg",
  "--radius-xl",
])

const HEX_COLOR_VALUE_REGEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const COLOR_FUNCTION_VALUE_REGEX = /^(?:rgb|rgba|hsl|hsla|oklch)\(\s*[0-9a-zA-Z.,%+\-\s/]{1,64}\s*\)$/
const LENGTH_VALUE_REGEX = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em))$/
const FORBIDDEN_VALUE_FRAGMENT_REGEX = /(?:url\s*\(|@import|expression\s*\(|javascript:|data:|<|>|\{|\}|;|\\|"|'|\/\*|\*\/|\0)/i

export function isSafePluginCssTokenName(name: string): boolean {
  return ALLOWED_CSS_TOKENS.has(name.trim().toLowerCase())
}

export function isSafePluginCssTokenValue(rawValue: string): boolean {
  const trimmed = rawValue.trim()
  if (!trimmed || trimmed.length > 96) return false
  if (FORBIDDEN_VALUE_FRAGMENT_REGEX.test(trimmed)) return false
  return (
    HEX_COLOR_VALUE_REGEX.test(trimmed) ||
    COLOR_FUNCTION_VALUE_REGEX.test(trimmed) ||
    LENGTH_VALUE_REGEX.test(trimmed)
  )
}

function classifySelectorTarget(rawSelector: string): "light" | "dark" | null {
  const compact = rawSelector.replace(/\s+/g, " ").trim()
  if (compact === ":root" || compact === "html") {
    return "light"
  }
  if (compact === ":root.dark" || compact === "html.dark" || compact === ".dark") {
    return "dark"
  }
  return null
}

function parseDeclarationsInto(body: string, target: Record<string, string>): void {
  const declarations = body.split(";")
  for (const decl of declarations) {
    const clean = decl.trim()
    if (!clean) continue
    const colonIdx = clean.indexOf(":")
    if (colonIdx <= 0) continue
    const prop = clean.slice(0, colonIdx).trim().toLowerCase()
    const val = clean.slice(colonIdx + 1).trim()
    if (!isSafePluginCssTokenName(prop) || !isSafePluginCssTokenValue(val)) {
      continue
    }
    target[prop] = val
  }
}

/**
 * Strictly parses whitelisted semantic design tokens from `:root` and `:root.dark`
 * inside a `css-theme` plugin stylesheet, stripping comments and rejecting unsafe CSS.
 */
export function parseSafePluginCssTokens(rawCss: string): ParsedPluginCssTokens {
  const light: Record<string, string> = {}
  const dark: Record<string, string> = {}
  if (typeof rawCss !== "string" || !rawCss.trim() || rawCss.length > 128 * 1024) {
    return { light, dark }
  }

  const strippedComments = rawCss.replace(/\/\*[\s\S]*?\*\//g, " ")
  const blockRegex = /([^{}]+)\{([^{}]*)\}/g
  let match: RegExpExecArray | null
  while ((match = blockRegex.exec(strippedComments)) !== null) {
    const rawSelectors = match[1] ?? ""
    const blockBody = match[2] ?? ""
    if (/[@<>]/.test(rawSelectors)) continue

    for (const part of rawSelectors.split(",")) {
      const target = classifySelectorTarget(part)
      if (!target) continue
      parseDeclarationsInto(blockBody, target === "light" ? light : dark)
    }
  }

  return { light, dark }
}

function serializeTokenEntries(tokens: Record<string, string>): string {
  return Object.entries(tokens)
    .map(([key, value]) => `  ${key}: ${value};`)
    .join("\n")
}

/** Builds clean scoped CSS overriding `:root[data-theme]:not(.dark)` / `:root[data-theme].dark` tokens only. */
export function buildSafePluginThemeStyleText(parsed: ParsedPluginCssTokens): string {
  const blocks: string[] = []
  const lightKeys = Object.keys(parsed.light)
  const darkKeys = Object.keys(parsed.dark)
  if (lightKeys.length > 0) {
    blocks.push(`:root[data-theme]:not(.dark) {\n${serializeTokenEntries(parsed.light)}\n}`)
  }
  if (darkKeys.length > 0) {
    blocks.push(`:root[data-theme].dark {\n${serializeTokenEntries(parsed.dark)}\n}`)
  }
  return blocks.join("\n\n")
}

/** Resolves the active `css-theme` plugin when plugins & local discovery are enabled. */
export function resolveActiveCssThemePlugin(
  snapshot: SettingsSnapshot | null
): ActiveCssThemePlugin | null {
  if (
    !snapshot ||
    !snapshot.document.plugins.enabled ||
    !snapshot.document.plugins.allowLocalPlugins
  ) {
    return null
  }

  const entries = snapshot.document.plugins.entries
  for (const plugin of snapshot.plugins.discovered) {
    const enabled = entries[plugin.id]?.enabled ?? plugin.enabled
    if (!enabled) continue
    if (!plugin.capabilities.includes("theme-preset")) continue
    if (plugin.entry.kind !== "css-theme" || !plugin.entry.file) continue
    return {
      pluginId: plugin.id,
      pluginName: plugin.name,
      assetPath: plugin.entry.file,
      version: plugin.version,
    }
  }
  return null
}
