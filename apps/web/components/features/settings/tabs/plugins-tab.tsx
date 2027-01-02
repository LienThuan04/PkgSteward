"use client"

import {
  CopyIcon,
  FolderCogIcon,
  GlobeIcon,
  PuzzleIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import { useRef, useState } from "react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import { PluginConfigFields } from "@/components/features/settings/plugins/plugin-config-fields"
import { PluginStoreSection } from "@/components/features/settings/plugins/plugin-store-section"
import {
  usePlatformCapabilities,
  useSettingsBehavior,
} from "@/components/settings/settings-provider"
import { DisabledTooltip } from "@/components/shared/disabled-tooltip"
import {
  resolveExtensionPointBadge,
  resolvePluginEntryDisabledReasonKey,
} from "@/lib/settings/plugins/plugin-ui-state"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  validatePluginConfigDraft,
  validatePluginDirectoryInput,
  validatePluginInstallUrlInput,
  validatePluginLocalDirInput,
  validateTrustedRegistriesInput,
  validateUploadFileSize,
} from "@/lib/settings/validation/settings-validation"
import { useDateFormat } from "@/hooks/use-date-format"
import type {
  DiscoveredPlugin,
  PluginEntrySetting,
  PluginTrashItem,
  PrimitiveConfigValue,
  PrivilegedSettingsPatch,
  SettingsSnapshot,
} from "@/lib/settings/types"

const SAMPLE_MANIFEST = `{
  "id": "vendor.my-extension",
  "name": "My PkgSteward Extension",
  "version": "1.0.0",
  "apiVersion": 1,
  "description": "Metadata-only plugin descriptor",
  "capabilities": ["project-analyzer", "dashboard-widget"],
  "settingsSchema": [
    {
      "key": "intervalSeconds",
      "label": "Check Interval",
      "type": "number",
      "defaultValue": 300,
      "unit": "s"
    }
  ]
}`

type RawPluginDraft = Record<string, string | boolean>

function buildInitialPluginDraft(plugin: DiscoveredPlugin): RawPluginDraft {
  const out: RawPluginDraft = {}
  for (const field of plugin.settingsSchema) {
    const val = plugin.config[field.key] ?? field.defaultValue
    out[field.key] = field.type === "boolean" ? val === true : val === null ? "" : String(val)
  }
  return out
}

function parseDraftToConfig(
  plugin: DiscoveredPlugin,
  draft: RawPluginDraft
): Record<string, PrimitiveConfigValue> {
  const out: Record<string, PrimitiveConfigValue> = { ...plugin.config }
  for (const field of plugin.settingsSchema) {
    const raw = draft[field.key]
    if (field.type === "boolean") {
      out[field.key] = raw === true
    } else if (field.type === "number") {
      const trimmed = typeof raw === "string" ? raw.trim() : ""
      out[field.key] = trimmed === "" ? null : Number(trimmed)
    } else {
      const strVal = typeof raw === "string" ? raw : ""
      out[field.key] = field.format && field.format !== "text" ? strVal.trim() : strVal
    }
  }
  return out
}

function formatTrashBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.max(0, bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function PluginsTab({
  snapshot,
  busy,
  trashItems = [],
  trashLoading = false,
  onUpdatePreferences,
  onPreviewUpdate,
  onPreviewInstallCatalog,
  onPreviewInstallLocalDir,
  onPreviewInstallUrl,
  onPreviewInstallFile,
  onPreviewUninstall,
  onPreviewRollback,
  onRefreshTrash,
  onRestoreDefaults,
  onRefresh,
}: {
  snapshot: SettingsSnapshot
  busy: boolean
  trashItems?: PluginTrashItem[]
  trashLoading?: boolean
  onUpdatePreferences: (patch: {
    plugins?: { enabled?: boolean; entries?: Record<string, PluginEntrySetting> }
  }) => Promise<unknown>
  onPreviewUpdate: (patch: PrivilegedSettingsPatch) => Promise<void>
  onPreviewInstallCatalog: (catalogId: string) => Promise<void>
  onPreviewInstallLocalDir: (localPath: string) => Promise<void>
  onPreviewInstallUrl: (url: string) => Promise<void>
  onPreviewInstallFile: (file: File) => Promise<void>
  onPreviewUninstall: (pluginId: string) => Promise<void>
  onPreviewRollback: (opId: string) => Promise<void>
  onRefreshTrash: () => Promise<void>
  onRestoreDefaults: () => Promise<void>
  onRefresh: () => Promise<unknown>
}) {
  const t = useTranslations("settings.plugins")
  const tVal = useTranslations("settings.validation")
  const tCommon = useTranslations("common")
  const { formatTimestamp } = useDateFormat()
  const capabilities = usePlatformCapabilities()
  const behavior = useSettingsBehavior()
  const pluginsState = snapshot.document.plugins
  const catalog = snapshot.plugins

  const policySig = JSON.stringify([
    pluginsState.allowLocalPlugins,
    pluginsState.directory ?? "",
    pluginsState.harnessDirectory ?? "",
    pluginsState.trustedRegistries,
  ])
  const [policyDraft, setPolicyDraft] = useState<{
    sig: string
    allowLocalPlugins: boolean
    directoryInput: string
    harnessDirectoryInput: string
    registriesInput: string
  } | null>(null)

  const activePolicy =
    policyDraft && policyDraft.sig === policySig
      ? policyDraft
      : {
          sig: policySig,
          allowLocalPlugins: pluginsState.allowLocalPlugins,
          directoryInput: pluginsState.directory ?? "",
          harnessDirectoryInput: pluginsState.harnessDirectory ?? "",
          registriesInput: pluginsState.trustedRegistries.join(", "),
        }
  const allowLocalPlugins = activePolicy.allowLocalPlugins
  const directoryInput = activePolicy.directoryInput
  const harnessDirectoryInput = activePolicy.harnessDirectoryInput
  const registriesInput = activePolicy.registriesInput

  const setAllowLocalPlugins = (next: boolean) =>
    setPolicyDraft({
      ...activePolicy,
      sig: policySig,
      allowLocalPlugins: next,
    })
  const setDirectoryInput = (next: string) =>
    setPolicyDraft({
      ...activePolicy,
      sig: policySig,
      directoryInput: next,
    })
  const setHarnessDirectoryInput = (next: string) =>
    setPolicyDraft({
      ...activePolicy,
      sig: policySig,
      harnessDirectoryInput: next,
    })
  const setRegistriesInput = (next: string) =>
    setPolicyDraft({
      ...activePolicy,
      sig: policySig,
      registriesInput: next,
    })

  const [installUrlInput, setInstallUrlInput] = useState("")
  const [installUrlSubmitted, setInstallUrlSubmitted] = useState(false)
  const [localDirInput, setLocalDirInput] = useState("")
  const [localDirSubmitted, setLocalDirSubmitted] = useState(false)
  const [dragging, setDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false)
  const [editedConfigs, setEditedConfigs] = useState<
    Record<string, { sig: string; draft: RawPluginDraft }>
  >({})

  const handleSelectedInstallFile = (file: File) => {
    const sizeErr = validateUploadFileSize(file.size)
    if (sizeErr) {
      toast.error(tVal(sizeErr))
      return
    }
    void onPreviewInstallFile(file)
  }

  const urlInputError =
    installUrlInput.trim() !== "" || installUrlSubmitted
      ? validatePluginInstallUrlInput(installUrlInput)
      : null
  const localDirError =
    localDirInput.trim() !== "" || localDirSubmitted
      ? validatePluginLocalDirInput(localDirInput)
      : null
  const directoryError = validatePluginDirectoryInput(directoryInput)
  const harnessDirectoryError = validatePluginDirectoryInput(harnessDirectoryInput)
  const registriesError = validateTrustedRegistriesInput(registriesInput)
  const hasPolicyErrors = Boolean(directoryError || harnessDirectoryError || registriesError)

  const handleSaveSecurityPolicy = async (e: React.FormEvent) => {
    e.preventDefault()
    if (hasPolicyErrors) return
    const registries = registriesInput
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)

    await onPreviewUpdate({
      plugins: {
        allowLocalPlugins,
        directory: directoryInput.trim() === "" ? null : directoryInput.trim(),
        harnessDirectory:
          harnessDirectoryInput.trim() === "" ? null : harnessDirectoryInput.trim(),
        trustedRegistries: registries,
      },
    })
  }

  const handleTogglePlugin = async (
    plugin: DiscoveredPlugin,
    enabled: boolean,
    draft: RawPluginDraft
  ) => {
    const errors = validatePluginConfigDraft(plugin.settingsSchema, draft)
    const config =
      Object.keys(errors).length === 0 ? parseDraftToConfig(plugin, draft) : plugin.config
    await onUpdatePreferences({
      plugins: {
        entries: {
          [plugin.id]: {
            enabled,
            source: plugin.preinstalled ? "builtin" : "local",
            config,
          },
        },
      },
    })
  }

  const handleSavePluginConfig = async (
    plugin: DiscoveredPlugin,
    enabled: boolean,
    draft: RawPluginDraft
  ) => {
    const errors = validatePluginConfigDraft(plugin.settingsSchema, draft)
    if (Object.keys(errors).length > 0) return
    await onUpdatePreferences({
      plugins: {
        entries: {
          [plugin.id]: {
            enabled,
            source: plugin.preinstalled ? "builtin" : "local",
            config: parseDraftToConfig(plugin, draft),
          },
        },
      },
    })
  }

  const handleInstallUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setInstallUrlSubmitted(true)
    const err = validatePluginInstallUrlInput(installUrlInput)
    if (err) return
    await onPreviewInstallUrl(installUrlInput.trim())
    setInstallUrlInput("")
    setInstallUrlSubmitted(false)
  }

  const handleInstallLocalDirSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLocalDirSubmitted(true)
    const err = validatePluginLocalDirInput(localDirInput)
    if (err) return
    await onPreviewInstallLocalDir(localDirInput.trim())
    setLocalDirInput("")
    setLocalDirSubmitted(false)
  }

  const storeDisabledReasonKey = resolvePluginEntryDisabledReasonKey(pluginsState)
  const storeDisabledReason = storeDisabledReasonKey ? t(storeDisabledReasonKey) : null

  return (
    <div className="flex flex-col gap-6">
      {/* Architecture notice */}
      <Card data-settings-section="plugins.foundation">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PuzzleIcon className="size-5 text-primary" aria-hidden />
              <CardTitle>{t("foundationTitle")}</CardTitle>
            </div>
            <Badge variant="success">
              {catalog.runtimeMode === "sandboxed-web"
                ? t("sandboxedRuntimeBadge")
                : t("manifestOnlyBadge")}
            </Badge>
          </div>
          <CardDescription>{t("foundationDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background p-3 select-none">
            <Checkbox
              checked={pluginsState.enabled}
              onCheckedChange={(val) => {
                void onUpdatePreferences({ plugins: { enabled: val === true } })
              }}
            />
            <div className="flex flex-col gap-0.5">
              <span className="text-body-sm font-semibold text-foreground">{t("masterEnableLabel")}</span>
              <span className="text-caption text-muted-foreground">{t("masterEnableDesc")}</span>
            </div>
          </label>

          {behavior.advancedMode && (
            <div className="flex flex-col gap-2">
              <span className="text-body-sm font-semibold text-foreground">{t("extensionPointsTitle")}</span>
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {catalog.extensionPoints.map((ep) => {
                  const badgeSpec = resolveExtensionPointBadge(ep.status)
                  return (
                    <div
                      key={ep.capability}
                      className="flex min-w-0 flex-col items-start justify-between gap-2 rounded-md border border-border bg-background px-3 py-2.5"
                    >
                      <span
                        title={ep.capability}
                        className="w-full min-w-0 truncate font-mono text-caption text-foreground"
                      >
                        {ep.capability}
                      </span>
                      <Badge variant={badgeSpec.variant} className="shrink-0">
                        {t(badgeSpec.labelKey)}
                      </Badge>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bundled Plugin Catalog Store */}
      <PluginStoreSection
        bundledCatalog={catalog.bundledCatalog ?? []}
        discovered={catalog.discovered}
        harnessDir={catalog.harnessDir}
        advancedMode={behavior.advancedMode}
        busy={busy}
        disabledReason={storeDisabledReason}
        onPreviewInstallCatalog={onPreviewInstallCatalog}
      />

      {/* 1-step Plugin Installer */}
      <Card data-settings-section="plugins.quickInstall">
        <CardHeader>
          <div className="flex items-center gap-2">
            <UploadIcon className="size-5 text-primary" aria-hidden />
            <CardTitle>{t("quickInstallTitle")}</CardTitle>
          </div>
          <CardDescription>{t("quickInstallDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div
            role="region"
            aria-label={t("dropzoneLabel")}
            onDragOver={(e) => {
              e.preventDefault()
              if (!dragging) setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              const dropped = e.dataTransfer.files?.[0]
              if (dropped && !busy) {
                handleSelectedInstallFile(dropped)
              }
            }}
            className={
              dragging
                ? "flex flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-primary bg-primary/10 p-6 text-center transition-colors"
                : "flex flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-border bg-background p-6 text-center transition-colors hover:border-primary/60"
            }
          >
            <UploadIcon className="size-6 text-primary" aria-hidden />
            <p className="text-body-sm font-medium text-foreground">{t("dropzoneHint")}</p>
            <p className="text-caption text-muted-foreground">{t("supportedFormatsHint")}</p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.tgz,.gz,.json,.html,.htm,.png,.jpg,.jpeg,.webp,.gif,.avif,.mp4,.webm"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0]
                if (picked) {
                  handleSelectedInstallFile(picked)
                }
                e.target.value = ""
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              {t("choosePackageFileCta")}
            </Button>
          </div>

          <form noValidate onSubmit={handleInstallUrlSubmit} className="flex flex-col gap-2">
            <Label htmlFor="install-plugin-url">{t("installUrlLabel")}</Label>
            <div className="flex flex-wrap gap-2">
              <div className="relative w-full min-w-0 flex-1 sm:min-w-60">
                <GlobeIcon
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  id="install-plugin-url"
                  value={installUrlInput}
                  onChange={(e) => {
                    setInstallUrlInput(e.target.value)
                    if (installUrlSubmitted) setInstallUrlSubmitted(false)
                  }}
                  placeholder={`${snapshot.document.endpoints.githubOrigin}/user/wallpaper-repo | npm:pkg | https://...`}
                  aria-invalid={urlInputError ? true : undefined}
                  className="pl-9 font-mono"
                />
              </div>
              <Button type="submit" disabled={busy || Boolean(urlInputError)}>
                {t("installFromUrlCta")}
              </Button>
            </div>
            {urlInputError && (
              <p role="alert" className="text-caption text-destructive">
                {tVal(urlInputError)}
              </p>
            )}
          </form>

          {behavior.advancedMode && (
            <form
              noValidate
              onSubmit={handleInstallLocalDirSubmit}
              className="flex flex-col gap-2 border-t border-border pt-4"
            >
              <Label htmlFor="install-plugin-local-dir">{t("installLocalDirLabel")}</Label>
              <div className="flex flex-wrap gap-2">
                <div className="relative w-full min-w-0 flex-1 sm:min-w-60">
                  <FolderCogIcon
                    className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    id="install-plugin-local-dir"
                    value={localDirInput}
                    onChange={(e) => {
                      setLocalDirInput(e.target.value)
                      if (localDirSubmitted) setLocalDirSubmitted(false)
                    }}
                    placeholder={
                      capabilities.isWindows
                        ? t("installLocalDirPlaceholder")
                        : capabilities.isMacOs
                          ? t("installLocalDirPlaceholderMac")
                          : t("installLocalDirPlaceholderLinux")
                    }
                    aria-invalid={localDirError ? true : undefined}
                    className="pl-9 font-mono"
                  />
                </div>
                <Button type="submit" variant="secondary" disabled={busy || Boolean(localDirError)}>
                  {t("installFromLocalDirCta")}
                </Button>
              </div>
              {localDirError ? (
                <p role="alert" className="text-caption text-destructive">
                  {tVal(localDirError)}
                </p>
              ) : (
                <p className="text-caption text-muted-foreground">{t("installLocalDirHint")}</p>
              )}
            </form>
          )}
        </CardContent>
      </Card>

      {/* Local plugin discovery security settings (Advanced only) */}
      {behavior.advancedMode && (
        <form noValidate onSubmit={handleSaveSecurityPolicy}>
          <Card data-settings-section="plugins.security">
            <CardHeader>
              <div className="flex items-center gap-2">
                <ShieldCheckIcon className="size-5 text-primary" aria-hidden />
                <CardTitle>{t("securityTitle")}</CardTitle>
              </div>
              <CardDescription>{t("securityDescription")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <label className="flex cursor-pointer items-center gap-3 rounded-md border border-border bg-background p-3 select-none">
                <Checkbox
                  checked={allowLocalPlugins}
                  onCheckedChange={(val) => setAllowLocalPlugins(val === true)}
                />
                <div className="flex flex-col gap-0.5">
                  <span className="text-body-sm font-medium text-foreground">
                    {t("allowLocalPluginsLabel")}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {t("allowLocalPluginsDesc")}
                  </span>
                </div>
              </label>

              <div className="flex flex-col gap-2">
                <Label htmlFor="plugins-dir">{t("directoryLabel")}</Label>
                <Input
                  id="plugins-dir"
                  value={directoryInput}
                  onChange={(e) => setDirectoryInput(e.target.value)}
                  placeholder={snapshot.systemPaths.pluginsDir}
                  aria-invalid={directoryError ? true : undefined}
                  className="font-mono"
                />
                {directoryError && (
                  <p role="alert" className="text-caption text-destructive">
                    {tVal(directoryError)}
                  </p>
                )}
                <p className="text-caption text-muted-foreground [overflow-wrap:anywhere]">
                  {t("directoryHint", { defaultDir: snapshot.systemPaths.pluginsDir })}
                </p>
              </div>

              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor="plugins-harness-dir" className="min-w-0 [overflow-wrap:anywhere]">
                  {t("harnessDirectoryLabel")}
                </Label>
                <Input
                  id="plugins-harness-dir"
                  value={harnessDirectoryInput}
                  onChange={(e) => setHarnessDirectoryInput(e.target.value)}
                  placeholder={catalog.harnessDir ?? ""}
                  aria-invalid={harnessDirectoryError ? true : undefined}
                  className="font-mono"
                />
                {harnessDirectoryError && (
                  <p role="alert" className="text-caption text-destructive">
                    {tVal(harnessDirectoryError)}
                  </p>
                )}
                <p className="text-caption text-muted-foreground [overflow-wrap:anywhere]">
                  {t("harnessDirectoryHint")}
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="plugins-registries">{t("registriesLabel")}</Label>
                <Input
                  id="plugins-registries"
                  value={registriesInput}
                  onChange={(e) => setRegistriesInput(e.target.value)}
                  placeholder={snapshot.document.endpoints.npmRegistryOrigin}
                  aria-invalid={registriesError ? true : undefined}
                  className="font-mono"
                />
                {registriesError && (
                  <p role="alert" className="text-caption text-destructive">
                    {tVal(registriesError)}
                  </p>
                )}
              </div>

              <div className="flex justify-end">
                <Button type="submit" disabled={busy || hasPolicyErrors}>
                  {t("previewSavePolicyCta")}
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      )}

      {/* Discovered local manifests */}
      <Card data-settings-section="plugins.discovered">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderCogIcon className="size-5 text-primary" aria-hidden />
              <CardTitle>{t("discoveredTitle", { count: catalog.discovered.length })}</CardTitle>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {catalog.preinstalledAvailable && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setRestoreConfirmOpen(true)}
                >
                  <RotateCcwIcon className="size-4" aria-hidden />
                  {t("restoreDefaultsCta")}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={refreshing}
                onClick={async () => {
                  setRefreshing(true)
                  await onRefresh()
                  setRefreshing(false)
                }}
              >
                <RefreshCwIcon className="size-4" aria-hidden />
                {t("refreshCta")}
              </Button>
            </div>
          </div>
          {behavior.advancedMode && (
            <CardDescription className="font-mono [overflow-wrap:anywhere]">{catalog.pluginsDir}</CardDescription>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {catalog.discovered.length === 0 ? (
            <p className="rounded-md border border-border bg-background p-4 text-body-sm text-muted-foreground">
              {t("noDiscovered")}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {catalog.discovered.map((plugin) => {
                const pluginConfigSig = JSON.stringify(plugin.config)
                const savedEntry = editedConfigs[plugin.id]
                const draft =
                  savedEntry && savedEntry.sig === pluginConfigSig
                    ? savedEntry.draft
                    : buildInitialPluginDraft(plugin)
                const configErrors = validatePluginConfigDraft(plugin.settingsSchema, draft)
                const hasConfigErrors = Object.keys(configErrors).length > 0
                const entryDisabledReasonKey = resolvePluginEntryDisabledReasonKey(pluginsState)
                const entryDisabledReason = entryDisabledReasonKey ? t(entryDisabledReasonKey) : null
                const entryToggleDisabled = busy || entryDisabledReason !== null
                const isPluginEnabled =
                  pluginsState.enabled &&
                  pluginsState.allowLocalPlugins &&
                  (snapshot.document.plugins.entries[plugin.id]?.enabled ?? plugin.enabled)

                return (
                  <li
                    key={plugin.id}
                    className="flex flex-col gap-2 rounded-md border border-border bg-background p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-body-md font-semibold text-foreground">{plugin.name}</span>
                        <Badge variant="outline" className="h-auto min-h-6 max-w-full py-0.5 font-mono leading-tight whitespace-normal [overflow-wrap:anywhere]">
                          {plugin.id}
                        </Badge>
                        {plugin.preinstalled && (
                          <Badge variant="secondary">{t("preinstalledBadge")}</Badge>
                        )}
                        {behavior.advancedMode && (
                          <Badge variant="outline" className="h-auto min-h-6 max-w-full py-0.5 font-mono leading-tight whitespace-normal [overflow-wrap:anywhere]">
                            {plugin.format} · {plugin.entry.kind}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <DisabledTooltip reason={entryDisabledReason}>
                          <label
                            className={`flex items-center gap-2 text-body-sm select-none ${
                              entryToggleDisabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"
                            }`}
                          >
                            <Checkbox
                              checked={isPluginEnabled}
                              disabled={entryToggleDisabled}
                              onCheckedChange={(val) =>
                                void handleTogglePlugin(plugin, val === true, draft)
                              }
                            />
                            <span>{t("enableEntry")}</span>
                          </label>
                        </DisabledTooltip>
                        {plugin.removable && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void onPreviewUninstall(plugin.id)}
                            aria-label={t("uninstallAria", { name: plugin.name })}
                          >
                            <Trash2Icon className="size-4 text-destructive" aria-hidden />
                            {t("uninstallCta")}
                          </Button>
                        )}
                      </div>
                    </div>
                    {plugin.description && (
                      <p className="text-body-sm text-muted-foreground">{plugin.description}</p>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {plugin.category && (
                        <Badge variant="secondary">{t(`categories.${plugin.category}`)}</Badge>
                      )}
                      {plugin.ecosystems?.map((eco) => (
                        <Badge key={eco} variant="outline">
                          {eco}
                        </Badge>
                      ))}
                      {plugin.capabilities.map((cap) => (
                        <Badge key={cap} variant="secondary" className="font-mono">
                          {cap}
                        </Badge>
                      ))}
                      {plugin.permissions?.map((perm) => (
                        <Badge key={perm} variant="outline" className="font-mono">
                          {perm}
                        </Badge>
                      ))}
                    </div>
                    {plugin.contributes &&
                      ((plugin.contributes.projectDetectors?.length ?? 0) > 0 ||
                        (plugin.contributes.cleanupTargets?.length ?? 0) > 0 ||
                        (plugin.contributes.registries?.length ?? 0) > 0 ||
                        (plugin.contributes.dashboardWidgets?.length ?? 0) > 0) && (
                        <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/20 p-2.5 text-caption text-muted-foreground">
                          <span className="font-semibold text-foreground">
                            {t("contributesTitle")}
                          </span>
                          {plugin.contributes.projectDetectors &&
                            plugin.contributes.projectDetectors.length > 0 && (
                              <div className="[overflow-wrap:anywhere]">
                                <span className="font-medium text-foreground">
                                  {t("contributesDetectors")}:{" "}
                                </span>
                                {plugin.contributes.projectDetectors
                                  .map(
                                    (d) =>
                                      `${d.label} (${d.manifestFiles.join(", ")})`
                                  )
                                  .join("; ")}
                              </div>
                            )}
                          {plugin.contributes.cleanupTargets &&
                            plugin.contributes.cleanupTargets.length > 0 && (
                              <div className="[overflow-wrap:anywhere]">
                                <span className="font-medium text-foreground">
                                  {t("contributesCleanup")}:{" "}
                                </span>
                                {plugin.contributes.cleanupTargets
                                  .map(
                                    (c) => `${c.label} [${c.folderNames.join(", ")}]`
                                  )
                                  .join("; ")}
                              </div>
                            )}
                          {plugin.contributes.registries &&
                            plugin.contributes.registries.length > 0 && (
                              <div className="[overflow-wrap:anywhere]">
                                <span className="font-medium text-foreground">
                                  {t("contributesRegistries")}:{" "}
                                </span>
                                {plugin.contributes.registries
                                  .map((r) => `${r.label} (${r.defaultUrl})`)
                                  .join("; ")}
                              </div>
                            )}
                          {plugin.contributes.dashboardWidgets &&
                            plugin.contributes.dashboardWidgets.length > 0 && (
                              <div className="[overflow-wrap:anywhere]">
                                <span className="font-medium text-foreground">
                                  {t("contributesWidgets")}:{" "}
                                </span>
                                {plugin.contributes.dashboardWidgets
                                  .map((w) => `${w.title} [${w.metric}]`)
                                  .join("; ")}
                              </div>
                            )}
                        </div>
                      )}
                    {plugin.settingsSchema.length > 0 && (
                      <div className="mt-2 flex flex-col gap-3 rounded-md border border-border bg-muted/30 p-3">
                        <PluginConfigFields
                          plugin={plugin}
                          draft={draft}
                          errors={configErrors}
                          onChangeField={(key, val) =>
                            setEditedConfigs((prev) => {
                              const currentEntry = prev[plugin.id]
                              const baseDraft =
                                currentEntry && currentEntry.sig === pluginConfigSig
                                  ? currentEntry.draft
                                  : buildInitialPluginDraft(plugin)
                              return {
                                ...prev,
                                [plugin.id]: {
                                  sig: pluginConfigSig,
                                  draft: {
                                    ...baseDraft,
                                    [key]: val,
                                  },
                                },
                              }
                            })
                          }
                        />
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={busy || hasConfigErrors}
                            onClick={() =>
                              void handleSavePluginConfig(
                                plugin,
                                snapshot.document.plugins.entries[plugin.id]?.enabled ??
                                  plugin.enabled,
                                draft
                              )
                            }
                          >
                            {t("saveConfigCta")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {behavior.advancedMode && catalog.invalid.length > 0 && (
            <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning-soft p-3 text-body-sm text-warning">
              <span className="font-semibold">{t("invalidManifestsTitle")}</span>
              {catalog.invalid.map((bad) => (
                <div key={`${bad.directoryName}-${bad.manifestPath}`} className="font-mono text-caption [overflow-wrap:anywhere]">
                  {bad.directoryName}: {bad.error}
                </div>
              ))}
            </div>
          )}

          {behavior.advancedMode && (
            <div className="flex flex-col gap-2 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 text-body-sm font-semibold text-foreground [overflow-wrap:anywhere]">{t("sampleManifestTitle")}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(SAMPLE_MANIFEST)
                      toast.success(t("sampleCopied"))
                    } catch {
                      toast.error(t("sampleCopyFailed"))
                    }
                  }}
                >
                  <CopyIcon className="size-4" aria-hidden />
                  {t("copySample")}
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-md border border-border bg-background p-3 font-mono text-caption text-foreground">
                {SAMPLE_MANIFEST}
              </pre>
            </div>
          )}
        </CardContent>
      </Card>

      <Card data-settings-section="plugins.trash">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <RotateCcwIcon className="size-5 text-primary" aria-hidden />
              <CardTitle>{t("trashTitle", { count: trashItems.length })}</CardTitle>
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={trashLoading}
              onClick={() => void onRefreshTrash()}
            >
              <RefreshCwIcon className="size-4" aria-hidden />
              {t("refreshCta")}
            </Button>
          </div>
          <CardDescription>{t("trashDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          {trashItems.length === 0 ? (
            <p className="rounded-md border border-border bg-background p-4 text-body-sm text-muted-foreground">
              {t("trashEmpty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {trashItems.map((item) => (
                <li
                  key={item.opId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-background p-3.5"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-body-md font-semibold text-foreground">
                        {item.pluginName}
                      </span>
                      <Badge variant="outline" className="font-mono">
                        {item.version}
                      </Badge>
                      <Badge variant="secondary">
                        {t(`trashReason.${item.reason}`)}
                      </Badge>
                    </div>
                    <p className="text-caption text-muted-foreground">
                      {t("trashItemMeta", {
                        size: formatTrashBytes(item.sizeBytes),
                        time: formatTimestamp(item.createdAt),
                      })}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy || !item.available}
                    onClick={() => void onPreviewRollback(item.opId)}
                  >
                    <RotateCcwIcon className="size-4" aria-hidden />
                    {t("rollbackCta")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <AlertDialog
        open={restoreConfirmOpen}
        onOpenChange={(open) => {
          if (!open && !busy) setRestoreConfirmOpen(false)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("restoreConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("restoreConfirmDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{tCommon("cancel")}</AlertDialogCancel>
            <Button
              type="button"
              disabled={busy}
              onClick={async () => {
                try {
                  await onRestoreDefaults()
                } finally {
                  setRestoreConfirmOpen(false)
                }
              }}
            >
              {busy ? tCommon("loading") : t("restoreConfirmCta")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
