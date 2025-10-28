#!/usr/bin/env node

// @ts-nocheck

/**
 * Generate native file type icons from SVG source
 * Outputs icons for Windows (.ico), macOS (.icns), and Linux (.png)
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';
import { createICNS } from 'png2icons';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OUTPUT_DIR = path.join(__dirname, '../assets/native-icons');
const TEMP_DIR = path.join(OUTPUT_DIR, 'temp');

// Icons to generate - add more here as needed
const ICONS = [
  {
    name: 'appicon',
    source: path.join(__dirname, '../src-app/assets/appicon.svg'),
  },
  {
    name: 'wordsicon',
    source: path.join(__dirname, '../src-app/assets/wordsicon.svg'),
  },
];

// Icon sizes needed for each platform
const WINDOWS_SIZES = [16, 32, 48, 256];
const MACOS_SIZES = [16, 32, 64, 128, 256, 512, 1024];
const LINUX_SIZES = [16, 22, 32, 48, 64, 128, 256];

async function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

async function generatePNG(sourceSvg, size, outputPath) {
  console.log(`  Generating ${size}x${size} PNG...`);
  await sharp(sourceSvg).resize(size, size).png().toFile(outputPath);
}

async function generateWindowsIcon(iconName, sourceSvg) {
  console.log(`\n📦 Generating Windows ${iconName}.ico...`);

  const pngFiles = [];

  // Generate PNGs for Windows
  for (const size of WINDOWS_SIZES) {
    const pngPath = path.join(TEMP_DIR, `${iconName}-${size}.png`);
    await generatePNG(sourceSvg, size, pngPath);
    pngFiles.push(pngPath);
  }

  // Create .ico file
  const icoPath = path.join(OUTPUT_DIR, `${iconName}.ico`);
  const buf = await pngToIco(pngFiles);
  fs.writeFileSync(icoPath, buf);

  console.log(`✅ Created: ${icoPath}`);
}

async function generateMacOSIcon(iconName, sourceSvg) {
  console.log(`\n🍎 Generating macOS ${iconName}.icns...`);

  const pngBuffers = {};

  // Generate PNGs for macOS
  for (const size of MACOS_SIZES) {
    console.log(`  Generating ${size}x${size} PNG...`);
    const buffer = await sharp(sourceSvg).resize(size, size).png().toBuffer();
    pngBuffers[size] = buffer;
  }

  // Create .icns file
  const icnsPath = path.join(OUTPUT_DIR, `${iconName}.icns`);
  const icnsBuffer = createICNS(pngBuffers[1024], 'RGBA', pngBuffers);
  fs.writeFileSync(icnsPath, icnsBuffer);

  console.log(`✅ Created: ${icnsPath}`);
}

async function generateLinuxIcons(iconName, sourceSvg) {
  console.log(`\n🐧 Generating Linux ${iconName} PNGs...`);

  const linuxDir = path.join(OUTPUT_DIR, 'linux');
  await ensureDir(linuxDir);

  for (const size of LINUX_SIZES) {
    const pngPath = path.join(linuxDir, `${iconName}-${size}.png`);
    await generatePNG(sourceSvg, size, pngPath);
    console.log(`✅ Created: ${pngPath}`);
  }
}

async function main() {
  console.log('🎨 Generating native file type icons from SVG...');
  console.log(`📁 Output: ${OUTPUT_DIR}\n`);

  // Ensure directories exist
  await ensureDir(OUTPUT_DIR);
  await ensureDir(TEMP_DIR);

  try {
    // Generate icons for each icon in the array
    for (const icon of ICONS) {
      console.log(`\n━━━ Generating ${icon.name} ━━━`);
      console.log(`📄 Source: ${icon.source}`);

      await generateWindowsIcon(icon.name, icon.source);
      await generateMacOSIcon(icon.name, icon.source);
      await generateLinuxIcons(icon.name, icon.source);
    }

    // Cleanup temp directory
    console.log('\n🧹 Cleaning up temporary files...');
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });

    console.log('\n✨ Done! All icons generated successfully.\n');
  } catch (error) {
    console.error('❌ Error generating icons:', error);
    process.exit(1);
  }
}

main();
