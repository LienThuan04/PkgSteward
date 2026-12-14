"use client"

import { useState } from "react"
import { FolderOpenIcon, Loader2Icon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { extractApiReason } from "@/lib/api/error-reason"
import { openBrowserPathInExplorer } from "@/lib/api/file-ops/file-ops-browser"
import { cn } from "@/lib/utils"

type ExplorerErrorKey =
  | "FORBIDDEN"
  | "UNSUPPORTED_PLATFORM"
  | "NOT_FOUND"
  | "EXPLORER_LAUNCH_FAILED"
  | "VALIDATION_ERROR"
  | "BACKEND_UNAVAILABLE"
  | "fallback"

const KNOWN_EXPLORER_ERROR_KEYS = new Set<string>([
  "FORBIDDEN",
  "UNSUPPORTED_PLATFORM",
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
  const [opening, setOpening] = useState(false)

  async function handleOpen(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
    if (opening) return
    setOpening(true)
    try {
      await openBrowserPathInExplorer(path)
      toast.success(t("pathActions.openedInExplorer"))
    } catch (error) {
      const errorKey = resolveExplorerErrorKey(error)
      toast.error(t(`pathActions.openInExplorerErrors.${errorKey}`))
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
      disabled={opening}
      aria-busy={opening || undefined}
      className={cn("shrink-0", className)}
      aria-label={t("pathActions.openInExplorerAria", { path })}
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

  if (!iconOnly) return button

  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
