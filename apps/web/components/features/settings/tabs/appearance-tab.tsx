"use client"

import {
  CheckIcon,
  MonitorIcon,
  MoonIcon,
  PanelBottomIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PanelTopIcon,
  RotateCcwIcon,
  SparklesIcon,
  SunIcon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import { useSettings } from "@/components/settings/settings-provider"
import { Logo } from "@/components/layout/logo"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  restoreBrowserDefaultPlugins,
  uploadBrowserWallpaperMedia,
} from "@/lib/api/settings/settings-browser"
import {
  BODY_FONTS,
  CONTENT_WIDTHS,
  DENSITY_MODES,
  FONT_SCALES,
  HEADER_STYLES,
  isSidebarNavigationLayout,
  LINE_HEIGHTS,
  MONO_FONTS,
  NAV_LAYOUTS,
  RADIUS_MODES,
  REGION_DENSITY_MODES,
  resolveEffectiveRegionDensity,
  THEME_MODES,
  THEME_PRESET_IDS,
} from "@/lib/settings/appearance/appearance-prefs"
import type { ScheduleUpdateOptions } from "@/lib/settings/state/preferences-coordinator"
import { resolveSettingsErrorCodeKey } from "@/lib/settings/validation/settings-error"
import { validateUploadFileSize } from "@/lib/settings/validation/settings-validation"
import { resolveActiveCssThemePlugin } from "@/lib/settings/plugins/plugin-theme-slot"
import {
  BUILTIN_WALLPAPER_ANIMATION_MODES,
  BUILTIN_WALLPAPER_MODES,
  type BuiltinWallpaperMode,
  findInteractiveWallpaperPlugin,
  inferMediaKindFromAsset,
  inferMediaKindFromUrl,
  resolveActiveWallpaper,
  resolveWallpaperMediaSource,
} from "@/lib/settings/appearance/wallpaper-presets"
import type {
  AppearanceSettings,
  PrimitiveConfigValue,
  SettingsContentWidth,
  SettingsDensity,
  SettingsFontFamily,
  SettingsFontScale,
  SettingsHeaderStyle,
  SettingsLineHeight,
  SettingsMonoFontFamily,
  SettingsNavigationLayout,
  SettingsRadius,
  SettingsRegionDensity,
  SettingsThemeMode,
  SettingsThemePreset,
} from "@/lib/settings/types"
import { cn } from "@/lib/utils"
import { CustomWallpaperMediaPanel } from "./appearance/custom-wallpaper-media-panel"
import { SurfaceMaterialCard } from "./appearance/surface-material-card"
import { TextReadabilityCard } from "./appearance/text-readability-card"
import { WallpaperTuningForm, type WallpaperTuningPayload } from "./appearance/wallpaper-tuning-form"

const EMPTY_WP_CONFIG: Record<string, PrimitiveConfigValue> = {}

const NAV_LAYOUT_ICONS = {
  topbar: PanelTopIcon,
  bottombar: PanelBottomIcon,
  sidebar: PanelLeftIcon,
  "sidebar-right": PanelRightIcon,
} as const

export function AppearanceTab() {
  const t = useTranslations("settings.appearance")
  const tSettings = useTranslations("settings")
  const tVal = useTranslations("settings.validation")
  const tPlugins = useTranslations("settings.plugins")
  const tCommon = useTranslations("common")
  const tPresets = useTranslations("theme.presets")
  const tTheme = useTranslations("theme")
  const { appearance, behavior, snapshot, updatePreferences, flushPreferences, applySnapshot } =
    useSettings()
  const [wallpaperBusy, setWallpaperBusy] = useState(false)
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false)

  const patchAppearance = useCallback(
    (patch: Partial<AppearanceSettings>, options?: ScheduleUpdateOptions) => {
      void updatePreferences({ appearance: patch }, options)
    },
    [updatePreferences]
  )

  const handleFlushPreferences = useCallback(() => {
    void flushPreferences()
  }, [flushPreferences])

  const isWallpaperActive = resolveActiveWallpaper(snapshot).active
  const activeCssThemePlugin = resolveActiveCssThemePlugin(snapshot)

  const wallpaperPlugin = useMemo(
    () => (snapshot ? findInteractiveWallpaperPlugin(snapshot.plugins.discovered) : null),
    [snapshot]
  )
  const wallpaperPluginId = wallpaperPlugin?.id ?? null
  const wallpaperPreinstalled = wallpaperPlugin?.preinstalled ?? false
  const externalWallpaper = snapshot?.plugins.discovered.find(
    (plugin) => {
      const enabled = snapshot.document.plugins.entries[plugin.id]?.enabled ?? plugin.enabled
      return (
        plugin.id !== wallpaperPluginId &&
        enabled &&
        plugin.capabilities.includes("live-wallpaper")
      )
    }
  )
  const savedWpConfig = wallpaperPluginId
    ? (snapshot?.document.plugins.entries[wallpaperPluginId]?.config ?? EMPTY_WP_CONFIG)
    : EMPTY_WP_CONFIG
  const wpConfig = useMemo<Record<string, PrimitiveConfigValue>>(
    () => ({
      ...(wallpaperPlugin?.config ?? EMPTY_WP_CONFIG),
      ...savedWpConfig,
    }),
    [savedWpConfig, wallpaperPlugin?.config]
  )
  const rawMode =
    typeof wpConfig.mode === "string" ? wpConfig.mode.trim().toLowerCase() : "off"
  const activeMode: BuiltinWallpaperMode = BUILTIN_WALLPAPER_MODES.includes(
    rawMode as BuiltinWallpaperMode
  )
    ? (rawMode as BuiltinWallpaperMode)
    : "off"

  const wpStateRef = useRef({
    savedWpConfig,
    activeMode,
    wallpaperPluginId,
    wallpaperPreinstalled,
  })
  useEffect(() => {
    wpStateRef.current = {
      savedWpConfig,
      activeMode,
      wallpaperPluginId,
      wallpaperPreinstalled,
    }
  }, [activeMode, savedWpConfig, wallpaperPluginId, wallpaperPreinstalled])

  const handleSelectWallpaperMode = useCallback(
    (mode: string) => {
      const targetPluginId = wpStateRef.current.wallpaperPluginId
      if (!targetPluginId) return
      void updatePreferences({
        plugins: {
          enabled: true,
          entries: {
            [targetPluginId]: {
              enabled: mode !== "off",
              source: wpStateRef.current.wallpaperPreinstalled ? "builtin" : "local",
              config: {
                ...wpStateRef.current.savedWpConfig,
                mode,
              },
            },
          },
        },
      })
    },
    [updatePreferences]
  )

  const handleUploadWallpaperMedia = useCallback(
    async (file: File) => {
      const sizeErr = validateUploadFileSize(file.size)
      if (sizeErr) {
        toast.error(tVal(sizeErr))
        return
      }
      setWallpaperBusy(true)
      try {
        const next = await uploadBrowserWallpaperMedia(file)
        applySnapshot(next)
        toast.success(t("wallpaperMediaUploaded"))
      } catch (error) {
        const codeKey = resolveSettingsErrorCodeKey(error)
        toast.error(codeKey ? tSettings(codeKey) : t("wallpaperMediaUploadFailed"))
      } finally {
        setWallpaperBusy(false)
      }
    },
    [applySnapshot, t, tSettings, tVal]
  )

  const handleRestoreWallpaperPlugin = useCallback(async () => {
    setWallpaperBusy(true)
    try {
      const next = await restoreBrowserDefaultPlugins()
      applySnapshot(next)
      toast.success(t("wallpaperRestored"))
    } catch (error) {
      const codeKey = resolveSettingsErrorCodeKey(error)
      toast.error(codeKey ? tSettings(codeKey) : t("wallpaperRestoreFailed"))
    } finally {
      setWallpaperBusy(false)
    }
  }, [applySnapshot, t, tSettings])

  const handleUseLocalMedia = useCallback(
    (assetPath: string) => {
      const targetPluginId = wpStateRef.current.wallpaperPluginId
      if (!targetPluginId) return
      const nextMode = inferMediaKindFromAsset(assetPath)
      void updatePreferences({
        plugins: {
          enabled: true,
          entries: {
            [targetPluginId]: {
              enabled: true,
              source: wpStateRef.current.wallpaperPreinstalled ? "builtin" : "local",
              config: {
                ...wpStateRef.current.savedWpConfig,
                mode: nextMode,
                mediaSource: "local",
                mediaAsset: assetPath,
              },
            },
          },
        },
      })
    },
    [updatePreferences]
  )

  const handleApplyMediaUrl = useCallback(
    (url: string) => {
      const targetPluginId = wpStateRef.current.wallpaperPluginId
      if (!targetPluginId) return
      const nextMode = inferMediaKindFromUrl(url)
      void updatePreferences({
        plugins: {
          enabled: true,
          entries: {
            [targetPluginId]: {
              enabled: true,
              source: wpStateRef.current.wallpaperPreinstalled ? "builtin" : "local",
              config: {
                ...wpStateRef.current.savedWpConfig,
                mode: nextMode,
                mediaSource: "url",
                mediaUrl: url,
              },
            },
          },
        },
      })
    },
    [updatePreferences]
  )

  const handleSaveWallpaperTuning = useCallback(
    (tuning: WallpaperTuningPayload, options?: ScheduleUpdateOptions) => {
      const {
        savedWpConfig: currentSavedConfig,
        activeMode: currentMode,
        wallpaperPluginId: targetPluginId,
        wallpaperPreinstalled: isPreinstalled,
      } = wpStateRef.current
      if (!targetPluginId) return
      void updatePreferences(
        {
          plugins: {
            enabled: true,
            entries: {
              [targetPluginId]: {
                enabled: currentMode !== "off",
                source: isPreinstalled ? "builtin" : "local",
                config: {
                  ...currentSavedConfig,
                  blurPx: tuning.blurPx,
                  dimOpacity: tuning.dimOpacity,
                  surfaceOpacity: tuning.surfaceOpacity,
                  speed: tuning.speed,
                  pauseWhenHidden: tuning.pauseWhenHidden,
                },
              },
            },
          },
        },
        options
      )
    },
    [updatePreferences]
  )

  const previewIsSidebar = isSidebarNavigationLayout(appearance.navigationLayout)
  const previewIsBottom = appearance.navigationLayout === "bottombar"
  const previewIsRightSidebar = appearance.navigationLayout === "sidebar-right"
  const previewIsFloatingPill = appearance.headerStyle === "floating-pill"

  const previewNavChrome = previewIsSidebar ? (
    <div
      data-surface-exempt="true"
      className={cn(
        "flex shrink-0 flex-row items-center justify-between gap-2 border border-border bg-background/95 p-2.5 text-caption sm:w-44 sm:flex-col sm:items-stretch",
        previewIsFloatingPill ? "rounded-xl shadow-modal" : "rounded-md"
      )}
    >
      <span className="flex items-center gap-1.5 font-semibold text-foreground">
        <Logo className="size-4 shrink-0" />
        <span className="hidden truncate sm:inline">{t("previewNavBrand")}</span>
      </span>
      <span
        className={cn(
          "flex flex-row items-center gap-1 sm:flex-col sm:items-stretch",
          previewIsFloatingPill && "rounded-xl border border-border/80 bg-muted/70 p-1"
        )}
      >
        <span
          className={cn(
            "px-2 py-0.5 font-semibold",
            previewIsFloatingPill
              ? "rounded-full bg-primary text-primary-foreground"
              : "rounded-sm bg-muted text-foreground"
          )}
        >
          {t("previewHeaderActive")}
        </span>
        <span className="px-2 py-0.5 text-muted-foreground">
          {t("previewHeaderSecondary")}
        </span>
      </span>
      <span className="flex items-center justify-end gap-1 sm:justify-between" aria-hidden>
        <span className="size-3.5 rounded-full border border-border bg-muted" />
        <span className="size-3.5 rounded-full border border-border bg-muted" />
      </span>
    </div>
  ) : (
    <div
      data-surface-exempt="true"
      className={cn(
        "flex items-center justify-between gap-2 border border-border bg-background/95 px-3 py-1.5 text-caption",
        previewIsFloatingPill ? "rounded-full shadow-modal" : "rounded-md"
      )}
    >
      <span className="flex items-center gap-1.5 font-semibold text-foreground">
        <Logo className="size-4 shrink-0" />
      </span>
      <span
        className={cn(
          "flex items-center gap-1.5",
          previewIsFloatingPill ? "rounded-full border border-border/80 bg-muted/70 p-0.5" : "gap-3"
        )}
      >
        <span
          className={cn(
            "font-semibold",
            previewIsFloatingPill
              ? "rounded-full bg-primary px-2 py-0.5 text-primary-foreground"
              : previewIsBottom
                ? "border-t-2 border-primary pt-0.5 text-foreground"
                : "border-b-2 border-primary pb-0.5 text-foreground"
          )}
        >
          {t("previewHeaderActive")}
        </span>
        <span
          className={cn(
            "text-muted-foreground",
            previewIsFloatingPill && "px-1.5 py-0.5"
          )}
        >
          {t("previewHeaderSecondary")}
        </span>
      </span>
      <span className="flex items-center gap-1" aria-hidden>
        <span className="size-4 rounded-full border border-border bg-muted" />
        <span className="size-4 rounded-full border border-border bg-muted" />
      </span>
    </div>
  )

  return (
    <div className="flex flex-col gap-6">
      {/* Live preview card */}
      <Card data-settings-section="appearance.preview">
        <CardHeader>
          <CardTitle>{t("previewTitle")}</CardTitle>
          <CardDescription>{t("previewDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {!previewIsSidebar && !previewIsBottom && previewNavChrome}

          <div
            className={cn(
              "flex min-w-0 flex-col gap-3",
              previewIsSidebar && "sm:flex-row sm:items-stretch"
            )}
          >
            {previewIsSidebar && !previewIsRightSidebar && previewNavChrome}
            <div
              data-slot="text-preview-stage"
              className="flex flex-1 flex-col gap-3 rounded-md border border-border bg-gradient-to-br from-primary/20 via-accent/35 to-success-soft/40 p-4"
            >
              <div className="flex flex-col gap-0.5">
                <h3 className="text-heading-md text-foreground">{t("previewFloatingTitle")}</h3>
                <p className="text-caption text-muted-foreground">{t("previewFloatingDesc")}</p>
              </div>

              <div
                data-slot="glass-preview-panel"
                className="rounded-md border border-border bg-card p-4 text-card-foreground"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <h4 className="text-heading-md">{t("previewProjectTitle")}</h4>
                    <code className="font-mono text-caption text-muted-foreground">
                      projects/my-app
                    </code>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="success">{t("previewCleanBadge")}</Badge>
                    <Badge variant="warning">{t("previewWarningBadge")}</Badge>
                    <Button type="button" size="sm" variant="secondary">
                      {t("previewSecondaryCta")}
                    </Button>
                    <Button type="button" size="sm">
                      {t("previewPrimaryCta")}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
            {previewIsSidebar && previewIsRightSidebar && previewNavChrome}
          </div>

          {!previewIsSidebar && previewIsBottom && previewNavChrome}
        </CardContent>
      </Card>

      {/* Theme Mode & Color Presets */}
      <Card data-settings-section="appearance.theme">
        <CardHeader>
          <CardTitle>{t("themeSectionTitle")}</CardTitle>
          <CardDescription>{t("themeSectionDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {activeCssThemePlugin && (
            <div className="flex items-center gap-2 rounded-md border border-border bg-primary/5 p-3 text-body-sm text-foreground">
              <SparklesIcon className="size-4 shrink-0 text-primary" aria-hidden />
              <span>
                {t("pluginThemeOverrideNotice", {
                  name: activeCssThemePlugin.pluginName,
                  version: activeCssThemePlugin.version,
                })}
              </span>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label>{tTheme("label")}</Label>
            <ToggleGroup
              type="single"
              value={appearance.themeMode}
              onValueChange={(value) => {
                if (value && THEME_MODES.includes(value as SettingsThemeMode)) {
                  patchAppearance({ themeMode: value as SettingsThemeMode })
                }
              }}
            >
              <ToggleGroupItem value="light">
                <SunIcon className="size-4" aria-hidden />
                {tTheme("light")}
              </ToggleGroupItem>
              <ToggleGroupItem value="dark">
                <MoonIcon className="size-4" aria-hidden />
                {tTheme("dark")}
              </ToggleGroupItem>
              <ToggleGroupItem value="system">
                <MonitorIcon className="size-4" aria-hidden />
                {tTheme("system")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className="flex flex-col gap-2.5">
            <Label>{t("presetLabel")}</Label>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {THEME_PRESET_IDS.map((preset) => {
                const selected = appearance.themePreset === preset
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => patchAppearance({ themePreset: preset as SettingsThemePreset })}
                    className={cn(
                      "flex flex-col gap-3 rounded-md border p-3 text-left transition-colors focus-ring",
                      selected
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border bg-background hover:bg-muted/50"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body-sm font-semibold text-foreground">
                        {tPresets(preset)}
                      </span>
                      {selected && <CheckIcon className="size-4 text-primary" aria-hidden />}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div
                        data-theme={preset}
                        data-surface-exempt="true"
                        className="flex items-center justify-between rounded-sm border border-border bg-background px-2.5 py-2"
                      >
                        <span className="text-caption font-medium text-foreground">Aa</span>
                        <span className="flex items-center gap-1">
                          <span className="size-3.5 rounded-full bg-primary" />
                          <span className="size-3.5 rounded-full bg-card border border-border" />
                        </span>
                      </div>
                      <div
                        data-theme={preset}
                        data-surface-exempt="true"
                        className="dark flex items-center justify-between rounded-sm border border-border bg-background px-2.5 py-2"
                      >
                        <span className="text-caption font-medium text-foreground">Aa</span>
                        <span className="flex items-center gap-1">
                          <span className="size-3.5 rounded-full bg-primary" />
                          <span className="size-3.5 rounded-full bg-card border border-border" />
                        </span>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Surface Translucency & Liquid Glass */}
      <SurfaceMaterialCard
        appearance={appearance}
        advancedMode={behavior.advancedMode}
        onPatchAppearance={patchAppearance}
        onFlushPreferences={handleFlushPreferences}
      />

      {/* Text Readability, Shadow & Custom Ink */}
      <TextReadabilityCard
        appearance={appearance}
        advancedMode={behavior.advancedMode}
        isWallpaperActive={isWallpaperActive}
        onPatchAppearance={patchAppearance}
        onFlushPreferences={handleFlushPreferences}
      />

      {/* Live Wallpaper Studio (Pre-installed Removable Plugin) */}
      {snapshot && (
        <Card data-settings-section="appearance.wallpaper">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SparklesIcon className="size-5 text-primary" aria-hidden />
                <CardTitle>{t("wallpaperTitle")}</CardTitle>
              </div>
              {wallpaperPlugin ? (
                <Badge variant={activeMode === "off" ? "secondary" : "success"}>
                  {activeMode === "off" ? t("wallpaperOffBadge") : t(`wallpaperModes.${activeMode}`)}
                </Badge>
              ) : (
                <Badge variant="outline">{t("wallpaperUninstalledBadge")}</Badge>
              )}
            </div>
            <CardDescription>{t("wallpaperDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {externalWallpaper && (
              <div className="flex items-center gap-2 rounded-md border border-border bg-primary/5 p-3 text-body-sm text-foreground">
                <SparklesIcon className="size-4 shrink-0 text-primary" aria-hidden />
                <span>
                  {t("externalWallpaperActiveNotice", { name: externalWallpaper.name })}
                </span>
              </div>
            )}

            {!wallpaperPlugin ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-background p-4">
                <p className="text-body-sm text-muted-foreground">
                  {t("wallpaperUninstalledHint")}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={wallpaperBusy}
                  onClick={() => setRestoreConfirmOpen(true)}
                >
                  <RotateCcwIcon className="size-4" aria-hidden />
                  {t("restoreWallpaperCta")}
                </Button>
                <AlertDialog
                  open={restoreConfirmOpen}
                  onOpenChange={(open) => {
                    if (!open && !wallpaperBusy) setRestoreConfirmOpen(false)
                  }}
                >
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{tPlugins("restoreConfirmTitle")}</AlertDialogTitle>
                      <AlertDialogDescription>{tPlugins("restoreConfirmDescription")}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel disabled={wallpaperBusy}>{tCommon("cancel")}</AlertDialogCancel>
                      <Button
                        type="button"
                        disabled={wallpaperBusy}
                        onClick={async () => {
                          try {
                            await handleRestoreWallpaperPlugin()
                          } finally {
                            setRestoreConfirmOpen(false)
                          }
                        }}
                      >
                        {wallpaperBusy ? tCommon("loading") : tPlugins("restoreConfirmCta")}
                      </Button>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-3 rounded-md border border-border bg-background p-4">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-body-sm font-semibold text-foreground">
                      {t("wallpaperBuiltinSectionTitle")}
                    </span>
                    <span className="text-caption text-muted-foreground">
                      {t("wallpaperBuiltinSectionDesc")}
                    </span>
                  </div>
                  <ToggleGroup
                    type="single"
                    value={activeMode === "image" || activeMode === "video" ? "" : activeMode}
                    onValueChange={(val) => {
                      if (val) handleSelectWallpaperMode(val)
                    }}
                  >
                    {BUILTIN_WALLPAPER_ANIMATION_MODES.map((mode) => (
                      <ToggleGroupItem key={mode} value={mode}>
                        {t(`wallpaperModes.${mode}`)}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </div>

                <CustomWallpaperMediaPanel
                  key={`${wallpaperPlugin.id}|${resolveWallpaperMediaSource(wpConfig)}|${String(wpConfig.mediaAsset ?? "")}|${String(wpConfig.mediaUrl ?? "")}`}
                  pluginId={wallpaperPlugin.id}
                  wpConfig={wpConfig}
                  activeMode={activeMode}
                  busy={wallpaperBusy}
                  onUploadLocalFile={handleUploadWallpaperMedia}
                  onUseLocalMedia={handleUseLocalMedia}
                  onApplyMediaUrl={handleApplyMediaUrl}
                />

                {behavior.advancedMode && (
                  <WallpaperTuningForm
                    wpConfig={wpConfig}
                    onSave={handleSaveWallpaperTuning}
                    onFlush={handleFlushPreferences}
                  />
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}

      {/* Typography */}
      <Card data-settings-section="appearance.typography">
        <CardHeader>
          <CardTitle>{t("typographySectionTitle")}</CardTitle>
          <CardDescription>{t("typographySectionDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Label>{t("fontFamilyLabel")}</Label>
            <ToggleGroup
              type="single"
              value={appearance.fontFamily}
              onValueChange={(val) => {
                if (val && BODY_FONTS.includes(val as SettingsFontFamily)) {
                  patchAppearance({ fontFamily: val as SettingsFontFamily })
                }
              }}
            >
              {BODY_FONTS.map((font) => (
                <ToggleGroupItem key={font} value={font}>
                  {t(`fonts.${font}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          {behavior.advancedMode && (
            <div className="flex flex-col gap-2">
              <Label>{t("monoFontLabel")}</Label>
              <ToggleGroup
                type="single"
                value={appearance.monoFontFamily}
                onValueChange={(val) => {
                  if (val && MONO_FONTS.includes(val as SettingsMonoFontFamily)) {
                    patchAppearance({ monoFontFamily: val as SettingsMonoFontFamily })
                  }
                }}
              >
                {MONO_FONTS.map((mono) => (
                  <ToggleGroupItem key={mono} value={mono} className="font-mono">
                    {t(`monoFonts.${mono}`)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label>{t("fontScaleLabel")}</Label>
            <ToggleGroup
              type="single"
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

          {behavior.advancedMode && (
            <div className="flex flex-col gap-2">
              <Label>{t("lineHeightLabel")}</Label>
              <ToggleGroup
                type="single"
                value={appearance.lineHeight}
                onValueChange={(val) => {
                  if (val && LINE_HEIGHTS.includes(val as SettingsLineHeight)) {
                    patchAppearance({ lineHeight: val as SettingsLineHeight })
                  }
                }}
              >
                {LINE_HEIGHTS.map((lh) => (
                  <ToggleGroupItem key={lh} value={lh}>
                    {t(`lineHeights.${lh}`)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Shape, Density, Content Width & Shell Layout */}
      <Card data-settings-section="appearance.layout">
        <CardHeader>
          <CardTitle>{t("layoutSectionTitle")}</CardTitle>
          <CardDescription>{t("layoutSectionDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Label>{t("navigationLayoutLabel")}</Label>
            <div className="grid gap-3 sm:grid-cols-2">
              {NAV_LAYOUTS.map((layout) => {
                const selected = appearance.navigationLayout === layout
                const Icon = NAV_LAYOUT_ICONS[layout]
                return (
                  <button
                    key={layout}
                    type="button"
                    aria-pressed={selected}
                    onClick={() =>
                      patchAppearance({
                        navigationLayout: layout as SettingsNavigationLayout,
                      })
                    }
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-md border p-3.5 text-left transition-colors focus-ring",
                      selected
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border bg-background hover:bg-muted/50"
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <Icon className="size-5 shrink-0 text-primary" aria-hidden />
                      <div className="flex flex-col gap-0.5">
                        <span className="text-body-sm font-semibold text-foreground">
                          {t(`navLayouts.${layout}`)}
                        </span>
                        <span className="text-caption text-muted-foreground">
                          {t(`navLayouts.${layout}Desc`)}
                        </span>
                      </div>
                    </div>
                    {selected && <CheckIcon className="size-4 text-primary" aria-hidden />}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label>{t("headerStyleLabel")}</Label>
            <div className="grid gap-3 sm:grid-cols-2">
              {HEADER_STYLES.map((style) => {
                const selected = appearance.headerStyle === style
                const isFloating = style === "floating-pill"
                const isSidebarSelected = isSidebarNavigationLayout(appearance.navigationLayout)
                const isRightSelected = appearance.navigationLayout === "sidebar-right"
                const isHorizontalBottom = appearance.navigationLayout === "bottombar"
                return (
                  <button
                    key={style}
                    type="button"
                    aria-pressed={selected}
                    onClick={() =>
                      patchAppearance({
                        headerStyle: style as SettingsHeaderStyle,
                      })
                    }
                    className={cn(
                      "flex flex-col gap-3 rounded-md border p-3.5 text-left transition-colors focus-ring",
                      selected
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border bg-background hover:bg-muted/50"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-body-sm font-semibold text-foreground">
                        {t(`headerStyles.${style}`)}
                      </span>
                      {selected && <CheckIcon className="size-4 shrink-0 text-primary" aria-hidden />}
                    </div>

                    <div
                      aria-hidden
                      data-surface-exempt="true"
                      className="rounded-sm border border-border bg-muted/40 p-2"
                    >
                      {isSidebarSelected ? (
                        <div
                          className={cn(
                            "flex h-12 items-stretch gap-2",
                            isRightSelected && "flex-row-reverse"
                          )}
                        >
                          <div
                            className={cn(
                              "flex w-16 shrink-0 flex-col justify-between border border-border bg-background p-1.5",
                              isFloating ? "rounded-xl" : "rounded-sm"
                            )}
                          >
                            <span
                              className={cn(
                                "flex flex-col gap-1",
                                isFloating && "rounded-xl bg-muted p-0.5"
                              )}
                            >
                              <span
                                className={cn(
                                  "h-2 w-full",
                                  isFloating ? "rounded-full bg-primary" : "rounded-sm bg-primary/80"
                                )}
                              />
                              <span className="h-1.5 w-3/4 rounded-full bg-muted-foreground/30" />
                            </span>
                            <span className="flex items-center justify-end gap-1">
                              <span className="size-2 rounded-full bg-muted" />
                              <span className="size-2 rounded-full bg-muted" />
                            </span>
                          </div>
                          <div className="flex-1 rounded-sm border border-dashed border-border/60 bg-background/50" />
                        </div>
                      ) : (
                        <div className="flex h-12 flex-col justify-between gap-1.5">
                          {isHorizontalBottom && (
                            <div className="flex-1 rounded-sm border border-dashed border-border/60 bg-background/50" />
                          )}
                          <div
                            className={cn(
                              "flex items-center justify-between gap-2 border border-border bg-background px-2 py-1.5",
                              isFloating ? "rounded-full" : "rounded-sm"
                            )}
                          >
                            <Logo className="size-3.5 shrink-0" />
                            <span
                              className={cn(
                                "flex items-center gap-1",
                                isFloating && "rounded-full bg-muted p-0.5"
                              )}
                            >
                              <span
                                className={cn(
                                  "h-2 w-6",
                                  isFloating
                                    ? "rounded-full bg-primary"
                                    : isHorizontalBottom
                                      ? "border-t-2 border-primary"
                                      : "border-b-2 border-primary"
                                )}
                              />
                              <span className="h-2 w-5 rounded-full bg-muted-foreground/30" />
                            </span>
                            <span className="flex items-center gap-1">
                              <span className="size-2.5 rounded-full bg-muted" />
                              <span className="size-2.5 rounded-full bg-muted" />
                            </span>
                          </div>
                          {!isHorizontalBottom && (
                            <div className="flex-1 rounded-sm border border-dashed border-border/60 bg-background/50" />
                          )}
                        </div>
                      )}
                    </div>

                    <span className="text-caption text-muted-foreground">
                      {t(`headerStyles.${style}Desc`)}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label>{t("radiusLabel")}</Label>
            <ToggleGroup
              type="single"
              value={appearance.radius}
              onValueChange={(val) => {
                if (val && RADIUS_MODES.includes(val as SettingsRadius)) {
                  patchAppearance({ radius: val as SettingsRadius })
                }
              }}
            >
              {RADIUS_MODES.map((rad) => (
                <ToggleGroupItem key={rad} value={rad}>
                  {t(`radii.${rad}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-0.5">
              <Label>{t("densityLabel")}</Label>
              <span className="text-caption text-muted-foreground">{t("densityHint")}</span>
            </div>
            <ToggleGroup
              type="single"
              value={appearance.density}
              onValueChange={(val) => {
                if (val && DENSITY_MODES.includes(val as SettingsDensity)) {
                  patchAppearance({ density: val as SettingsDensity })
                }
              }}
            >
              {DENSITY_MODES.map((den) => (
                <ToggleGroupItem key={den} value={den}>
                  {t(`densities.${den}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          <div className="flex flex-col gap-2">
            <Label>{t("contentWidthLabel")}</Label>
            <ToggleGroup
              type="single"
              value={appearance.contentWidth}
              onValueChange={(val) => {
                if (val && CONTENT_WIDTHS.includes(val as SettingsContentWidth)) {
                  patchAppearance({ contentWidth: val as SettingsContentWidth })
                }
              }}
            >
              {CONTENT_WIDTHS.map((width) => (
                <ToggleGroupItem key={width} value={width}>
                  {t(`widths.${width}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>

          {behavior.advancedMode && isSidebarNavigationLayout(appearance.navigationLayout) && (
            <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background p-3 select-none">
              <Checkbox
                checked={appearance.sidebarCollapsed}
                onCheckedChange={(val) => patchAppearance({ sidebarCollapsed: val === true })}
              />
              <div className="flex flex-col gap-0.5">
                <span className="text-body-sm font-medium text-foreground">
                  {t("sidebarCollapsedLabel")}
                </span>
                <span className="text-caption text-muted-foreground">
                  {t("sidebarCollapsedDesc")}
                </span>
              </div>
            </label>
          )}

          {behavior.advancedMode && (
            <div className="flex flex-col gap-4 rounded-md border border-border bg-background p-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-body-sm font-semibold text-foreground">
                  {t("regionOverridesTitle")}
                </span>
                <span className="text-caption text-muted-foreground">
                  {t("regionOverridesDesc")}
                </span>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Label>{t("headerDensityLabel")}</Label>
                  {appearance.headerDensity === "inherit" && (
                    <Badge variant="outline">
                      {t(`densities.${resolveEffectiveRegionDensity(appearance.density, appearance.headerDensity)}`)}
                    </Badge>
                  )}
                </div>
                <ToggleGroup
                  type="single"
                  value={appearance.headerDensity}
                  onValueChange={(val) => {
                    if (val && REGION_DENSITY_MODES.includes(val as SettingsRegionDensity)) {
                      patchAppearance({ headerDensity: val as SettingsRegionDensity })
                    }
                  }}
                >
                  {REGION_DENSITY_MODES.map((den) => (
                    <ToggleGroupItem key={den} value={den}>
                      {den === "inherit" ? t("regionDensities.inherit") : t(`densities.${den}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Label>{t("dockDensityLabel")}</Label>
                  {appearance.dockDensity === "inherit" && (
                    <Badge variant="outline">
                      {t(`densities.${resolveEffectiveRegionDensity(appearance.density, appearance.dockDensity)}`)}
                    </Badge>
                  )}
                </div>
                <ToggleGroup
                  type="single"
                  value={appearance.dockDensity}
                  onValueChange={(val) => {
                    if (val && REGION_DENSITY_MODES.includes(val as SettingsRegionDensity)) {
                      patchAppearance({ dockDensity: val as SettingsRegionDensity })
                    }
                  }}
                >
                  {REGION_DENSITY_MODES.map((den) => (
                    <ToggleGroupItem key={den} value={den}>
                      {den === "inherit" ? t("regionDensities.inherit") : t(`densities.${den}`)}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
