import { test } from "node:test"
import assert from "node:assert/strict"
import {
  formatPlatformDisplayName,
  getFileManagerLabelKey,
  getTrashLabelKey,
  isStreamedRunnerContext,
  resolveCapabilitiesFromSystemPaths,
  resolveFallbackPlatformCapabilities,
} from "./platform-ui.ts"

test("formatPlatformDisplayName maps Node platform codes to friendly OS names", () => {
  assert.equal(formatPlatformDisplayName("win32"), "Windows")
  assert.equal(formatPlatformDisplayName("darwin"), "macOS")
  assert.equal(formatPlatformDisplayName("linux"), "Linux")
  assert.equal(formatPlatformDisplayName(" freebsd "), "freebsd")
  assert.equal(formatPlatformDisplayName(""), "Unknown")
  assert.equal(formatPlatformDisplayName(null), "Unknown")
  assert.equal(formatPlatformDisplayName(undefined), "Unknown")
})

test("resolveCapabilitiesFromSystemPaths prefers explicit backend capabilities and maps OS label keys cleanly", () => {
  const headlessLinux = {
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
    trash: {
      kind: "trash",
      supported: true,
      openSupported: false,
    },
    nativeConsole: {
      supported: false,
      shells: [],
    },
    runner: {
      supported: true,
      mode: "streamed",
      showShellSelector: false,
      showStreamedLogs: true,
    },
  }

  const resolved = resolveCapabilitiesFromSystemPaths({
    platform: "linux",
    capabilities: headlessLinux,
  })
  assert.deepEqual(resolved, headlessLinux)
  assert.equal(getFileManagerLabelKey(resolved), "files")
  assert.equal(getTrashLabelKey(resolved), "trash")

  const win = resolveFallbackPlatformCapabilities("win32")
  assert.equal(win.isWindows, true)
  assert.equal(win.nativeConsole.supported, true)
  assert.equal(win.runner.mode, "native_console")
  assert.equal(getFileManagerLabelKey(win), "explorer")
  assert.equal(getTrashLabelKey(win), "recycleBin")

  const mac = resolveFallbackPlatformCapabilities("darwin")
  assert.equal(mac.isMacOs, true)
  assert.equal(mac.nativeConsole.supported, false)
  assert.equal(mac.runner.mode, "streamed")
  assert.equal(getFileManagerLabelKey(mac), "finder")
  assert.equal(getTrashLabelKey(mac), "trash")

  const linux = resolveFallbackPlatformCapabilities("linux")
  assert.equal(linux.isLinux, true)
  assert.equal(linux.hasDesktopSession, false)
  assert.equal(linux.fileManager.openSupported, false)
  assert.equal(linux.fileManager.reason, "HEADLESS_ENVIRONMENT")
  assert.equal(linux.trash.openSupported, false)
  assert.equal(linux.runner.supported, true)

  const unknown = resolveCapabilitiesFromSystemPaths(null)
  assert.equal(unknown.os, "unsupported")
  assert.equal(unknown.hasDesktopSession, false)
  assert.equal(unknown.fileManager.openSupported, false)
  assert.equal(unknown.fileManager.reason, "UNSUPPORTED_PLATFORM")
  assert.equal(unknown.trash.kind, "unavailable")
  assert.equal(unknown.trash.supported, false)
  assert.equal(unknown.trash.openSupported, false)
  assert.equal(unknown.runner.supported, false)
  assert.equal(unknown.runner.mode, "unsupported")
  assert.equal(unknown.runner.showStreamedLogs, false)
  assert.equal(getFileManagerLabelKey(unknown), "generic")
  assert.equal(getTrashLabelKey(unknown), "trash")
})

test("isStreamedRunnerContext only matches explicit streamed executionMode", () => {
  assert.equal(isStreamedRunnerContext({ executionMode: "streamed" }), true)
  assert.equal(isStreamedRunnerContext({ executionMode: "native_console" }), false)
  assert.equal(isStreamedRunnerContext({}), false)
  assert.equal(isStreamedRunnerContext(null), false)
})
