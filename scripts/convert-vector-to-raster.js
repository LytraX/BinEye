// @ts-nocheck

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';

if (process.env.VSCODE_BUILD !== 'true') process.exit(0);

// Get project root based on this script's location
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// Resolve full paths to asset dirs
const roots = [
  path.resolve(ROOT, 'src-app/public'),
  path.resolve(ROOT, 'src-app/assets'),
  path.resolve(ROOT, 'src-vscode/assets'),
];

const MAX_DIM = 2048; // only shrink extremely large images

// Recursively walk directories
async function*     walk(dir) {
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) yield* walk(fullPath);
      else yield fullPath;
    }
  } catch (err) {
    console.warn(`⚠️  Skipping ${dir}: ${err.message}`);
  }
}

// Extract viewBox dimensions
function getViewBoxDimensions(svgText) {
  const m = svgText.match(/\bviewBox\s*=\s*["']\s*([-\d.\s]+)\s*["']/i);
  if (!m) return null;
  const parts = m[1].trim().split(/\s+/).map(Number);
  if (parts.length === 4 && parts.every(n => !isNaN(n))) {
    return { w: parts[2], h: parts[3] };
  }
  return null;
}

// Convert SVG → PNG (preserve size unless huge)
async function convert(svgPath) {
  const pngPath = svgPath.replace(/\.svg$/i, ".png");
  if (fs.existsSync(pngPath)) return; // skip if PNG already exists

  const svgText = await fs.promises.readFile(svgPath, "utf8");
  const dims = getViewBoxDimensions(svgText);
  let width = 512, height = 512;

  if (dims) {
    let { w, h } = dims;

    // keep natural size unless huge
    if (w > MAX_DIM || h > MAX_DIM) {
      const scale = Math.min(MAX_DIM / w, MAX_DIM / h);
      w *= scale;
      h *= scale;
      console.log(`🟡 Shrinking ${path.relative(ROOT, svgPath)} → ${w}×${h}`);
    } else {
      console.log(`🟢 Keeping ${path.relative(ROOT, svgPath)} → ${w}×${h}`);
    }

    // 🧮 Round up to valid integers
    width = Math.max(1, Math.round(w));
    height = Math.max(1, Math.round(h));
  } else {
    console.warn(`⚠️  No viewBox found in ${path.relative(ROOT, svgPath)}, using 512×512`);
  }

  // ✅ Sharp only accepts integers
  await sharp(svgPath)
    .resize(width, height)
    .png({
      compressionLevel: 9,
      effort: 10,
      adaptiveFiltering: true,
    })
    .toFile(pngPath);

  console.log(`✅ Saved ${path.relative(ROOT, pngPath)} (${width}×${height})`);
}


// Main execution (top-level await)
console.log('🔍 Searching for SVGs in:');
for (const root of roots) {
  console.log('  •', root);
  if (!fs.existsSync(root)) {
    console.warn(`⚠️  Directory missing: ${root}`);
    continue;
  }

  for await (const file of walk(root)) {
    if (file.endsWith('.svg')) {
      await convert(file).catch(e => {
        console.error(`❌ Failed converting ${file}:`, e.message);
      });
    }
  }
}

console.log('✅ Done converting missing SVGs to PNGs.');
