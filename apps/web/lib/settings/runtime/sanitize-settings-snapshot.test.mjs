import { test } from "node:test"
import assert from "node:assert/strict"
import { DEFAULT_FRONTEND_PORT } from "../../config/server-address.mjs"
import { sanitizeSettingsSnapshotForBrowser } from "./sanitize-settings-snapshot.ts"

function makeSnapshot(mode) {
  return {
    document: {
      schemaVersion: 1,
      runtime: { scanRootPaths: "*", maxScanDepth: 0, scanTimeoutMs: null, npmCommandTimeoutMs: null },
      endpoints: {
        npmRegistryOrigin: "https://registry.npmjs.org",
        yarnRegistryOrigin: "https://registry.yarnpkg.com",
        npmWebHosts: ["npmjs.com", "www.npmjs.com"],
        githubOrigin: "https://github.com",
        githubCodeloadOrigin: "https://codeload.github.com",
        advisoryAllowedHosts: ["github.com", "www.npmjs.com"],
      },
      recovery: {
        settingsHistoryMaxEntries: 20,
        pluginTrashMaxEntries: 5,
        pluginTrashMaxBytes: 157286400,
        pmRollbackMaxEntries: 20,
        pmRollbackMaxTotalBytes: 5242880,
        auditLogDefaultLimit: 50,
        auditLogMaxLimit: 200,
        auditLogTailReadBytes: 524288,
        explorerLaunchTimeoutMs: 5000,
      },
      appearance: {},
      behavior: {},
      shortcuts: { enabled: true, bindings: {} },
      plugins: { enabled: true, directory: null, harnessDirectory: null, allowLocalPlugins: true, trustedRegistries: [], removedPreinstalled: [], entries: {} },
    },
    sources: {
      runtime: {},
      endpoints: {},
      recovery: {},
    },
    runningServer: {
      host: "127.0.0.1",
      port: 24681,
      address: "127.0.0.1:24681",
      mode,
      version: "0.6.0-beta.4",
    },
    availableDrives: ["C:\\"],
    systemPaths: {
      platform: "win32",
      settingsFilePath: "C:\\data\\settings.json",
      dataDir: "C:\\data",
      pluginsDir: "C:\\data\\plugins",
      auditLogFilePath: "C:\\data\\logs\\dangerous-operations.jsonl",
      cacheDir: "C:\\data\\cache",
      appInstallDir: "C:\\app",
      sourceCheckoutDir: null,
    },
    plugins: { enabled: true, directory: null, harnessDirectory: null, allowLocalPlugins: true, trustedRegistries: [], discovered: [], invalid: [] },
  }
}

test("sanitizeSettingsSnapshotForBrowser masks internal API port in production while preserving development diagnostics", () => {
  const prod = makeSnapshot("production")
  const withCustomHost = sanitizeSettingsSnapshotForBrowser(prod, "localhost:24690")
  assert.equal(withCustomHost.runningServer.port, 24690)
  assert.equal(withCustomHost.runningServer.address, "localhost:24690")
  assert.equal(withCustomHost.runningServer.host, "127.0.0.1")
  assert.equal(withCustomHost.runningServer.mode, "production")
  assert.doesNotMatch(JSON.stringify(withCustomHost.runningServer), /24681/)

  const withIpv6Host = sanitizeSettingsSnapshotForBrowser(prod, "[::1]:3001")
  assert.equal(withIpv6Host.runningServer.port, 3001)
  assert.equal(withIpv6Host.runningServer.address, "[::1]:3001")

  const withBareHost = sanitizeSettingsSnapshotForBrowser(prod, "localhost")
  assert.equal(withBareHost.runningServer.port, DEFAULT_FRONTEND_PORT)
  assert.equal(withBareHost.runningServer.address, `localhost:${DEFAULT_FRONTEND_PORT}`)

  const withUserinfoHost = sanitizeSettingsSnapshotForBrowser(prod, "user:pass@127.0.0.1:24690")
  assert.equal(withUserinfoHost.runningServer.port, DEFAULT_FRONTEND_PORT)
  assert.equal(withUserinfoHost.runningServer.address, `127.0.0.1:${DEFAULT_FRONTEND_PORT}`)

  const withUntrustedHost = sanitizeSettingsSnapshotForBrowser(prod, "evil.example:9999")
  assert.equal(withUntrustedHost.runningServer.port, DEFAULT_FRONTEND_PORT)
  assert.equal(withUntrustedHost.runningServer.address, `127.0.0.1:${DEFAULT_FRONTEND_PORT}`)

  const dev = makeSnapshot("development")
  const devOut = sanitizeSettingsSnapshotForBrowser(dev, "127.0.0.1:24690")
  assert.equal(devOut.runningServer.port, 24681)
  assert.equal(devOut.runningServer.address, "127.0.0.1:24681")
})
