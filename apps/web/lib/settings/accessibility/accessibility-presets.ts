import type { AppearanceSettings } from "../types.ts"

export type AccessibilityPresetId =
  | "default"
  | "easy-reading"
  | "low-stimulation"
  | "keyboard-first"

export type AccessibilityPatch = Pick<
  AppearanceSettings,
  | "reducedMotion"
  | "reduceTransparency"
  | "highContrastBorders"
  | "focusRingStyle"
  | "underlineLinks"
  | "largeTargets"
  | "readableSpacing"
  | "showBreadcrumbs"
  | "fontScale"
  | "lineHeight"
>

export interface AccessibilityPresetDefinition {
  id: AccessibilityPresetId
  patch: Readonly<AccessibilityPatch>
}

export const DEFAULT_ACCESSIBILITY_PATCH: Readonly<AccessibilityPatch> = {
  reducedMotion: "system",
  reduceTransparency: "system",
  highContrastBorders: false,
  focusRingStyle: "default",
  underlineLinks: false,
  largeTargets: false,
  readableSpacing: false,
  showBreadcrumbs: false,
  fontScale: 100,
  lineHeight: "normal",
}

export const ACCESSIBILITY_PRESETS: readonly AccessibilityPresetDefinition[] = [
  {
    id: "default",
    patch: DEFAULT_ACCESSIBILITY_PATCH,
  },
  {
    id: "easy-reading",
    patch: {
      ...DEFAULT_ACCESSIBILITY_PATCH,
      fontScale: 110,
      lineHeight: "relaxed",
      readableSpacing: true,
      underlineLinks: true,
      highContrastBorders: true,
      reduceTransparency: "reduce",
    },
  },
  {
    id: "low-stimulation",
    patch: {
      ...DEFAULT_ACCESSIBILITY_PATCH,
      reducedMotion: "reduce",
      reduceTransparency: "reduce",
      highContrastBorders: true,
      focusRingStyle: "enhanced",
    },
  },
  {
    id: "keyboard-first",
    patch: {
      ...DEFAULT_ACCESSIBILITY_PATCH,
      focusRingStyle: "enhanced",
      underlineLinks: true,
      largeTargets: true,
      showBreadcrumbs: true,
      highContrastBorders: true,
    },
  },
]

const ACCESSIBILITY_KEYS = Object.keys(DEFAULT_ACCESSIBILITY_PATCH) as Array<keyof AccessibilityPatch>

function matchesPatch(appearance: AppearanceSettings, patch: Readonly<AccessibilityPatch>): boolean {
  return ACCESSIBILITY_KEYS.every((key) => appearance[key] === patch[key])
}

/**
 * Returns the matching accessibility preset ID or `"custom"` if user overrides diverge.
 */
export function detectActiveAccessibilityPreset(
  appearance: AppearanceSettings
): AccessibilityPresetId | "custom" {
  for (const preset of ACCESSIBILITY_PRESETS) {
    if (matchesPatch(appearance, preset.patch)) {
      return preset.id
    }
  }
  return "custom"
}

/**
 * Checks whether all accessibility preferences match their initial defaults.
 */
export function isDefaultAccessibility(appearance: AppearanceSettings): boolean {
  return matchesPatch(appearance, DEFAULT_ACCESSIBILITY_PATCH)
}
