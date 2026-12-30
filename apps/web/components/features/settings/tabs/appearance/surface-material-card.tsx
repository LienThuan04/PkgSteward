"use client"

import {
  CheckIcon,
  DropletsIcon,
  LayersIcon,
  RotateCcwIcon,
  SparklesIcon,
  SunIcon,
} from "lucide-react"
import { memo, useState } from "react"
import { useTranslations } from "next-intl"

import { UnitNumberInput } from "@/components/features/settings/unit-number-input"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import {
  SURFACE_BLUR_BOUNDS,
  SURFACE_OPACITY_BOUNDS,
  SURFACE_SATURATION_BOUNDS,
  SURFACE_STYLES,
  SURFACE_STYLE_PRESETS,
} from "@/lib/settings/appearance/appearance-prefs"
import type { ScheduleUpdateOptions } from "@/lib/settings/state/preferences-coordinator"
import { validateSurfaceGlassDraft } from "@/lib/settings/validation/settings-validation"
import type { AppearanceSettings, SettingsSurfaceStyle } from "@/lib/settings/types"
import { cn } from "@/lib/utils"
import { isRangeCommitKey, parseIntInBounds, rangeProgressStyle } from "./range-helpers"

export const SurfaceMaterialCard = memo(function SurfaceMaterialCard({
  appearance,
  advancedMode,
  onPatchAppearance,
  onFlushPreferences,
}: {
  appearance: AppearanceSettings
  advancedMode: boolean
  onPatchAppearance: (patch: Partial<AppearanceSettings>, options?: ScheduleUpdateOptions) => void
  onFlushPreferences: () => void
}) {
  const t = useTranslations("settings.appearance")
  const tVal = useTranslations("settings.validation")

  const isSolid = appearance.surfaceStyle === "solid"
  const propSig = `${appearance.surfaceStyle}|${appearance.surfaceOpacity}|${appearance.surfaceBlurPx}|${appearance.surfaceSaturation}`
  const [focusedField, setFocusedField] = useState<"opacity" | "blur" | "saturation" | null>(null)
  const [opacityDraft, setOpacityDraft] = useState(String(appearance.surfaceOpacity))
  const [blurDraft, setBlurDraft] = useState(String(appearance.surfaceBlurPx))
  const [saturationDraft, setSaturationDraft] = useState(String(appearance.surfaceSaturation))
  const [dragState, setDragState] = useState<{
    sig: string
    opacity?: number
    blur?: number
    saturation?: number
  } | null>(null)

  const activeDrag = dragState && dragState.sig === propSig ? dragState : null
  const opacityInput =
    focusedField === "opacity"
      ? opacityDraft
      : String(activeDrag?.opacity ?? appearance.surfaceOpacity)
  const blurInput =
    focusedField === "blur" ? blurDraft : String(activeDrag?.blur ?? appearance.surfaceBlurPx)
  const saturationInput =
    focusedField === "saturation"
      ? saturationDraft
      : String(activeDrag?.saturation ?? appearance.surfaceSaturation)

  const opacityNum = parseIntInBounds(
    opacityInput,
    SURFACE_OPACITY_BOUNDS.min,
    SURFACE_OPACITY_BOUNDS.max,
    appearance.surfaceOpacity
  )
  const blurNum = parseIntInBounds(
    blurInput,
    SURFACE_BLUR_BOUNDS.min,
    SURFACE_BLUR_BOUNDS.max,
    appearance.surfaceBlurPx
  )
  const saturationNum = parseIntInBounds(
    saturationInput,
    SURFACE_SATURATION_BOUNDS.min,
    SURFACE_SATURATION_BOUNDS.max,
    appearance.surfaceSaturation
  )

  const glassErrors = validateSurfaceGlassDraft({
    surfaceOpacity: opacityInput,
    surfaceBlurPx: blurInput,
    surfaceSaturation: saturationInput,
  })
  const hasErrors = Object.keys(glassErrors).length > 0

  const renderPresetIcon = (style: SettingsSurfaceStyle) => {
    switch (style) {
      case "solid":
        return <LayersIcon className="size-4 shrink-0 text-primary" aria-hidden />
      case "frosted":
        return <SunIcon className="size-4 shrink-0 text-primary" aria-hidden />
      case "liquid-glass":
        return <DropletsIcon className="size-4 shrink-0 text-primary" aria-hidden />
      case "crystal":
        return <SparklesIcon className="size-4 shrink-0 text-primary" aria-hidden />
    }
  }

  const handleAdvancedSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (isSolid || hasErrors) return
    setDragState(null)
    onPatchAppearance({
      surfaceOpacity: Number(opacityInput.trim()),
      surfaceBlurPx: Number(blurInput.trim()),
      surfaceSaturation: Number(saturationInput.trim()),
      surfaceSpecularBorder: appearance.surfaceSpecularBorder,
    })
    onFlushPreferences()
  }

  const commitDrag = () => {
    setDragState(null)
    onFlushPreferences()
  }

  return (
    <Card data-settings-section="appearance.surface">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <DropletsIcon className="size-5 text-primary" aria-hidden />
            <CardTitle>{t("surfaceSectionTitle")}</CardTitle>
          </div>
          <Badge variant={isSolid ? "secondary" : "success"}>
            {t(`surfaceStyles.${appearance.surfaceStyle}`)} · {opacityNum}%
          </Badge>
        </div>
        <CardDescription>{t("surfaceSectionDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {SURFACE_STYLES.map((style) => {
            const preset = SURFACE_STYLE_PRESETS[style]
            const selected = appearance.surfaceStyle === style
            return (
              <button
                key={style}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setFocusedField(null)
                  setDragState(null)
                  onPatchAppearance({
                    surfaceStyle: style,
                    ...preset,
                  })
                }}
                className={cn(
                  "flex flex-col justify-between gap-2 rounded-md border p-3.5 text-left transition-colors focus-ring",
                  selected
                    ? "border-primary bg-primary/5 ring-1 ring-primary"
                    : "border-border bg-background hover:bg-muted/50"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {renderPresetIcon(style)}
                    <span className="text-body-sm font-semibold text-foreground">
                      {t(`surfaceStyles.${style}`)}
                    </span>
                  </div>
                  {selected && <CheckIcon className="size-4 shrink-0 text-primary" aria-hidden />}
                </div>
                <p className="text-caption text-muted-foreground">
                  {t(`surfaceStyleDescs.${style}`)}
                </p>
                <span className="font-mono text-caption text-muted-foreground">
                  {t("surfacePresetSummary", {
                    opacity: preset.surfaceOpacity,
                    blur: preset.surfaceBlurPx,
                  })}
                </span>
              </button>
            )
          })}
        </div>

        {isSolid ? (
          <p className="rounded-md border border-border bg-muted/40 p-3 text-caption text-muted-foreground">
            {t("surfaceSolidHint")}
          </p>
        ) : (
          <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-4">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="surface-opacity-slider">{t("surfaceOpacityLabel")}</Label>
              <Badge variant="outline" className="font-mono tabular-nums">
                {opacityNum} %
              </Badge>
            </div>
            <input
              id="surface-opacity-slider"
              type="range"
              className="app-range-slider h-2 w-full rounded-full"
              style={rangeProgressStyle(
                opacityNum,
                SURFACE_OPACITY_BOUNDS.min,
                SURFACE_OPACITY_BOUNDS.max
              )}
              min={SURFACE_OPACITY_BOUNDS.min}
              max={SURFACE_OPACITY_BOUNDS.max}
              step={1}
              value={opacityNum}
              onChange={(e) => {
                const next = Number(e.target.value)
                setOpacityDraft(String(next))
                setDragState({ ...activeDrag, sig: propSig, opacity: next })
                onPatchAppearance({ surfaceOpacity: next }, { debounceMs: 300, deferReactState: true })
              }}
              onPointerUp={commitDrag}
              onTouchEnd={commitDrag}
              onKeyUp={(e) => {
                if (isRangeCommitKey(e.key)) {
                  commitDrag()
                }
              }}
              onBlur={commitDrag}
            />
            <div className="flex items-center justify-between text-caption text-muted-foreground">
              <span>{t("surfaceOpacityMinLabel")}</span>
              <span>{t("surfaceOpacityMaxLabel")}</span>
            </div>
          </div>
        )}

        {advancedMode && (
          <form
            noValidate
            onSubmit={handleAdvancedSubmit}
            className={cn(
              "flex flex-col gap-4 rounded-md border border-border bg-background p-4",
              isSolid && "opacity-60"
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-body-sm font-semibold text-foreground">
                {t("surfaceTuningTitle")}
              </span>
              {isSolid && (
                <span className="text-caption text-muted-foreground">
                  {t("surfaceSolidDisabledHint")}
                </span>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="surface-opacity-num">{t("surfaceOpacityLabel")}</Label>
                <UnitNumberInput
                  id="surface-opacity-num"
                  type="number"
                  min={SURFACE_OPACITY_BOUNDS.min}
                  max={SURFACE_OPACITY_BOUNDS.max}
                  step={1}
                  unit="%"
                  hint={`${SURFACE_OPACITY_BOUNDS.min}–${SURFACE_OPACITY_BOUNDS.max} %`}
                  disabled={isSolid}
                  value={opacityInput}
                  onFocus={() => {
                    setOpacityDraft(String(opacityNum))
                    setFocusedField("opacity")
                  }}
                  onChange={(e) => {
                    const raw = e.target.value
                    setOpacityDraft(raw)
                    const parsed = Number(raw.trim())
                    if (
                      Number.isSafeInteger(parsed) &&
                      parsed >= SURFACE_OPACITY_BOUNDS.min &&
                      parsed <= SURFACE_OPACITY_BOUNDS.max
                    ) {
                      onPatchAppearance(
                        { surfaceOpacity: parsed },
                        { debounceMs: 250, deferReactState: true }
                      )
                    }
                  }}
                  onBlur={() => {
                    setFocusedField(null)
                    commitDrag()
                  }}
                  error={glassErrors.surfaceOpacity ? tVal(glassErrors.surfaceOpacity) : null}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="surface-blur-num">{t("surfaceBlurLabel")}</Label>
                <UnitNumberInput
                  id="surface-blur-num"
                  type="number"
                  min={SURFACE_BLUR_BOUNDS.min}
                  max={SURFACE_BLUR_BOUNDS.max}
                  step={1}
                  unit="px"
                  hint={`${SURFACE_BLUR_BOUNDS.min}–${SURFACE_BLUR_BOUNDS.max} px`}
                  disabled={isSolid}
                  value={blurInput}
                  onFocus={() => {
                    setBlurDraft(String(blurNum))
                    setFocusedField("blur")
                  }}
                  onChange={(e) => {
                    const raw = e.target.value
                    setBlurDraft(raw)
                    const parsed = Number(raw.trim())
                    if (
                      Number.isSafeInteger(parsed) &&
                      parsed >= SURFACE_BLUR_BOUNDS.min &&
                      parsed <= SURFACE_BLUR_BOUNDS.max
                    ) {
                      onPatchAppearance(
                        { surfaceBlurPx: parsed },
                        { debounceMs: 250, deferReactState: true }
                      )
                    }
                  }}
                  onBlur={() => {
                    setFocusedField(null)
                    commitDrag()
                  }}
                  error={glassErrors.surfaceBlurPx ? tVal(glassErrors.surfaceBlurPx) : null}
                />
                <input
                  type="range"
                  aria-label={t("surfaceBlurLabel")}
                  className="app-range-slider h-2 w-full rounded-full"
                  style={rangeProgressStyle(blurNum, SURFACE_BLUR_BOUNDS.min, SURFACE_BLUR_BOUNDS.max)}
                  min={SURFACE_BLUR_BOUNDS.min}
                  max={SURFACE_BLUR_BOUNDS.max}
                  step={1}
                  disabled={isSolid}
                  value={blurNum}
                  onChange={(e) => {
                    const next = Number(e.target.value)
                    setBlurDraft(String(next))
                    setDragState({ ...activeDrag, sig: propSig, blur: next })
                    onPatchAppearance(
                      { surfaceBlurPx: next },
                      { debounceMs: 300, deferReactState: true }
                    )
                  }}
                  onPointerUp={commitDrag}
                  onTouchEnd={commitDrag}
                  onKeyUp={(e) => {
                    if (isRangeCommitKey(e.key)) {
                      commitDrag()
                    }
                  }}
                  onBlur={commitDrag}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="surface-saturation-num">{t("surfaceSaturationLabel")}</Label>
                <UnitNumberInput
                  id="surface-saturation-num"
                  type="number"
                  min={SURFACE_SATURATION_BOUNDS.min}
                  max={SURFACE_SATURATION_BOUNDS.max}
                  step={5}
                  unit="%"
                  hint={`${SURFACE_SATURATION_BOUNDS.min}–${SURFACE_SATURATION_BOUNDS.max} %`}
                  disabled={isSolid}
                  value={saturationInput}
                  onFocus={() => {
                    setSaturationDraft(String(saturationNum))
                    setFocusedField("saturation")
                  }}
                  onChange={(e) => {
                    const raw = e.target.value
                    setSaturationDraft(raw)
                    const parsed = Number(raw.trim())
                    if (
                      Number.isSafeInteger(parsed) &&
                      parsed >= SURFACE_SATURATION_BOUNDS.min &&
                      parsed <= SURFACE_SATURATION_BOUNDS.max
                    ) {
                      onPatchAppearance(
                        { surfaceSaturation: parsed },
                        { debounceMs: 250, deferReactState: true }
                      )
                    }
                  }}
                  onBlur={() => {
                    setFocusedField(null)
                    commitDrag()
                  }}
                  error={glassErrors.surfaceSaturation ? tVal(glassErrors.surfaceSaturation) : null}
                />
                <input
                  type="range"
                  aria-label={t("surfaceSaturationLabel")}
                  className="app-range-slider h-2 w-full rounded-full"
                  style={rangeProgressStyle(
                    saturationNum,
                    SURFACE_SATURATION_BOUNDS.min,
                    SURFACE_SATURATION_BOUNDS.max
                  )}
                  min={SURFACE_SATURATION_BOUNDS.min}
                  max={SURFACE_SATURATION_BOUNDS.max}
                  step={5}
                  disabled={isSolid}
                  value={saturationNum}
                  onChange={(e) => {
                    const next = Number(e.target.value)
                    setSaturationDraft(String(next))
                    setDragState({ ...activeDrag, sig: propSig, saturation: next })
                    onPatchAppearance(
                      { surfaceSaturation: next },
                      { debounceMs: 300, deferReactState: true }
                    )
                  }}
                  onPointerUp={commitDrag}
                  onTouchEnd={commitDrag}
                  onKeyUp={(e) => {
                    if (isRangeCommitKey(e.key)) {
                      commitDrag()
                    }
                  }}
                  onBlur={commitDrag}
                />
              </div>
            </div>

            <label
              className={cn(
                "flex items-center gap-3 rounded-md border border-border bg-card/40 p-3 select-none",
                isSolid ? "cursor-not-allowed" : "cursor-pointer"
              )}
            >
              <Checkbox
                disabled={isSolid}
                checked={appearance.surfaceSpecularBorder}
                onCheckedChange={(val) => {
                  if (isSolid) return
                  onPatchAppearance({ surfaceSpecularBorder: val === true })
                }}
              />
              <div className="flex flex-col gap-0.5">
                <span className="text-body-sm font-medium text-foreground">
                  {t("surfaceSpecularLabel")}
                </span>
                <span className="text-caption text-muted-foreground">
                  {t("surfaceSpecularDesc")}
                </span>
              </div>
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={isSolid}
                onClick={() => {
                  setFocusedField(null)
                  setDragState(null)
                  onPatchAppearance({ ...SURFACE_STYLE_PRESETS[appearance.surfaceStyle] })
                }}
              >
                <RotateCcwIcon className="size-4" aria-hidden />
                {t("surfaceResetPresetCta")}
              </Button>
              <Button type="submit" size="sm" variant="secondary" disabled={isSolid || hasErrors}>
                {t("surfaceApplyTuningCta")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  )
})
