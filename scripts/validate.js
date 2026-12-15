import fs from "node:fs";
import path from "node:path";
import { validateManifest, validatePack } from "vlt-ui/pack";

const root = path.resolve(import.meta.dirname, "..");
const manifestPath = path.join(root, "manifest.json");
const rawManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

const baseUrl = "https://raw.githubusercontent.com/Cotions/vlt-styles/main/manifest.json";
const mRes = validateManifest(rawManifest, baseUrl);
if (!mRes.ok) {
  console.error(`manifest.json invalid: ${mRes.error}`);
  process.exit(1);
}

const rawPacks = rawManifest.packs || [];
if (mRes.manifest.packs.length !== rawPacks.length) {
  console.error(
    `manifest.json dropped ${rawPacks.length - mRes.manifest.packs.length} invalid or duplicate pack entries.`,
  );
  process.exit(1);
}

let checked = 0;
for (const entry of rawPacks) {
  if (!entry.url) continue;
  const packFile = path.join(root, entry.url);
  if (!fs.existsSync(packFile)) {
    console.error(`Missing pack file for "${entry.id}": ${entry.url}`);
    process.exit(1);
  }
  const rawPack = JSON.parse(fs.readFileSync(packFile, "utf8"));
  const pRes = validatePack(rawPack);
  if (!pRes.ok) {
    console.error(`Pack "${entry.url}" invalid: ${pRes.error}`);
    process.exit(1);
  }
  if (pRes.pack.id !== entry.id || pRes.pack.kind !== entry.kind) {
    console.error(`Manifest entry "${entry.id}" (${entry.kind}) does not match pack file "${pRes.pack.id}" (${pRes.pack.kind}).`);
    process.exit(1);
  }
  checked += 1;
}

console.log(`Validated manifest.json and ${checked} pack file(s) successfully.`);
