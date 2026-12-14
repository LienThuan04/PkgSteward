"use client"

import { useEffect, useRef, useState } from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

interface CopyPathButtonProps {
  path: string
  iconOnly?: boolean
  size?: "sm" | "default" | "icon-sm" | "icon"
  variant?: "ghost" | "outline" | "secondary"
  className?: string
}

export function CopyPathButton({
  path,
  iconOnly = true,
  size = iconOnly ? "icon-sm" : "sm",
  variant = "ghost",
  className,
}: CopyPathButtonProps) {
  const t = useTranslations("common")
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  async function handleCopy(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable")
      }
      await navigator.clipboard.writeText(path)
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
      setCopied(true)
      toast.success(t("pathActions.copiedToast"))
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        setCopied(false)
      }, 2000)
    } catch {
      toast.error(t("pathActions.copyFailed"))
    }
  }

  const label = t(copied ? "pathActions.copied" : "pathActions.copyPath")
  const button = (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={cn("shrink-0", className)}
      aria-label={t("pathActions.copyPathAria", { path })}
      onClick={(event) => {
        void handleCopy(event)
      }}
    >
      {copied ? (
        <CheckIcon aria-hidden="true" className="text-foreground" />
      ) : (
        <CopyIcon aria-hidden="true" />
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
