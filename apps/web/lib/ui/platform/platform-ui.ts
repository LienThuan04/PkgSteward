import type { RunnerContext } from "../../api/types.ts"

export type PlatformCapabilityOs = "win32" | "darwin" | "linux" | "unsupported"
export type FileManagerKind = "explorer" | "finder" | "files" | "unavailable"
export type FileManagerUnavailableReason = "HEADLESS_ENVIRONMENT" | "UNSUPPORTED_PLATFORM"
export type TrashKind = "recycle-bin" | "trash" | "unavailable"
export type RunnerCapabilityMode = "native_console" | "streamed" | "unsupported"

export interface PlatformCapabilities {
  readonly os: PlatformCapabilityOs
  readonly isWindows: boolean
  readonly isMacOs: boolean
  readonly isLinux: boolean
  readonly hasDesktopSession: boolean
  readonly fileManager: {
    readonly kind: FileManagerKind
    readonly openSupported: boolean
    readonly reason: FileManagerUnavailableReason | null
  }
  readonly trash: {
    readonly kind: TrashKind
    readonly supported: boolean
    readonly openSupported: boolean
  }
  readonly nativeConsole: {
    readonly supported: boolean
    readonly shells: readonly ("cmd" | "powershell")[]
  }
  readonly runner: {
    readonly supported: boolean
    readonly mode: RunnerCapabilityMode
    readonly showShellSelector: boolean
    readonly showStreamedLogs: boolean
  }
}

export type FileManagerLabelKey = "explorer" | "finder" | "files" | "generic"
export type TrashLabelKey = "recycleBin" | "trash"

/**
 * Formats Node.js `process.platform` identifiers for user-facing labels.
 */
export function formatPlatformDisplayName(platform?: string | null): string {
  const trimmed = typeof platform === "string" ? platform.trim() : ""
  if (!trimmed) return "Unknown"
  if (trimmed === "win32") return "Windows"
  if (trimmed === "darwin") return "macOS"
  if (trimmed === "linux") return "Linux"
  return trimmed
}

/**
 * Builds deterministic capabilities when `systemPaths.capabilities` is unavailable
 * (pre-hydration or older API snapshots) without assuming Windows when platform is unknown.
 */
export function resolveFallbackPlatformCapabilities(platform?: string | null): PlatformCapabilities {
  if (platform === "win32") {
    return {
      os: "win32",
      isWindows: true,
      isMacOs: false,
      isLinux: false,
      hasDesktopSession: true,
      fileManager: { kind: "explorer", openSupported: true, reason: null },
      trash: { kind: "recycle-bin", supported: true, openSupported: true },
      nativeConsole: { supported: true, shells: ["cmd", "powershell"] },
      runner: {
        supported: true,
        mode: "native_console",
        showShellSelector: true,
        showStreamedLogs: false,
      },
    }
  }

  if (platform === "darwin") {
    return {
      os: "darwin",
      isWindows: false,
      isMacOs: true,
      isLinux: false,
      hasDesktopSession: true,
      fileManager: { kind: "finder", openSupported: true, reason: null },
      trash: { kind: "trash", supported: true, openSupported: true },
      nativeConsole: { supported: false, shells: [] },
      runner: {
        supported: true,
        mode: "streamed",
        showShellSelector: false,
        showStreamedLogs: true,
      },
    }
  }

  if (platform === "linux") {
    return {
      os: "linux",
      isWindows: false,
      isMacOs: false,
      isLinux: true,
      hasDesktopSession: false,
      fileManager: {
        kind: "files",
        openSupported: false,
        reason: "HEADLESS_ENVIRONMENT",
      },
      trash: { kind: "trash", supported: true, openSupported: false },
      nativeConsole: { supported: false, shells: [] },
      runner: {
        supported: true,
        mode: "streamed",
        showShellSelector: false,
        showStreamedLogs: true,
      },
    }
  }

  return {
    os: "unsupported",
    isWindows: false,
    isMacOs: false,
    isLinux: false,
    hasDesktopSession: false,
    fileManager: {
      kind: "unavailable",
      openSupported: false,
      reason: "UNSUPPORTED_PLATFORM",
    },
    trash: { kind: "unavailable", supported: false, openSupported: false },
    nativeConsole: { supported: false, shells: [] },
    runner: {
      supported: false,
      mode: "unsupported",
      showShellSelector: false,
      showStreamedLogs: false,
    },
  }
}

export function resolveCapabilitiesFromSystemPaths(
  systemPaths?: { platform?: string | null; capabilities?: PlatformCapabilities | null } | null,
): PlatformCapabilities {
  if (systemPaths?.capabilities) {
    return systemPaths.capabilities
  }
  return resolveFallbackPlatformCapabilities(systemPaths?.platform)
}

export function getFileManagerLabelKey(
  capabilities: Pick<PlatformCapabilities, "fileManager">,
): FileManagerLabelKey {
  switch (capabilities.fileManager.kind) {
    case "explorer":
      return "explorer"
    case "finder":
      return "finder"
    case "files":
      return "files"
    default:
      return "generic"
  }
}

export function getTrashLabelKey(
  capabilities: Pick<PlatformCapabilities, "trash">,
): TrashLabelKey {
  return capabilities.trash.kind === "recycle-bin" ? "recycleBin" : "trash"
}

export function isStreamedRunnerContext(
  context?: Pick<RunnerContext, "executionMode"> | null,
): boolean {
  return context?.executionMode === "streamed"
}
