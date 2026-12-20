#!/usr/bin/env node

// @ts-nocheck

/**
 * Generate the MSIX package assets from src-app/assets/appicon.svg into assets/msix/.
 *
 * The names and pixel sizes follow Microsoft's current icon construction page
 * (https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icon-construction):
 * every manifest asset at scales 100/125/150/200/400, plus the Square44x44Logo
 * target-size set in the three theme variations and the .bineye file-type logo's
 * target-size variants. The folder is committed so the CMake msix target needs no
 * Node; rerun this after changing the app icon:
 *
 *   node scripts/generate-msix-assets.mjs
 *
 * Deterministic: running it twice produces byte-identical files.
 *
 * Padding per asset (the same page and the tile guidance it replaces):
 *  - target-size / taskbar / app-list / file-type icons: none ("You don't have to add
 *    padding to these assets; Windows adds padding if needed") - the app icon carries
 *    only its own ~1% inner margin;
 *  - tiles: the icon fits within 66% of the tile width and 50% of its height (a square
 *    icon therefore takes 50%), so it never collides with the tile's branding area;
 *  - StoreLogo (the package logo, not a tile): full canvas.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'src-app/assets/appicon.svg');
const OUTPUT_DIR = path.join(ROOT, 'assets/msix');

// The source viewBox is 1024x1024; SVG pixels are 1/96 inch, so at density d librsvg
// rasterizes to 1024*d/96 px. Every icon renders at >= 1024 px and >= 4x its target
// size and is then scaled down - crisp at 16 px, native at 24.
const VIEW_BOX = 1024;

// Scales the manifest maps per display scale factor, from Microsoft's table.
const SCALES = [100, 125, 150, 200, 400];

// Target sizes of the app icon: Microsoft's stated minimum ("at the bare minimum:
// 16x16, 24x24, 32x32, 48x48, and 256x256").
const TARGET_SIZES = [16, 24, 32, 48, 256];

// PNG settings matching scripts/convert-vector-to-raster.mjs.
const PNG = { compressionLevel: 9, effort: 10, adaptiveFiltering: true };
const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

/**
 * The assets the manifest and the shell resolve, in the order the report lists them:
 *  - name: file base; the manifest references `<name>.png`, whose pixels equal the
 *    scale-100 variant;
 *  - width/height: the canvas at scale-100 (and the manifest's base size);
 *  - icon: the icon box as a percent of the canvas (100 = full bleed);
 *  - scales/targets: the variant families to emit;
 *  - targetForms: the theme variations to emit for the target sizes - the app icon
 *    needs all three ("required, even if the icon is the same"), the file-type logo
 *    the plain ones (File Explorer picks a target size per view, no plating).
 */
const ASSETS = [
  // The app icon: the scale variants are the Windows 10 app-list icons, the
  // target-size variants the Windows 11 taskbar / Start / search / title-bar icons.
  {
    name: 'Square44x44Logo',
    width: 44,
    height: 44,
    icon: 100,
    scales: true,
    targets: true,
    targetForms: ['', '_altform-unplated', '_altform-lightunplated'],
  },
  // The medium tile: icon within 66% width / 50% height -> 50%.
  { name: 'Square150x150Logo', width: 150, height: 150, icon: 50, scales: true },
  // The wide tile: the icon centered on transparent, not a stretched banner.
  { name: 'Wide310x150Logo', width: 310, height: 150, icon: 50, scales: true },
  // The package logo: installer dialogs and the Store, full canvas.
  { name: 'StoreLogo', width: 50, height: 50, icon: 100, scales: true },
  // The .bineye file-type association logo (uap:Logo): File Explorer loads the
  // target-size variant matching its view (tailor-resources-lang-scale-contrast,
  // #targetsize: "primarily used to specify file type association icons").
  {
    name: 'appicon',
    width: 256,
    height: 256,
    icon: 100,
    scales: false,
    targets: true,
    targetForms: [''],
  },
];

/** Render the icon into an exact `px` x `px` transparent PNG buffer. */
async function renderIcon(px) {
  const raster = Math.max(VIEW_BOX, px * 4);
  const density = (raster / VIEW_BOX) * 96;
  return sharp(SOURCE, { density })
    .resize(px, px, { fit: 'contain', background: TRANSPARENT, kernel: 'lanczos3' })
    .png(PNG)
    .toBuffer();
}

/** Compose the icon, `iconPx` on its side, centered in a W x H transparent canvas. */
async function compose(width, height, iconPx) {
  if (iconPx === width && iconPx === height) {
    return renderIcon(iconPx); // full bleed into a square canvas: one render, no composite
  }
  const canvas = sharp({ create: { width, height, channels: 4, background: TRANSPARENT } });
  const icon = await renderIcon(iconPx);
  return canvas
    .composite([
      {
        input: icon,
        left: Math.round((width - iconPx) / 2),
        top: Math.round((height - iconPx) / 2),
      },
    ])
    .png(PNG)
    .toBuffer();
}

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`Source icon not found: ${SOURCE}`);
    process.exit(1);
  }

  // The folder belongs to this script: start clean so stale variants cannot linger.
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const name of fs.readdirSync(OUTPUT_DIR)) {
    fs.rmSync(path.join(OUTPUT_DIR, name), { recursive: true, force: true });
  }

  const written = [];
  const write = async (name, width, height, iconPercent) => {
    const iconPx = Math.max(1, Math.round((Math.min(width, height) * iconPercent) / 100));
    const buffer = await compose(width, height, iconPx);
    await fs.promises.writeFile(path.join(OUTPUT_DIR, name), buffer);
    written.push({ name, size: `${width}x${height}`, bytes: buffer.length });
  };

  for (const asset of ASSETS) {
    // The scale variants; scale-100 equals the base file the manifest points to.
    if (asset.scales) {
      for (const scale of SCALES) {
        const w = Math.round((asset.width * scale) / 100);
        const h = Math.round((asset.height * scale) / 100);
        await write(`${asset.name}.scale-${scale}.png`, w, h, asset.icon);
      }
    }

    // The base file (the manifest's asset path), at the scale-100 size.
    await write(`${asset.name}.png`, asset.width, asset.height, asset.icon);

    // The target-size variants.
    if (asset.targets) {
      for (const t of TARGET_SIZES) {
        for (const form of asset.targetForms) {
          await write(`${asset.name}.targetsize-${t}${form}.png`, t, t, 100);
        }
      }
    }
  }

  console.log(`Generated ${written.length} assets in ${path.relative(ROOT, OUTPUT_DIR)}:\n`);
  for (const w of written) {
    console.log(`  ${w.name.padEnd(58)} ${w.size.padStart(9)}  ${String(w.bytes).padStart(6)} B`);
  }
}

void main();
