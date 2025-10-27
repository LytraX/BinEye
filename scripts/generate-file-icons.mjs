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

const SOURCE_SVG = path.join(__dirname, '../src-app/assets/wordsicon.svg');
const OUTPUT_DIR = path.join(__dirname, '../assets/native-icons');
const TEMP_DIR = path.join(OUTPUT_DIR, 'temp');

// Icon sizes needed for each platform
const WINDOWS_SIZES = [16, 32, 48, 256];
const MACOS_SIZES = [16, 32, 64, 128, 256, 512, 1024];
const LINUX_SIZES = [16, 22, 32, 48, 64, 128, 256];

async function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

async function generatePNG(size, outputPath) {
  console.log(`  Generating ${size}x${size} PNG...`);
  await sharp(SOURCE_SVG).resize(size, size).png().toFile(outputPath);
}

async function generateWindowsIcon() {
  console.log('\n📦 Generating Windows .ico file...');

  const pngFiles = [];

  // Generate PNGs for Windows
  for (const size of WINDOWS_SIZES) {
    const pngPath = path.join(TEMP_DIR, `icon-${size}.png`);
    await generatePNG(size, pngPath);
    pngFiles.push(pngPath);
  }

  // Create .ico file
  const icoPath = path.join(OUTPUT_DIR, 'wordsicon.ico');
  const buf = await pngToIco(pngFiles);
  fs.writeFileSync(icoPath, buf);

  console.log(`✅ Created: ${icoPath}`);
}

async function generateMacOSIcon() {
  console.log('\n🍎 Generating macOS .icns file...');

  const pngBuffers = {};

  // Generate PNGs for macOS
  for (const size of MACOS_SIZES) {
    console.log(`  Generating ${size}x${size} PNG...`);
    const buffer = await sharp(SOURCE_SVG).resize(size, size).png().toBuffer();
    pngBuffers[size] = buffer;
  }

  // Create .icns file
  const icnsPath = path.join(OUTPUT_DIR, 'wordsicon.icns');
  const icnsBuffer = createICNS(pngBuffers[1024], 'RGBA', pngBuffers);
  fs.writeFileSync(icnsPath, icnsBuffer);

  console.log(`✅ Created: ${icnsPath}`);
}

async function generateLinuxIcons() {
  console.log('\n🐧 Generating Linux PNG files...');

  const linuxDir = path.join(OUTPUT_DIR, 'linux');
  await ensureDir(linuxDir);

  for (const size of LINUX_SIZES) {
    const pngPath = path.join(linuxDir, `wordsicon-${size}.png`);
    await generatePNG(size, pngPath);
    console.log(`✅ Created: ${pngPath}`);
  }
}

async function main() {
  console.log('🎨 Generating native file type icons from SVG...');
  console.log(`📄 Source: ${SOURCE_SVG}`);
  console.log(`📁 Output: ${OUTPUT_DIR}\n`);

  // Ensure directories exist
  await ensureDir(OUTPUT_DIR);
  await ensureDir(TEMP_DIR);

  try {
    // Generate icons for each platform
    await generateWindowsIcon();
    await generateMacOSIcon();
    await generateLinuxIcons();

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
