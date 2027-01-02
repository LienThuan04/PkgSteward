"use client"

import { useId, type CSSProperties } from "react"
import { useTranslations } from "next-intl"

import {
  useAppBootActionsOptional,
  useAppBootSnapshot,
} from "@/components/layout/app-boot-provider"
import { BrandWordmark, Logo } from "@/components/layout/logo"
import { Button } from "@/components/ui/button"
import { BOOT_SPLASH_DEFAULTS, type BootPhase } from "@/lib/ui/boot/boot-readiness"

export function AppBootSplash() {
  const snapshot = useAppBootSnapshot()
  const actions = useAppBootActionsOptional()
  const t = useTranslations("boot")
  const tNav = useTranslations("nav")
  const statusId = useId()

  if (snapshot.visibility === "dismissed") {
    return null
  }

  const phaseTextMap: Record<BootPhase, string> = {
    hydrating: t("phases.hydrating"),
    "loading-settings": t("phases.loadingSettings"),
    "preparing-visuals": t("phases.preparingVisuals"),
    ready: t("phases.ready"),
  }

  const phaseLabel = phaseTextMap[snapshot.phase]
  const showSkip = snapshot.showSkipAction && snapshot.visibility === "visible"

  return (
    <>
      <noscript>
        <style>{`[data-slot="app-boot-splash"]{display:none!important}`}</style>
      </noscript>
      <div
        data-slot="app-boot-splash"
        data-surface-exempt="true"
        data-state={snapshot.visibility}
        style={
          {
            "--boot-splash-fade-ms": `${BOOT_SPLASH_DEFAULTS.fadeOutMs}ms`,
          } as CSSProperties
        }
        className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-background px-6 text-foreground"
      >
        <div className="flex w-full max-w-xs flex-col items-center gap-6 text-center">
          <div className="flex items-center gap-3">
            <Logo className="size-12 shrink-0" />
            <BrandWordmark
              label={tNav("brand")}
              className="text-heading-xl font-bold tracking-tight"
            />
          </div>

          <div className="flex w-full flex-col items-center gap-3">
            <progress
              className="app-boot-progress"
              max={100}
              value={snapshot.progressPercent ?? undefined}
              aria-label={t("progressLabel")}
              aria-describedby={statusId}
            />
            <p
              id={statusId}
              role="status"
              className="min-h-5 text-body-sm text-muted-foreground"
            >
              {phaseLabel}
            </p>
          </div>

          <div className="flex min-h-14 flex-col items-center gap-2.5 pt-1">
            <p role="status" className="min-h-4 text-caption text-muted-foreground">
              {showSkip ? t("slowHint") : ""}
            </p>
            {showSkip && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => actions?.skipBootSplash()}
              >
                {t("skipCta")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
