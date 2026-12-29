import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import net from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { stripFormatting } from "../../../scripts/cli/console-ui.mjs"
import { resolveBindPort } from "./run-next.mjs"

const frontendDirectory = fileURLToPath(new URL("../", import.meta.url))
const scriptPath = fileURLToPath(new URL("./run-next.mjs", import.meta.url))

const run = (mode, overrides, nodeArgs = []) => spawnSync(process.execPath, [...nodeArgs, scriptPath, mode], {
  cwd: frontendDirectory,
  env: { ...process.env, PORT: "3500", HOST: "127.0.0.1", ...overrides },
  encoding: "utf8",
  shell: false,
  timeout: 5000,
})

test("invalid PORT exits unsuccessfully with a PORT error before starting Next", () => {
  const result = run("dev", { PORT: "abc" })
  assert.equal(result.error, undefined)
  assert.equal(result.signal, null)
  assert.ok(Number.isInteger(result.status))
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /PORT/)
})

test("non-loopback HOST override is ignored and Next still binds to 127.0.0.1", (t) => {
  const { root, runFixture } = createRunNextFixture(
    t,
    [
      'const { writeFileSync } = require("node:fs");',
      'writeFileSync(process.env.TEST_NEXT_OUT, JSON.stringify({ argv: process.argv.slice(2) }));',
      'process.exit(0);',
    ].join("\n")
  )
  const outFile = join(root, "next-host.json")
  const result = runFixture("dev", {
    HOST: "0.0.0.0",
    PKGSTEWARD_ROOT_MANAGED: "1",
    TEST_NEXT_OUT: outFile,
  })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0, result.stderr)
  const payload = JSON.parse(readFileSync(outFile, "utf8"))
  assert.deepEqual(payload.argv, ["dev", "-p", "24680", "-H", "127.0.0.1"])
})

test("resolveBindPort skips win32 EACCES on default auto-probe but fails fast on explicit port or POSIX", async () => {
  const winDefaultTried = []
  const winDefault = await resolveBindPort({
    port: 24680,
    host: "127.0.0.1",
    explicit: false,
    source: "PORT",
    platform: "win32",
    probe: async (p) => {
      winDefaultTried.push(p)
      if (p === 24680) return { available: false, code: "EACCES", message: "permission denied" }
      if (p === 24681) return { available: false, code: "EADDRINUSE", message: "in use" }
      return { available: true }
    },
  })
  assert.deepEqual(winDefaultTried, [24680, 24681, 24682])
  assert.deepEqual(winDefault, { port: 24682, requestedPort: 24680, shifted: true })

  const winExplicitTried = []
  await assert.rejects(
    resolveBindPort({
      port: 24680,
      host: "127.0.0.1",
      explicit: true,
      source: "--port",
      platform: "win32",
      probe: async (p) => {
        winExplicitTried.push(p)
        return { available: false, code: "EACCES", message: "permission denied" }
      },
    }),
    /Could not bind port 24680 \(from --port\) on 127\.0\.0\.1: permission denied/
  )
  assert.deepEqual(winExplicitTried, [24680])

  const posixDefaultTried = []
  await assert.rejects(
    resolveBindPort({
      port: 24680,
      host: "127.0.0.1",
      explicit: false,
      source: "PORT",
      platform: "linux",
      probe: async (p) => {
        posixDefaultTried.push(p)
        return { available: false, code: "EACCES", message: "permission denied" }
      },
    }),
    /Could not bind default port 24680 on 127\.0\.0\.1: permission denied/
  )
  assert.deepEqual(posixDefaultTried, [24680])

  const privTried = []
  await assert.rejects(
    resolveBindPort({
      port: 80,
      host: "127.0.0.1",
      explicit: false,
      source: "PORT",
      platform: "win32",
      probe: async (p) => {
        privTried.push(p)
        return { available: false, code: "EACCES", message: "permission denied" }
      },
    }),
    /Could not bind default port 80 on 127\.0\.0\.1: permission denied/
  )
  assert.deepEqual(privTried, [80])

  const exhaustedTried = []
  await assert.rejects(
    resolveBindPort({
      port: 24680,
      host: "127.0.0.1",
      explicit: false,
      source: "PORT",
      platform: "win32",
      probe: async (p) => {
        exhaustedTried.push(p)
        return { available: false, code: "EACCES", message: "permission denied" }
      },
    }),
    /after 20 attempts/
  )
  assert.equal(exhaustedTried.length, 20)
})

test("unsupported build mode exits unsuccessfully with a mode error", () => {
  const result = run("build", { PORT: "abc" })
  assert.equal(result.error, undefined)
  assert.equal(result.signal, null)
  assert.ok(Number.isInteger(result.status))
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /build/)
})

for (const mode of ["dev", "start"]) {
  test(`${mode} validates PORT without native TypeScript loading`, () => {
    const result = run(mode, { PORT: "abc" }, ["--no-experimental-strip-types"])
    assert.equal(result.error, undefined)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /PORT must be an integer/)
    assert.doesNotMatch(result.stderr, /Unknown file extension|ERR_UNKNOWN_FILE_EXTENSION/)
  })

  test(`${mode} ignores HOST override and locks to 127.0.0.1 without native TypeScript loading`, (t) => {
    const { root, runFixture } = createRunNextFixture(
      t,
      [
        'const { writeFileSync } = require("node:fs");',
        'writeFileSync(process.env.TEST_NEXT_OUT, JSON.stringify({ argv: process.argv.slice(2) }));',
        'process.exit(0);',
      ].join("\n")
    )
    const outFile = join(root, `next-host-${mode}.json`)
    const result = runFixture(
      mode,
      { HOST: "0.0.0.0", PKGSTEWARD_ROOT_MANAGED: "1", TEST_NEXT_OUT: outFile },
      ["--no-experimental-strip-types"]
    )
    assert.equal(result.error, undefined)
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stderr, /Unknown file extension|ERR_UNKNOWN_FILE_EXTENSION/)
    const payload = JSON.parse(readFileSync(outFile, "utf8"))
    assert.deepEqual(payload.argv, [mode, "-p", "24680", "-H", "127.0.0.1"])
  })
}

function createRunNextFixture(t, nextCliSource, { includeFakeNext = true } = {}) {
  const tempRoot = mkdtempSync(join(tmpdir(), "pkgsteward-run-next-test-"))
  t.after(() => rmSync(tempRoot, { recursive: true, force: true }))

  const root = join(tempRoot, "apps", "web")
  mkdirSync(join(tempRoot, "apps", "api", "src", "config"), { recursive: true })
  mkdirSync(join(root, "scripts"), { recursive: true })
  mkdirSync(join(root, "lib", "config"), { recursive: true })
  copyFileSync(
    new URL("../../api/src/config/pkgsteward.defaults.json", import.meta.url),
    join(tempRoot, "apps", "api", "src", "config", "pkgsteward.defaults.json")
  )
  copyFileSync(new URL("./run-next.mjs", import.meta.url), join(root, "scripts", "run-next.mjs"))
  copyFileSync(
    new URL("./node-runtime.mjs", import.meta.url),
    join(root, "scripts", "node-runtime.mjs")
  )
  copyFileSync(
    new URL("../lib/config/server-address.mjs", import.meta.url),
    join(root, "lib", "config", "server-address.mjs")
  )

  if (includeFakeNext) {
    const nextPkgDir = join(root, "node_modules", "next")
    mkdirSync(join(nextPkgDir, "dist", "bin"), { recursive: true })
    writeFileSync(
      join(nextPkgDir, "package.json"),
      JSON.stringify({ name: "next", version: "0.0.0-fixture", main: "./dist/bin/next.js" })
    )
    writeFileSync(join(nextPkgDir, "dist", "bin", "next.js"), nextCliSource)
  }

  const runFixture = (mode, overrides = {}, nodeArgs = [], extraArgs = []) => {
    const env = { ...process.env }
    delete env.PORT
    delete env.HOST
    delete env.PKGSTEWARD_ROOT_MANAGED
    Object.assign(env, overrides)
    return spawnSync(
      process.execPath,
      [...nodeArgs, join(root, "scripts", "run-next.mjs"), mode, ...extraArgs],
      {
        cwd: join(root, "scripts"),
        env,
        encoding: "utf8",
        shell: false,
        timeout: 5000,
      }
    )
  }

  return { root, runFixture }
}

test("dev and start forward resolved address, precedence, and frontend cwd to Next CLI", (t) => {
  const { root, runFixture } = createRunNextFixture(
    t,
    [
      'const { writeFileSync } = require("node:fs");',
      'writeFileSync(process.env.TEST_NEXT_OUT, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));',
      'process.exit(0);',
    ].join("\n")
  )
  const outFile = join(root, "next-launch.json")

  // 1. Optional .env and .env.local absent -> defaults (24680 / 127.0.0.1)
  for (const mode of ["dev", "start"]) {
    rmSync(outFile, { force: true })
    const res = runFixture(mode, { PKGSTEWARD_ROOT_MANAGED: "1", TEST_NEXT_OUT: outFile })
    assert.equal(res.error, undefined, mode)
    assert.equal(res.status, 0, `${mode}: ${res.stderr}`)
    const payload = JSON.parse(readFileSync(outFile, "utf8"))
    assert.deepEqual(payload.argv, [mode, "-p", "24680", "-H", "127.0.0.1"])
    assert.equal(
      realpathSync.native(payload.cwd).toLowerCase(),
      realpathSync.native(root).toLowerCase()
    )
  }

  // 2. .env applies when .env.local and process.env are unset (HOST is always locked to 127.0.0.1)
  writeFileSync(join(root, ".env"), "PORT=4100\nHOST=localhost\n")
  {
    const res = runFixture("dev", { TEST_NEXT_OUT: outFile })
    assert.equal(res.error, undefined)
    assert.equal(res.status, 0, res.stderr)
    const payload = JSON.parse(readFileSync(outFile, "utf8"))
    assert.deepEqual(payload.argv, ["dev", "-p", "4100", "-H", "127.0.0.1"])
  }

  // 3. .env.local overrides .env (HOST remains locked to 127.0.0.1)
  writeFileSync(join(root, ".env.local"), "PORT=4200\nHOST=::1\n")
  {
    const res = runFixture("start", { TEST_NEXT_OUT: outFile })
    assert.equal(res.error, undefined)
    assert.equal(res.status, 0, res.stderr)
    const payload = JSON.parse(readFileSync(outFile, "utf8"))
    assert.deepEqual(payload.argv, ["start", "-p", "4200", "-H", "127.0.0.1"])
  }

  // 4. process.env overrides both .env.local and .env
  {
    const res = runFixture("dev", {
      TEST_NEXT_OUT: outFile,
      PORT: "4300",
      HOST: "127.0.0.1",
    })
    assert.equal(res.error, undefined)
    assert.equal(res.status, 0, res.stderr)
    const payload = JSON.parse(readFileSync(outFile, "utf8"))
    assert.deepEqual(payload.argv, ["dev", "-p", "4300", "-H", "127.0.0.1"])
  }
})

test("run-next distinguishes unreadable env files, reports child spawn and exit failures cleanly", (t) => {
  // 1. Unreadable .env and .env.local directory fixtures (EISDIR cross-platform)
  for (const filename of [".env", ".env.local"]) {
    const { root, runFixture } = createRunNextFixture(
      t,
      'require("node:fs").writeFileSync(process.env.TEST_MARKER, "launched");'
    )
    const marker = join(root, "launched.txt")
    mkdirSync(join(root, filename), { recursive: true })
    const res = runFixture("dev", { TEST_MARKER: marker })
    assert.equal(res.error, undefined, filename)
    assert.equal(res.status, 1, filename)
    assert.ok(res.stderr.includes(`Failed to read ${filename}`), res.stderr)
    assert.equal(existsSync(marker), false, filename)
  }

  // 2. Missing next/dist/bin/next fails cleanly
  {
    const { runFixture } = createRunNextFixture(t, "", { includeFakeNext: false })
    const res = runFixture("start")
    assert.equal(res.error, undefined)
    assert.equal(res.status, 1)
    assert.match(res.stderr, /next[\\/]dist[\\/]bin[\\/]next/)
  }

  // 3. Nonzero child exit code propagation
  for (const [mode, code] of [
    ["dev", 7],
    ["start", 42],
  ]) {
    const { runFixture } = createRunNextFixture(t, `process.exit(${code});`)
    const res = runFixture(mode)
    assert.equal(res.error, undefined, mode)
    assert.equal(res.status, code, mode)
  }

  // 4. Child spawn error and null-code signal exit fall back cleanly to exit code 1
  {
    const { root, runFixture } = createRunNextFixture(t, "process.exit(0);")
    const preload = join(root, "mock-next-spawn.cjs")
    writeFileSync(
      preload,
      [
        'const cp = require("node:child_process");',
        'const { EventEmitter } = require("node:events");',
        'const { syncBuiltinESMExports } = require("node:module");',
        "cp.spawn = function () {",
        "  const child = new EventEmitter();",
        "  queueMicrotask(() => {",
        '    if (process.env.TEST_SPAWN_MODE === "error") {',
        '      child.emit("error", new Error("fixture spawn EACCES"));',
        "    } else {",
        '      child.emit("exit", null, "SIGTERM");',
        "    }",
        "  });",
        "  return child;",
        "};",
        "syncBuiltinESMExports();",
      ].join("\n")
    )

    const errRes = runFixture("dev", { TEST_SPAWN_MODE: "error" }, ["--require", preload])
    assert.equal(errRes.error, undefined)
    assert.equal(errRes.status, 1)
    assert.match(errRes.stderr, /fixture spawn EACCES/)

    const sigRes = runFixture("start", { TEST_SPAWN_MODE: "signal" }, ["--require", preload])
    assert.equal(sigRes.error, undefined)
    assert.equal(sigRes.status, 1)
  }
})

function createBrandedRunNextFixture(t, nextCliSource) {
  const root = mkdtempSync(join(tmpdir(), "pkgsteward-run-next-branded-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const webDir = join(root, "apps", "web")
  mkdirSync(join(root, "scripts", "runtime"), { recursive: true })
  mkdirSync(join(root, "scripts", "cli"), { recursive: true })
  mkdirSync(join(root, "apps", "api", "src", "config"), { recursive: true })
  mkdirSync(join(webDir, "scripts"), { recursive: true })
  mkdirSync(join(webDir, "lib", "config"), { recursive: true })

  copyFileSync(
    new URL("../../../scripts/runtime/defaults-loader.mjs", import.meta.url),
    join(root, "scripts", "runtime", "defaults-loader.mjs")
  )
  copyFileSync(
    new URL("../../api/src/config/pkgsteward.defaults.json", import.meta.url),
    join(root, "apps", "api", "src", "config", "pkgsteward.defaults.json")
  )
  copyFileSync(
    new URL("../../../scripts/cli/console-ui.mjs", import.meta.url),
    join(root, "scripts", "cli", "console-ui.mjs")
  )
  copyFileSync(
    new URL("../../../scripts/runtime/package-manager.mjs", import.meta.url),
    join(root, "scripts", "runtime", "package-manager.mjs")
  )
  copyFileSync(new URL("./run-next.mjs", import.meta.url), join(webDir, "scripts", "run-next.mjs"))
  copyFileSync(new URL("./node-runtime.mjs", import.meta.url), join(webDir, "scripts", "node-runtime.mjs"))
  copyFileSync(
    new URL("../lib/config/server-address.mjs", import.meta.url),
    join(webDir, "lib", "config", "server-address.mjs")
  )
  writeFileSync(join(webDir, "package.json"), JSON.stringify({ name: "@pkgsteward/web", version: "1.0.0" }))

  const nextPkgDir = join(webDir, "node_modules", "next")
  mkdirSync(join(nextPkgDir, "dist", "bin"), { recursive: true })
  writeFileSync(
    join(nextPkgDir, "package.json"),
    JSON.stringify({ name: "next", version: "0.0.0-fixture", main: "./dist/bin/next.js" })
  )
  writeFileSync(join(nextPkgDir, "dist", "bin", "next.js"), nextCliSource)

  const runBranded = (mode, overrides = {}, nodeArgs = []) => {
    const env = { ...process.env }
    delete env.PORT
    delete env.HOST
    delete env.PKGSTEWARD_ROOT_MANAGED
    Object.assign(env, overrides)
    return spawnSync(
      process.execPath,
      [...nodeArgs, "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", join(webDir, "scripts", "run-next.mjs"), mode],
      {
        cwd: webDir,
        env,
        encoding: "utf8",
        shell: false,
        timeout: 6000,
      }
    )
  }

  return { root, webDir, runBranded }
}

test("standalone run-next renders branded DEV/PROD UI, strips clear-screen, compacts boot, and cleans up on SIGINT", (t) => {
  const { webDir, runBranded } = createBrandedRunNextFixture(
    t,
    [
      'const { appendFileSync } = require("node:fs");',
      'if (process.env.TEST_EVENTS_FILE) appendFileSync(process.env.TEST_EVENTS_FILE, "next:" + process.pid + ":" + process.argv.slice(2).join(",") + "\\n");',
      'if (process.env.TEST_CRASH_PRE_READY === "1") {',
      '  console.log("Early Next boot context");',
      '  setTimeout(() => process.exit(15), 20);',
      '} else {',
      '  console.log("\\x1b[2J\\x1b[H");',
      '  console.log("  ▲ Next.js 16.5.0");',
      '  console.log("Local:   " + (process.env.TEST_LOCAL_URL || "http://localhost:39111"));',
      '  console.log("Ready in 18 ms");',
      '  setTimeout(() => console.log("GET / 200 in 15ms"), 20);',
      '  setTimeout(() => console.log("Ready in 22 ms"), 35);',
      '  setTimeout(() => process.exit(0), Number(process.env.TEST_EXIT_MS || 5000));',
      '}',
    ].join("\n")
  )
  const eventsFile = join(webDir, "events.log")
  const preload = join(webDir, "interrupt.cjs")
  writeFileSync(
    preload,
    [
      'const { stripVTControlCharacters } = require("node:util");',
      "const write = process.stdout.write.bind(process.stdout);",
      "let interrupted = false;",
      'let captured = "";',
      "process.stdout.write = function (chunk, ...args) {",
      "  const res = write(chunk, ...args);",
      "  captured += stripVTControlCharacters(String(chunk));",
      '  if (!interrupted && captured.includes("Web Studio Live") && captured.includes("GET / 200 in 15ms")) {',
      "    interrupted = true;",
      '    setTimeout(() => process.emit("SIGINT"), 30);',
      "  }",
      "  return res;",
      "};",
    ].join("\n")
  )

  // Standalone branded dev mode strips clear-screen, suppresses boot chatter, renders Web Studio Live once, and kills Next child on SIGINT
  writeFileSync(eventsFile, "")
  const devRes = runBranded(
    "dev",
    {
      PKGSTEWARD_CONSOLE_UI: "branded",
      WT_SESSION: "1",
      COLUMNS: "96",
      PORT: "39111",
      HOST: "localhost",
      TEST_EVENTS_FILE: eventsFile,
    },
    ["--require", preload]
  )
  assert.equal(devRes.status, 0, devRes.stderr)
  assert.doesNotMatch(devRes.stdout, /\x1b\[2J|\x1b\[3J|\x1b\[H|\x1bc/)
  const plainDev = stripFormatting(devRes.stdout)
  assert.ok(plainDev.includes("DEV"))
  assert.doesNotMatch(plainDev, /Next\.js 16\.5\.0/)
  assert.ok(plainDev.includes("WEB ▕"))
  assert.ok(plainDev.includes("GET / 200 in 15ms"))
  assert.ok(plainDev.includes("http://localhost:39111"))
  assert.equal(plainDev.match(/Web Studio Live/g)?.length, 1)
  assert.ok(plainDev.includes("Web Studio stopped cleanly"))
  const pidMatch = readFileSync(eventsFile, "utf8").match(/next:(\d+):dev/)
  assert.ok(pidMatch)
  assert.throws(() => process.kill(Number(pidMatch[1]), 0), { code: "ESRCH" })

  // Pre-ready failure flushes buffered startup logs
  const crashRes = runBranded("dev", {
    PKGSTEWARD_CONSOLE_UI: "branded",
    WT_SESSION: "1",
    COLUMNS: "96",
    TEST_CRASH_PRE_READY: "1",
  })
  assert.equal(crashRes.status, 15)
  assert.ok(stripFormatting(crashRes.stdout).includes("Early Next boot context"))

  // PKGSTEWARD_VERBOSE=1 streams startup chatter immediately while still stripping clear-screen codes
  const verboseRes = runBranded("dev", {
    PKGSTEWARD_CONSOLE_UI: "branded",
    PKGSTEWARD_VERBOSE: "1",
    WT_SESSION: "1",
    COLUMNS: "96",
    TEST_EXIT_MS: "80",
  })
  assert.equal(verboseRes.status, 0, verboseRes.stderr)
  assert.doesNotMatch(verboseRes.stdout, /\x1b\[2J|\x1b\[3J|\x1b\[H|\x1bc/)
  assert.ok(stripFormatting(verboseRes.stdout).includes("Next.js 16.5.0"))

  // Root-managed runs suppress standalone hero/cards completely
  const managedRes = runBranded("start", {
    PKGSTEWARD_CONSOLE_UI: "branded",
    PKGSTEWARD_ROOT_MANAGED: "1",
    WT_SESSION: "1",
    TEST_EXIT_MS: "50",
  })
  assert.equal(managedRes.status, 0, managedRes.stderr)
  assert.doesNotMatch(stripFormatting(managedRes.stdout), /Web Studio Live/)

  // Non-loopback Local URL never emits OSC-8 hyperlink
  const nonLoopbackRes = runBranded("dev", {
    PKGSTEWARD_CONSOLE_UI: "branded",
    WT_SESSION: "1",
    COLUMNS: "96",
    TEST_LOCAL_URL: "https://evil.example.com:39111",
    TEST_EXIT_MS: "60",
  })
  assert.equal(nonLoopbackRes.status, 0, nonLoopbackRes.stderr)
  assert.ok(nonLoopbackRes.stdout.includes("Web Studio Live"))
  assert.doesNotMatch(nonLoopbackRes.stdout, /\x1b\]8;;/)
})

test("run-next supports --port precedence, syncs child env.PORT, and rejects invalid/busy explicit ports", async (t) => {
  const { root, runFixture } = createRunNextFixture(
    t,
    [
      'const { writeFileSync } = require("node:fs");',
      'writeFileSync(process.env.TEST_NEXT_OUT, JSON.stringify({ argv: process.argv.slice(2), PORT: process.env.PORT, HOST: process.env.HOST }));',
      'process.exit(0);',
    ].join("\n")
  )
  const outFile = join(root, "next-cli.json")

  for (const badArgs of [["--port", "80"], ["--port", "70000"], ["--port", "abc"], ["--port"]]) {
    const bad = runFixture("dev", { TEST_NEXT_OUT: outFile }, [], badArgs)
    assert.equal(bad.status, 1, JSON.stringify(badArgs))
    assert.match(bad.stderr, /--port.*1024.*65535/, JSON.stringify(badArgs))
  }

  writeFileSync(join(root, ".env.local"), "PORT=4200\n")
  const freeServer = net.createServer()
  await new Promise((resolve, reject) => {
    freeServer.once("error", reject)
    freeServer.listen({ host: "127.0.0.1", port: 0, exclusive: true }, resolve)
  })
  const freePort = freeServer.address().port
  await new Promise((resolve) => freeServer.close(() => resolve()))

  const cliRes = runFixture(
    "dev",
    { PORT: "4300", TEST_NEXT_OUT: outFile },
    [],
    ["--", "--port", String(freePort)]
  )
  assert.equal(cliRes.status, 0, cliRes.stderr)
  const payload = JSON.parse(readFileSync(outFile, "utf8"))
  assert.deepEqual(payload.argv, ["dev", "-p", String(freePort), "-H", "127.0.0.1"])
  assert.equal(payload.PORT, String(freePort))
  assert.equal(payload.HOST, "127.0.0.1")

  const blocker = net.createServer()
  await new Promise((resolve, reject) => {
    blocker.once("error", reject)
    blocker.listen({ host: "127.0.0.1", port: 0, exclusive: true }, resolve)
  })
  t.after(() => new Promise((resolve) => blocker.close(() => resolve())))
  const busyPort = blocker.address().port

  const busyCli = runFixture("dev", {}, [], ["--port", String(busyPort)])
  assert.equal(busyCli.status, 1)
  assert.match(busyCli.stderr, new RegExp(`Port ${busyPort}.*--port.*already in use`))

  const busyEnv = runFixture("dev", { PORT: String(busyPort) })
  assert.equal(busyEnv.status, 1)
  assert.match(busyEnv.stderr, new RegExp(`Port ${busyPort}.*PORT.*already in use`))
})
