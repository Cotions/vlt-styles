// Prepares the bank for the apps: puts the frame governor (governor.js) in front
// of each effect's script, writes each pack's `hash` into manifest.json,
// and all-packs.json, the one file a first visit downloads. The apps keep every
// pack and only download the ones whose hash changed. Run after any pack change.
//
//   npm run build            write the files
//   npm run build -- --check exit 1 if they are out of date (part of npm test)
import fs from "node:fs";
import path from "node:path";
import { packHash } from "vlt-ui/pack";
import { effectsOf, govern } from "./governor.js";

const root = path.resolve(import.meta.dirname, "..");
const ALL = "all-packs.json";
const read = file => fs.readFileSync(path.join(root, file), "utf8");

const { schema, name, description, packsUrl: _, packs: entries, ...rest } = JSON.parse(read("manifest.json"));
const packs = [];
const files = {};
const hashed = entries.map(entry => {
  if (!entry.url) return entry;
  const pack = JSON.parse(read(entry.url));
  let changed = false;
  for (const effect of Object.values(effectsOf(pack))) {
    const js = govern(effect);
    if (js !== (effect.js || "")) { effect.js = js; changed = true; }
  }
  // A look may bring a script of its own in place of the shared one.
  for (const { payload } of pack.variants || []) {
    if (!payload) continue;
    const base = effectsOf(pack);
    for (const [part, own] of Object.entries(effectsOf({ kind: pack.kind, payload }))) {
      if (!own.js) continue;
      const js = govern({ ...base[part], ...own });
      if (js !== own.js) { own.js = js; changed = true; }
    }
  }
  if (changed) files[entry.url] = `${JSON.stringify(pack, null, 2)}\n`;
  packs.push(pack);
  // The names of its looks go on the card, so they come from the pack too.
  const { variants: _old, hash: _hash, ...info } = entry;
  return { ...info, ...(pack.variants && { variants: pack.variants.map(v => v.name) }), hash: packHash(pack) };
});

Object.assign(files, {
  "manifest.json": `${JSON.stringify({ schema, name, description, ...rest, packsUrl: ALL, packs: hashed }, null, 2)}\n`,
  [ALL]: `${JSON.stringify({ packs })}\n`,
});
const stale = Object.keys(files).filter(f => !fs.existsSync(path.join(root, f)) || read(f) !== files[f]);

if (process.argv.includes("--check")) {
  if (stale.length) {
    console.error(`Out of date: ${stale.join(", ")}. Run: npm run build`);
    process.exit(1);
  }
  console.log("Governor blocks, pack hashes and all-packs.json are up to date.");
} else {
  for (const f of stale) fs.writeFileSync(path.join(root, f), files[f]);
  console.log(stale.length ? `Wrote ${stale.length > 6 ? `${stale.length} files` : stale.join(", ")} (${packs.length} packs).` : "Already up to date.");
}
