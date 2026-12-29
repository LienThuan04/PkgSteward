# Live Wallpaper Engine (`wallpaper-engine`)

Official appearance plugin shipped in the PkgSteward plugin harness (`apps/plugins/catalog.json`).

- **Capabilities:** `live-wallpaper`
- **Permissions:** `ui-sandbox`
- **Entry:** `web-sandbox` (`index.html`) — self-contained HTML5 Canvas 2D shaders (`aurora`, `particles`, `waves`, `matrix`, `mesh`) with `prefers-reduced-motion` and visibility-pause support, plus configuration fields for local/HTTPS media wallpapers.
- **Install via CLI:** `pstw plugin install wallpaper-engine` (preinstalled by default during `pstw setup`, or `pnpm plugin install wallpaper-engine` from repo root)
- **Core safety:** Removing or disabling this plugin leaves all core PkgSteward workspaces untouched and falls back cleanly to the selected theme preset.
