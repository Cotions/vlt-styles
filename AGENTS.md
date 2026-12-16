# Agent Guide — `vlt-styles`

This repo is the official **Vlt Style Bank** (`vlt-bank/v1` + `vlt-pack/v1`) consumed live by **FeedVlt** and **VidVlt**.
Pushing validated packs to `main` makes them immediately available in both apps with zero app rebuilds.

## Repo Layout

- `manifest.json` — `vlt-bank/v1` index listing every pack (relative `url` pointing to `packs/<id>.vlt-pack.json`).
- `packs/*.vlt-pack.json` — Individual style packs (`theme`, `profile-effect`, `background`, or `bundle`).
- `scripts/validate.js` — Schema & manifest validator (`npm test`), backed by `vlt-ui/pack`.
- `scripts/preview.js` — Generates a self-contained visual HTML preview of any pack (`npm run preview -- packs/<id>.vlt-pack.json`).

## Pack Format (`vlt-pack/v1`)

Every pack file in `packs/` is JSON with:

```json
{
  "schema": "vlt-pack/v1",
  "id": "my-style",
  "kind": "profile-effect | background | theme | bundle",
  "name": "My Style",
  "hint": "Short one-line description (<= 120 chars)",
  "author": "cotions",
  "version": "1.0.0",
  "tags": ["calm", "theme-aware"],
  "payload": {}
}
```

- `id`: `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` (avoid built-in theme IDs like `phosphor`, `ocean`, `aqua`, `iris`, `rose`, `crimson`, `ember`, `amber`).
- `name`: `<= 40` chars (`<= 32` for `theme`).
- `payload` by `kind`:
  - `profile-effect` / `background`: `{ "html": "", "css": "", "js": "" }` (at least one non-empty; each `<= 200,000` chars).
  - `theme`: `{ "base": "#rrggbb", "fill"?: "#rrggbb", "buttonText"?: "#rrggbb", "glow"?: "#rrggbb", "glowText"?: "#rrggbb", "highlight"?: "#rrggbb" }`.
  - `bundle`: `{ "theme"?: { id, name, base, ... }, "background"?: { id, name, hint, html, css, js }, "profileEffect"?: { id, name, hint, html, css, js } }` (at least one present).

## Runtime Contract for Effects & Backgrounds

Effects and backgrounds run inside a transparent sandboxed iframe (`sandbox="allow-scripts"`, no network access, no external fonts/CDNs):

- **CSS theme variables inherited from host app:**
  `--bg`, `--surface`, `--surface-2`, `--border`, `--text`, `--muted`, `--accent`, `--accent-hover`, `--accent-bright`, `--accent-light`, `--accent-text`, `--on-accent`, `--on-glow`, `--glow`, `--accent-rgb`, `--glow-rgb`.
  Prefer `var(--glow)` / `rgba(var(--glow-rgb, 74, 222, 128), ...)` so styles adapt cleanly to any active theme unless intentionally fixed-palette.
- **JS `ctx` API:**
  - `ctx.root` — Mount element (`#root`, `position: absolute; inset: 0`).
  - `ctx.w`, `ctx.h` — Container width and height in CSS pixels.
  - `ctx.avoid` — Safe zone `{ x1, y1, x2, y2 }` covering the creator's avatar + name on profile banners (`null` for backgrounds). Keep heavy visuals/particles out of `ctx.avoid` so creator text stays readable.
  - `ctx.seed` — Creator name (or `"app-bg"` for backgrounds) for deterministic variation.
  - `ctx.rng(seed?)` — Deterministic PRNG returning `[0, 1)`.
  - `ctx.starPath(size)` — Helper returning an SVG 4-point sparkle path string.
  - `ctx.reducedMotion` — Boolean (`prefers-reduced-motion: reduce`); freeze animations when `true`, and also include `@media (prefers-reduced-motion: reduce)` in CSS.
  - `ctx.onCleanup(fn)` — Register teardown (`cancelAnimationFrame`, timers, listeners).

## Required Workflow for Adding or Editing Styles

1. Create or edit `packs/<id>.vlt-pack.json` and register/update its entry in `manifest.json`.
2. **Validate schema & manifest:**
   ```bash
   npm test
   ```
3. **Visually test the pack:**
   ```bash
   npm run preview -- packs/<id>.vlt-pack.json
   ```
   This writes a self-contained HTML preview (e.g. `/tmp/vlt-preview-<id>.html`) showing theme contrast swatches, mock app background shell, and Wide + Compact profile banners with the safe-zone overlay and JS error reporting.
   - In T3 Code, pass that generated HTML file path to `html_preview` and `html_render` to inspect the rendered visual and verify zero runtime errors, good contrast, and clean safe-zone clearance before committing.
4. Keep every pack self-contained (no external URLs/images/CDNs), lightweight on CPU/GPU, and respectful of `prefers-reduced-motion`.
