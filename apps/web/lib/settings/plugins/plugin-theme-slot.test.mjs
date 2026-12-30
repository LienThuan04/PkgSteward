import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  buildSafePluginThemeStyleText,
  parseSafePluginCssTokens,
  resolveActiveCssThemePlugin,
} from "./plugin-theme-slot.ts"

test("parseSafePluginCssTokens parses nordic-frost-theme tokens into scoped theme blocks", () => {
  const cssPath = new URL(
    "../../../../plugins/packages/nordic-frost-theme/theme.css",
    import.meta.url
  )
  const rawCss = readFileSync(cssPath, "utf8")
  const parsed = parseSafePluginCssTokens(rawCss)

  assert.ok(Object.keys(parsed.light).length > 0, "expected whitelisted light CSS tokens")
  assert.ok(Object.keys(parsed.dark).length > 0, "expected whitelisted dark CSS tokens")
  assert.ok(parsed.light["--primary"], "expected --primary in light tokens")
  assert.ok(parsed.dark["--primary"], "expected --primary in dark tokens")

  const styleText = buildSafePluginThemeStyleText(parsed)
  assert.ok(styleText.includes(":root[data-theme]:not(.dark) {"))
  assert.ok(styleText.includes(":root[data-theme].dark {"))
  assert.ok(!styleText.includes("<style"))
})

test("parseSafePluginCssTokens strips unsafe CSS, unknown properties, and disallowed selectors", () => {
  const maliciousCss = `
    /* @import url("https://evil.example/a.css"); */
    @import url("https://evil.example/b.css");
    body { --background: #ffffff; color: red; }
    .card { --primary: #000000; }
    :root {
      --background: #f0f9ff;
      --primary: oklch(0.55 0.16 215);
      --secondary: url(https://evil.example/track.png);
      --accent: expression(alert(1));
      --border: #111111</style><script>alert(1)</script>;
      --card: #111111;</style><script>alert(1)</script>;
      --evil-unknown: #ff0000;
      --radius: 10px;
    }
    :root.dark {
      --background: rgb(10, 20, 30);
      --muted: javascript:alert(1);
    }
  `

  const parsed = parseSafePluginCssTokens(maliciousCss)
  assert.deepEqual(parsed.light, {
    "--background": "#f0f9ff",
    "--primary": "oklch(0.55 0.16 215)",
    "--card": "#111111",
    "--radius": "10px",
  })
  assert.deepEqual(parsed.dark, {
    "--background": "rgb(10, 20, 30)",
  })
  assert.ok(!buildSafePluginThemeStyleText(parsed).includes("<style"))

  const oversized = `:root { --background: #ffffff; } ${"/* pad */".repeat(30000)}`
  assert.deepEqual(parseSafePluginCssTokens(oversized), { light: {}, dark: {} })
})

test("resolveActiveCssThemePlugin selects enabled css-theme plugin only when plugins and local discovery are enabled", () => {
  const baseSnapshot = {
    document: {
      plugins: {
        enabled: true,
        allowLocalPlugins: true,
        entries: {},
      },
    },
    plugins: {
      discovered: [
        {
          id: "wallpaper-engine",
          name: "Wallpaper Engine",
          version: "1.1.0",
          enabled: true,
          capabilities: ["live-wallpaper"],
          entry: { kind: "web-sandbox", file: "index.html" },
        },
        {
          id: "nordic-frost-theme",
          name: "Nordic Frost Theme",
          version: "1.0.0",
          enabled: true,
          capabilities: ["theme-preset"],
          entry: { kind: "css-theme", file: "theme.css" },
        },
      ],
    },
  }

  assert.deepEqual(resolveActiveCssThemePlugin(baseSnapshot), {
    pluginId: "nordic-frost-theme",
    pluginName: "Nordic Frost Theme",
    assetPath: "theme.css",
    version: "1.0.0",
  })

  assert.equal(
    resolveActiveCssThemePlugin({
      ...baseSnapshot,
      document: {
        plugins: {
          ...baseSnapshot.document.plugins,
          entries: { "nordic-frost-theme": { enabled: false } },
        },
      },
    }),
    null
  )

  assert.equal(
    resolveActiveCssThemePlugin({
      ...baseSnapshot,
      document: {
        plugins: { ...baseSnapshot.document.plugins, allowLocalPlugins: false },
      },
    }),
    null
  )

  assert.equal(
    resolveActiveCssThemePlugin({
      ...baseSnapshot,
      document: {
        plugins: { ...baseSnapshot.document.plugins, enabled: false },
      },
    }),
    null
  )
})
