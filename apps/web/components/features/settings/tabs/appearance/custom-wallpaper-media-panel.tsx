"use client"

import { GlobeIcon, HardDriveIcon, ImageIcon, UploadIcon } from "lucide-react"
import { memo, useRef, useState } from "react"
import { useTranslations } from "next-intl"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import {
  resolveWallpaperImagePreviewUrl,
  validateWallpaperMediaUrl,
} from "@/lib/settings/validation/settings-validation"
import {
  buildPluginAssetUrl,
  inferMediaKindFromAsset,
  normalizeWallpaperMediaUrl,
  resolveWallpaperMediaSource,
  type BuiltinWallpaperMode,
  type WallpaperMediaSource,
} from "@/lib/settings/appearance/wallpaper-presets"
import type { PrimitiveConfigValue } from "@/lib/settings/types"

export const CustomWallpaperMediaPanel = memo(function CustomWallpaperMediaPanel({
  pluginId,
  wpConfig,
  activeMode,
  busy,
  onUploadLocalFile,
  onUseLocalMedia,
  onApplyMediaUrl,
}: {
  pluginId: string
  wpConfig: Record<string, PrimitiveConfigValue>
  activeMode: BuiltinWallpaperMode
  busy: boolean
  onUploadLocalFile: (file: File) => Promise<void>
  onUseLocalMedia: (assetPath: string) => void
  onApplyMediaUrl: (url: string) => void
}) {
  const t = useTranslations("settings.appearance")
  const tVal = useTranslations("settings.validation")
  const mediaInputRef = useRef<HTMLInputElement | null>(null)

  const activeSource = resolveWallpaperMediaSource(wpConfig)
  const savedUrl = typeof wpConfig.mediaUrl === "string" ? wpConfig.mediaUrl : ""
  const savedAsset = typeof wpConfig.mediaAsset === "string" ? wpConfig.mediaAsset : ""

  const [sourceTab, setSourceTab] = useState<WallpaperMediaSource>(activeSource)
  const [urlDraft, setUrlDraft] = useState(savedUrl)
  const [urlSubmitted, setUrlSubmitted] = useState(false)
  const [failedPreviewUrl, setFailedPreviewUrl] = useState<string | null>(null)

  const normalizedUrl = normalizeWallpaperMediaUrl(urlDraft)
  const rawUrlError =
    urlDraft.trim() !== "" || urlSubmitted
      ? validateWallpaperMediaUrl(urlDraft, { required: true })
      : null
  const previewImageUrl = resolveWallpaperImagePreviewUrl(urlDraft)

  const isCustomMediaActive = activeMode === "image" || activeMode === "video"
  const isLocalActive = isCustomMediaActive && activeSource === "local" && savedAsset !== ""
  const isUrlActive = isCustomMediaActive && activeSource === "url" && savedUrl !== ""
  const localAssetUrl = savedAsset ? buildPluginAssetUrl(pluginId, savedAsset) : null
  const isLocalVideo = savedAsset ? inferMediaKindFromAsset(savedAsset) === "video" : false

  return (
    <div className="flex flex-col gap-4 rounded-md border border-border bg-background p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <span className="text-body-sm font-semibold text-foreground">
            {t("wallpaperCustomSectionTitle")}
          </span>
          <span className="text-caption text-muted-foreground">
            {t("wallpaperCustomSectionDesc")}
          </span>
        </div>
        {isLocalActive && <Badge variant="success">{t("wallpaperLocalActiveBadge")}</Badge>}
        {isUrlActive && <Badge variant="success">{t("wallpaperUrlActiveBadge")}</Badge>}
      </div>

      <div className="flex flex-col gap-2">
        <Label>{t("wallpaperSourceLabel")}</Label>
        <ToggleGroup
          type="single"
          value={sourceTab}
          onValueChange={(val) => {
            if (val === "local" || val === "url") setSourceTab(val)
          }}
          aria-label={t("wallpaperSourceLabel")}
        >
          <ToggleGroupItem value="local">
            <HardDriveIcon className="size-4" aria-hidden />
            {t("wallpaperSourceLocal")}
          </ToggleGroupItem>
          <ToggleGroupItem value="url">
            <GlobeIcon className="size-4" aria-hidden />
            {t("wallpaperSourceUrl")}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {sourceTab === "local" ? (
        <div className="flex flex-col gap-3 rounded-md border border-border bg-card/40 p-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={mediaInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif,video/mp4,video/webm"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0]
                if (picked) {
                  void onUploadLocalFile(picked)
                }
                e.target.value = ""
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => mediaInputRef.current?.click()}
            >
              <UploadIcon className="size-4" aria-hidden />
              {t("uploadWallpaperMediaCta")}
            </Button>
            {savedAsset && (
              <Button
                type="button"
                size="sm"
                variant={isLocalActive ? "secondary" : "default"}
                disabled={busy || isLocalActive}
                onClick={() => onUseLocalMedia(savedAsset)}
              >
                <ImageIcon className="size-4" aria-hidden />
                {t("wallpaperUseLocalCta")}
              </Button>
            )}
          </div>

          {savedAsset && localAssetUrl ? (
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              {!isLocalVideo && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={localAssetUrl}
                  alt=""
                  className="h-16 w-28 rounded-sm border border-border object-cover"
                />
              )}
              <span title={savedAsset} className="min-w-0 max-w-full truncate font-mono text-caption text-muted-foreground">
                {savedAsset}
              </span>
            </div>
          ) : (
            <p className="text-caption text-muted-foreground">{t("wallpaperNoLocalUploaded")}</p>
          )}
        </div>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            setUrlSubmitted(true)
            const err = validateWallpaperMediaUrl(urlDraft, { required: true })
            if (err) return
            onApplyMediaUrl(normalizedUrl)
          }}
          className="flex flex-col gap-3 rounded-md border border-border bg-card/40 p-3.5"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="wp-media-url">{t("wallpaperMediaUrlLabel")}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="wp-media-url"
                value={urlDraft}
                onChange={(e) => {
                  setUrlDraft(e.target.value)
                  if (urlSubmitted) setUrlSubmitted(false)
                  setFailedPreviewUrl(null)
                }}
                placeholder={t("wallpaperMediaUrlPlaceholder")}
                aria-invalid={rawUrlError ? true : undefined}
                className="w-full min-w-0 flex-1 font-mono sm:min-w-56"
              />
              <Button type="submit" disabled={busy || Boolean(rawUrlError)}>
                {t("wallpaperApplyUrlCta")}
              </Button>
            </div>
            <p className="text-caption text-muted-foreground">{t("wallpaperMediaUrlHint")}</p>
            {rawUrlError && (
              <p role="alert" className="text-caption text-destructive">
                {tVal(rawUrlError)}
              </p>
            )}
          </div>

          {previewImageUrl && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-caption text-muted-foreground">
                  {t("wallpaperUrlPreviewLabel")}
                </span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  key={previewImageUrl}
                  src={previewImageUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  onLoad={() => {
                    if (failedPreviewUrl) setFailedPreviewUrl(null)
                  }}
                  onError={() => setFailedPreviewUrl(previewImageUrl)}
                  className="h-20 w-36 rounded-sm border border-border bg-background object-cover"
                />
              </div>
              {failedPreviewUrl === previewImageUrl && (
                <p
                  role="alert"
                  className="flex-1 rounded-md border border-warning/40 bg-warning-soft p-2.5 text-caption text-warning"
                >
                  {t("wallpaperUrlLoadError")}
                </p>
              )}
            </div>
          )}
        </form>
      )}
    </div>
  )
})
