import type {
  ExternalEndpointsSettings,
  SelfUpdateUnavailableReason,
  UpdateCheckState,
  UpdateInstallMode,
  UpdateStatusResponse,
} from "../types.ts"

export function deriveTrustedReleaseHosts(
  endpoints: Partial<ExternalEndpointsSettings> | null | undefined,
): ReadonlySet<string> {
  const hosts = new Set<string>()
  if (typeof endpoints?.githubOrigin === "string" && endpoints.githubOrigin.trim()) {
    try {
      const parsed = new URL(endpoints.githubOrigin.trim())
      if (parsed.protocol === "https:" && parsed.hostname) {
        hosts.add(parsed.hostname.toLowerCase())
      }
    } catch {
      // Ignore invalid origin strings.
    }
  }
  for (const list of [endpoints?.npmWebHosts, endpoints?.advisoryAllowedHosts]) {
    if (!Array.isArray(list)) continue
    for (const rawHost of list) {
      if (typeof rawHost !== "string") continue
      const normalized = rawHost.trim().toLowerCase()
      if (normalized) hosts.add(normalized)
    }
  }
  return hosts
}

export function isSafeExternalReleaseUrl(
  rawUrl: string | null | undefined,
  trustedHosts: ReadonlySet<string>,
): boolean {
  if (typeof rawUrl !== "string" || !rawUrl.trim() || trustedHosts.size === 0) return false
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return false
  }
  return (
    parsed.protocol === "https:" &&
    parsed.username === "" &&
    parsed.password === "" &&
    trustedHosts.has(parsed.hostname.toLowerCase())
  )
}

export function resolveUpdateBadgeVariant(
  status: UpdateCheckState | null | undefined,
): "success" | "default" | "destructive" | "secondary" {
  switch (status) {
    case "up-to-date":
      return "success"
    case "update-available":
      return "default"
    case "error":
      return "destructive"
    default:
      return "secondary"
  }
}

export type UpdateCheckErrorTranslationKey =
  | "timeout"
  | "http"
  | "symlink"
  | "config"
  | "generic"

export function resolveUpdateErrorKey(
  rawError: string | null | undefined,
): UpdateCheckErrorTranslationKey {
  if (typeof rawError !== "string" || !rawError.trim()) return "generic"
  const msg = rawError.trim()
  if (/timed?\s*out/i.test(msg)) return "timeout"
  if (/symlink/i.test(msg)) return "symlink"
  if (/\bhttp\s+\d+|response size limit/i.test(msg)) return "http"
  if (/allowedhosts|origin|slug|packagename|invalid update-check/i.test(msg)) {
    return "config"
  }
  return "generic"
}

export function shouldShowUpgradeCommand(
  status: Pick<UpdateStatusResponse, "updateAvailable" | "upgradeCommand"> | null | undefined,
): boolean {
  return Boolean(
    status?.updateAvailable &&
      typeof status.upgradeCommand === "string" &&
      status.upgradeCommand.trim().length > 0,
  )
}

export function shouldShowProactiveUpdateButton(
  status: Pick<UpdateStatusResponse, "updateAvailable" | "latestVersion"> | null | undefined,
): boolean {
  return Boolean(
    status?.updateAvailable &&
      typeof status.latestVersion === "string" &&
      status.latestVersion.trim().length > 0,
  )
}

export type SelfUpdateUnavailableTranslationKey =
  | "busy"
  | "upToDate"
  | "devMode"
  | "notLauncherManaged"
  | "githubOnly"
  | "disabledByEnv"
  | "generic"

export function resolveSelfUpdateUnavailableKey(
  reason: SelfUpdateUnavailableReason | null | undefined,
  activeOperationsBusy = false,
): SelfUpdateUnavailableTranslationKey {
  if (activeOperationsBusy) return "busy"
  switch (reason) {
    case "up_to_date":
      return "upToDate"
    case "dev_mode":
      return "devMode"
    case "not_launcher_managed":
      return "notLauncherManaged"
    case "github_only":
      return "githubOnly"
    case "disabled_by_env":
      return "disabledByEnv"
    default:
      return "generic"
  }
}

export function resolveInstallModeKey(
  mode: UpdateInstallMode | null | undefined,
): "global" | "npx" | "dev" {
  if (mode === "npx") return "npx"
  if (mode === "dev") return "dev"
  return "global"
}

export type RestartPollOutcome = "complete" | "disconnected" | "waiting"

export function evaluateRestartPollResult(
  probe: { ok: boolean; currentVersion?: string | null },
  targetVersion: string,
  sawDisconnect: boolean,
): RestartPollOutcome {
  if (!probe.ok) {
    return "disconnected"
  }
  if (probe.currentVersion === targetVersion || sawDisconnect) {
    return "complete"
  }
  return "waiting"
}
