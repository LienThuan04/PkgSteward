import type { SVGProps } from "react"

import { cn } from "@/lib/utils"

/**
 * Logo PkgSteward không viền khung: nhân kiện hàng có rãnh niêm phong đặt trên đôi cánh đỡ
 * 45° dáng dấu kiểm; đồng bộ hình học với app/icon.svg và đọc màu qua token theme.
 */
export function Logo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 256 256" aria-hidden="true" focusable="false" {...props}>
      <g transform="translate(-25.09 -26.85) scale(1.196)">
        <path
          className="fill-logo-core"
          d="M 80.69 88.78 A 11 11 0 0 1 80.69 73.22 L 90.24 63.68 A 3 3 0 0 1 94.48 63.68 L 114.28 83.47 A 6 6 0 0 0 122.77 83.47 L 123.47 82.77 A 6 6 0 0 0 123.47 74.28 L 103.68 54.48 A 3 3 0 0 1 103.68 50.24 L 113.22 40.69 A 11 11 0 0 1 128.78 40.69 L 161.31 73.22 A 11 11 0 0 1 161.31 88.78 L 128.78 121.31 A 11 11 0 0 1 113.22 121.31 Z"
        />
        <path
          className="fill-logo-cradle"
          d="M 45.48 149.48 A 17.65 17.65 0 0 1 45.48 124.52 L 46.52 123.48 A 17.65 17.65 0 0 1 71.48 123.48 L 109.46 161.46 A 5 5 0 0 1 109.46 168.54 L 90.54 187.46 A 5 5 0 0 1 83.46 187.46 Z M 100.54 200.54 A 5 5 0 0 1 100.54 193.46 L 184.52 109.48 A 17.65 17.65 0 0 1 209.48 109.48 L 210.52 110.52 A 17.65 17.65 0 0 1 210.52 135.48 L 132.9 213.1 A 14 14 0 0 1 113.1 213.1 Z"
        />
      </g>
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
