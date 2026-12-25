// Prepares the bank for the apps: writes each pack's `hash` into manifest.json,
// and all-packs.json, the one file a first visit downloads. The apps keep every
// pack and only download the ones whose hash changed. Run after any pack change.
//
//   npm run build            write both files
//   npm run build -- --check exit 1 if they are out of date (part of npm test)
import fs from "node:fs";
import path from "node:path";
import { packHash } from "vlt-ui/pack";

const root = path.resolve(import.meta.dirname, "..");
const ALL = "all-packs.json";
const read = file => fs.readFileSync(path.join(root, file), "utf8");

const { schema, name, description, packsUrl: _, packs: entries, ...rest } = JSON.parse(read("manifest.json"));
const packs = [];
const hashed = entries.map(entry => {
  if (!entry.url) return entry;
  const pack = JSON.parse(read(entry.url));
  packs.push(pack);
  // The names of its looks go on the card, so they come from the pack too.
  const { variants: _old, hash: _hash, ...info } = entry;
  return { ...info, ...(pack.variants && { variants: pack.variants.map(v => v.name) }), hash: packHash(pack) };
});

const files = {
  "manifest.json": `${JSON.stringify({ schema, name, description, ...rest, packsUrl: ALL, packs: hashed }, null, 2)}\n`,
  [ALL]: `${JSON.stringify({ packs })}\n`,
};
const stale = Object.keys(files).filter(f => !fs.existsSync(path.join(root, f)) || read(f) !== files[f]);

if (process.argv.includes("--check")) {
  if (stale.length) {
    console.error(`Out of date: ${stale.join(", ")}. Run: npm run build`);
    process.exit(1);
  }
  console.log("Pack hashes and all-packs.json are up to date.");
} else {
  for (const f of stale) fs.writeFileSync(path.join(root, f), files[f]);
  console.log(stale.length ? `Wrote ${stale.join(" and ")} (${packs.length} packs).` : "Already up to date.");
}
