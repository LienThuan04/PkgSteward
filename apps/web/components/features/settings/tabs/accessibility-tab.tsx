"use client"

import { useCallback, useId } from "react"
import {
  AccessibilityIcon,
  CheckIcon,
  ContrastIcon,
  KeyboardIcon,
  NavigationIcon,
  RotateCcwIcon,
} from "lucide-react"
import { useTranslations } from "next-intl"

import { useSettings } from "@/components/settings/settings-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  ACCESSIBILITY_PRESETS,
  DEFAULT_ACCESSIBILITY_PATCH,
  detectActiveAccessibilityPreset,
  isDefaultAccessibility,
} from "@/lib/settings/accessibility/accessibility-presets"
import {
  FOCUS_RING_STYLES,
  FONT_SCALES,
  LINE_HEIGHTS,
  REDUCED_MOTION_MODES,
  REDUCE_TRANSPARENCY_MODES,
} from "@/lib/settings/appearance/appearance-prefs"
import type {
  AppearanceSettings,
  SettingsFocusRingStyle,
  SettingsFontScale,
  SettingsLineHeight,
  SettingsReduceTransparency,
  SettingsReducedMotion,
} from "@/lib/settings/types"
import { cn } from "@/lib/utils"

/**
 * Dedicated Basic-mode Accessibility tab covering quick 1-click presets, vision & contrast,
 * motion/focus ergonomics, and contextual breadcrumb navigation.
 */
export function AccessibilityTab({
  onOpenShortcuts,
}: {
  onOpenShortcuts?: () => void
}) {
  const t = useTranslations("settings.accessibility")
  const tAppearance = useTranslations("settings.appearance")
  const { appearance, updatePreferences, openSettings } = useSettings()
  const baseId = useId()
  const transparencyLabelId = `${baseId}-reduce-transparency`
  const fontScaleLabelId = `${baseId}-font-scale`
  const lineHeightLabelId = `${baseId}-line-height`
  const motionLabelId = `${baseId}-reduced-motion`
  const focusRingLabelId = `${baseId}-focus-ring`

  const patchAppearance = useCallback(
    (patch: Partial<AppearanceSettings>) => {
      void updatePreferences({ appearance: patch })
    },
    [updatePreferences]
  )

  const activePreset = detectActiveAccessibilityPreset(appearance)
  const isDefault = isDefaultAccessibility(appearance)

  const handleOpenShortcuts = () => {
    if (onOpenShortcuts) {
      onOpenShortcuts()
      return
    }
    openSettings({ tab: "shortcuts" })
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Presets & Quick Preview */}
      <Card data-settings-section="accessibility.presets">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AccessibilityIcon className="size-5 text-primary" aria-hidden />
              <CardTitle>{t("presetsTitle")}</CardTitle>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={activePreset === "default" ? "secondary" : "success"}>
                {activePreset === "custom"
                  ? t("customActiveBadge")
                  : t(`presets.${activePreset}.title`)}
              </Badge>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={isDefault}
                onClick={() => patchAppearance(DEFAULT_ACCESSIBILITY_PATCH)}
              >
                <RotateCcwIcon className="size-4" aria-hidden />
                {t("resetCta")}
              </Button>
            </div>
          </div>
          <CardDescription>{t("presetsDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {ACCESSIBILITY_PRESETS.map((preset) => {
              const selected = activePreset === preset.id
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => patchAppearance(preset.patch)}
                  className={cn(
                    "flex flex-col justify-between gap-2 rounded-md border p-3.5 text-left transition-colors focus-ring",
                    selected
                      ? "border-primary bg-primary/5 ring-1 ring-primary"
                      : "border-border bg-background hover:bg-muted/50"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-body-sm font-semibold text-foreground">
                      {t(`presets.${preset.id}.title`)}
                    </span>
                    {selected && <CheckIcon className="size-4 shrink-0 text-primary" aria-hidden />}
                  </div>
                  <p className="text-caption text-muted-foreground">
                    {t(`presets.${preset.id}.description`)}
                  </p>
                </button>
              )
            })}
          </div>

          <div
            data-slot="glass-preview-panel"
            className="flex flex-col gap-3 rounded-md border border-border bg-background p-4"
          >
            <div className="flex flex-col gap-1">
              <span className="text-body-sm font-semibold text-foreground">
                {t("previewTitle")}
              </span>
              <p className="text-body-sm text-muted-foreground">
                {t("previewSampleText")}{" "}
                <a
                  href="#accessibility-preview-link"
                  onClick={(event) => event.preventDefault()}
                  className="rounded-xs text-ink-soft transition-colors hover:text-foreground focus-ring"
                >
                  {t("previewSampleLink")}
                </a>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="secondary">
                {t("previewSecondaryBtn")}
              </Button>
              <Button type="button" size="sm">
                {t("previewPrimaryBtn")}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Vision, Contrast & Readability */}
      <Card data-settings-section="accessibility.vision">
        <CardHeader>
          <div className="flex items-center gap-2">
            <ContrastIcon className="size-5 text-primary" aria-hidden />
            <CardTitle>{t("visionTitle")}</CardTitle>
          </div>
          <CardDescription>{t("visionDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Label id={transparencyLabelId}>{t("reduceTransparencyLabel")}</Label>
            <ToggleGroup
              type="single"
              aria-labelledby={transparencyLabelId}
              value={appearance.reduceTransparency}
              onValueChange={(val) => {
                if (val && REDUCE_TRANSPARENCY_MODES.includes(val as SettingsReduceTransparency)) {
                  patchAppearance({ reduceTransparency: val as SettingsReduceTransparency })
                }
              }}
            >
              {REDUCE_TRANSPARENCY_MODES.map((mode) => (
                <ToggleGroupItem key={mode} value={mode}>
                  {t(`transparencyModes.${mode}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <p className="text-caption text-muted-foreground">{t("reduceTransparencyDesc")}</p>
          </div>

          <div className="flex flex-col gap-3">
            <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background p-3 select-none">
              <Checkbox
                checked={appearance.highContrastBorders}
                onCheckedChange={(val) => patchAppearance({ highContrastBorders: val === true })}
              />
              <div className="flex flex-col gap-0.5">
                <span className="text-body-sm font-medium text-foreground">
                  {t("highContrastBordersLabel")}
                </span>
                <span className="text-caption text-muted-foreground">
                  {t("highContrastBordersDesc")}
                </span>
              </div>
            </label>

            <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background p-3 select-none">
              <Checkbox
                checked={appearance.underlineLinks}
                onCheckedChange={(val) => patchAppearance({ underlineLinks: val === true })}
              />
              <div className="flex flex-col gap-0.5">
                <span className="text-body-sm font-medium text-foreground">
                  {t("underlineLinksLabel")}
                </span>
                <span className="text-caption text-muted-foreground">
                  {t("underlineLinksDesc")}
                </span>
              </div>
            </label>

            <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background p-3 select-none">
              <Checkbox
                checked={appearance.readableSpacing}
                onCheckedChange={(val) => patchAppearance({ readableSpacing: val === true })}
              />
              <div className="flex flex-col gap-0.5">
                <span className="text-body-sm font-medium text-foreground">
                  {t("readableSpacingLabel")}
                </span>
                <span className="text-caption text-muted-foreground">
                  {t("readableSpacingDesc")}
                </span>
              </div>
            </label>
          </div>

          <div className="flex flex-col gap-2">
            <Label id={fontScaleLabelId}>{tAppearance("fontScaleLabel")}</Label>
            <ToggleGroup
              type="single"
              aria-labelledby={fontScaleLabelId}
              value={String(appearance.fontScale)}
              onValueChange={(val) => {
                const parsed = Number(val)
                if (val && FONT_SCALES.includes(parsed as SettingsFontScale)) {
                  patchAppearance({ fontScale: parsed as SettingsFontScale })
                }
              }}
            >
              {FONT_SCALES.map((scale) => (
                <ToggleGroupItem key={scale} value={String(scale)}>
                  {scale}%
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          <div className="flex flex-col gap-2">
            <Label id={lineHeightLabelId}>{tAppearance("lineHeightLabel")}</Label>
            <ToggleGroup
              type="single"
              aria-labelledby={lineHeightLabelId}
              value={appearance.lineHeight}
              onValueChange={(val) => {
                if (val && LINE_HEIGHTS.includes(val as SettingsLineHeight)) {
                  patchAppearance({ lineHeight: val as SettingsLineHeight })
                }
              }}
            >
              {LINE_HEIGHTS.map((lh) => (
                <ToggleGroupItem key={lh} value={lh}>
                  {tAppearance(`lineHeights.${lh}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        </CardContent>
      </Card>

      {/* Motion, Focus & Pointer Targets */}
      <Card data-settings-section="accessibility.motionAndFocus">
        <CardHeader>
          <CardTitle>{t("motionAndFocusTitle")}</CardTitle>
          <CardDescription>{t("motionAndFocusDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Label id={motionLabelId}>{t("reducedMotionLabel")}</Label>
            <ToggleGroup
              type="single"
              aria-labelledby={motionLabelId}
              value={appearance.reducedMotion}
              onValueChange={(val) => {
                if (val && REDUCED_MOTION_MODES.includes(val as SettingsReducedMotion)) {
                  patchAppearance({ reducedMotion: val as SettingsReducedMotion })
                }
              }}
            >
              {REDUCED_MOTION_MODES.map((motion) => (
                <ToggleGroupItem key={motion} value={motion}>
                  {t(`motions.${motion}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          <div className="flex flex-col gap-2">
            <Label id={focusRingLabelId}>{t("focusRingStyleLabel")}</Label>
            <ToggleGroup
              type="single"
              aria-labelledby={focusRingLabelId}
              value={appearance.focusRingStyle}
              onValueChange={(val) => {
                if (val && FOCUS_RING_STYLES.includes(val as SettingsFocusRingStyle)) {
                  patchAppearance({ focusRingStyle: val as SettingsFocusRingStyle })
                }
              }}
            >
              {FOCUS_RING_STYLES.map((style) => (
                <ToggleGroupItem key={style} value={style}>
                  {t(`focusRingStyles.${style}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <p className="text-caption text-muted-foreground">{t("focusRingStyleDesc")}</p>
          </div>

          <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background p-3 select-none">
            <Checkbox
              checked={appearance.largeTargets}
              onCheckedChange={(val) => patchAppearance({ largeTargets: val === true })}
            />
            <div className="flex flex-col gap-0.5">
              <span className="text-body-sm font-medium text-foreground">
                {t("largeTargetsLabel")}
              </span>
              <span className="text-caption text-muted-foreground">{t("largeTargetsDesc")}</span>
            </div>
          </label>
        </CardContent>
      </Card>

      {/* Navigation & Keyboard Orientation */}
      <Card data-settings-section="accessibility.navigation">
        <CardHeader>
          <div className="flex items-center gap-2">
            <NavigationIcon className="size-5 text-primary" aria-hidden />
            <CardTitle>{t("navigationTitle")}</CardTitle>
          </div>
          <CardDescription>{t("navigationDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background p-3 select-none">
            <Checkbox
              checked={appearance.showBreadcrumbs}
              onCheckedChange={(val) => patchAppearance({ showBreadcrumbs: val === true })}
            />
            <div className="flex flex-col gap-0.5">
              <span className="text-body-sm font-medium text-foreground">
                {t("showBreadcrumbsLabel")}
              </span>
              <span className="text-caption text-muted-foreground">
                {t("showBreadcrumbsDesc")}
              </span>
            </div>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-background p-3.5">
            <div className="flex flex-col gap-0.5">
              <span className="text-body-sm font-medium text-foreground">
                {t("shortcutsCalloutTitle")}
              </span>
              <span className="text-caption text-muted-foreground">
                {t("shortcutsCalloutDesc")}
              </span>
            </div>
            <Button type="button" size="sm" variant="secondary" onClick={handleOpenShortcuts}>
              <KeyboardIcon className="size-4" aria-hidden />
              {t("openShortcutsCta")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
