import type * as React from "react"

import { formatComboTokens } from "@/lib/shortcuts/shortcut-keys"
import { cn } from "@/lib/utils"

/** Single semantic keycap element following PkgSteward design tokens. */
export function Kbd({
  size = "sm",
  className,
  children,
  ...props
}: React.ComponentProps<"kbd"> & {
  size?: "sm" | "md"
}) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "inline-flex items-center justify-center rounded-sm border border-border bg-muted font-mono font-medium text-foreground shadow-xs select-none",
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
  emptyLabel,
  isMac = false,
  size = "sm",
  className,
}: {
  combo: string | null | undefined
  emptyLabel?: string
  isMac?: boolean
  size?: "sm" | "md"
  className?: string
}) {
  const tokens = combo ? formatComboTokens(combo, { isMac }) : []
  if (tokens.length === 0) {
    return emptyLabel ? (
      <span className={cn("text-caption text-muted-foreground", className)}>{emptyLabel}</span>
    ) : null
  }

  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {tokens.map((token, index) => (
        <Kbd key={`${index}-${token}`} size={size}>
          {token}
        </Kbd>
      ))}
    </span>
  )
}
