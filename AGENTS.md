# Agent Guide — `vlt-styles`

This repo is the official **Vlt Style Bank** (`vlt-bank/v1` + `vlt-pack/v1`) consumed live by **FeedVlt** and **VidVlt**.
Pushing validated packs to `main` makes them immediately available in both apps with zero app rebuilds.

## Repo Layout

- `manifest.json` — `vlt-bank/v1` index listing every pack (relative `url` pointing to `packs/<id>.vlt-pack.json`).
- `packs/*.vlt-pack.json` — Individual style packs (`theme`, `profile-effect`, `background`, or `bundle`).
- `scripts/validate.js` — Schema & manifest validator (`npm test`), backed by `vlt-ui/pack`.
- `scripts/preview.js` — Generates a self-contained visual HTML preview of any pack (`npm run preview -- packs/<id>.vlt-pack.json`).
- `scripts/bench.js` — Measures CPU cost of each background / profile effect against the performance budget (`npm run bench -- packs/<id>.vlt-pack.json`).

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
  `--bg`, `--surface`, `--surface-2`, `--border`, `--text`, `--text-dim`, `--muted`, `--accent`, `--accent-hover`, `--accent-bright`, `--accent-light`, `--accent-text`, `--on-accent`, `--on-glow`, `--glow`, `--accent-rgb`, `--glow-rgb` (plus `--edge`, FeedVlt only: always give it a fallback).
  Prefer `var(--glow)` / `rgba(var(--glow-rgb, 74, 222, 128), ...)` so styles adapt cleanly to any active theme unless intentionally fixed-palette.
  On a theme switch the app swaps these vars in place inside the running frame, so pure HTML/CSS packs restyle instantly without restarting.
- **JS `ctx` API:**
  - `ctx.root` — Mount element (`#root`, `position: absolute; inset: 0`).
  - `ctx.w`, `ctx.h` — Container width and height in CSS pixels.
  - `ctx.avoid` — Optional focal-point hint `{ x1, y1, x2, y2 }` covering the creator's frosted-glass avatar/name plate on profile banners (`null` for backgrounds). **Always draw edge-to-edge across the full banner width (`0..ctx.w`)** — never create a hard vertical cutoff at `ctx.avoid.x2` or cram the artwork into a tiny corner on compact banners. Because the host app renders a frosted-glass plate behind the avatar/name/handle, ambient textures, drifting particles, waves, and sky/ground layers should flow naturally across the full width; use `ctx.avoid` only to place focal hero elements (e.g., a sun, lantern, or emblem) where they aren't hidden behind the glass plate.
  - `ctx.seed` — Creator name (or `"app-bg"` for backgrounds) for deterministic variation.
  - `ctx.rng(seed?)` — Returns a deterministic PRNG **function** (seeded by `seed`, default `ctx.seed`). Call it once, then call the result: `const rand = ctx.rng("x"); rand()` gives `[0, 1)`. `ctx.rng() * n` is a bug (NaN).
  - `ctx.starPath(size)` — Helper returning an SVG 4-point sparkle path string.
  - `ctx.reducedMotion` — Boolean (`prefers-reduced-motion: reduce`); freeze animations when `true`, and also include `@media (prefers-reduced-motion: reduce)` in CSS.
  - `ctx.onCleanup(fn)` — Register teardown (`cancelAnimationFrame`, timers, listeners).
  - `ctx.onResize(fn)` — Called with `{ w, h, avoid }` when the container size or safe zone changes (`ctx.w`, `ctx.h`, `ctx.avoid` are already updated). Returns an unsubscribe function. **If a pack with JS registers no handler, the app reloads the whole effect with the new size instead** (the effect restarts from scratch, as in older builds).
  - `ctx.onTheme(fn)` — Called with `{ vars }` (map of the theme vars above, e.g. `vars["--glow"]`) after the host theme changes; the new values are already applied to `:root`, so `getComputedStyle(document.documentElement)` also reads them. Returns an unsubscribe function. **If a pack with JS registers no handler, the app reloads the effect on theme change** (canvas packs may have read colours at start). CSS/HTML-only packs never reload.
  - `ctx.onPointer(fn)` — Hover tracking. Called with `{ x, y, inside }` in CSS pixels from the frame's top-left (same space as `ctx.w` / `ctx.h`) at most once per animation frame while the cursor moves over the effect, and exactly once with `inside: false` when it leaves the frame, the window loses focus, or the frame scrolls away. Nothing is sent while the cursor is elsewhere. `ctx.pointer` holds the last value (`null` until the first event). Returns an unsubscribe function; no reload fallback. **Hover only:** the frame stays `pointer-events: none`, so there are no clicks, no keyboard and no CSS `:hover` — react in JS. Keep hover effects subtle and local (a glow, flare or nudge near the cursor), never required to see the design (touch screens have no hover), and don't wake a paused or reduced-motion effect into a permanent loop.
  - Register these handlers to keep state across resizes / theme switches (redraw instead of restart). Older app builds don't have them, so always feature-detect: `if (ctx.onResize) ctx.onResize(({ w, h }) => layout(w, h));`, `if (ctx.onTheme) ctx.onTheme(() => readColours());` and `if (ctx.onPointer) ctx.onPointer(({ x, y, inside }) => { ... });`.
  - Pack JS runs inside its own function scope: top-level `return` (e.g. `if (ctx.reducedMotion) return;`) is fine.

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
   This writes a self-contained HTML preview (e.g. `/tmp/vlt-preview-<id>.html`) showing theme contrast swatches, mock app background shell, and Wide + Compact profile banners with the frosted-glass identity plate and JS error reporting.
   - In T3 Code, pass that generated HTML file path to `html_preview` and `html_render` to inspect the rendered visual and verify zero runtime errors, good contrast, and seamless full-width composition (no abrupt cutoff at the glass plate) before committing.
4. **Check the CPU cost:**
   ```bash
   npm run bench -- packs/<id>.vlt-pack.json
   ```
   Must fit the Performance Budget below, or carry the `heavy` tag.
5. Keep every pack self-contained (no external URLs/images/CDNs), lightweight on CPU/GPU, and respectful of `prefers-reduced-motion`.

## Performance Budget

`npm run bench` reports renderer main-thread time as **% of one CPU core**, measured in headless Chrome without a GPU at 60 fps (a worst case: background at 1540×900, profile effect at 820×168). A profile page runs both at once.

| Part | Budget |
|---|---|
| Background | **≤ 25%** (aim for ≤ 15%) |
| Profile effect | **≤ 15%** |

A pack that is still over budget after optimising must add the tag `heavy` to its `tags` (`npm run bench -- --strict` fails otherwise). Keep heavy packs rare.

Script time is usually small; the cost is repainting pixels. What works:

- **Cap the frame rate.** Ambient motion (snow, steam, flicker, water) looks the same at 24–30 fps. Skip frames inside the `requestAnimationFrame` loop (`if (t - last < 33) return schedule();`) and drive motion from elapsed time, never from a per-frame counter, so speed stays the same.
- **Draw static layers once.** Pre-render scenery to an offscreen canvas (or a separate canvas element underneath) and only repaint what moves; clear and redraw small dirty regions rather than the full canvas.
- **Backgrounds render at `devicePixelRatio` 1.** The app background sits blurred behind panels; extra resolution is invisible. Profile effects may use up to 2.
- **Avoid per-frame expensive ops** on large areas: `shadowBlur`, `filter`, big gradients rebuilt each frame, `getImageData`, and CSS animation of `filter`, `box-shadow`, `background-position` or large blurred elements. Animate `transform` / `opacity` instead.
- **Pause when nothing changes**, and stop the loop entirely under `ctx.reducedMotion`.
