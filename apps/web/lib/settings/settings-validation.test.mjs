import { test } from "node:test"
import assert from "node:assert/strict"
import {
  formatBytesHint,
  formatDurationHintMs,
  inferScanRootMode,
  MAX_BACKUP_JSON_BYTES,
  MAX_EXTERNAL_HOST_ENTRIES,
  MAX_TIMEOUT_MS,
  MAX_UPLOAD_BYTES,
  normalizeDrivePath,
  parseEndpointHostList,
  parseImportSettingsJson,
  RECOVERY_LIMIT_BOUNDS,
  resolvePluginFieldUnit,
  resolveWallpaperImagePreviewUrl,
  validateBackupFileSize,
  validateBackupImportText,
  validateEndpointHostListInput,
  validateEndpointOriginInput,
  validateEndpointsDraftFields,
  validateMaxDepthInput,
  validatePluginConfigDraft,
  validatePluginLocalDirInput,
  validatePluginDirectoryInput,
  validatePluginInstallUrlInput,
  validateRecoveryDraftFields,
  validateScanRootInput,
  validateServerDraft,
  validateServerDraftFields,
  validateTimeoutInput,
  validateTrustedRegistriesInput,
  validateSurfaceGlassDraft,
  validateTextReadabilityDraft,
  validateUploadFileSize,
  validateWallpaperMediaUrl,
  validateWallpaperTuningDraft,
  willWildcardReplaceCustomPaths,
} from "./settings-validation.ts"

test("validateScanRootInput accepts absolute paths and rejects relative, traversal, and mixed wildcards", () => {
  assert.equal(validateScanRootInput("D:\\Projects"), null)
  assert.equal(validateScanRootInput("D:\\Projects, E:\\Work"), null)
  assert.equal(validateScanRootInput("/home/user/projects"), null)
  assert.equal(validateScanRootInput("relative/dir"), "SCAN_ROOTS_ABSOLUTE")
  assert.equal(validateScanRootInput("D:\\Projects, relative"), "SCAN_ROOTS_ABSOLUTE")
  assert.equal(validateScanRootInput("D:\\Projects\\..\\Secret"), "SCAN_ROOTS_TRAVERSAL")
  assert.equal(validateScanRootInput("D:\\Projects\\*"), "SCAN_ROOTS_WILDCARD")
  assert.equal(validateScanRootInput("D:\\Projects, *"), "SCAN_ROOTS_WILDCARD")
})

test("validateTimeoutInput and validateMaxDepthInput enforce integer and upper bounds", () => {
  assert.equal(validateTimeoutInput(false, "10"), null)
  assert.equal(validateTimeoutInput(true, "1000"), null)
  assert.equal(validateTimeoutInput(true, String(MAX_TIMEOUT_MS)), null)
  assert.equal(validateTimeoutInput(true, ""), "TIMEOUT_MIN_1000")
  assert.equal(validateTimeoutInput(true, "999"), "TIMEOUT_MIN_1000")
  assert.equal(validateTimeoutInput(true, String(MAX_TIMEOUT_MS + 1)), "TIMEOUT_MAX_24H")
  assert.equal(validateMaxDepthInput("0"), null)
  assert.equal(validateMaxDepthInput(""), "DEPTH_RANGE")
  assert.equal(validateMaxDepthInput("21"), "DEPTH_RANGE")
})

test("validateServerDraft and validateServerDraftFields enforce loopback host, port range, and safe CORS origins", () => {
  const okInput = {
    host: "127.0.0.1",
    port: "24681",
    globalPrefix: "api",
    version: "1",
    listOriginCors: "http://localhost:24680, http://127.0.0.1:24680",
  }
  assert.equal(validateServerDraft(okInput), null)
  assert.deepEqual(validateServerDraftFields(okInput), {})

  assert.deepEqual(
    validateServerDraftFields({
      host: "0.0.0.0",
      port: "70000",
      globalPrefix: "bad/prefix",
      version: "",
      listOriginCors: "*",
    }),
    {
      host: "SERVER_HOST",
      port: "SERVER_PORT",
      globalPrefix: "SERVER_PREFIX",
      version: "SERVER_VERSION",
      listOriginCors: "SERVER_CORS",
    }
  )
})

test("validateWallpaperTuningDraft checks HTTPS mediaUrl and all 4 numeric bounds", () => {
  assert.deepEqual(
    validateWallpaperTuningDraft({
      blurPx: "8",
      dimOpacity: "30",
      surfaceOpacity: "86",
      speed: "100",
    }),
    {}
  )

  assert.deepEqual(
    validateWallpaperTuningDraft({
      mediaUrl: "javascript:alert(1)",
      blurPx: "33",
      dimOpacity: "-1",
      surfaceOpacity: "20",
      speed: "300",
    }),
    {
      mediaUrl: "WALLPAPER_URL_HTTPS",
      blurPx: "WALLPAPER_BLUR_RANGE",
      dimOpacity: "WALLPAPER_DIM_RANGE",
      surfaceOpacity: "WALLPAPER_SURFACE_RANGE",
      speed: "WALLPAPER_SPEED_RANGE",
    }
  )

  assert.equal(validateWallpaperMediaUrl("", { required: true }), "WALLPAPER_URL_REQUIRED")
  assert.equal(validateWallpaperMediaUrl("https://www.google.com/imgres?imgurl=https%3A%2F%2Fcdn.example.com%2Fa.jpg"), null)
  assert.equal(validateWallpaperMediaUrl(`https://cdn.example.com/${"a".repeat(2040)}.jpg`), "WALLPAPER_URL_TOO_LONG")
})

test("wallpaper image preview preserves only the approved canonical HTTPS URL", () => {
  assert.equal(resolveWallpaperImagePreviewUrl(" HTTPS://CDN.EXAMPLE.COM:443/my photo.png "), "https://cdn.example.com/my%20photo.png")
  assert.equal(resolveWallpaperImagePreviewUrl("https://www.google.com/imgres?imgurl=https%3A%2F%2Fcdn.example.com%2Fa.jpg"), "https://cdn.example.com/a.jpg")
  assert.equal(resolveWallpaperImagePreviewUrl("https://name:pass@cdn.example.com/a.jpg"), null)
  assert.equal(resolveWallpaperImagePreviewUrl("http://cdn.example.com/a.jpg"), null)
  assert.equal(resolveWallpaperImagePreviewUrl("https://cdn.example.com/a.mp4?rev=1"), null)
  assert.equal(resolveWallpaperImagePreviewUrl(""), null)
})

test("plugin validators validate install URLs, directories, registries, and schema configs", () => {
  assert.equal(validatePluginInstallUrlInput("https://github.com/user/wall"), null)
  assert.equal(validatePluginInstallUrlInput("http://127.0.0.1:8080/plugin.zip"), null)
  assert.equal(validatePluginInstallUrlInput("npm:@scope/pkg-wall@1.0.0"), null)
  assert.equal(validatePluginInstallUrlInput(""), "PLUGIN_URL_REQUIRED")
  assert.equal(validatePluginInstallUrlInput("npm:--flag"), "PLUGIN_NPM_SPEC")
  assert.equal(validatePluginInstallUrlInput("http://evil.example.com/a.zip"), "PLUGIN_URL_INVALID")

  assert.equal(validatePluginDirectoryInput(""), null)
  assert.equal(validatePluginDirectoryInput("D:\\PkgSteward\\plugins"), null)
  assert.equal(validatePluginDirectoryInput("D:\\PkgSteward\\..\\plugins"), "PLUGIN_DIR_TRAVERSAL")
  assert.equal(validatePluginDirectoryInput("relative/plugins"), "PLUGIN_DIR_ABSOLUTE")

  assert.equal(validateTrustedRegistriesInput("https://registry.npmjs.org, http://localhost:4873"), null)
  assert.equal(validateTrustedRegistriesInput("http://evil.example.com"), "PLUGIN_REGISTRIES_ORIGIN")

  assert.equal(validatePluginLocalDirInput(""), "PLUGIN_LOCAL_DIR_REQUIRED")
  assert.equal(validatePluginLocalDirInput("../evil"), "PLUGIN_DIR_TRAVERSAL")
  assert.equal(validatePluginLocalDirInput("relative/plugin"), "PLUGIN_DIR_ABSOLUTE")
  assert.equal(validatePluginLocalDirInput("D:\\Plugins\\my-plugin"), null)

  const configErrors = validatePluginConfigDraft(
    [
      {
        key: "blurPx",
        label: "Blur",
        type: "number",
        defaultValue: 8,
        min: 0,
        max: 40,
        integer: true,
        unit: "px",
      },
      {
        key: "steps",
        label: "Steps",
        type: "number",
        defaultValue: 2,
        integer: true,
      },
      {
        key: "mode",
        label: "Mode",
        type: "string",
        defaultValue: "aurora",
        options: [
          { value: "aurora", label: "Aurora" },
          { value: "off", label: "Off" },
        ],
      },
      {
        key: "mediaUrl",
        label: "URL",
        type: "string",
        defaultValue: "",
        format: "https-url",
      },
      {
        key: "tintHex",
        label: "Tint",
        type: "string",
        defaultValue: "#0ea5e9",
        format: "hex-color",
      },
      {
        key: "toolPath",
        label: "Tool Path",
        type: "string",
        defaultValue: "",
        format: "path",
      },
    ],
    {
      blurPx: "99",
      steps: "1.5",
      mode: "invalid-mode",
      mediaUrl: "http://insecure.example.com/bg.mp4",
      tintHex: "not-hex",
      toolPath: "../escape",
    }
  )
  assert.deepEqual(configErrors, {
    blurPx: "PLUGIN_CONFIG_RANGE",
    steps: "PLUGIN_CONFIG_INTEGER",
    mode: "PLUGIN_CONFIG_OPTION",
    mediaUrl: "PLUGIN_CONFIG_HTTPS_URL",
    tintHex: "PLUGIN_CONFIG_HEX_COLOR",
    toolPath: "PLUGIN_DIR_TRAVERSAL",
  })

  const validConfigErrors = validatePluginConfigDraft(
    [
      { key: "blurPx", label: "Blur", type: "number", defaultValue: 8, min: 0, max: 40, integer: true },
      { key: "pypi", label: "PyPI", type: "string", defaultValue: "https://pypi.org", format: "https-url" },
      { key: "tint", label: "Tint", type: "string", defaultValue: "#38bdf8", format: "hex-color" },
      {
        key: "manager",
        label: "Manager",
        type: "string",
        defaultValue: "auto",
        options: [
          { value: "auto", label: "Auto" },
          { value: "uv", label: "uv" },
        ],
      },
    ],
    {
      blurPx: "12",
      pypi: "https://pypi.org/simple",
      tint: "#38bdf8",
      manager: "uv",
    }
  )
  assert.deepEqual(validConfigErrors, {})
})

test("validateBackupImportText and parseImportSettingsJson reject unsafe, oversized, or malformed JSON", () => {
  assert.equal(parseImportSettingsJson("[1,2,3]").ok, false)
  assert.equal(parseImportSettingsJson("{oops").ok, false)
  assert.equal(validateBackupImportText("   ").code, "BACKUP_EMPTY")
  assert.equal(validateBackupImportText('{"PKGSTEWARD_DATA_DIR":"C:\\\\x"}').code, "BACKUP_DATA_DIR_FORBIDDEN")
  assert.equal(
    validateBackupImportText('{"appearance":{"__proto__":{"x":1}}}').code,
    "BACKUP_FORBIDDEN_KEY"
  )
  assert.equal(validateBackupImportText('{"schemaVersion":99}').code, "BACKUP_SCHEMA_UNSUPPORTED")
  assert.equal(validateBackupImportText("a".repeat(260 * 1024)).code, "BACKUP_TOO_LARGE")

  const parsed = parseImportSettingsJson('\uFEFF{"schemaVersion":1}')
  assert.equal(parsed.ok, true)
})

test("formatDurationHintMs and resolvePluginFieldUnit format readable units", () => {
  assert.equal(formatDurationHintMs("15000", "en"), "≈ 15 s")
  assert.equal(formatDurationHintMs("900000", "vi"), "≈ 15 phút")
  assert.equal(formatDurationHintMs("5400000", "en"), "≈ 1h 30m")
  assert.equal(formatDurationHintMs("500", "en"), null)

  assert.equal(
    resolvePluginFieldUnit({ key: "blurPx", label: "Blur", type: "number", defaultValue: 8, unit: "px" }),
    "px"
  )
  assert.equal(
    resolvePluginFieldUnit({ key: "intervalSeconds", label: "Interval", type: "number", defaultValue: 30 }),
    "s"
  )
})

test("normalizeDrivePath and inferScanRootMode classify '*', drive selections, and custom paths", () => {
  assert.equal(normalizeDrivePath("d:"), "D:\\")
  assert.equal(normalizeDrivePath("E:/"), "E:\\")
  assert.deepEqual(inferScanRootMode("*", ["C:\\", "D:\\"]), {
    mode: "all",
    selectedDrives: [],
    customPaths: [],
  })
  assert.deepEqual(inferScanRootMode("d:\\, E:\\", ["C:\\", "D:\\", "E:\\"]), {
    mode: "drives",
    selectedDrives: ["D:\\", "E:\\"],
    customPaths: [],
  })
  assert.deepEqual(inferScanRootMode("D:\\Coding\\Work", ["C:\\", "D:\\"]), {
    mode: "custom",
    selectedDrives: [],
    customPaths: ["D:\\Coding\\Work"],
  })
})

test("validateSurfaceGlassDraft validates opacity, blur, and saturation integer ranges", () => {
  assert.deepEqual(
    validateSurfaceGlassDraft({
      surfaceOpacity: "68",
      surfaceBlurPx: "24",
      surfaceSaturation: "185",
    }),
    {}
  )

  assert.deepEqual(
    validateSurfaceGlassDraft({
      surfaceOpacity: "35",
      surfaceBlurPx: "0",
      surfaceSaturation: "100",
    }),
    {}
  )

  assert.deepEqual(
    validateSurfaceGlassDraft({
      surfaceOpacity: "34",
      surfaceBlurPx: "41",
      surfaceSaturation: "221",
    }),
    {
      surfaceOpacity: "SURFACE_OPACITY_RANGE",
      surfaceBlurPx: "SURFACE_BLUR_RANGE",
      surfaceSaturation: "SURFACE_SATURATION_RANGE",
    }
  )

  assert.deepEqual(
    validateSurfaceGlassDraft({
      surfaceOpacity: "",
      surfaceBlurPx: "12.5",
      surfaceSaturation: "99",
    }),
    {
      surfaceOpacity: "SURFACE_OPACITY_RANGE",
      surfaceBlurPx: "SURFACE_BLUR_RANGE",
      surfaceSaturation: "SURFACE_SATURATION_RANGE",
    }
  )
})

test("validateTextReadabilityDraft checks custom HEX color and integer ranges", () => {
  assert.deepEqual(
    validateTextReadabilityDraft({
      textColorMode: "theme",
      textCustomColor: "",
      textShadowBlurPx: "8",
      textShadowOpacity: "78",
      textOutlineWidthPx: "0",
    }),
    {}
  )

  assert.deepEqual(
    validateTextReadabilityDraft({
      textColorMode: "custom",
      textCustomColor: "#fde68a",
      textShadowBlurPx: "24",
      textShadowOpacity: "100",
      textOutlineWidthPx: "3",
    }),
    {}
  )

  assert.deepEqual(
    validateTextReadabilityDraft({
      textColorMode: "custom",
      textCustomColor: "yellow",
      textShadowBlurPx: "25",
      textShadowOpacity: "-1",
      textOutlineWidthPx: "4",
    }),
    {
      textCustomColor: "TEXT_CUSTOM_COLOR_HEX",
      textShadowBlurPx: "TEXT_SHADOW_BLUR_RANGE",
      textShadowOpacity: "TEXT_SHADOW_OPACITY_RANGE",
      textOutlineWidthPx: "TEXT_OUTLINE_RANGE",
    }
  )

  assert.deepEqual(
    validateTextReadabilityDraft({
      textColorMode: "custom",
      textCustomColor: "#fff",
      textShadowBlurPx: "",
      textShadowOpacity: "50",
      textOutlineWidthPx: "1.5",
    }),
    {
      textCustomColor: "TEXT_CUSTOM_COLOR_HEX",
      textShadowBlurPx: "TEXT_SHADOW_BLUR_RANGE",
      textOutlineWidthPx: "TEXT_OUTLINE_RANGE",
    }
  )
})

test("validateBackupFileSize and validateUploadFileSize reject oversized files before upload or text read", () => {
  assert.equal(MAX_BACKUP_JSON_BYTES, 256 * 1024)
  assert.equal(MAX_UPLOAD_BYTES, 25 * 1024 * 1024)

  assert.equal(validateBackupFileSize(0), null)
  assert.equal(validateBackupFileSize(MAX_BACKUP_JSON_BYTES), null)
  assert.equal(validateBackupFileSize(MAX_BACKUP_JSON_BYTES + 1), "BACKUP_TOO_LARGE")

  assert.equal(validateUploadFileSize(1024), null)
  assert.equal(validateUploadFileSize(MAX_UPLOAD_BYTES), null)
  assert.equal(validateUploadFileSize(MAX_UPLOAD_BYTES + 1), "UPLOAD_TOO_LARGE")
})

test("willWildcardReplaceCustomPaths detects when * would wipe an existing custom paths list", () => {
  assert.equal(willWildcardReplaceCustomPaths("*", ["D:\\Projects"]), true)
  assert.equal(willWildcardReplaceCustomPaths(" * ", ["D:\\Projects", "E:\\Work"]), true)
  assert.equal(willWildcardReplaceCustomPaths("*", []), false)
  assert.equal(willWildcardReplaceCustomPaths("D:\\Other", ["D:\\Projects"]), false)
})

test("endpoint validators enforce clean https origins and bounded lowercase hostname lists", () => {
  assert.equal(MAX_EXTERNAL_HOST_ENTRIES, 20)

  assert.equal(validateEndpointOriginInput("https://registry.npmjs.org"), null)
  assert.equal(validateEndpointOriginInput(" https://mirror.example/ "), null)
  assert.equal(validateEndpointOriginInput(""), "ENDPOINT_ORIGIN_REQUIRED")
  assert.equal(validateEndpointOriginInput("   "), "ENDPOINT_ORIGIN_REQUIRED")
  assert.equal(validateEndpointOriginInput("http://registry.npmjs.org"), "ENDPOINT_ORIGIN_HTTPS")
  assert.equal(validateEndpointOriginInput("https://user:pass@mirror.example"), "ENDPOINT_ORIGIN_HTTPS")
  assert.equal(validateEndpointOriginInput("https://mirror.example/sub/path"), "ENDPOINT_ORIGIN_HTTPS")
  assert.equal(validateEndpointOriginInput("https://mirror.example?a=1"), "ENDPOINT_ORIGIN_HTTPS")
  assert.equal(validateEndpointOriginInput("https://mirror.example#hash"), "ENDPOINT_ORIGIN_HTTPS")
  assert.equal(validateEndpointOriginInput("not-a-url"), "ENDPOINT_ORIGIN_HTTPS")

  assert.deepEqual(
    parseEndpointHostList("NpmJS.com, www.npmjs.com\nnpmjs.com ,  registry.example "),
    ["npmjs.com", "www.npmjs.com", "registry.example"]
  )

  assert.equal(validateEndpointHostListInput("npmjs.com, www.npmjs.com"), null)
  assert.equal(validateEndpointHostListInput(" , \n "), "ENDPOINT_HOSTS_REQUIRED")
  assert.equal(validateEndpointHostListInput("https://npmjs.com"), "ENDPOINT_HOSTS_INVALID")
  assert.equal(validateEndpointHostListInput("bad host"), "ENDPOINT_HOSTS_INVALID")

  const twentyOne = Array.from({ length: 21 }, (_, idx) => `h${idx}.example.com`).join(", ")
  assert.equal(validateEndpointHostListInput(twentyOne), "ENDPOINT_HOSTS_MAX")

  const dupedWithinLimit = Array.from({ length: 21 }, (_, idx) =>
    idx === 20 ? "h0.example.com" : `h${idx}.example.com`
  ).join(", ")
  assert.equal(validateEndpointHostListInput(dupedWithinLimit), null)

  assert.deepEqual(
    validateEndpointsDraftFields({
      npmRegistryOrigin: "http://bad.example",
      yarnRegistryOrigin: "https://registry.yarnpkg.com",
      npmWebHosts: "",
      githubOrigin: "https://github.com/org",
      githubCodeloadOrigin: "https://codeload.github.com",
      advisoryAllowedHosts: "github.com, invalid host",
    }),
    {
      npmRegistryOrigin: "ENDPOINT_ORIGIN_HTTPS",
      npmWebHosts: "ENDPOINT_HOSTS_REQUIRED",
      githubOrigin: "ENDPOINT_ORIGIN_HTTPS",
      advisoryAllowedHosts: "ENDPOINT_HOSTS_INVALID",
    }
  )
})

test("formatBytesHint and validateRecoveryDraftFields enforce bounds and audit default <= max", () => {
  assert.equal(formatBytesHint("157286400", "vi"), "≈ 150 MiB")
  assert.equal(formatBytesHint("524288", "en"), "≈ 512 KiB")
  assert.equal(formatBytesHint("1073741824", "en"), "≈ 1 GiB")
  assert.equal(formatBytesHint("512", "vi"), "≈ 512 byte")
  assert.equal(formatBytesHint("bad", "en"), null)

  assert.equal(RECOVERY_LIMIT_BOUNDS.explorerLaunchTimeoutMs.max, 60_000)

  const okDraft = {
    settingsHistoryMaxEntries: "20",
    pluginTrashMaxEntries: "5",
    pluginTrashMaxBytes: "157286400",
    pmRollbackMaxEntries: "20",
    pmRollbackMaxTotalBytes: "5242880",
    auditLogDefaultLimit: "50",
    auditLogMaxLimit: "200",
    auditLogTailReadBytes: "524288",
    explorerLaunchTimeoutMs: "5000",
  }
  assert.deepEqual(validateRecoveryDraftFields(okDraft), {})

  assert.deepEqual(
    validateRecoveryDraftFields({
      ...okDraft,
      auditLogDefaultLimit: "120",
      auditLogMaxLimit: "100",
    }),
    { auditLogDefaultLimit: "RECOVERY_AUDIT_DEFAULT_EXCEEDS_MAX" }
  )

  assert.deepEqual(
    validateRecoveryDraftFields({
      ...okDraft,
      settingsHistoryMaxEntries: "0",
      pluginTrashMaxBytes: "100",
      auditLogTailReadBytes: "12.5",
      explorerLaunchTimeoutMs: "99999",
    }),
    {
      settingsHistoryMaxEntries: "RECOVERY_INT_RANGE",
      pluginTrashMaxBytes: "RECOVERY_INT_RANGE",
      auditLogTailReadBytes: "RECOVERY_INT_RANGE",
      explorerLaunchTimeoutMs: "RECOVERY_INT_RANGE",
    }
  )
})
