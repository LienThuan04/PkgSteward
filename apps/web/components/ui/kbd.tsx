"use client"

import type * as React from "react"

import { usePlatformCapabilities } from "@/components/settings/settings-provider"
import { formatComboTokens } from "@/lib/shortcuts/shortcut-keys"
import { cn } from "@/lib/utils"

/** Single semantic keycap element following PkgSteward design tokens. */
export function Kbd({
  size = "sm",
  tone = "default",
  className,
  children,
  ...props
}: React.ComponentProps<"kbd"> & {
  size?: "sm" | "md"
  tone?: "default" | "inverted"
}) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "inline-flex items-center justify-center rounded-sm border font-mono font-medium select-none",
        tone === "inverted"
          ? "border-background/25 bg-background/15 text-background shadow-none"
          : "border-border bg-muted text-foreground shadow-xs",
        size === "sm" ? "min-w-5 px-1.5 py-0.5 text-caption" : "min-w-6 px-2 py-0.5 text-body-sm",
        className,
      )}
      {...props}
    >
      {children}
    </kbd>
  )
}

/** Renders a canonical shortcut combination as discrete keycap badges. */
export function ShortcutKeycaps({
  combo,
  displayTokens,
  emptyLabel,
  isMac,
  size = "sm",
  tone = "default",
  className,
}: {
  combo: string | null | undefined
  /** Optional display-only tokens for non-assignable keys (e.g. ["Esc"]). */
  displayTokens?: readonly string[]
  emptyLabel?: string
  isMac?: boolean
  size?: "sm" | "md"
  tone?: "default" | "inverted"
  className?: string
}) {
  const { isMacOs } = usePlatformCapabilities()
  const effectiveIsMac = isMac ?? isMacOs
  const tokens =
    displayTokens && displayTokens.length > 0
      ? displayTokens
      : combo
        ? formatComboTokens(combo, { isMac: effectiveIsMac })
        : []
  if (tokens.length === 0) {
    return emptyLabel ? (
      <span className={cn("text-caption text-muted-foreground", className)}>{emptyLabel}</span>
    ) : null
  }

  return (
    <span className={cn("inline-flex shrink-0 flex-nowrap items-center gap-1 whitespace-nowrap", className)}>
      {tokens.map((token, index) => (
        <Kbd key={`${index}-${token}`} size={size} tone={tone}>
          {token}
        </Kbd>
      ))}
    </span>
  )
}
