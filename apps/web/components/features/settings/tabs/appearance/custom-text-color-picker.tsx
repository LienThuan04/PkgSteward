"use client"

import { memo, useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  DEFAULT_CUSTOM_TEXT_COLOR,
  normalizeOptionalHexColor,
} from "@/lib/settings/appearance/appearance-prefs"
import type { ScheduleUpdateOptions } from "@/lib/settings/state/preferences-coordinator"
import { validateTextReadabilityDraft } from "@/lib/settings/validation/settings-validation"
import type { SettingsTextColorMode } from "@/lib/settings/types"

export const CustomTextColorPicker = memo(function CustomTextColorPicker({
  savedCustomColor,
  textColorMode,
  needsDiscreteSync,
  onSelectColor,
  onFlushPreferences,
  onReportHexDraft,
}: {
  savedCustomColor: string | null
  textColorMode: SettingsTextColorMode
  needsDiscreteSync: boolean
  onSelectColor: (hex: string, options?: ScheduleUpdateOptions) => void
  onFlushPreferences: () => void
  onReportHexDraft: (rawHex: string, hasError: boolean) => void
}) {
  const t = useTranslations("settings.appearance")
  const tVal = useTranslations("settings.validation")

  const savedInput = savedCustomColor ?? DEFAULT_CUSTOM_TEXT_COLOR
  const propSig = `${textColorMode}|${savedCustomColor ?? ""}`

  const [focusedHex, setFocusedHex] = useState(false)
  const [hexDraft, setHexDraft] = useState(savedInput)
  const [liveDragHex, setLiveDragHex] = useState<{ sig: string; hex: string } | null>(null)

  const customColorInput = focusedHex
    ? hexDraft
    : liveDragHex && liveDragHex.sig === propSig
      ? liveDragHex.hex
      : savedInput

  const pickerHex = normalizeOptionalHexColor(customColorInput) ?? DEFAULT_CUSTOM_TEXT_COLOR
  const hexError = validateTextReadabilityDraft({
    textColorMode,
    textCustomColor: customColorInput,
    textShadowBlurPx: "0",
    textShadowOpacity: "0",
    textOutlineWidthPx: "0",
  }).textCustomColor

  const colorInputRef = useRef<HTMLInputElement | null>(null)
  const isDraggingColorRef = useRef(false)
  const colorRafRef = useRef<number | null>(null)
  const pendingColorRef = useRef<string | null>(null)
  const latestRef = useRef({ needsDiscreteSync, onSelectColor, onReportHexDraft, propSig })

  useEffect(() => {
    latestRef.current = { needsDiscreteSync, onSelectColor, onReportHexDraft, propSig }
  }, [needsDiscreteSync, onSelectColor, onReportHexDraft, propSig])

  useEffect(() => {
    const el = colorInputRef.current
    if (!el || isDraggingColorRef.current) return
    if (el.value.toLowerCase() !== pickerHex) {
      el.value = pickerHex
    }
  }, [pickerHex])

  useEffect(() => {
    const el = colorInputRef.current
    if (!el) return
    const handleNativeChange = () => {
      if (colorRafRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(colorRafRef.current)
        colorRafRef.current = null
      }
      pendingColorRef.current = null
      isDraggingColorRef.current = false
      const finalHex = el.value.toLowerCase()
      setLiveDragHex(null)
      setHexDraft(finalHex)
      latestRef.current.onReportHexDraft(finalHex, false)
      latestRef.current.onSelectColor(finalHex, { debounceMs: 0, deferReactState: false })
    }
    el.addEventListener("change", handleNativeChange)
    return () => {
      el.removeEventListener("change", handleNativeChange)
      if (colorRafRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(colorRafRef.current)
        colorRafRef.current = null
      }
      pendingColorRef.current = null
    }
  }, [])

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="text-custom-hex">{t("textCustomColorLabel")}</Label>
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          ref={colorInputRef}
          type="color"
          aria-label={t("textCustomColorLabel")}
          defaultValue={pickerHex}
          onChange={(e) => {
            const nextHex = e.target.value.toLowerCase()
            isDraggingColorRef.current = true
            pendingColorRef.current = nextHex
            onSelectColor(nextHex, {
              debounceMs: 300,
              deferReactState: !needsDiscreteSync,
            })
            if (typeof window === "undefined") {
              setHexDraft(nextHex)
              setLiveDragHex({ sig: propSig, hex: nextHex })
              onReportHexDraft(nextHex, false)
              return
            }
            if (colorRafRef.current === null) {
              colorRafRef.current = window.requestAnimationFrame(() => {
                colorRafRef.current = null
                const latestHex = pendingColorRef.current
                pendingColorRef.current = null
                if (latestHex) {
                  setHexDraft(latestHex)
                  setLiveDragHex({
                    sig: latestRef.current.propSig,
                    hex: latestHex,
                  })
                  latestRef.current.onReportHexDraft(latestHex, false)
                }
              })
            }
          }}
          onBlur={() => {
            if (colorRafRef.current !== null && typeof window !== "undefined") {
              window.cancelAnimationFrame(colorRafRef.current)
              colorRafRef.current = null
            }
            const latestHex = pendingColorRef.current
            pendingColorRef.current = null
            isDraggingColorRef.current = false
            if (latestHex) {
              setHexDraft(latestHex)
              onReportHexDraft(latestHex, false)
            }
            setLiveDragHex(null)
            onFlushPreferences()
          }}
          className="h-10 w-14 cursor-pointer rounded-md border border-input bg-background p-1"
        />
        <Input
          id="text-custom-hex"
          value={customColorInput}
          onFocus={() => {
            setHexDraft(customColorInput)
            setFocusedHex(true)
          }}
          onChange={(e) => {
            const raw = e.target.value
            setHexDraft(raw)
            const normalized = normalizeOptionalHexColor(raw)
            const invalid = textColorMode === "custom" ? normalized === null : raw.trim() !== "" && normalized === null
            onReportHexDraft(raw, invalid)
            if (normalized) {
              setLiveDragHex({ sig: propSig, hex: normalized })
              onSelectColor(normalized, {
                debounceMs: 250,
                deferReactState: !needsDiscreteSync,
              })
            }
          }}
          onBlur={() => {
            setFocusedHex(false)
            setLiveDragHex(null)
            if (hexError) {
              onReportHexDraft(savedInput, false)
            }
            onFlushPreferences()
          }}
          placeholder={DEFAULT_CUSTOM_TEXT_COLOR}
          aria-invalid={hexError ? true : undefined}
          className="w-40 font-mono"
        />
      </div>
      <p className="text-caption text-muted-foreground">{t("textCustomColorHint")}</p>
      {hexError && (
        <p role="alert" className="text-caption text-destructive">
          {tVal(hexError)}
        </p>
      )}
    </div>
  )
})
