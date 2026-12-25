#!/usr/bin/env node
// Measures how much CPU each pack's background / profile effect costs, so heavy
// designs are caught before they ship (see "Performance Budget" in AGENTS.md).
//
// Usage:
//   npm run bench                                  # every pack in packs/
//   npm run bench -- packs/a.vlt-pack.json ...     # specific packs
//   npm run bench -- --shots /tmp/shots ...        # also save a still of each part
//   npm run bench -- --json                        # machine-readable output
//   npm run bench -- --strict                      # exit 1 if a pack is over budget without the "heavy" tag
//
// Metric: renderer main-thread busy time as % of ONE core, measured in headless
// Chrome WITHOUT a GPU (software rendering) at 60 fps. That is a worst case:
// machines with GPU acceleration pay less. Numbers wobble by a few points run to run.
// Set CHROME_PATH to pick the browser binary.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { packVariant, validatePack } from "vlt-ui/pack";
import { PHOSPHOR, themeColors } from "vlt-ui/theme";

export const BUDGET = { background: 25, profileEffect: 15 };
const HEAVY_TAG = "heavy";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = name => {
  const i = args.indexOf(name);
  if (i === -1) return false;
  args.splice(i, 1);
  return true;
};
const opt = name => {
  const i = args.indexOf(name);
  if (i === -1) return null;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const asJson = flag("--json");
const strict = flag("--strict");
const shotsDir = opt("--shots");
const seconds = Number(opt("--seconds") || 3);

const files = args.length
  ? args.map(a => path.resolve(a))
  : fs
      .readdirSync(path.join(repo, "packs"))
      .filter(f => f.endsWith(".vlt-pack.json"))
      .sort()
      .map(f => path.join(repo, "packs", f));

const PARTS = {
  background: { w: 1540, h: 900, avoid: null, seed: "app-bg" },
  profileEffect: { w: 820, h: 168, avoid: { x1: 0, y1: 0, x2: 340, y2: 124 }, seed: "Nova Atelier" },
};

function effectsOf(pack) {
  const p = pack.payload;
  if (pack.kind === "background") return { background: p };
  if (pack.kind === "profile-effect") return { profileEffect: p };
  if (pack.kind === "bundle") {
    const out = {};
    if (p.background) out.background = p.background;
    if (p.profileEffect) out.profileEffect = p.profileEffect;
    return out;
  }
  return {};
}

function themeOf(pack) {
  if (pack.kind === "theme") return { id: pack.id, name: pack.name, ...pack.payload };
  if (pack.kind === "bundle" && pack.payload.theme) return pack.payload.theme;
  return null;
}

function page(effect, vars, { w, h, avoid, seed }) {
  const css = String(effect.css || "").replace(/<\/style/gi, "<\\/style");
  const init = JSON.stringify({ w, h, avoid, seed, js: String(effect.js || "") }).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
:root{color-scheme:dark;--bg:#0c0e14;--surface:#131620;--surface-2:#191d28;--border:#252b3b;--text:#eef1f7;--muted:#7c859e;${vars}}
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#0c0e14}
#root{position:absolute;inset:0;overflow:hidden;pointer-events:none}
</style><style>${css}</style></head><body><div id="root">${effect.html || ""}</div><script>
(function(){var I=${init};
window.addEventListener("error",function(e){window.__err=window.__err||String(e.message||e)});
function rng(s){var v=1,x=s==null?I.seed:String(s);for(var i=0;i<x.length;i++)v=(v*31+x.charCodeAt(i))%2147483647||1;return function(){return(v=(v*16807)%2147483647)/2147483647}}
function starPath(s){var k=s*0.12;return"M0 "+(-s)+"C"+k+" "+(-k)+" "+k+" "+(-k)+" "+s+" 0C"+k+" "+k+" "+k+" "+k+" 0 "+s+"C"+(-k)+" "+k+" "+(-k)+" "+k+" "+(-s)+" 0C"+(-k)+" "+(-k)+" "+(-k)+" "+(-k)+" 0 "+(-s)+"Z"}
var ctx={root:document.getElementById("root"),w:I.w,h:I.h,avoid:I.avoid,seed:I.seed,rng:rng,starPath:starPath,reducedMotion:false,
onCleanup:function(){},onResize:function(){return function(){}},onTheme:function(){return function(){}},onPointer:function(){return function(){}},pointer:null};
if(I.js){try{new Function("ctx",I.js)(ctx)}catch(e){window.__err=String(e)}}
})();
</script></body></html>`;
}

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const p of ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]) {
    if (fs.existsSync(p)) return p;
  }
  return undefined; // fall back to Playwright's own Chromium if installed
}

const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: true,
  args: ["--disable-gpu", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows"],
});

if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });
const results = [];
let failed = false;

const packs = [];
for (const file of files) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const res = validatePack(raw);
  if (!res.ok) {
    console.error(`Invalid pack (${file}): ${res.error}`);
    failed = true;
    continue;
  }
  // Every look of a pack with variants is measured by itself.
  packs.push(...(res.pack.variants || [{ id: null }]).map(v => packVariant(res.pack, v.id)));
}

for (const pack of packs) {
  const theme = themeOf(pack);
  const vars = Object.entries(theme ? themeColors(theme) : PHOSPHOR).map(([k, v]) => `${k}:${v};`).join("");
  const row = { id: pack.id, heavyTag: (pack.tags || []).includes(HEAVY_TAG) };
  for (const [part, effect] of Object.entries(effectsOf(pack))) {
    const spec = PARTS[part];
    const tab = await browser.newPage({ viewport: { width: spec.w, height: spec.h } });
    const cdp = await tab.context().newCDPSession(tab);
    await cdp.send("Performance.enable");
    const metrics = async () =>
      Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
    await tab.setContent(page(effect, vars, spec));
    await tab.waitForTimeout(1500);
    const a = await metrics();
    await tab.waitForTimeout(seconds * 1000);
    const b = await metrics();
    const dt = b.Timestamp - a.Timestamp;
    const err = await tab.evaluate(() => window.__err || null);
    row[part] = {
      cpu: +(((b.TaskDuration - a.TaskDuration) / dt) * 100).toFixed(1),
      script: +(((b.ScriptDuration - a.ScriptDuration) / dt) * 100).toFixed(1),
      budget: BUDGET[part],
      error: err,
    };
    if (shotsDir) await tab.screenshot({ path: path.join(shotsDir, `${pack.id}.${part === "background" ? "bg" : "pf"}.png`) });
    await tab.close();
  }
  row.over = Object.keys(PARTS).filter(p => row[p] && row[p].cpu > BUDGET[p]);
  row.status = row.over.length ? (row.heavyTag ? "HEAVY (tagged)" : "OVER BUDGET") : "ok";
  if (row.over.length && !row.heavyTag && strict) failed = true;
  if (Object.keys(PARTS).some(p => row[p] && row[p].error)) failed = true;
  results.push(row);
  if (!asJson) {
    const cell = p => (row[p] ? `${String(row[p].cpu).padStart(5)}%${row[p].cpu > BUDGET[p] ? "!" : " "}` : "     - ");
    const errs = Object.keys(PARTS).filter(p => row[p] && row[p].error).map(p => ` ${p} error: ${row[p].error}`).join("");
    console.log(`${pack.id.padEnd(34)} bg ${cell("background")}  profile ${cell("profileEffect")}  ${row.status}${errs}`);
  }
}

await browser.close();

if (asJson) console.log(JSON.stringify(results, null, 2));
else {
  console.log(`\nBudget: background <= ${BUDGET.background}%, profile effect <= ${BUDGET.profileEffect}% of one core (worst case, no GPU).`);
  console.log(`Packs over budget must carry the "${HEAVY_TAG}" tag.`);
}
process.exit(failed ? 1 : 0);
