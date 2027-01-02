"use client"

import { useEffect, useMemo, useRef, useState } from "react"

import { useAppBootActionsOptional } from "@/components/layout/app-boot-provider"
import { useSettings } from "@/components/settings/settings-provider"
import { fetchBrowserPluginAssetText } from "@/lib/api/settings/settings-browser"
import {
  buildSafePluginThemeStyleText,
  parseSafePluginCssTokens,
  PLUGIN_THEME_STYLE_ELEMENT_ID,
  resolveActiveCssThemePlugin,
} from "@/lib/settings/plugins/plugin-theme-slot"

function removePluginThemeStyleElement(): void {
  if (typeof document === "undefined") return
  const existing = document.getElementById(PLUGIN_THEME_STYLE_ELEMENT_ID)
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing)
  }
}

export function PluginThemeSlot() {
  const bootActions = useAppBootActionsOptional()
  const bootActionsRef = useRef(bootActions)
  useEffect(() => {
    bootActionsRef.current = bootActions
  }, [bootActions])

  const { snapshot, loading } = useSettings()
  const activeTheme = useMemo(() => resolveActiveCssThemePlugin(snapshot), [snapshot])

  const pluginId = activeTheme?.pluginId ?? null
  const assetPath = activeTheme?.assetPath ?? null
  const pluginVersion = activeTheme?.version ?? null
  const appliedKeyRef = useRef<string | null>(null)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [retryState, setRetryState] = useState<{ key: string; count: number }>({
    key: "",
    count: 0,
  })

  useEffect(() => {
    if (!loading && (!pluginId || !assetPath)) {
      bootActionsRef.current?.reportPluginThemeSettled()
    }
  }, [assetPath, loading, pluginId])

  useEffect(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }

    if (!pluginId || !assetPath) {
      appliedKeyRef.current = null
      removePluginThemeStyleElement()
      return
    }

    const nextKey = `${pluginId}|${pluginVersion ?? ""}|${assetPath}`
    if (
      appliedKeyRef.current === nextKey &&
      typeof document !== "undefined" &&
      document.getElementById(PLUGIN_THEME_STYLE_ELEMENT_ID)
    ) {
      bootActionsRef.current?.reportPluginThemeSettled()
      return
    }

    const controller = new AbortController()
    let cancelled = false
    const attemptCount = retryState.key === nextKey ? retryState.count : 0

    const applyThemeStyles = async () => {
      try {
        const res = await fetchBrowserPluginAssetText(pluginId, assetPath, controller.signal)
        if (!res.ok) {
          appliedKeyRef.current = null
          removePluginThemeStyleElement()
          if (res.status === 400 && attemptCount < 5 && !cancelled) {
            retryTimerRef.current = setTimeout(() => {
              setRetryState({ key: nextKey, count: attemptCount + 1 })
            }, 150 * (attemptCount + 1))
            return
          }
          if (!cancelled) {
            bootActionsRef.current?.reportPluginThemeSettled()
          }
          return
        }
        const rawCss = res.text
        if (cancelled || controller.signal.aborted) return

        const styleText = buildSafePluginThemeStyleText(parseSafePluginCssTokens(rawCss))
        if (!styleText) {
          appliedKeyRef.current = null
          removePluginThemeStyleElement()
          bootActionsRef.current?.reportPluginThemeSettled()
          return
        }

        const existing = document.getElementById(PLUGIN_THEME_STYLE_ELEMENT_ID)
        const styleEl =
          existing instanceof HTMLStyleElement ? existing : document.createElement("style")
        if (!(existing instanceof HTMLStyleElement) && existing) {
          existing.parentNode?.removeChild(existing)
        }
        styleEl.id = PLUGIN_THEME_STYLE_ELEMENT_ID
        styleEl.setAttribute("data-plugin-id", pluginId)
        if (pluginVersion) {
          styleEl.setAttribute("data-plugin-version", pluginVersion)
        } else {
          styleEl.removeAttribute("data-plugin-version")
        }
        styleEl.textContent = styleText
        if (!styleEl.isConnected) {
          document.head.appendChild(styleEl)
        }
        appliedKeyRef.current = nextKey
        bootActionsRef.current?.reportPluginThemeSettled()
      } catch {
        if (!cancelled) {
          appliedKeyRef.current = null
          removePluginThemeStyleElement()
          if (!controller.signal.aborted) {
            bootActionsRef.current?.reportPluginThemeSettled()
          }
        }
      }
    }

    void applyThemeStyles()

    return () => {
      cancelled = true
      controller.abort()
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
    }
  }, [assetPath, pluginId, pluginVersion, retryState])

  useEffect(() => {
    return () => {
      removePluginThemeStyleElement()
    }
  }, [])

  return null
}
