#!/usr/bin/env node
// Generates a self-contained HTML preview for any vlt-pack/v1 file so humans
// and agents can visually inspect themes, backgrounds, profile effects, and
// bundles (including safe-zone clearance and JS runtime errors).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { packVariant, validatePack } from "vlt-ui/pack";
import { PHOSPHOR, contrast, themeColors } from "vlt-ui/theme";

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
let outPath = null;
if (outIdx !== -1) {
  outPath = args[outIdx + 1];
  args.splice(outIdx, 2);
}

const lookIdx = args.indexOf("--variant");
let look = null;
if (lookIdx !== -1) {
  look = args[lookIdx + 1];
  args.splice(lookIdx, 2);
}

const packArg = args[0];
if (!packArg) {
  console.error("Usage: node scripts/preview.js <path/to/pack.vlt-pack.json> [--variant night] [--out /tmp/preview.html]");
  process.exit(1);
}

const packFile = path.resolve(packArg);
const raw = JSON.parse(fs.readFileSync(packFile, "utf8"));
const res = validatePack(raw);
if (!res.ok) {
  console.error(`Invalid pack (${packArg}): ${res.error}`);
  process.exit(1);
}

const looks = (res.pack.variants || []).map(v => v.id);
if (look && !looks.includes(look)) {
  console.error(`No variant "${look}" in ${packArg}. It has: ${looks.join(", ") || "none"}`);
  process.exit(1);
}
const pack = packVariant(res.pack, look);
const activeTheme =
  pack.kind === "theme"
    ? { id: pack.id, name: pack.name, ...pack.payload }
    : pack.kind === "bundle" && pack.payload.theme
      ? pack.payload.theme
      : null;

const themeVars = activeTheme ? themeColors(activeTheme) : PHOSPHOR;
const themeVarCss = Object.entries(themeVars)
  .map(([k, v]) => `${k}: ${v};`)
  .join(" ");

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildFrameSrcdoc(effect, { w, h, avoid, seed, token }) {
  const safeCss = String(effect.css || "").replace(/<\/style/gi, "<\\/style");
  const safeJs = String(effect.js || "").replace(/<\/script/gi, "<\\/script");
  const initJson = JSON.stringify({ w, h, avoid, seed, token }).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
:root{--bg:#0c0e14;--surface:#131620;--surface-2:#191d28;--border:#252b3b;--text:#eef1f7;--muted:#7c859e;${themeVarCss}}
*{box-sizing:border-box}html{color-scheme:dark}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}
#root{position:absolute;inset:0;overflow:hidden;pointer-events:none}
</style><style>${safeCss}</style></head><body><div id="root">${effect.html || ""}</div><script>
(function(){
  var INIT=${initJson};
  function report(msg){try{parent.postMessage({vltPreviewErr:true,token:INIT.token,message:String(msg)},"*");}catch(e){}}
  window.addEventListener("error",function(e){report(e.message||"Runtime error");});
  function rng(s){var v=1,x=s==null?INIT.seed:String(s);for(var i=0;i<x.length;i++)v=(v*31+x.charCodeAt(i))%2147483647||1;return function(){return(v=(v*16807)%2147483647)/2147483647;};}
  function starPath(s){var k=s*0.12;return"M0 "+(-s)+"C"+k+" "+(-k)+" "+k+" "+(-k)+" "+s+" 0C"+k+" "+k+" "+k+" "+k+" 0 "+s+"C"+(-k)+" "+k+" "+(-k)+" "+k+" "+(-s)+" 0C"+(-k)+" "+(-k)+" "+(-k)+" "+(-k)+" 0 "+(-s)+"Z";}
  var cleanups=[],resizeFns=[],themeFns=[],pointerFns=[];
  function hook(list){return function(fn){if(typeof fn!=="function")return function(){};list.push(fn);return function(){var i=list.indexOf(fn);if(i>=0)list.splice(i,1);};};}
  window.ctx={root:document.getElementById("root"),w:INIT.w,h:INIT.h,avoid:INIT.avoid,seed:INIT.seed,rng:rng,starPath:starPath,reducedMotion:window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches,onCleanup:function(fn){if(typeof fn==="function")cleanups.push(fn);},onResize:hook(resizeFns),onTheme:hook(themeFns),onPointer:hook(pointerFns),pointer:null};
  var ctx=window.ctx;
  window.addEventListener("message",function(e){var d=e.data;if(e.source!==parent||!d||d.vltPointer!==true||d.token!==INIT.token)return;var x=Number(d.x),y=Number(d.y);if(!isFinite(x)||!isFinite(y))return;var p={x:x,y:y,inside:!!d.inside};ctx.pointer=p;for(var i=0;i<pointerFns.length;i++){try{pointerFns[i](p);}catch(err){report(err&&err.message?err.message:err);}}});
  try{${safeJs}}catch(err){report(err&&err.message?err.message:err);}
})();
</script></body></html>`;
}

function renderThemeSection(theme) {
  const c = themeColors(theme);
  const btnRatio = contrast(c["--accent"], c["--on-accent"]).toFixed(2);
  const glowRatio = contrast(c["--glow"], c["--on-glow"]).toFixed(2);
  return `
  <section class="card">
    <h2>Theme: ${escHtml(theme.name)} <code>${escHtml(theme.base)}</code></h2>
    <div class="swatches">
      <div class="orb" style="background:radial-gradient(circle at 30% 30%, ${c["--glow"]}, ${c["--accent"]})"></div>
      <div class="chip" style="background:linear-gradient(180deg, ${c["--accent-hover"]}, ${c["--accent"]}); color:${c["--on-accent"]}">Button (${btnRatio}:1)</div>
      <div class="chip" style="background:${c["--accent-light"]}; color:${c["--accent-text"]}; border:1px solid ${c["--accent"]}">Highlight</div>
      <div class="chip" style="background:${c["--glow"]}; color:${c["--on-glow"]}">Glow (${glowRatio}:1)</div>
    </div>
  </section>`;
}

function renderBackgroundSection(bg, title) {
  const w = 820;
  const h = 240;
  const srcdoc = buildFrameSrcdoc(bg, { w, h, avoid: null, seed: "app-bg", token: `bg-${bg.id || "main"}` });
  return `
  <section class="card">
    <h2>${escHtml(title)} <span class="dim">(${w}×${h})</span></h2>
    <div class="err-box" data-err="bg-${escHtml(bg.id || "main")}"></div>
    <div class="mock-app" style="width:${w}px;height:${h}px">
      <iframe class="pfx-frame" data-token="bg-${escHtml(bg.id || "main")}" sandbox="allow-scripts" srcdoc="${escHtml(srcdoc)}"></iframe>
      <div class="mock-head"><span class="dot"></span><span class="bar" style="width:76px"></span><span class="bar" style="width:110px;margin-left:auto"></span></div>
      <div class="mock-body">
        <div class="mock-side"><span class="nav on"></span><span class="nav"></span><span class="nav"></span></div>
        <div class="mock-grid"><span class="tile"></span><span class="tile"></span><span class="tile"></span></div>
      </div>
    </div>
  </section>`;
}

function renderProfileEffectSection(fx, title) {
  const viewports = [
    { label: "Wide", w: 820, h: 168, avoid: { x1: 0, x2: 340, y1: 0, y2: 124 }, seed: "Nova Atelier" },
    { label: "Compact", w: 340, h: 210, avoid: { x1: 0, x2: 250, y1: 0, y2: 112 }, seed: "Kuro Studio" },
  ];
  const slots = viewports.map((v, i) => {
    const token = `fx-${fx.id || "main"}-${i}`;
    const srcdoc = buildFrameSrcdoc(fx, { ...v, token });
    return `
    <div class="slot">
      <div class="slot-label">${v.label} (${v.w}×${v.h})</div>
      <div class="err-box" data-err="${escHtml(token)}"></div>
      <div class="mock-banner" style="width:${v.w}px;height:${v.h}px">
        <iframe class="pfx-frame" data-token="${escHtml(token)}" sandbox="allow-scripts" srcdoc="${escHtml(srcdoc)}"></iframe>
        <div class="mock-glass">
          <div class="avatar">${escHtml(v.seed[0])}</div>
          <div class="ident">
            <div class="name">${escHtml(v.seed)}</div>
            <div class="handle">@${escHtml(v.seed.toLowerCase().replace(/\s+/g, "_"))}</div>
            <div class="sub">142 posts · 3 accounts</div>
          </div>
        </div>
      </div>
    </div>`;
  }).join("\n");

  return `
  <section class="card">
    <h2>${escHtml(title)}</h2>
    <div class="slots">${slots}</div>
  </section>`;
}

const sections = [];
if (pack.kind === "theme") {
  sections.push(renderThemeSection({ id: pack.id, name: pack.name, ...pack.payload }));
} else if (pack.kind === "background") {
  sections.push(renderBackgroundSection({ id: pack.id, ...pack.payload }, `Background: ${pack.name}`));
} else if (pack.kind === "profile-effect") {
  sections.push(renderProfileEffectSection({ id: pack.id, ...pack.payload }, `Profile Effect: ${pack.name}`));
} else if (pack.kind === "bundle") {
  if (pack.payload.theme) sections.push(renderThemeSection(pack.payload.theme));
  if (pack.payload.background) sections.push(renderBackgroundSection(pack.payload.background, `Background: ${pack.payload.background.name}`));
  if (pack.payload.profileEffect) sections.push(renderProfileEffectSection(pack.payload.profileEffect, `Profile Effect: ${pack.payload.profileEffect.name}`));
}

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escHtml(pack.name)} — vlt-styles preview</title>
<style>
  :root{color-scheme:dark;--bg:#0c0e14;--surface:#131620;--surface-2:#191d28;--border:#252b3b;--text:#eef1f7;--muted:#8a93ab;${themeVarCss}}
  *{box-sizing:border-box}
  body{margin:0;padding:24px;background:#080a0f;color:var(--text);font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;gap:18px;max-width:920px}
  header{display:flex;flex-direction:column;gap:6px}
  .title-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .badge{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;padding:3px 8px;border-radius:999px;background:rgba(var(--glow-rgb),.15);color:var(--accent-text);border:1px solid rgba(var(--glow-rgb),.35)}
  h1{margin:0;font-size:20px}
  h2{margin:0 0 12px;font-size:14px;font-weight:600;color:var(--text)}
  .dim{color:var(--muted);font-weight:400}
  .meta{font-size:13px;color:var(--muted);display:flex;gap:12px;flex-wrap:wrap}
  code{font-family:ui-monospace,monospace;font-size:12px;color:var(--accent-text)}
  .card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px}
  .swatches{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
  .orb{width:36px;height:36px;border-radius:50%;box-shadow:0 0 16px rgba(var(--glow-rgb),.45)}
  .chip{padding:7px 12px;border-radius:8px;font-size:12px;font-weight:700}
  .slots{display:flex;flex-direction:column;gap:16px}
  .slot-label{font-size:12px;color:var(--muted);margin-bottom:6px}
  .mock-app,.mock-banner{position:relative;border-radius:12px;border:1px solid var(--border);background:var(--bg);overflow:hidden}
  .pfx-frame{position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none;z-index:1}
  .mock-head{position:relative;z-index:2;height:34px;border-bottom:1px solid rgba(255,255,255,.07);display:flex;align-items:center;gap:10px;padding:0 12px;background:rgba(12,14,20,.55);backdrop-filter:blur(8px)}
  .dot{width:10px;height:10px;border-radius:50%;background:var(--glow)}
  .bar{height:8px;border-radius:999px;background:rgba(255,255,255,.12)}
  .mock-body{position:relative;z-index:2;display:flex;height:calc(100% - 34px);padding:12px;gap:12px}
  .mock-side{width:96px;display:flex;flex-direction:column;gap:8px}
  .nav{height:12px;border-radius:6px;background:rgba(255,255,255,.08)}
  .nav.on{background:rgba(var(--accent-rgb),.38);border:1px solid rgba(var(--glow-rgb),.4)}
  .mock-grid{flex:1;display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
  .tile{border-radius:8px;background:rgba(19,22,32,.65);border:1px solid rgba(255,255,255,.08);backdrop-filter:blur(8px)}
  .mock-banner{display:flex;align-items:center;padding:18px 20px}
  .mock-glass{position:relative;z-index:2;display:inline-flex;align-items:center;gap:14px;padding:10px 16px 10px 10px;border-radius:14px;background:rgba(12,14,20,.56);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.08);max-width:100%}
  .avatar{width:64px;height:64px;border-radius:50%;flex:none;background:rgba(var(--glow-rgb),.22);border:1px solid rgba(var(--glow-rgb),.45);display:grid;place-items:center;font-size:24px;font-weight:700;color:var(--accent-text)}
  .ident{text-shadow:0 0 6px var(--bg)}
  .name{font-size:18px;font-weight:700}
  .handle{font-size:13px;color:var(--accent-text)}
  .sub{font-size:12px;color:var(--muted);margin-top:2px}
  .err-box{display:none;margin-bottom:8px;padding:8px 10px;border-radius:8px;background:#3a1219;border:1px solid #f87171;color:#fecaca;font-size:12px;font-family:ui-monospace,monospace}
</style></head><body>
<header>
  <div class="title-row">
    <span class="badge">${escHtml(pack.kind)}</span>
    <h1>${escHtml(pack.name)}</h1>
    ${pack.version ? `<span class="dim">v${escHtml(pack.version)}</span>` : ""}
  </div>
  ${pack.hint ? `<div class="meta">${escHtml(pack.hint)}</div>` : ""}
  <div class="meta">
    <span>id: <code>${escHtml(pack.id)}</code></span>
    ${pack.author ? `<span>by ${escHtml(pack.author)}</span>` : ""}
    ${pack.tags.length ? `<span>${pack.tags.map(t => `#${escHtml(t)}`).join(" ")}</span>` : ""}
  </div>
</header>
${sections.join("\n")}
<script>
window.addEventListener("message", function(e) {
  if (!e.data || !e.data.vltPreviewErr) return;
  var box = document.querySelector('[data-err="' + e.data.token + '"]');
  if (box) { box.style.display = "block"; box.textContent = "Runtime error: " + e.data.message; }
});
// Forward hover position to effect frames (mirrors the app: ctx.onPointer, hover only).
(function() {
  var cx = null, cy = null, raf = 0, last = new Map();
  function send(f, x, y, inside) { try { f.contentWindow.postMessage({ vltPointer: true, token: f.dataset.token, x: x, y: y, inside: inside }, "*"); } catch (_) {} }
  function pass() {
    raf = 0;
    document.querySelectorAll("iframe.pfx-frame[data-token]").forEach(function(f) {
      var r = f.getBoundingClientRect(), prev = last.get(f);
      if (cx === null || r.width <= 0) { if (prev && prev.inside) { send(f, prev.x, prev.y, false); last.set(f, { x: prev.x, y: prev.y, inside: false }); } return; }
      var x = cx - r.left, y = cy - r.top, inside = x >= 0 && y >= 0 && x < r.width && y < r.height;
      if (inside) { if (!prev || !prev.inside || prev.x !== x || prev.y !== y) { send(f, x, y, true); last.set(f, { x: x, y: y, inside: true }); } }
      else if (prev && prev.inside) { send(f, x, y, false); last.set(f, { x: x, y: y, inside: false }); }
    });
  }
  function kick() { if (!raf) raf = requestAnimationFrame(pass); }
  window.addEventListener("pointermove", function(e) { cx = e.clientX; cy = e.clientY; kick(); }, { passive: true });
  window.addEventListener("scroll", kick, { passive: true });
  document.addEventListener("pointerout", function(e) { if (!e.relatedTarget) { cx = cy = null; kick(); } });
  window.addEventListener("blur", function() { cx = cy = null; kick(); });
})();
</script>
</body></html>`;

const dest = outPath ? path.resolve(outPath) : path.join(os.tmpdir(), `vlt-preview-${pack.id}.html`);
fs.writeFileSync(dest, html, "utf8");
console.log(dest);
if (looks.length && !look) console.log(`First look only. Others: --variant ${looks.slice(1).join(" | ")}`);
