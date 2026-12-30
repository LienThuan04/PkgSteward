"use client"

import { CheckIcon, EyeIcon, RotateCcwIcon, TypeIcon } from "lucide-react"
import { memo, useCallback, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"

import { UnitNumberInput } from "@/components/features/settings/unit-number-input"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  DEFAULT_CUSTOM_TEXT_COLOR,
  DEFAULT_TEXT_READABILITY_PRESET,
  TEXT_COLOR_MODES,
  TEXT_EFFECT_SCOPES,
  TEXT_OUTLINE_WIDTH_BOUNDS,
  TEXT_READABILITY_MODES,
  TEXT_SHADOW_BLUR_BOUNDS,
  TEXT_SHADOW_OPACITY_BOUNDS,
  TEXT_SHADOW_PRESETS,
  TEXT_SHADOW_STRENGTHS,
  normalizeOptionalHexColor,
} from "@/lib/settings/appearance/appearance-prefs"
import type { ScheduleUpdateOptions } from "@/lib/settings/state/preferences-coordinator"
import { validateTextReadabilityDraft } from "@/lib/settings/validation/settings-validation"
import type {
  AppearanceSettings,
  SettingsTextColorMode,
  SettingsTextEffectScope,
  SettingsTextReadabilityMode,
  SettingsTextShadowStrength,
} from "@/lib/settings/types"
import { cn } from "@/lib/utils"
import { CustomTextColorPicker } from "./custom-text-color-picker"
import { isRangeCommitKey, parseIntInBounds, rangeProgressStyle } from "./range-helpers"

export const TextReadabilityCard = memo(function TextReadabilityCard({
  appearance,
  advancedMode,
  isWallpaperActive,
  onPatchAppearance,
  onFlushPreferences,
}: {
  appearance: AppearanceSettings
  advancedMode: boolean
  isWallpaperActive: boolean
  onPatchAppearance: (patch: Partial<AppearanceSettings>, options?: ScheduleUpdateOptions) => void
  onFlushPreferences: () => void
}) {
  const t = useTranslations("settings.appearance")
  const tVal = useTranslations("settings.validation")

  const isOff = appearance.textReadabilityMode === "off"
  const canDefer = appearance.textReadabilityMode === "custom"
  const propSig = `${appearance.textReadabilityMode}|${appearance.textShadowStrength}|${appearance.textShadowBlurPx}|${appearance.textShadowOpacity}|${appearance.textOutlineWidthPx}`

  const [focusedField, setFocusedField] = useState<"blur" | "opacity" | "outline" | null>(null)
  const [blurDraft, setBlurDraft] = useState(String(appearance.textShadowBlurPx))
  const [opacityDraft, setOpacityDraft] = useState(String(appearance.textShadowOpacity))
  const [outlineDraft, setOutlineDraft] = useState(String(appearance.textOutlineWidthPx))
  const [dragState, setDragState] = useState<{
    sig: string
    blur?: number
    opacity?: number
    outline?: number
  } | null>(null)
  const [hexInvalid, setHexInvalid] = useState(false)
  const latestHexRef = useRef(appearance.textCustomColor ?? DEFAULT_CUSTOM_TEXT_COLOR)

  useEffect(() => {
    latestHexRef.current = appearance.textCustomColor ?? DEFAULT_CUSTOM_TEXT_COLOR
  }, [appearance.textCustomColor])

  const activeDrag = dragState && dragState.sig === propSig ? dragState : null
  const blurInput =
    focusedField === "blur" ? blurDraft : String(activeDrag?.blur ?? appearance.textShadowBlurPx)
  const opacityInput =
    focusedField === "opacity"
      ? opacityDraft
      : String(activeDrag?.opacity ?? appearance.textShadowOpacity)
  const outlineInput =
    focusedField === "outline"
      ? outlineDraft
      : String(activeDrag?.outline ?? appearance.textOutlineWidthPx)

  const blurNum = parseIntInBounds(
    blurInput,
    TEXT_SHADOW_BLUR_BOUNDS.min,
    TEXT_SHADOW_BLUR_BOUNDS.max,
    appearance.textShadowBlurPx
  )
  const opacityNum = parseIntInBounds(
    opacityInput,
    TEXT_SHADOW_OPACITY_BOUNDS.min,
    TEXT_SHADOW_OPACITY_BOUNDS.max,
    appearance.textShadowOpacity
  )
  const outlineNum = parseIntInBounds(
    outlineInput,
    TEXT_OUTLINE_WIDTH_BOUNDS.min,
    TEXT_OUTLINE_WIDTH_BOUNDS.max,
    appearance.textOutlineWidthPx
  )

  const textErrors = validateTextReadabilityDraft({
    textColorMode: appearance.textColorMode,
    textCustomColor: appearance.textCustomColor ?? DEFAULT_CUSTOM_TEXT_COLOR,
    textShadowBlurPx: blurInput,
    textShadowOpacity: opacityInput,
    textOutlineWidthPx: outlineInput,
  })
  const hasErrors =
    hexInvalid ||
    Boolean(textErrors.textShadowBlurPx || textErrors.textShadowOpacity || textErrors.textOutlineWidthPx)

  const needsCustomColorScopeUpgrade =
    !isWallpaperActive && appearance.textEffectScope === "wallpaper-only"
  const needsDiscreteSync =
    appearance.textReadabilityMode !== "custom" ||
    appearance.textColorMode !== "custom" ||
    needsCustomColorScopeUpgrade

  const handleSelectCustomColor = useCallback(
    (nextHex: string, options?: ScheduleUpdateOptions) => {
      latestHexRef.current = nextHex
      onPatchAppearance(
        {
          textReadabilityMode: "custom",
          textColorMode: "custom",
          textCustomColor: nextHex,
          ...(needsCustomColorScopeUpgrade ? { textEffectScope: "always" } : {}),
        },
        options
      )
    },
    [needsCustomColorScopeUpgrade, onPatchAppearance]
  )

  const handleReportHexDraft = useCallback((rawHex: string, invalid: boolean) => {
    latestHexRef.current = rawHex
    setHexInvalid(invalid)
  }, [])

  const scopePatchForColorMode = (
    nextColorMode: SettingsTextColorMode
  ): Partial<AppearanceSettings> =>
    !isWallpaperActive &&
    appearance.textEffectScope === "wallpaper-only" &&
    (nextColorMode === "light" || nextColorMode === "dark" || nextColorMode === "custom")
      ? { textEffectScope: "always" }
      : {}

  const visibleColorModes: readonly SettingsTextColorMode[] = advancedMode
    ? TEXT_COLOR_MODES
    : TEXT_COLOR_MODES.filter((mode) => mode !== "custom")

  const handleModeSelect = (mode: SettingsTextReadabilityMode) => {
    setFocusedField(null)
    setDragState(null)
    if (mode === "auto") {
      setHexInvalid(false)
      onPatchAppearance({ ...DEFAULT_TEXT_READABILITY_PRESET })
      return
    }
    if (mode === "off") {
      onPatchAppearance({ textReadabilityMode: "off" })
      return
    }
    onPatchAppearance({ textReadabilityMode: "custom" })
  }

  const handleAdvancedSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (isOff || hasErrors) return
    setDragState(null)
    const rawHex = latestHexRef.current
    const normalizedColor =
      appearance.textColorMode === "custom"
        ? (normalizeOptionalHexColor(rawHex) ?? DEFAULT_CUSTOM_TEXT_COLOR)
        : normalizeOptionalHexColor(rawHex)
    onPatchAppearance({
      textReadabilityMode: "custom",
      textColorMode: appearance.textColorMode,
      textCustomColor: normalizedColor,
      textShadowBlurPx: Number(blurInput.trim()),
      textShadowOpacity: Number(opacityInput.trim()),
      textOutlineWidthPx: Number(outlineInput.trim()),
      textEffectScope: appearance.textEffectScope,
    })
    onFlushPreferences()
  }

  const commitDrag = () => {
    setDragState(null)
    onFlushPreferences()
  }

  return (
    <Card data-settings-section="appearance.text">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TypeIcon className="size-5 text-primary" aria-hidden />
            <CardTitle>{t("textSectionTitle")}</CardTitle>
          </div>
          <Badge
            variant={
              appearance.textReadabilityMode === "auto"
                ? "success"
                : appearance.textReadabilityMode === "off"
                  ? "secondary"
                  : "outline"
            }
          >
            {t(`textModes.${appearance.textReadabilityMode}`)}
          </Badge>
        </div>
        <CardDescription>{t("textSectionDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="grid gap-3 sm:grid-cols-3">
          {TEXT_READABILITY_MODES.map((mode) => {
            const selected = appearance.textReadabilityMode === mode
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={selected}
                onClick={() => handleModeSelect(mode)}
                className={cn(
                  "flex flex-col justify-between gap-2 rounded-md border p-3.5 text-left transition-colors focus-ring",
                  selected
                    ? "border-primary bg-primary/5 ring-1 ring-primary"
                    : "border-border bg-background hover:bg-muted/50"
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <EyeIcon className="size-4 shrink-0 text-primary" aria-hidden />
                    <span className="text-body-sm font-semibold text-foreground">
                      {t(`textModes.${mode}`)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {mode === "auto" && (
                      <Badge variant="success">{t("recommendedBadge")}</Badge>
                    )}
                    {selected && <CheckIcon className="size-4 shrink-0 text-primary" aria-hidden />}
                  </div>
                </div>
                <p className="text-caption text-muted-foreground">{t(`textModeDescs.${mode}`)}</p>
              </button>
            )
          })}
        </div>

        {!isOff && (
          <>
            <div className="flex flex-col gap-4 rounded-md border border-border bg-background p-4">
              <div className="flex flex-col gap-2">
                <Label>{t("textShadowLabel")}</Label>
                <ToggleGroup
                  type="single"
                  value={appearance.textShadowStrength}
                  onValueChange={(val) => {
                    if (
                      val &&
                      TEXT_SHADOW_STRENGTHS.includes(val as SettingsTextShadowStrength)
                    ) {
                      setDragState(null)
                      const nextShadow = val as SettingsTextShadowStrength
                      const preset = TEXT_SHADOW_PRESETS[nextShadow]
                      onPatchAppearance({
                        textReadabilityMode:
                          nextShadow === "auto" && appearance.textColorMode === "theme"
                            ? "auto"
                            : "custom",
                        textShadowStrength: nextShadow,
                        ...preset,
                      })
                    }
                  }}
                >
                  {TEXT_SHADOW_STRENGTHS.map((strength) => (
                    <ToggleGroupItem key={strength} value={strength}>
                      {t(`textShadows.${strength}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>

              <div className="flex flex-col gap-2">
                <Label>{t("textColorModeLabel")}</Label>
                <ToggleGroup
                  type="single"
                  value={appearance.textColorMode}
                  onValueChange={(val) => {
                    if (val && TEXT_COLOR_MODES.includes(val as SettingsTextColorMode)) {
                      const nextColorMode = val as SettingsTextColorMode
                      const nextCustomHex =
                        nextColorMode === "custom"
                          ? (normalizeOptionalHexColor(latestHexRef.current) ??
                            DEFAULT_CUSTOM_TEXT_COLOR)
                          : undefined
                      setHexInvalid(false)
                      onPatchAppearance({
                        textReadabilityMode:
                          nextColorMode === "theme" && appearance.textShadowStrength === "auto"
                            ? "auto"
                            : "custom",
                        textColorMode: nextColorMode,
                        ...(nextCustomHex !== undefined ? { textCustomColor: nextCustomHex } : {}),
                        ...scopePatchForColorMode(nextColorMode),
                      })
                    }
                  }}
                >
                  {visibleColorModes.map((mode) => (
                    <ToggleGroupItem key={mode} value={mode}>
                      {t(`textColorModes.${mode}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>

              <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-card/40 p-3 select-none">
                <Checkbox
                  checked={appearance.textBoostMuted}
                  onCheckedChange={(val) => onPatchAppearance({ textBoostMuted: val === true })}
                />
                <div className="flex flex-col gap-0.5">
                  <span className="text-body-sm font-medium text-foreground">
                    {t("textBoostMutedLabel")}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {t("textBoostMutedDesc")}
                  </span>
                </div>
              </label>
            </div>

            {advancedMode && (
              <form
                noValidate
                onSubmit={handleAdvancedSubmit}
                className="flex flex-col gap-4 rounded-md border border-border bg-background p-4"
              >
                <CustomTextColorPicker
                  savedCustomColor={appearance.textCustomColor}
                  textColorMode={appearance.textColorMode}
                  needsDiscreteSync={needsDiscreteSync}
                  onSelectColor={handleSelectCustomColor}
                  onFlushPreferences={onFlushPreferences}
                  onReportHexDraft={handleReportHexDraft}
                />

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="text-shadow-blur-num">{t("textShadowBlurLabel")}</Label>
                    <UnitNumberInput
                      id="text-shadow-blur-num"
                      type="number"
                      min={TEXT_SHADOW_BLUR_BOUNDS.min}
                      max={TEXT_SHADOW_BLUR_BOUNDS.max}
                      step={1}
                      unit="px"
                      hint={`${TEXT_SHADOW_BLUR_BOUNDS.min}–${TEXT_SHADOW_BLUR_BOUNDS.max} px`}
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
                          parsed >= TEXT_SHADOW_BLUR_BOUNDS.min &&
                          parsed <= TEXT_SHADOW_BLUR_BOUNDS.max
                        ) {
                          onPatchAppearance(
                            {
                              textReadabilityMode: "custom",
                              textShadowBlurPx: parsed,
                            },
                            { debounceMs: 250, deferReactState: canDefer }
                          )
                        }
                      }}
                      onBlur={() => {
                        setFocusedField(null)
                        commitDrag()
                      }}
                      error={textErrors.textShadowBlurPx ? tVal(textErrors.textShadowBlurPx) : null}
                    />
                    <input
                      type="range"
                      aria-label={t("textShadowBlurLabel")}
                      className="app-range-slider h-2 w-full rounded-full"
                      style={rangeProgressStyle(
                        blurNum,
                        TEXT_SHADOW_BLUR_BOUNDS.min,
                        TEXT_SHADOW_BLUR_BOUNDS.max
                      )}
                      min={TEXT_SHADOW_BLUR_BOUNDS.min}
                      max={TEXT_SHADOW_BLUR_BOUNDS.max}
                      step={1}
                      value={blurNum}
                      onChange={(e) => {
                        const next = Number(e.target.value)
                        setBlurDraft(String(next))
                        setDragState({ ...activeDrag, sig: propSig, blur: next })
                        onPatchAppearance(
                          {
                            textReadabilityMode: "custom",
                            textShadowBlurPx: next,
                          },
                          { debounceMs: 300, deferReactState: canDefer }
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
                    <Label htmlFor="text-shadow-opacity-num">{t("textShadowOpacityLabel")}</Label>
                    <UnitNumberInput
                      id="text-shadow-opacity-num"
                      type="number"
                      min={TEXT_SHADOW_OPACITY_BOUNDS.min}
                      max={TEXT_SHADOW_OPACITY_BOUNDS.max}
                      step={1}
                      unit="%"
                      hint={`${TEXT_SHADOW_OPACITY_BOUNDS.min}–${TEXT_SHADOW_OPACITY_BOUNDS.max} %`}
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
                          parsed >= TEXT_SHADOW_OPACITY_BOUNDS.min &&
                          parsed <= TEXT_SHADOW_OPACITY_BOUNDS.max
                        ) {
                          onPatchAppearance(
                            {
                              textReadabilityMode: "custom",
                              textShadowOpacity: parsed,
                            },
                            { debounceMs: 250, deferReactState: canDefer }
                          )
                        }
                      }}
                      onBlur={() => {
                        setFocusedField(null)
                        commitDrag()
                      }}
                      error={
                        textErrors.textShadowOpacity ? tVal(textErrors.textShadowOpacity) : null
                      }
                    />
                    <input
                      type="range"
                      aria-label={t("textShadowOpacityLabel")}
                      className="app-range-slider h-2 w-full rounded-full"
                      style={rangeProgressStyle(
                        opacityNum,
                        TEXT_SHADOW_OPACITY_BOUNDS.min,
                        TEXT_SHADOW_OPACITY_BOUNDS.max
                      )}
                      min={TEXT_SHADOW_OPACITY_BOUNDS.min}
                      max={TEXT_SHADOW_OPACITY_BOUNDS.max}
                      step={1}
                      value={opacityNum}
                      onChange={(e) => {
                        const next = Number(e.target.value)
                        setOpacityDraft(String(next))
                        setDragState({ ...activeDrag, sig: propSig, opacity: next })
                        onPatchAppearance(
                          {
                            textReadabilityMode: "custom",
                            textShadowOpacity: next,
                          },
                          { debounceMs: 300, deferReactState: canDefer }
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
                    <Label htmlFor="text-outline-num">{t("textOutlineWidthLabel")}</Label>
                    <UnitNumberInput
                      id="text-outline-num"
                      type="number"
                      min={TEXT_OUTLINE_WIDTH_BOUNDS.min}
                      max={TEXT_OUTLINE_WIDTH_BOUNDS.max}
                      step={1}
                      unit="px"
                      hint={`${TEXT_OUTLINE_WIDTH_BOUNDS.min}–${TEXT_OUTLINE_WIDTH_BOUNDS.max} px`}
                      value={outlineInput}
                      onFocus={() => {
                        setOutlineDraft(String(outlineNum))
                        setFocusedField("outline")
                      }}
                      onChange={(e) => {
                        const raw = e.target.value
                        setOutlineDraft(raw)
                        const parsed = Number(raw.trim())
                        if (
                          Number.isSafeInteger(parsed) &&
                          parsed >= TEXT_OUTLINE_WIDTH_BOUNDS.min &&
                          parsed <= TEXT_OUTLINE_WIDTH_BOUNDS.max
                        ) {
                          onPatchAppearance(
                            {
                              textReadabilityMode: "custom",
                              textOutlineWidthPx: parsed,
                            },
                            { debounceMs: 250, deferReactState: canDefer }
                          )
                        }
                      }}
                      onBlur={() => {
                        setFocusedField(null)
                        commitDrag()
                      }}
                      error={
                        textErrors.textOutlineWidthPx ? tVal(textErrors.textOutlineWidthPx) : null
                      }
                    />
                    <input
                      type="range"
                      aria-label={t("textOutlineWidthLabel")}
                      className="app-range-slider h-2 w-full rounded-full"
                      style={rangeProgressStyle(
                        outlineNum,
                        TEXT_OUTLINE_WIDTH_BOUNDS.min,
                        TEXT_OUTLINE_WIDTH_BOUNDS.max
                      )}
                      min={TEXT_OUTLINE_WIDTH_BOUNDS.min}
                      max={TEXT_OUTLINE_WIDTH_BOUNDS.max}
                      step={1}
                      value={outlineNum}
                      onChange={(e) => {
                        const next = Number(e.target.value)
                        setOutlineDraft(String(next))
                        setDragState({ ...activeDrag, sig: propSig, outline: next })
                        onPatchAppearance(
                          {
                            textReadabilityMode: "custom",
                            textOutlineWidthPx: next,
                          },
                          { debounceMs: 300, deferReactState: canDefer }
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

                <div className="flex flex-col gap-2">
                  <Label>{t("textEffectScopeLabel")}</Label>
                  <ToggleGroup
                    type="single"
                    value={appearance.textEffectScope}
                    onValueChange={(val) => {
                      if (val && TEXT_EFFECT_SCOPES.includes(val as SettingsTextEffectScope)) {
                        const nextScope = val as SettingsTextEffectScope
                        onPatchAppearance({
                          textReadabilityMode: "custom",
                          textEffectScope: nextScope,
                        })
                      }
                    }}
                  >
                    {TEXT_EFFECT_SCOPES.map((scope) => (
                      <ToggleGroupItem key={scope} value={scope}>
                        {t(`textEffectScopes.${scope}`)}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setFocusedField(null)
                      setDragState(null)
                      setHexInvalid(false)
                      latestHexRef.current = DEFAULT_CUSTOM_TEXT_COLOR
                      onPatchAppearance({ ...DEFAULT_TEXT_READABILITY_PRESET })
                    }}
                  >
                    <RotateCcwIcon className="size-4" aria-hidden />
                    {t("textResetRecommendedCta")}
                  </Button>
                  <Button type="submit" size="sm" variant="secondary" disabled={hasErrors}>
                    {t("textApplyTuningCta")}
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
})

