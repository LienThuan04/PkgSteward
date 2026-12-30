"use client"

import { memo, useState } from "react"
import { useTranslations } from "next-intl"

import { UnitNumberInput } from "@/components/features/settings/unit-number-input"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { DEFAULT_WALLPAPER_BLUR_PX } from "@/lib/settings/appearance/wallpaper-presets"
import type { ScheduleUpdateOptions } from "@/lib/settings/state/preferences-coordinator"
import { WALLPAPER_BOUNDS, validateWallpaperTuningDraft } from "@/lib/settings/validation/settings-validation"
import type { PrimitiveConfigValue } from "@/lib/settings/types"
import { parseIntInBounds } from "./range-helpers"

export type WallpaperTuningPayload = {
  blurPx: number
  dimOpacity: number
  surfaceOpacity: number
  speed: number
  pauseWhenHidden: boolean
}

export const WallpaperTuningForm = memo(function WallpaperTuningForm({
  wpConfig,
  onSave,
  onFlush,
}: {
  wpConfig: Record<string, PrimitiveConfigValue>
  onSave: (tuning: WallpaperTuningPayload, options?: ScheduleUpdateOptions) => void
  onFlush: () => void
}) {
  const t = useTranslations("settings.appearance")
  const tVal = useTranslations("settings.validation")

  const savedBlur = parseIntInBounds(
    String(wpConfig.blurPx ?? DEFAULT_WALLPAPER_BLUR_PX),
    WALLPAPER_BOUNDS.blurPx.min,
    WALLPAPER_BOUNDS.blurPx.max,
    DEFAULT_WALLPAPER_BLUR_PX
  )
  const savedDim = parseIntInBounds(
    String(wpConfig.dimOpacity ?? 30),
    WALLPAPER_BOUNDS.dimOpacity.min,
    WALLPAPER_BOUNDS.dimOpacity.max,
    30
  )
  const savedSurface = parseIntInBounds(
    String(wpConfig.surfaceOpacity ?? 86),
    WALLPAPER_BOUNDS.surfaceOpacity.min,
    WALLPAPER_BOUNDS.surfaceOpacity.max,
    86
  )
  const savedSpeed = parseIntInBounds(
    String(wpConfig.speed ?? 100),
    WALLPAPER_BOUNDS.speed.min,
    WALLPAPER_BOUNDS.speed.max,
    100
  )
  const savedPauseHidden = wpConfig.pauseWhenHidden !== false

  const [focusedField, setFocusedField] = useState<"blur" | "dim" | "surface" | "speed" | null>(null)
  const [blurDraft, setBlurDraft] = useState(String(savedBlur))
  const [dimDraft, setDimDraft] = useState(String(savedDim))
  const [surfaceDraft, setSurfaceDraft] = useState(String(savedSurface))
  const [speedDraft, setSpeedDraft] = useState(String(savedSpeed))

  const blurValue = focusedField === "blur" ? blurDraft : String(savedBlur)
  const dimValue = focusedField === "dim" ? dimDraft : String(savedDim)
  const surfaceValue = focusedField === "surface" ? surfaceDraft : String(savedSurface)
  const speedValue = focusedField === "speed" ? speedDraft : String(savedSpeed)

  const fieldErrors = validateWallpaperTuningDraft({
    blurPx: blurValue,
    dimOpacity: dimValue,
    surfaceOpacity: surfaceValue,
    speed: speedValue,
  })
  const hasErrors = Object.keys(fieldErrors).length > 0

  const buildCurrentTuning = (overrides: Partial<WallpaperTuningPayload> = {}): WallpaperTuningPayload => ({
    blurPx: parseIntInBounds(
      blurValue,
      WALLPAPER_BOUNDS.blurPx.min,
      WALLPAPER_BOUNDS.blurPx.max,
      savedBlur
    ),
    dimOpacity: parseIntInBounds(
      dimValue,
      WALLPAPER_BOUNDS.dimOpacity.min,
      WALLPAPER_BOUNDS.dimOpacity.max,
      savedDim
    ),
    surfaceOpacity: parseIntInBounds(
      surfaceValue,
      WALLPAPER_BOUNDS.surfaceOpacity.min,
      WALLPAPER_BOUNDS.surfaceOpacity.max,
      savedSurface
    ),
    speed: parseIntInBounds(
      speedValue,
      WALLPAPER_BOUNDS.speed.min,
      WALLPAPER_BOUNDS.speed.max,
      savedSpeed
    ),
    pauseWhenHidden: savedPauseHidden,
    ...overrides,
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (hasErrors) return

    onSave({
      blurPx: Number(blurValue.trim()),
      dimOpacity: Number(dimValue.trim()),
      surfaceOpacity: Number(surfaceValue.trim()),
      speed: Number(speedValue.trim()),
      pauseWhenHidden: savedPauseHidden,
    })
    onFlush()
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      className="flex flex-col gap-4 rounded-md border border-border bg-background p-4"
    >
      <span className="text-body-sm font-semibold text-foreground">{t("wallpaperTuningTitle")}</span>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="wp-blur">{t("wallpaperBlurLabel")}</Label>
          <UnitNumberInput
            id="wp-blur"
            type="number"
            min={WALLPAPER_BOUNDS.blurPx.min}
            max={WALLPAPER_BOUNDS.blurPx.max}
            step={1}
            unit="px"
            hint={`${WALLPAPER_BOUNDS.blurPx.min}–${WALLPAPER_BOUNDS.blurPx.max} px`}
            value={blurValue}
            onFocus={() => {
              setBlurDraft(String(savedBlur))
              setFocusedField("blur")
            }}
            onChange={(e) => {
              const raw = e.target.value
              setBlurDraft(raw)
              const parsed = Number(raw.trim())
              if (
                Number.isSafeInteger(parsed) &&
                parsed >= WALLPAPER_BOUNDS.blurPx.min &&
                parsed <= WALLPAPER_BOUNDS.blurPx.max
              ) {
                onSave(buildCurrentTuning({ blurPx: parsed }), { debounceMs: 250 })
              }
            }}
            onBlur={() => {
              setFocusedField(null)
              onFlush()
            }}
            error={fieldErrors.blurPx ? tVal(fieldErrors.blurPx) : null}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="wp-dim">{t("wallpaperDimLabel")}</Label>
          <UnitNumberInput
            id="wp-dim"
            type="number"
            min={WALLPAPER_BOUNDS.dimOpacity.min}
            max={WALLPAPER_BOUNDS.dimOpacity.max}
            step={1}
            unit="%"
            hint={`${WALLPAPER_BOUNDS.dimOpacity.min}–${WALLPAPER_BOUNDS.dimOpacity.max} %`}
            value={dimValue}
            onFocus={() => {
              setDimDraft(String(savedDim))
              setFocusedField("dim")
            }}
            onChange={(e) => {
              const raw = e.target.value
              setDimDraft(raw)
              const parsed = Number(raw.trim())
              if (
                Number.isSafeInteger(parsed) &&
                parsed >= WALLPAPER_BOUNDS.dimOpacity.min &&
                parsed <= WALLPAPER_BOUNDS.dimOpacity.max
              ) {
                onSave(buildCurrentTuning({ dimOpacity: parsed }), { debounceMs: 250 })
              }
            }}
            onBlur={() => {
              setFocusedField(null)
              onFlush()
            }}
            error={fieldErrors.dimOpacity ? tVal(fieldErrors.dimOpacity) : null}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="wp-surface">{t("wallpaperSurfaceOpacityLabel")}</Label>
          <UnitNumberInput
            id="wp-surface"
            type="number"
            min={WALLPAPER_BOUNDS.surfaceOpacity.min}
            max={WALLPAPER_BOUNDS.surfaceOpacity.max}
            step={1}
            unit="%"
            hint={`${WALLPAPER_BOUNDS.surfaceOpacity.min}–${WALLPAPER_BOUNDS.surfaceOpacity.max} %`}
            value={surfaceValue}
            onFocus={() => {
              setSurfaceDraft(String(savedSurface))
              setFocusedField("surface")
            }}
            onChange={(e) => {
              const raw = e.target.value
              setSurfaceDraft(raw)
              const parsed = Number(raw.trim())
              if (
                Number.isSafeInteger(parsed) &&
                parsed >= WALLPAPER_BOUNDS.surfaceOpacity.min &&
                parsed <= WALLPAPER_BOUNDS.surfaceOpacity.max
              ) {
                onSave(buildCurrentTuning({ surfaceOpacity: parsed }), { debounceMs: 250 })
              }
            }}
            onBlur={() => {
              setFocusedField(null)
              onFlush()
            }}
            error={fieldErrors.surfaceOpacity ? tVal(fieldErrors.surfaceOpacity) : null}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="wp-speed">{t("wallpaperSpeedLabel")}</Label>
          <UnitNumberInput
            id="wp-speed"
            type="number"
            min={WALLPAPER_BOUNDS.speed.min}
            max={WALLPAPER_BOUNDS.speed.max}
            step={1}
            unit="%"
            hint={`${WALLPAPER_BOUNDS.speed.min}–${WALLPAPER_BOUNDS.speed.max} %`}
            value={speedValue}
            onFocus={() => {
              setSpeedDraft(String(savedSpeed))
              setFocusedField("speed")
            }}
            onChange={(e) => {
              const raw = e.target.value
              setSpeedDraft(raw)
              const parsed = Number(raw.trim())
              if (
                Number.isSafeInteger(parsed) &&
                parsed >= WALLPAPER_BOUNDS.speed.min &&
                parsed <= WALLPAPER_BOUNDS.speed.max
              ) {
                onSave(buildCurrentTuning({ speed: parsed }), { debounceMs: 250 })
              }
            }}
            onBlur={() => {
              setFocusedField(null)
              onFlush()
            }}
            error={fieldErrors.speed ? tVal(fieldErrors.speed) : null}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2.5 text-body-sm select-none">
          <Checkbox
            checked={savedPauseHidden}
            onCheckedChange={(val) =>
              onSave(buildCurrentTuning({ pauseWhenHidden: val === true }))
            }
          />
          <span>{t("wallpaperPauseHiddenLabel")}</span>
        </label>
        <Button type="submit" size="sm" variant="secondary" disabled={hasErrors}>
          {t("wallpaperApplyTuningCta")}
        </Button>
      </div>
    </form>
  )
})
