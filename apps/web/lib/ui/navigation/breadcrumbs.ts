export type BreadcrumbLabelKey =
  | "projects"
  | "projectDetail"
  | "fileManager"
  | "diskUsage"
  | "cleanup"
  | "globalPackages"
  | "nodeRuntime"
  | "settings"
  | "designSystem"

export interface BreadcrumbItem {
  id: string
  href: string | null
  labelKey?: BreadcrumbLabelKey
  literalLabel?: string
  title?: string
  current: boolean
}

const ROUTE_LABEL_BY_PATH: Readonly<Record<string, BreadcrumbLabelKey>> = {
  "/disk-usage": "diskUsage",
  "/cleanup": "cleanup",
  "/global-packages": "globalPackages",
  "/node-runtime": "nodeRuntime",
  "/settings": "settings",
  "/design-system": "designSystem",
}

/**
 * Extracts the final folder or project segment cleanly across Windows and POSIX paths.
 */
export function extractPathBasename(rawPath: string | null | undefined): string | null {
  if (typeof rawPath !== "string") return null
  const trimmed = rawPath.trim()
  if (!trimmed) return null

  const normalized = trimmed.replace(/[\\/]+$/, "")
  if (!normalized) {
    return "/"
  }

  if (/^[A-Za-z]:$/.test(normalized)) {
    return normalized
  }

  const lastSep = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"))
  if (lastSep === -1) {
    return normalized
  }
  const base = normalized.slice(lastSep + 1)
  return base || normalized
}

/**
 * Builds contextual breadcrumb items from the current pathname and optional `path` query parameter.
 */
export function buildBreadcrumbItems(
  pathname: string,
  params: { path?: string | null } = {}
): BreadcrumbItem[] {
  const cleanPathname = pathname.trim().replace(/\/+$/, "") || "/"
  const rawProjectPath = typeof params.path === "string" ? params.path.trim() : ""
  const projectLabel = extractPathBasename(rawProjectPath)

  if (cleanPathname === "/") {
    return [{ id: "root", href: null, labelKey: "projects", current: true }]
  }

  if (cleanPathname === "/projects" || cleanPathname.startsWith("/projects/")) {
    if (projectLabel) {
      return [
        { id: "root", href: "/", labelKey: "projects", current: false },
        {
          id: "project",
          href: null,
          literalLabel: projectLabel,
          title: rawProjectPath,
          current: true,
        },
      ]
    }
    return [
      { id: "root", href: "/", labelKey: "projects", current: false },
      { id: "project", href: null, labelKey: "projectDetail", current: true },
    ]
  }

  if (cleanPathname === "/files" || cleanPathname.startsWith("/files/")) {
    if (projectLabel) {
      const projectHref = `/projects?${new URLSearchParams({ path: rawProjectPath }).toString()}`
      return [
        { id: "root", href: "/", labelKey: "projects", current: false },
        {
          id: "project",
          href: projectHref,
          literalLabel: projectLabel,
          title: rawProjectPath,
          current: false,
        },
        { id: "files", href: null, labelKey: "fileManager", current: true },
      ]
    }
    return [
      { id: "root", href: "/", labelKey: "projects", current: false },
      { id: "files", href: null, labelKey: "fileManager", current: true },
    ]
  }

  const matchedKey = ROUTE_LABEL_BY_PATH[cleanPathname]
  if (matchedKey) {
    return [
      { id: "root", href: "/", labelKey: "projects", current: false },
      { id: cleanPathname.slice(1), href: null, labelKey: matchedKey, current: true },
    ]
  }

  const fallbackSegment = cleanPathname.replace(/^\/+|\/+$/g, "")
  if (!fallbackSegment) {
    return [{ id: "root", href: null, labelKey: "projects", current: true }]
  }
  return [
    { id: "root", href: "/", labelKey: "projects", current: false },
    { id: fallbackSegment, href: null, literalLabel: fallbackSegment, current: true },
  ]
}
