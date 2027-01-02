"use client"

import { useState } from "react"
import { MenuIcon } from "lucide-react"
import { useTranslations } from "next-intl"

import { Logo } from "@/components/layout/logo"
import { NavLinks } from "@/components/layout/nav-links"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"

/** Menu điều hướng dạng drawer cho màn hình nhỏ hoặc hẹp. */
export function MobileNav({
  triggerClassName = "md:hidden",
  side = "left",
}: {
  triggerClassName?: string
  side?: "left" | "right"
} = {}) {
  const t = useTranslations("nav")
  const navigationTitle = t("mainNavigation")
  const [open, setOpen] = useState(false)

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={triggerClassName}
          aria-label={t("openMenu")}
        >
          <MenuIcon />
        </Button>
      </SheetTrigger>
      <SheetContent side={side} className="pb-[env(safe-area-inset-bottom)]">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2 pr-8 text-heading-lg font-bold text-primary">
            <Logo className="size-8 shrink-0" />
            {navigationTitle}
          </SheetTitle>
        </SheetHeader>
        <nav aria-label={navigationTitle} className="px-4">
          <NavLinks orientation="vertical" showShortcutTooltips={false} onNavigate={() => setOpen(false)} />
        </nav>
      </SheetContent>
    </Sheet>
  )
}
