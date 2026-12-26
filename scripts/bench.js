#!/usr/bin/env node
// Measures how much CPU each pack's background / profile effect costs, so heavy
// designs are caught before they ship (see "Performance Budget" in AGENTS.md).
//
// Usage:
//   npm run bench                                  # every pack in packs/ (about 5 minutes)
//   npm run bench -- packs/a.vlt-pack.json ...     # specific packs
//   npm run bench -- --gpu ...                     # with GPU acceleration, as most people run it
//   npm run bench -- --jobs 3 ...                  # packs measured at once (default: a quarter of the cores)
//   npm run bench -- --shots /tmp/shots ...        # also save a still of each part
//   npm run bench -- --json                        # machine-readable output
//   npm run bench -- --strict                      # exit 1 if a pack is over budget without the "heavy" tag
//
// Metric: CPU time of the WHOLE browser (page, compositor, raster and GPU
// process threads) as % of ONE core, with the effect in the same sandboxed frame
// the apps use. Counting only the page's main thread would miss CSS animations,
// whose cost is all in the other threads. The default is Chrome WITHOUT a GPU, a
// worst case. Numbers wobble by a few points run to run, more on a busy machine.
// Set CHROME_PATH to pick the browser binary.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { packVariant, validatePack } from "vlt-ui/pack";
import { PHOSPHOR, themeColors } from "vlt-ui/theme";
import { effectsOf } from "./governor.js";

export const BUDGET = { background: 40, profileEffect: 15 };
const HEAVY_TAG = "heavy";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// The frame builder is not one of vlt-ui's exports, but only the real one shows the real cost.
const { buildSrcDoc } = await import(new URL("../node_modules/vlt-ui/src/lib/effectFrame.js", import.meta.url));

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
const gpu = flag("--gpu");
const shotsDir = opt("--shots");
const seconds = Number(opt("--seconds") || 3);
const jobs = Number(opt("--jobs") || Math.max(1, Math.floor(os.cpus().length / 4)));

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

function themeOf(pack) {
  if (pack.kind === "theme") return { id: pack.id, name: pack.name, ...pack.payload };
  if (pack.kind === "bundle" && pack.payload.theme) return pack.payload.theme;
  return null;
}

function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  for (const p of ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]) {
    if (fs.existsSync(p)) return p;
  }
  return undefined; // fall back to Playwright's own Chromium if installed
}

const LAUNCH = {
  executablePath: chromePath(),
  headless: true,
  // Playwright's own defaults: software rendering, with a software WebGL that real browsers do not offer.
  ignoreDefaultArgs: ["--disable-gpu", "--use-angle=swiftshader-webgl", "--enable-unsafe-swiftshader"],
  args: [
    ...(gpu ? ["--ignore-gpu-blocklist", ...(process.platform === "linux" ? ["--use-angle=gl"] : [])] : ["--disable-gpu"]),
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
  ],
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vlt-bench-"));
if (shotsDir) fs.mkdirSync(shotsDir, { recursive: true });

// A browser per part: its processes then hold nothing but the effect being measured.
async function measure(pack, part, effect) {
  const spec = PARTS[part];
  const theme = themeOf(pack);
  const themeCss = Object.entries(theme ? themeColors(theme) : PHOSPHOR).map(([k, v]) => `${k}:${v};`).join("");
  const srcdoc = buildSrcDoc({ ...effect, ...spec, themeCss, token: "bench" }).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const file = path.join(tmp, `${pack.id}.${part}.html`);
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0c0e14">
<script>addEventListener("message", e => { if (e.data && e.data.type === "pfx-error") window.__err = window.__err || e.data.message; });</script>
<iframe sandbox="allow-scripts" style="display:block;border:0;width:${spec.w}px;height:${spec.h}px" srcdoc="${srcdoc}"></iframe>`);
  const browser = await chromium.launch(LAUNCH);
  try {
    const tab = await browser.newPage({ viewport: { width: spec.w, height: spec.h } });
    const cdp = await browser.newBrowserCDPSession();
    const cpuTime = async () => {
      const out = { total: 0, page: 0 };
      for (const p of (await cdp.send("SystemInfo.getProcessInfo")).processInfo) {
        out.total += p.cpuTime;
        if (p.type === "renderer") out.page += p.cpuTime;
      }
      return out;
    };
    await tab.goto(`file://${file}`);
    await tab.waitForTimeout(2500);
    const a = await cpuTime(), t = performance.now();
    await tab.waitForTimeout(seconds * 1000);
    const b = await cpuTime(), dt = (performance.now() - t) / 1000;
    if (shotsDir) await tab.screenshot({ path: path.join(shotsDir, `${pack.id}.${part === "background" ? "bg" : "pf"}.png`) });
    return {
      cpu: +(((b.total - a.total) / dt) * 100).toFixed(1),
      page: +(((b.page - a.page) / dt) * 100).toFixed(1),
      budget: BUDGET[part],
      error: await tab.evaluate(() => window.__err || null),
    };
  } finally {
    await browser.close();
  }
}

const results = [];
let failed = false;

// Every look of a pack with variants is measured by itself.
function looksOf(file) {
  const res = validatePack(JSON.parse(fs.readFileSync(file, "utf8")));
  if (!res.ok) {
    console.error(`Invalid pack (${file}): ${res.error}`);
    failed = true;
    return [];
  }
  return (res.pack.variants || [{ id: null }]).map(v => packVariant(res.pack, v.id));
}

async function benchPack(pack) {
  const row = { id: pack.id, heavyTag: (pack.tags || []).includes(HEAVY_TAG) };
  for (const [part, effect] of Object.entries(effectsOf(pack))) row[part] = await measure(pack, part, effect);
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

try {
  const queue = files.flatMap(looksOf);
  await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) await benchPack(queue.shift()); }));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
results.sort((a, b) => (a.id < b.id ? -1 : 1));

if (asJson) console.log(JSON.stringify(results, null, 2));
else {
  console.log(`\nBudget: background <= ${BUDGET.background}%, profile effect <= ${BUDGET.profileEffect}% of one core (${gpu ? "with a GPU" : "worst case, no GPU"}).`);
  console.log(`Packs over budget must carry the "${HEAVY_TAG}" tag.`);
}
process.exit(failed ? 1 : 0);
