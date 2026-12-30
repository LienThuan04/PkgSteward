import "server-only"

import { headers } from "next/headers"
import { apiFetchEnvelope } from "../client.ts"
import { pluginSandboxDocumentPath, settingsPaths } from "./settings-paths.ts"
import { sanitizeSettingsSnapshotForBrowser } from "@/lib/settings/runtime/sanitize-settings-snapshot"
import type { ApiResponse } from "@/lib/api/types"
import type {
  BundledCatalogPlugin,
  PluginInstallPreviewResponse,
  PluginRollbackPreviewResponse,
  PluginsCatalog,
  PluginSandboxDocumentResponse,
  PluginTrashItem,
  PluginUninstallPreviewResponse,
  PreferencesPatch,
  PrivilegedSettingsPatch,
  SettingsExportResponse,
  SettingsPreviewResponse,
  SettingsResetScope,
  SettingsSnapshot,
  UpdateApplyExecuteResponse,
  UpdateApplyPreviewResponse,
  UpdateStatusResponse,
} from "@/lib/settings/types"

const jsonInit = (method: "POST" | "PATCH", body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
})

async function withSanitizedSnapshot(
  promise: Promise<ApiResponse<SettingsSnapshot>>,
  workspaceHost?: string | null
): Promise<ApiResponse<SettingsSnapshot>> {
  const resolvedHost =
    workspaceHost !== undefined
      ? workspaceHost
      : (await headers().catch(() => null))?.get("host") ?? null
  const envelope = await promise
  if (!envelope.data) {
    return envelope
  }
  return {
    ...envelope,
    data: sanitizeSettingsSnapshotForBrowser(envelope.data, resolvedHost),
  }
}

export function getSettings(
  signal?: AbortSignal,
  workspaceHost?: string | null
): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.root, { method: "GET", signal }),
    workspaceHost
  )
}

export function updatePreferences(input: PreferencesPatch): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.preferences, jsonInit("PATCH", input))
  )
}

export function previewSettingsUpdate(input: PrivilegedSettingsPatch): Promise<ApiResponse<SettingsPreviewResponse>> {
  return apiFetchEnvelope<SettingsPreviewResponse>(settingsPaths.preview, jsonInit("POST", input))
}

export function executeSettingsUpdate(input: {
  previewId: string
  confirm: boolean
  acknowledgedRisks?: string[]
}): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.root, jsonInit("PATCH", input), null)
  )
}

export function exportSettings(signal?: AbortSignal): Promise<ApiResponse<SettingsExportResponse>> {
  return apiFetchEnvelope<SettingsExportResponse>(settingsPaths.export, { method: "GET", signal })
}

export function previewSettingsImport(document: Record<string, unknown>): Promise<ApiResponse<SettingsPreviewResponse>> {
  return apiFetchEnvelope<SettingsPreviewResponse>(settingsPaths.importPreview, jsonInit("POST", { document }))
}

export function executeSettingsImport(input: {
  previewId: string
  confirm: boolean
  acknowledgedRisks?: string[]
}): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.importExecute, jsonInit("POST", input), null)
  )
}

export function previewSettingsReset(scope: SettingsResetScope): Promise<ApiResponse<SettingsPreviewResponse>> {
  return apiFetchEnvelope<SettingsPreviewResponse>(settingsPaths.resetPreview, jsonInit("POST", { scope }))
}

export function executeSettingsReset(input: {
  previewId: string
  confirm: boolean
  acknowledgedRisks?: string[]
}): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.resetExecute, jsonInit("POST", input), null)
  )
}

export function undoSettings(input: {
  expectedCurrentHash: string
}): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.undo, jsonInit("POST", input), null)
  )
}

export function redoSettings(input: {
  expectedCurrentHash: string
}): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.redo, jsonInit("POST", input), null)
  )
}

export function getPluginsCatalog(signal?: AbortSignal): Promise<ApiResponse<PluginsCatalog>> {
  return apiFetchEnvelope<PluginsCatalog>(settingsPaths.plugins, { method: "GET", signal })
}

export function getBundledPluginsCatalog(
  signal?: AbortSignal
): Promise<ApiResponse<BundledCatalogPlugin[]>> {
  return apiFetchEnvelope<BundledCatalogPlugin[]>(settingsPaths.pluginsCatalog, {
    method: "GET",
    signal,
  })
}

export function previewPluginInstallJson(input: {
  url?: string
  fileName?: string
  contentBase64?: string
  catalogId?: string
  localPath?: string
}): Promise<ApiResponse<PluginInstallPreviewResponse>> {
  return apiFetchEnvelope<PluginInstallPreviewResponse>(
    settingsPaths.pluginsInstallPreview,
    jsonInit("POST", input),
    null
  )
}

export function previewPluginInstallBinary(
  fileNameHeader: string,
  bytes: ArrayBuffer
): Promise<ApiResponse<PluginInstallPreviewResponse>> {
  return apiFetchEnvelope<PluginInstallPreviewResponse>(
    settingsPaths.pluginsInstallPreview,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "x-plugin-filename": fileNameHeader,
      },
      body: bytes,
    },
    null
  )
}

export function executePluginInstall(input: {
  previewId: string
  confirm: boolean
  acknowledgedRisks?: string[]
}): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.pluginsInstallExecute, jsonInit("POST", input), null)
  )
}

export function previewPluginUninstall(input: { pluginId: string }): Promise<ApiResponse<PluginUninstallPreviewResponse>> {
  return apiFetchEnvelope<PluginUninstallPreviewResponse>(settingsPaths.pluginsUninstallPreview, jsonInit("POST", input))
}

export function executePluginUninstall(input: {
  previewId: string
  confirm: boolean
}): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.pluginsUninstallExecute, jsonInit("POST", input), null)
  )
}

export function listPluginTrash(signal?: AbortSignal): Promise<ApiResponse<PluginTrashItem[]>> {
  return apiFetchEnvelope<PluginTrashItem[]>(settingsPaths.pluginsTrash, { method: "GET", signal })
}

export function previewPluginRollback(input: {
  opId: string
}): Promise<ApiResponse<PluginRollbackPreviewResponse>> {
  return apiFetchEnvelope<PluginRollbackPreviewResponse>(
    settingsPaths.pluginsRollbackPreview,
    jsonInit("POST", input)
  )
}

export function executePluginRollback(input: {
  previewId: string
  confirm: boolean
}): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(
      settingsPaths.pluginsRollbackExecute,
      jsonInit("POST", { previewId: input.previewId, confirm: input.confirm }),
      null
    )
  )
}

export function restoreDefaultPlugins(): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(settingsPaths.pluginsRestoreDefaults, jsonInit("POST", {}), null)
  )
}

export function uploadWallpaperMediaJson(input: {
  fileName: string
  contentBase64: string
}): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(
      settingsPaths.pluginsWallpaperMedia,
      jsonInit("POST", input),
      null
    )
  )
}

export function uploadWallpaperMediaBinary(
  fileNameHeader: string,
  bytes: ArrayBuffer
): Promise<ApiResponse<SettingsSnapshot>> {
  return withSanitizedSnapshot(
    apiFetchEnvelope<SettingsSnapshot>(
      settingsPaths.pluginsWallpaperMedia,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "x-plugin-filename": fileNameHeader,
        },
        body: bytes,
      },
      null
    )
  )
}

export function getPluginSandboxDocument(
  pluginId: string,
  signal?: AbortSignal
): Promise<ApiResponse<PluginSandboxDocumentResponse>> {
  return apiFetchEnvelope<PluginSandboxDocumentResponse>(pluginSandboxDocumentPath(pluginId), { method: "GET", signal })
}

export function getUpdateStatus(signal?: AbortSignal): Promise<ApiResponse<UpdateStatusResponse>> {
  return apiFetchEnvelope<UpdateStatusResponse>(settingsPaths.updateStatus, { method: "GET", signal })
}

export function refreshUpdateStatus(signal?: AbortSignal): Promise<ApiResponse<UpdateStatusResponse>> {
  return apiFetchEnvelope<UpdateStatusResponse>(
    settingsPaths.updateStatusRefresh,
    { method: "POST", signal },
    null
  )
}

export function previewUpdateApply(
  signal?: AbortSignal
): Promise<ApiResponse<UpdateApplyPreviewResponse>> {
  return apiFetchEnvelope<UpdateApplyPreviewResponse>(
    settingsPaths.updateStatusApplyPreview,
    { method: "POST", signal },
    null
  )
}

export function executeUpdateApply(
  input: { previewId: string; confirm: boolean },
  signal?: AbortSignal
): Promise<ApiResponse<UpdateApplyExecuteResponse>> {
  return apiFetchEnvelope<UpdateApplyExecuteResponse>(
    settingsPaths.updateStatusApply,
    { ...jsonInit("POST", input), signal },
    null
  )
}
