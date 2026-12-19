import { test } from "node:test"
import assert from "node:assert/strict"
import {
  parseFrontendCliPort,
  parseFrontendHost,
  parseFrontendPort,
  resolveServerAddress,
} from "./server-address.ts"

for (const value of [undefined, "", " \t "]) {
  test(`defaults an unset PORT (${JSON.stringify(value)}) to 24680`, () => {
    assert.deepEqual(parseFrontendPort(value), { ok: true, value: 24680 })
  })

  test(`locks HOST (${JSON.stringify(value)}) to 127.0.0.1`, () => {
    assert.deepEqual(parseFrontendHost(value), { ok: true, value: "127.0.0.1" })
  })
}

for (const [value, expected] of [["1024", 1024], ["3500", 3500], [" 3500 ", 3500], ["65535", 65535]]) {
  test(`parses decimal PORT ${JSON.stringify(value)}`, () => {
    assert.deepEqual(parseFrontendPort(value), { ok: true, value: expected })
  })
}

for (const value of ["0", "1", "80", "1023", "65536", "70000", "abc", "3500.5", "-1", "+3500", "1e3", "0x10", " 35 00 "]) {
  test(`rejects invalid PORT ${JSON.stringify(value)} with an actionable error`, () => {
    const result = parseFrontendPort(value)
    assert.equal(result.ok, false)
    assert.match(result.message, /PORT/)
    assert.ok(result.message.includes(value.trim()), result.message)
    assert.match(result.message, /1024.*65535/)
  })
}

test("parseFrontendCliPort handles --port/-p and rejects invalid values", () => {
  assert.deepEqual(parseFrontendCliPort(["--port", "3500"]), { ok: true, value: 3500 })
  assert.deepEqual(parseFrontendCliPort(["--port=3600"]), { ok: true, value: 3600 })
  assert.deepEqual(parseFrontendCliPort(["--", "-p", "3700"]), { ok: true, value: 3700 })
  assert.deepEqual(parseFrontendCliPort([]), { ok: true, value: undefined })

  for (const bad of [["--port", "80"], ["--port", "70000"], ["--port", "abc"], ["--port"], ["--port="]]) {
    const res = parseFrontendCliPort(bad)
    assert.equal(res.ok, false, JSON.stringify(bad))
    assert.match(res.message, /--port.*1024.*65535/)
  }
})

for (const value of ["127.0.0.1", "localhost", "::1", "0.0.0.0", "192.168.1.5", "example.com"]) {
  test(`ignores HOST override ${JSON.stringify(value)} and locks to 127.0.0.1`, () => {
    assert.deepEqual(parseFrontendHost(value), { ok: true, value: "127.0.0.1" })
  })
}

test("real environment PORT takes precedence over both env files while HOST stays 127.0.0.1", () => {
  assert.deepEqual(resolveServerAddress([
    { PORT: "3500", HOST: "localhost" },
    { PORT: "4500", HOST: "::1" },
    { PORT: "5500", HOST: "0.0.0.0" },
  ]), { ok: true, port: 3500, host: "127.0.0.1", explicit: true })
})

test(".env.local PORT takes precedence over .env when real environment PORT is absent", () => {
  assert.deepEqual(resolveServerAddress([
    {},
    { PORT: "4500", HOST: "::1" },
    { PORT: "5500", HOST: "localhost" },
  ]), { ok: true, port: 4500, host: "127.0.0.1", explicit: true })
})

test("empty real environment PORT falls through to .env.local", () => {
  assert.deepEqual(resolveServerAddress([
    { PORT: "", HOST: " \t " },
    { PORT: "4500", HOST: "localhost" },
    { PORT: "5500", HOST: "::1" },
  ]), { ok: true, port: 4500, host: "127.0.0.1", explicit: true })
})

test("empty or missing higher-priority PORT falls through to .env", () => {
  assert.deepEqual(resolveServerAddress([
    { PORT: " \t ", HOST: "" },
    { PORT: undefined, HOST: " " },
    { PORT: "5500", HOST: "::1" },
  ]), { ok: true, port: 5500, host: "127.0.0.1", explicit: true })
})

test("no sources use the default server address", () => {
  assert.deepEqual(resolveServerAddress([]), { ok: true, port: 24680, host: "127.0.0.1", explicit: false })
})

test("exhausted empty sources use the default server address", () => {
  assert.deepEqual(resolveServerAddress([
    { PORT: "", HOST: undefined },
    { PORT: " \t ", HOST: "" },
    {},
  ]), { ok: true, port: 24680, host: "127.0.0.1", explicit: false })
})

for (const source of ["real environment", ".env.local"]) {
  test(`invalid PORT in ${source} fails instead of falling through to a valid value`, () => {
    const invalidSource = { PORT: "abc" }
    const sources = source === "real environment"
      ? [invalidSource, { PORT: "4500" }, { PORT: "5500" }]
      : [{}, invalidSource, { PORT: "5500" }]
    const result = resolveServerAddress(sources)
    assert.equal(result.ok, false)
    assert.ok(result.message.includes("PORT"), result.message)
    assert.ok(result.message.includes("abc"), result.message)
  })
}
