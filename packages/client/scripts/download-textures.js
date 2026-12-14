/**
 * Download surface textures from ambientCG for the D&D map editor.
 *
 * The textures (public domain, ambientCG) are about 1,100 JPGs / 1.4 GB, too
 * big for the repository. src/data/textureManifest.ts (tracked) names the set;
 * a checkout fetches the files with:
 *
 *   node packages/client/scripts/download-textures.js --from-manifest
 *
 * --from-manifest   Download exactly the files textureManifest.ts names, into
 *                   public/textures/<path>, so every copy gets the same set.
 *                   The manifest is read, never rewritten.
 *   --dest <dir>    Write somewhere other than public/textures (a scratch try).
 *   --limit <n>     Only the first n entries (a quick try).
 *   --only <ids>    Only these ids, comma-separated (e.g. Ground001,Rock023).
 *
 * With no flag (the original catalog mode, which REWRITES the manifest):
 * - Queries the ambientCG API for popular materials in each category — the
 *   popular list changes over time, so a later run can fetch a different set.
 * - Downloads the square colour-map preview for every asset.
 * - Writes a TypeScript manifest that the client can import.
 *
 * Both modes skip files that already exist, so the script is safely re-runnable.
 */

import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLIENT_DIR = path.resolve(__dirname, "..");
const TEXTURES_DIR = path.join(CLIENT_DIR, "public", "textures");
const MANIFEST_PATH = path.join(CLIENT_DIR, "src", "data", "textureManifest.ts");

// ---------------------------------------------------------------------------
// Categories to fetch
// ---------------------------------------------------------------------------
const CATEGORIES = [
  "Ground",
  "Grass",
  "Rock",
  "Wood",
  "Tiles",
  "PavingStones",
  "Bricks",
  "Concrete",
  "Ice",
  "Snow",
  "Sand",
  "Gravel",
  "Soil",
  "Moss",
  "Metal",
  "Marble",
  "Leather",
  "Fabric",
  "Lava",
];

const PAGE_SIZE = 200;
const DOWNLOAD_DELAY_MS = 200;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Fetch JSON over HTTPS – returns parsed object. */
function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error(`HTTP ${res.statusCode} for ${url}`));
          res.resume();
          return;
        }
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString()));
          } catch (err) {
            reject(err);
          }
        });
      })
      .on("error", reject);
  });
}

/** Download a file to disk. Resolves true on success, false on failure. */
function downloadFile(url, dest) {
  return new Promise((resolve) => {
    const file = fs.createWriteStream(dest);
    https
      .get(url, (res) => {
        if (res.statusCode === 301 || res.statusCode === 302) {
          // Follow one redirect
          file.close();
          fs.unlinkSync(dest);
          downloadFile(res.headers.location, dest).then(resolve);
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          file.close();
          fs.unlinkSync(dest);
          resolve(false);
          return;
        }
        res.pipe(file);
        file.on("finish", () => {
          file.close();
          resolve(true);
        });
      })
      .on("error", () => {
        file.close();
        try {
          fs.unlinkSync(dest);
        } catch {
          // ignore
        }
        resolve(false);
      });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The square colour-map preview ambientCG serves for an asset id (what both modes download). */
function previewUrl(id) {
  return `https://f003.backblazeb2.com/file/ambientCG-Web/media/surface-preview/${id}/${id}_SQ_Color.jpg`;
}

/** Value of `--name <value>` on the command line, or undefined. */
function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : undefined;
}

/**
 * Read the entries textureManifest.ts names. The file is generated with one
 * entry per line in a fixed shape; anything else in it is ignored.
 */
export function readManifestEntries(text) {
  const entries = [];
  const re = /\{\s*id:\s*'([^']+)',\s*name:\s*'(?:[^'\\]|\\.)*',\s*category:\s*'([^']+)',\s*path:\s*'([^']+)'\s*\}/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    entries.push({ id: m[1], category: m[2], path: m[3] });
  }
  return entries;
}

/** --from-manifest: download exactly the files the tracked manifest names. */
async function fromManifest() {
  const dest = path.resolve(argValue("--dest") ?? TEXTURES_DIR);
  const limit = argValue("--limit") ? Number(argValue("--limit")) : Infinity;
  const only = argValue("--only") ? new Set(argValue("--only").split(",").map((s) => s.trim()).filter(Boolean)) : null;

  let entries = readManifestEntries(fs.readFileSync(MANIFEST_PATH, "utf-8"));
  console.log(`=== ambientCG textures from the manifest (${entries.length} entries) ===`);
  console.log(`Destination: ${dest}\n`);
  if (only) entries = entries.filter((e) => only.has(e.id));
  if (Number.isFinite(limit)) entries = entries.slice(0, limit);

  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  for (let i = 0; i < entries.length; i++) {
    const { id, path: rel } = entries[i];
    // The manifest's paths are "<Category>/<id>.jpg"; refuse anything that would leave the destination.
    const destFile = path.resolve(dest, rel);
    if (!destFile.startsWith(dest + path.sep)) {
      console.log(`[${i + 1}/${entries.length}] ${rel} — SKIPPED (path leaves the destination)`);
      failed++;
      continue;
    }
    if (fs.existsSync(destFile)) {
      skipped++;
      continue;
    }
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    process.stdout.write(`[${i + 1}/${entries.length}] ${rel} ... `);
    const ok = await downloadFile(previewUrl(id), destFile);
    if (ok) {
      downloaded++;
      console.log("OK");
    } else {
      failed++;
      console.log("FAILED");
    }
    await sleep(DOWNLOAD_DELAY_MS);
  }
  console.log(`\nDone: ${downloaded} new, ${skipped} already there, ${failed} failed (of ${entries.length}).`);
  if (failed > 0) process.exitCode = 1;
}

/** Turn "PavingStones042" into "Paving Stones 042" */
function humanName(assetId) {
  return assetId.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/(\D)(\d)/g, "$1 $2");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function fetchCategory(category) {
  const assets = [];
  let offset = 0;

  while (true) {
    const url =
      `https://ambientcg.com/api/v2/full_json` +
      `?type=Material&category=${category}&limit=${PAGE_SIZE}` +
      `&include=previewData&sort=Popular&offset=${offset}`;

    console.log(`  Fetching API page (offset=${offset}) for ${category}...`);
    const data = await fetchJson(url);

    if (!data.foundAssets || data.foundAssets.length === 0) break;

    for (const asset of data.foundAssets) {
      assets.push({ id: asset.assetId, category });
    }

    if (data.foundAssets.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return assets;
}

async function main() {
  console.log("=== ambientCG Texture Downloader ===\n");

  // 1. Gather asset lists per category
  const allAssets = [];
  for (const category of CATEGORIES) {
    console.log(`[Catalog] Querying category: ${category}`);
    try {
      const assets = await fetchCategory(category);
      console.log(`  Found ${assets.length} assets in ${category}`);
      allAssets.push(...assets);
    } catch (err) {
      console.error(`  ERROR fetching category ${category}: ${err.message}`);
    }
  }

  console.log(`\nTotal assets to download: ${allAssets.length}\n`);

  // 2. Download preview images
  let downloaded = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < allAssets.length; i++) {
    const { id, category } = allAssets[i];
    const categoryDir = path.join(TEXTURES_DIR, category);
    fs.mkdirSync(categoryDir, { recursive: true });

    const destFile = path.join(categoryDir, `${id}.jpg`);

    // Skip if already downloaded
    if (fs.existsSync(destFile)) {
      skipped++;
      if (skipped % 50 === 0) {
        console.log(`  (skipped ${skipped} already-downloaded files so far)`);
      }
      continue;
    }

    const imageUrl = previewUrl(id);

    const progress = `[${i + 1}/${allAssets.length}]`;
    process.stdout.write(`${progress} Downloading ${category}/${id}.jpg ... `);

    const ok = await downloadFile(imageUrl, destFile);
    if (ok) {
      downloaded++;
      console.log("OK");
    } else {
      failed++;
      console.log("FAILED");
    }

    await sleep(DOWNLOAD_DELAY_MS);
  }

  console.log(`\nDownload complete: ${downloaded} new, ${skipped} skipped, ${failed} failed.\n`);

  // 3. Build manifest from what is actually on disk
  console.log("Generating texture manifest...");
  const entries = [];

  for (const category of CATEGORIES) {
    const categoryDir = path.join(TEXTURES_DIR, category);
    if (!fs.existsSync(categoryDir)) continue;

    const files = fs.readdirSync(categoryDir).filter((f) => f.endsWith(".jpg")).sort();
    for (const file of files) {
      const id = file.replace(".jpg", "");
      entries.push({ id, name: humanName(id), category, path: `${category}/${file}` });
    }
  }

  const lines = entries.map(
    (e) =>
      `  { id: '${e.id}', name: '${e.name}', category: '${e.category}', path: '${e.path}' },`
  );

  const manifest = `// Auto-generated by scripts/download-textures.js — do not edit by hand.

export interface TextureEntry {
  id: string;
  name: string;
  category: string;
  /** Relative to /textures/ in the public directory. */
  path: string;
}

export const TEXTURE_MANIFEST: TextureEntry[] = [
${lines.join("\n")}
];
`;

  fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, manifest, "utf-8");
  console.log(`Manifest written to ${MANIFEST_PATH} (${entries.length} entries)`);
  console.log("\nDone!");
}

// Run only when invoked as a script (tests import readManifestEntries).
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  (process.argv.includes("--from-manifest") ? fromManifest() : main()).catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
}
