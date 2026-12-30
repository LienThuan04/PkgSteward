"use client"

import { ArrowUpCircleIcon } from "lucide-react"
import { useTranslations } from "next-intl"

import { useUpdateStatusOptional } from "@/components/settings/update-status-provider"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { shouldShowProactiveUpdateButton } from "@/lib/settings/runtime/update-status"
import { cn } from "@/lib/utils"

/** Nút thông báo bản cập nhật mới ngay ngoài giao diện chính; mở hộp thoại cập nhật. */
export function UpdateNavButton({
  variant = "pill",
  tooltipSide = "bottom",
  className,
}: {
  variant?: "pill" | "compact"
  tooltipSide?: "top" | "right" | "bottom" | "left"
  className?: string
}) {
  const updateCtx = useUpdateStatusOptional()
  const t = useTranslations("nav")

  if (!updateCtx || !shouldShowProactiveUpdateButton(updateCtx.updateStatus)) {
    return null
  }

  const latestVersion = updateCtx.updateStatus?.latestVersion ?? ""
  const fullLabel = t("updateAvailableLabel", { version: latestVersion })
  const shortLabel = t("updateAvailableShort", { version: latestVersion })

  if (variant === "compact") {
    return (
      <Tooltip delayDuration={150}>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={fullLabel}
            data-update-nav-button="compact"
            onClick={() => updateCtx.openUpdateDialog()}
            className={cn("relative", className)}
          >
            <ArrowUpCircleIcon className="text-primary" aria-hidden />
            <span
              className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary"
              aria-hidden
            />
          </Button>
        </TooltipTrigger>
        <TooltipContent side={tooltipSide}>{fullLabel}</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-label={fullLabel}
          data-update-nav-button="pill"
          onClick={() => updateCtx.openUpdateDialog()}
          className={cn(
            "relative min-w-0 gap-1.5 border border-primary/40 bg-primary/10 text-foreground hover:bg-primary/15",
            className
          )}
        >
          <ArrowUpCircleIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="hidden truncate text-caption font-medium sm:inline">
            {shortLabel}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>{fullLabel}</TooltipContent>
    </Tooltip>
  )
}
