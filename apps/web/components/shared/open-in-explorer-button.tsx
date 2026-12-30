"use client"

import { useState } from "react"
import { FolderOpenIcon, Loader2Icon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { usePlatformCapabilities } from "@/components/settings/settings-provider"
import { Button } from "@/components/ui/button"
import { DisabledTooltip } from "@/components/shared/disabled-tooltip"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { extractApiReason } from "@/lib/api/error-reason"
import { openBrowserPathInExplorer } from "@/lib/api/file-ops/file-ops-browser"
import { getFileManagerLabelKey } from "@/lib/ui/platform/platform-ui"
import { cn } from "@/lib/utils"

type ExplorerErrorKey =
  | "FORBIDDEN"
  | "UNSUPPORTED_PLATFORM"
  | "HEADLESS_ENVIRONMENT"
  | "NOT_FOUND"
  | "EXPLORER_LAUNCH_FAILED"
  | "VALIDATION_ERROR"
  | "BACKEND_UNAVAILABLE"
  | "fallback"

const KNOWN_EXPLORER_ERROR_KEYS = new Set<string>([
  "FORBIDDEN",
  "UNSUPPORTED_PLATFORM",
  "HEADLESS_ENVIRONMENT",
  "NOT_FOUND",
  "EXPLORER_LAUNCH_FAILED",
  "VALIDATION_ERROR",
  "BACKEND_UNAVAILABLE",
])

function resolveExplorerErrorKey(cause: unknown): ExplorerErrorKey {
  const { code, reason, statusCode } = extractApiReason(cause)
  if (KNOWN_EXPLORER_ERROR_KEYS.has(code)) return code as ExplorerErrorKey
  if (reason && KNOWN_EXPLORER_ERROR_KEYS.has(reason)) return reason as ExplorerErrorKey
  if (statusCode === 403) return "FORBIDDEN"
  if (statusCode === 404) return "NOT_FOUND"
  if (statusCode === 400) return "VALIDATION_ERROR"
  if (statusCode === 503) return "BACKEND_UNAVAILABLE"
  return "fallback"
}

interface OpenInExplorerButtonProps {
  path: string
  iconOnly?: boolean
  size?: "sm" | "default" | "icon-sm" | "icon"
  variant?: "ghost" | "outline" | "secondary"
  className?: string
}

export function OpenInExplorerButton({
  path,
  iconOnly = true,
  size = iconOnly ? "icon-sm" : "sm",
  variant = "ghost",
  className,
}: OpenInExplorerButtonProps) {
  const t = useTranslations("common")
  const capabilities = usePlatformCapabilities()
  const app = t(`platform.fileManager.${getFileManagerLabelKey(capabilities)}`)
  const unsupportedReason = !capabilities.fileManager.openSupported
    ? t(
        `pathActions.openInExplorerDisabled.${capabilities.fileManager.reason ?? "UNSUPPORTED_PLATFORM"}`,
        { app },
      )
    : null
  const [opening, setOpening] = useState(false)

  async function handleOpen(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
    if (opening || unsupportedReason) return
    setOpening(true)
    try {
      await openBrowserPathInExplorer(path)
      toast.success(t("pathActions.openedInExplorer", { app }))
    } catch (error) {
      const errorKey = resolveExplorerErrorKey(error)
      toast.error(t(`pathActions.openInExplorerErrors.${errorKey}`, { app }))
    } finally {
      setOpening(false)
    }
  }

  const label = t(
    opening ? "pathActions.openingInExplorer" : "pathActions.openInExplorer",
  )

  const button = (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={opening || Boolean(unsupportedReason)}
      aria-busy={opening || undefined}
      className={cn("shrink-0", className)}
      aria-label={t("pathActions.openInExplorerAria", { path, app })}
      onClick={(event) => {
        void handleOpen(event)
      }}
    >
      {opening ? (
        <Loader2Icon aria-hidden="true" className="animate-spin" />
      ) : (
        <FolderOpenIcon aria-hidden="true" />
      )}
      {iconOnly ? null : <span>{label}</span>}
    </Button>
  )

  if (unsupportedReason) {
    return (
      <DisabledTooltip reason={unsupportedReason}>
        {button}
      </DisabledTooltip>
    )
  }

  if (!iconOnly) return button

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
