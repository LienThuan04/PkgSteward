"use client"

import { useMemo, useState, type ReactElement } from "react"

import { useSettingsShortcutsOptional } from "@/components/settings/settings-provider"
import { ShortcutKeycaps } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { getActiveShortcutCombo, type ShortcutId } from "@/lib/shortcuts/shortcut-registry"

export function useResolvedShortcutCombo(id: ShortcutId | undefined): string | null {
  const shortcuts = useSettingsShortcutsOptional()
  return useMemo(() => {
    if (!id) return null
    return getActiveShortcutCombo(shortcuts, id)
  }, [id, shortcuts])
}

export interface ShortcutTooltipProps {
  label: string
  shortcutId?: ShortcutId
  /** Explicit combo for non-registry scoped shortcuts (e.g. "ctrl+z", "ctrl+y"). */
  combo?: string | null
  /** Explicit display-only keycap tokens for non-assignable keys (e.g. ["Esc"]). */
  displayTokens?: readonly string[]
  side?: "top" | "right" | "bottom" | "left"
  sideOffset?: number
  delayDuration?: number
  /** Hide tooltip entirely when the shortcut is disabled or unbound. */
  onlyWhenBound?: boolean
  /** Suppress while a parent DisabledTooltip or open DropdownMenu owns hover feedback. */
  suppressed?: boolean
  children: ReactElement
}

/**
 * Wraps a trigger in a strictly controlled Radix Tooltip showing the action label and
 * live active keycaps without mutating child props or unmounting the trigger DOM node.
 */
export function ShortcutTooltip({
  label,
  shortcutId,
  combo,
  displayTokens,
  side = "bottom",
  sideOffset = 6,
  delayDuration = 350,
  onlyWhenBound = false,
  suppressed = false,
  children,
}: ShortcutTooltipProps) {
  const hasExplicitDisplay = Boolean(displayTokens && displayTokens.length > 0)
  const resolvedCombo = useResolvedShortcutCombo(
    hasExplicitDisplay || combo !== undefined ? undefined : shortcutId
  )
  const activeCombo = combo !== undefined ? combo : resolvedCombo
  const hasKeycaps = hasExplicitDisplay || Boolean(activeCombo)
  const canShow = !suppressed && (!onlyWhenBound || hasKeycaps)
  const [open, setOpen] = useState(false)

  if (!canShow && open) {
    setOpen(false)
  }

  return (
    <Tooltip
      open={canShow && open}
      onOpenChange={(next) => setOpen(canShow && next)}
      delayDuration={delayDuration}
    >
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {canShow ? (
        <TooltipContent side={side} sideOffset={sideOffset} className="z-60 gap-2">
          <span>{label}</span>
          {hasKeycaps ? (
            <ShortcutKeycaps
              combo={activeCombo}
              displayTokens={displayTokens}
              tone="inverted"
              size="sm"
            />
          ) : null}
        </TooltipContent>
      ) : null}
    </Tooltip>
  )
}
