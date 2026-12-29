import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { stripFormatting } from "../../../scripts/cli/console-ui.mjs"

function createWebTaskFixture(t, { nextCliSource, includeSharedUi = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pkgsteward-web-task-test-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const webDir = join(root, "apps", "web")
  mkdirSync(join(root, "apps", "api", "src", "config"), { recursive: true })
  mkdirSync(join(webDir, "scripts"), { recursive: true })
  copyFileSync(
    new URL("../../api/src/config/pkgsteward.defaults.json", import.meta.url),
    join(root, "apps", "api", "src", "config", "pkgsteward.defaults.json")
  )
  copyFileSync(
    new URL("./run-web-task.mjs", import.meta.url),
    join(webDir, "scripts", "run-web-task.mjs")
  )
  copyFileSync(
    new URL("./node-runtime.mjs", import.meta.url),
    join(webDir, "scripts", "node-runtime.mjs")
  )
  writeFileSync(
    join(webDir, "package.json"),
    JSON.stringify({ name: "@pkgsteward/web", version: "1.0.0" })
  )

  if (includeSharedUi) {
    mkdirSync(join(root, "scripts", "runtime"), { recursive: true })
    mkdirSync(join(root, "scripts", "cli"), { recursive: true })
    copyFileSync(
      new URL("../../../scripts/runtime/defaults-loader.mjs", import.meta.url),
      join(root, "scripts", "runtime", "defaults-loader.mjs")
    )
    copyFileSync(
      new URL("../../../scripts/cli/console-ui.mjs", import.meta.url),
      join(root, "scripts", "cli", "console-ui.mjs")
    )
  }

  if (nextCliSource !== undefined) {
    const nextPkgDir = join(webDir, "node_modules", "next")
    mkdirSync(join(nextPkgDir, "dist", "bin"), { recursive: true })
    writeFileSync(
      join(nextPkgDir, "package.json"),
      JSON.stringify({ name: "next", version: "0.0.0-fixture", main: "./dist/bin/next.js" })
    )
    writeFileSync(join(nextPkgDir, "dist", "bin", "next.js"), nextCliSource)
  }

  const runTask = (taskArgs, extraEnv = {}, nodeArgs = []) => {
    const args = Array.isArray(taskArgs) ? taskArgs : [taskArgs]
    return spawnSync(
      process.execPath,
      [...nodeArgs, "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", join(webDir, "scripts", "run-web-task.mjs"), ...args],
      {
        cwd: webDir,
        env: { ...process.env, ...extraEnv },
        encoding: "utf8",
        shell: false,
        timeout: 6000,
      }
    )
  }

  return { root, webDir, runTask }
}

test("run-web-task rejects unsupported tasks before emitting any UI", (t) => {
  const { runTask } = createWebTaskFixture(t, { nextCliSource: "console.log('should-not-run');" })
  for (const args of [[], ["dev"], ["toString"]]) {
    const res = runTask(args, { PKGSTEWARD_CONSOLE_UI: "branded", WT_SESSION: "1" })
    assert.equal(res.status, 1)
    assert.equal(res.stdout, "")
    assert.match(res.stderr, /\[run-web-task\] Task must be one of: build, postinstall/)
  }
})

test("run-web-task postinstall renders standalone Style C setup card, supports ASCII fallback, and stays silent when root-managed or plain", (t) => {
  const { runTask } = createWebTaskFixture(t, { nextCliSource: "" })

  const branded = runTask("postinstall", {
    PKGSTEWARD_CONSOLE_UI: "branded",
    WT_SESSION: "1",
    COLUMNS: "96",
  })
  assert.equal(branded.status, 0, branded.stderr)
  const plainBranded = stripFormatting(branded.stdout)
  assert.ok(plainBranded.includes("SETUP"))
  assert.ok(plainBranded.includes("Web Studio Ready"))
  assert.ok(plainBranded.includes("dev"))
  assert.ok(plainBranded.includes("build"))

  const ascii = runTask("postinstall", {
    PKGSTEWARD_CONSOLE_UI: "branded",
    NO_COLOR: "1",
    TERM: "dumb",
    COLUMNS: "96",
    WT_SESSION: "",
    TERM_PROGRAM: "",
    ConEmuPID: "",
    ALACRITTY_LOG: "",
    WEZTERM_EXECUTABLE: "",
  })
  assert.equal(ascii.status, 0, ascii.stderr)
  assert.doesNotMatch(ascii.stdout, /[^\x00-\x7F]/)
  assert.ok(ascii.stdout.includes("Web Studio Ready"))

  const managed = runTask("postinstall", {
    PKGSTEWARD_CONSOLE_UI: "branded",
    PKGSTEWARD_ROOT_MANAGED: "1",
    WT_SESSION: "1",
  })
  assert.equal(managed.status, 0)
  assert.equal(managed.stdout, "")

  const plain = runTask("postinstall", { PKGSTEWARD_CONSOLE_UI: "plain" })
  assert.equal(plain.status, 0)
  assert.equal(plain.stdout, "")
})

test("run-web-task build resolves next CLI cleanly and supports branded standalone vs root-managed modes", (t) => {
  const { root, runTask } = createWebTaskFixture(t, {
    nextCliSource: [
      'const { writeFileSync } = require("node:fs");',
      'console.log("NEXT_BUILD:" + JSON.stringify(process.argv.slice(2)));',
      'if (process.env.TEST_OUT) writeFileSync(process.env.TEST_OUT, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));',
      'if (process.env.TEST_FAIL === "1") process.exit(21);',
    ].join("\n"),
  })
  const outFile = join(root, "next-build.json")

  const managed = runTask(["build", "--debug"], {
    PKGSTEWARD_CONSOLE_UI: "branded",
    PKGSTEWARD_ROOT_MANAGED: "1",
    WT_SESSION: "1",
    TEST_OUT: outFile,
  })
  assert.equal(managed.status, 0, managed.stderr)
  const payload = JSON.parse(readFileSync(outFile, "utf8"))
  assert.deepEqual(payload.argv, ["build", "--debug"])
  assert.doesNotMatch(stripFormatting(managed.stdout), /Web Build Ready/)

  const standalone = runTask("build", {
    PKGSTEWARD_CONSOLE_UI: "branded",
    WT_SESSION: "1",
    COLUMNS: "96",
  })
  assert.equal(standalone.status, 0, standalone.stderr)
  const plainStandalone = stripFormatting(standalone.stdout)
  assert.ok(plainStandalone.includes("BUILD"))
  assert.ok(plainStandalone.includes("Web Build Ready"))
  assert.ok(plainStandalone.includes("start"))

  const failed = runTask("build", {
    PKGSTEWARD_CONSOLE_UI: "branded",
    WT_SESSION: "1",
    TEST_FAIL: "1",
  })
  assert.equal(failed.status, 21)
  assert.match(failed.stderr, /build failed \(exit code 21\)/)
})
