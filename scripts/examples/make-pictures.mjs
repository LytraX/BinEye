// The start screen's example pictures (docs/en/architecture/START_SCREEN.md#pictures): opens each
// example with a click on its card, exports its sheet through the app's own export, dark and light,
// and writes the part its example.json names as library/<id>/picture.png and picture-light.png. Run
// it by hand, with the dev server up,
// when an example or the sheet's look changes.
//
// Usage: node scripts/examples/make-pictures.mjs [--only id,id] [--whole dir] [--port N]
//   [--chrome path] [--url http://localhost:5173] [--headless]
//
// --whole writes each whole sheet to a folder instead, at scale 1: to choose a part from.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { openApp, parseOptions, systemMode } from '../e2e/cdp.mjs';
import { exportSheet } from '../e2e/export-sheet.mjs';
import { LIBRARY, openExample, readExamples } from './library.mjs';

const options = parseOptions(process.argv.slice(2), {
  only: '',
  whole: '',
  port: '',
  chrome: undefined,
  url: undefined,
  headless: Boolean,
});

/** Twice the size the start screen shows a card's picture in: see .picture in welcome.module.scss */
const CARD = { width: 600, height: 360 };
const WIDE = { width: 1230, height: 360 };

/** A part of the sheet at the picture's size; the sheet's background where the part leaves it */
async function cut({ png, scale, bounds }, part, size) {
  const source = sharp(Buffer.from(png, 'base64'));
  const { width, height } = await source.metadata();
  const { data } = await source
    .clone()
    .extract({ left: 0, top: 0, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const background = { r: data[0], g: data[1], b: data[2] };

  const left = Math.round((part.x - bounds.x) * scale);
  const top = Math.round((part.y - bounds.y) * scale);
  const from = { left: Math.max(left, 0), top: Math.max(top, 0) };
  const end = {
    x: Math.min(left + size.width, width),
    y: Math.min(top + size.height, height, Math.floor(bounds.height * scale)),
  };
  const taken = await source
    .extract({ ...from, width: end.x - from.left, height: end.y - from.top })
    .png()
    .toBuffer();
  return sharp({ create: { ...size, channels: 3, background } })
    .composite([{ input: taken, left: from.left - left, top: from.top - top }])
    .png({ palette: true, colours: 256, effort: 10, compressionLevel: 9 })
    .toBuffer();
}

const page = await openApp(options);
/** Written once all are taken: a dev server that watches the folder reloads the app at each one */
const pictures = [];
try {
  for (const { id, info } of readExamples(options.only)) {
    const size = info.featured ? WIDE : CARD;
    const scale = options.whole ? 1 : size.width / info.picture.width;

    await openExample(page, id);
    for (const mode of options.whole ? ['dark'] : ['dark', 'light']) {
      await systemMode(page, mode);
      const sheet = await page.evaluate(`(${exportSheet})(${JSON.stringify(info.kind)}, ${scale})`);
      if (sheet.scale !== scale) throw new Error(`${id}: exported at ${sheet.scale}, not ${scale}`);

      if (options.whole) {
        mkdirSync(options.whole, { recursive: true });
        const file = resolve(options.whole, `${id}.png`);
        writeFileSync(file, Buffer.from(sheet.png, 'base64'));
        console.log(`${file}: from (${sheet.bounds.x}, ${sheet.bounds.y})`);
        continue;
      }
      const picture = await cut(sheet, info.picture, size);
      const name = mode === 'dark' ? 'picture.png' : 'picture-light.png';
      pictures.push({ file: join(LIBRARY, id, name), picture });
      console.log(`${id}/${name}: ${picture.length} bytes`);
    }
  }
} finally {
  await page.close();
  for (const { file, picture } of pictures) writeFileSync(file, picture);
}
const total = pictures.reduce((sum, { picture }) => sum + picture.length, 0);
if (total > 0) console.log(`${total} bytes`);
