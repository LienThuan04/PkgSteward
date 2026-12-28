import type { SVGProps } from "react"

import { cn } from "@/lib/utils"

/**
 * Logo PkgSteward: nhân kiện hàng có rãnh niêm phong nổi trên đôi cánh đỡ 45° dáng dấu kiểm,
 * đặt trên nền Obsidian bo góc; đồng bộ hình học với app/icon.svg và đọc màu qua token theme.
 */
export function Logo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" focusable="false" {...props}>
      <rect width="512" height="512" rx="116" className="fill-logo-surface" />
      <path
        className="fill-logo-core"
        d="M 156.74 172.36 A 21.78 21.78 0 0 1 156.74 141.56 L 175.64 122.66 A 5.94 5.94 0 0 1 184.04 122.66 L 225.34 163.96 A 10.89 10.89 0 0 0 240.74 163.96 L 249.14 155.56 A 10.89 10.89 0 0 0 249.14 140.16 L 207.84 98.86 A 5.94 5.94 0 0 1 207.84 90.46 L 226.74 71.56 A 21.78 21.78 0 0 1 257.54 71.56 L 327.54 141.56 A 21.78 21.78 0 0 1 327.54 172.36 L 257.54 242.36 A 21.78 21.78 0 0 1 226.74 242.36 Z"
      />
      <path
        className="fill-logo-cradle"
        d="M 90.73 289.56 A 33.52 33.52 0 0 1 90.73 242.16 L 92.71 240.18 A 33.52 33.52 0 0 1 140.11 240.18 L 215.28 315.35 A 8.41 8.41 0 0 1 215.28 327.25 L 177.8 364.73 A 8.41 8.41 0 0 1 165.9 364.73 Z M 207.62 394.57 A 8.41 8.41 0 0 1 207.62 382.67 L 373.87 216.42 A 33.52 33.52 0 0 1 421.27 216.42 L 423.25 218.4 A 33.52 33.52 0 0 1 423.25 265.8 L 269.6 419.45 A 26.23 26.23 0 0 1 232.5 419.45 Z"
      />
    </svg>
  )
}

/**
 * Wordmark hai tông màu của PkgSteward: phần "Pkg" dùng màu primary và phần
 * "Steward" dùng màu foreground để giữ tương phản tốt ở cả chế độ sáng và tối.
 */
export function BrandWordmark({
  label = "PkgSteward",
  className,
}: {
  label?: string
  className?: string
}) {
  if (label.startsWith("Pkg")) {
    return (
      <span className={className}>
        <span className="text-primary">Pkg</span>
        <span className="text-foreground">{label.slice(3)}</span>
      </span>
    )
  }

  return <span className={cn("text-primary", className)}>{label}</span>
}
