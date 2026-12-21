import { PKGSTEWARD_DEFAULTS } from "../config/pkgsteward-defaults.ts"

// Cổng FE không cố định: proxy truyền vào cổng đang chạy (PORT đã cấu hình).
const LOOPBACK_HOSTNAMES: readonly string[] = PKGSTEWARD_DEFAULTS.server.loopbackHostnames

const trimAsciiOws = (value: string): string => {
  let start = 0
  let end = value.length
  while (start < end && (value[start] === " " || value[start] === "\t")) start += 1
  while (end > start && (value[end - 1] === " " || value[end - 1] === "\t")) end -= 1
  return value.slice(start, end)
}

const trimTrailingSlashes = (value: string): string => {
  let end = value.length
  while (end > 0 && value[end - 1] === "/") end -= 1
  return value.slice(0, end)
}

const hasForbiddenOriginChars = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x20 || code === 0x7f || code === 0xa0) return true
  }
  return false
}

// Chặn DNS rebinding: chỉ nhận Host loopback đúng cổng FE, không phân biệt hoa thường.
export function isAllowedHost(
  host: string | null | undefined,
  port: number
): boolean {
  if (!host) return false
  const value = trimAsciiOws(host).toLowerCase()
  return LOOPBACK_HOSTNAMES.some((name) => value === `${name}:${port}`)
}

const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"]

export function frontendOrigins(port: number): string[] {
  return LOOPBACK_HOSTNAMES.map((name) => `http://${name}:${port}`)
}

/**
 * Strictly validates an Origin header against the configured loopback frontend port
 * using URL parsing and exact protocol + hostname + port comparison.
 */
export function isAllowedOrigin(
  origin: string | null | undefined,
  port: number
): boolean {
  if (typeof origin !== "string") return false
  const trimmed = trimTrailingSlashes(trimAsciiOws(origin))
  if (trimmed === "" || hasForbiddenOriginChars(trimmed)) return false
  if (trimmed.toLowerCase() === "null") return false

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }

  if (
    parsed.protocol !== "http:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    parsed.pathname !== "/" ||
    parsed.port !== String(port) ||
    !LOOPBACK_HOSTNAMES.includes(parsed.hostname)
  ) {
    return false
  }

  return trimmed.toLowerCase() === `http://${parsed.hostname}:${parsed.port}`
}

export interface IApiWriteRequest {
  method: string
  pathname: string
  origin: string | null
  secFetchSite: string | null
}

const isApiPath = (pathname: string) => pathname === "/api" || pathname.startsWith("/api/")

// Chặn CSRF vào Route Handler /api/*: request ghi bị từ chối khi (a) có Origin không phải FE,
// hoặc (b) trình duyệt đánh dấu Sec-Fetch-Site: cross-site. Không có Origin (curl) thì cho qua.
export function isAllowedApiWrite(
  { method, pathname, origin, secFetchSite }: IApiWriteRequest,
  port: number
): boolean {
  if (!WRITE_METHODS.includes(method.toUpperCase()) || !isApiPath(pathname)) return true
  if (secFetchSite !== null && secFetchSite.trim().toLowerCase() === "cross-site") return false
  if (origin === null) return true
  return isAllowedOrigin(origin, port)
}

export interface IProxyCheckRequest extends IApiWriteRequest {
  host: string | null | undefined
}

export type ProxyCheckResult =
  | { allowed: true }
  | { allowed: false; message: "Host not allowed" | "Cross-site request not allowed" }

export function evaluateProxyRequest(
  { host, method, pathname, origin, secFetchSite }: IProxyCheckRequest,
  port: number
): ProxyCheckResult {
  if (!isAllowedHost(host, port)) {
    return { allowed: false, message: "Host not allowed" }
  }
  if (origin !== null && !isAllowedOrigin(origin, port)) {
    return { allowed: false, message: "Cross-site request not allowed" }
  }
  if (!isAllowedApiWrite({ method, pathname, origin, secFetchSite }, port)) {
    return { allowed: false, message: "Cross-site request not allowed" }
  }
  return { allowed: true }
}
