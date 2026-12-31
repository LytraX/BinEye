// The whole export pipeline against the screen. For each fixture sheet: export PNG at 1× and SVG,
// capture each node at 100 % zoom (in tiles when it doesn't fit the sheet) and compare it with the
// same region of the PNG. Also checks zoom invariance of the scene, that the SVG has no
// foreignObject, that Export is disabled on an empty sheet, and (reported only) the SVG rendered by
// Inkscape. Exits 1 when a check fails. See scripts/e2e/README.md and
// docs/en/architecture/sheets/calculator/EXPORT.md#png-against-the-screen-browser-cdp.
//
// Usage: node scripts/e2e/export-vs-screen.mjs [--fixture all-kinds,bits-1024] [--port N]
//   [--chrome path] [--url http://localhost:5173] [--headless] [--mode light] [--inkscape path]
//   [--out dir]

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { EMPTY_FIXTURE, loadFixture, openApp, parseOptions, selectFixtures } from './cdp.mjs';

/** A pixel differs when a channel differs by more than this */
const THRESHOLD = 48;
/** A node passes with at most this share of differing pixels, % */
const NODE_LIMIT = 6;
/** A fixture passes when every node passes and their mean is at most this, % */
const MEAN_LIMIT = 4;
/** Margin captured around each node: the port dots stick out by 6–7 px */
const MARGIN = 10;
/** Zooms whose scenes must agree within `ZOOM_TOLERANCE` px */
const ZOOMS = [0.46, 1, 2.5];
const ZOOM_TOLERANCE = 0.05;
/** Where a node's tile is placed in the sheet container, px from its top-left */
const INSET = 40;

const options = parseOptions(process.argv.slice(2), {
  fixture: '',
  port: '',
  chrome: undefined,
  url: undefined,
  headless: Boolean,
  mode: undefined,
  inkscape: '',
  out: '',
});
const fixtures = selectFixtures(options.fixture);
const outDir = options.out ? resolve(options.out) : null;
if (outDir) mkdirSync(outDir, { recursive: true });

const round1 = n => Math.round(n * 10) / 10;

/** The Inkscape command: `--inkscape`, else `inkscape` when it is on PATH, else null */
function findInkscape() {
  const command = options.inkscape || 'inkscape';
  const r = spawnSync(command, ['--version'], { encoding: 'utf8' });
  if (r.status === 0) return { command, version: r.stdout.trim().split('\n')[0] };
  if (options.inkscape) throw new Error(`Inkscape didn't run: ${options.inkscape}`);
  return null;
}

/** Render an SVG with Inkscape at 96 dpi (1 px per SVG px); the PNG as a data URL */
function inkscapeRender(command, svg) {
  const dir = mkdtempSync(join(tmpdir(), 'bineye-e2e-inkscape-'));
  try {
    const input = join(dir, 'export.svg');
    const output = join(dir, 'export.png');
    writeFileSync(input, svg);
    const r = spawnSync(
      command,
      [input, '--export-type=png', '--export-dpi=96', `--export-filename=${output}`],
      { encoding: 'utf8' }
    );
    if (r.status !== 0) throw new Error(`Inkscape failed: ${r.stderr}`);
    return 'data:image/png;base64,' + readFileSync(output).toString('base64');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Compare two scenes: same structure (keys, kinds, strings apart from their numbers) and every
 * number within the tolerance. Bitmap `href`s are skipped (they are at the screen's resolution).
 */
function compareScenes(a, b) {
  const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
  const result = { numbers: 0, maxDiff: 0, mismatch: null };
  const number = (x, y) => {
    result.numbers++;
    result.maxDiff = Math.max(result.maxDiff, Math.abs(x - y));
  };
  const walk = (x, y, at) => {
    if (result.mismatch) return;
    if (typeof x === 'number' && typeof y === 'number') return number(x, y);
    if (typeof x === 'string' && typeof y === 'string') {
      if (x === y) return;
      const nx = x.match(NUMBER) ?? [];
      const ny = y.match(NUMBER) ?? [];
      if (x.replace(NUMBER, '#') !== y.replace(NUMBER, '#') || nx.length !== ny.length) {
        result.mismatch = at;
        return;
      }
      nx.forEach((v, i) => number(Number(v), Number(ny[i])));
      return;
    }
    if (x && y && typeof x === 'object' && typeof y === 'object') {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of keys) if (k !== 'href') walk(x[k], y[k], `${at}.${k}`);
      return;
    }
    if (x !== y) result.mismatch = at;
  };
  walk(a, b, 'scene');
  result.maxDiff = Math.round(result.maxDiff * 1000) / 1000;
  return result;
}

/** Zoom invariance: the scene at each zoom against the one at 100 % */
async function checkZoom(page) {
  const scenes = {};
  for (const zoom of ZOOMS) {
    await page.evaluate(`__e2e.setViewport({ x: 0, y: 0, zoom: ${zoom} }, false)`);
    scenes[zoom] = await page.evaluate(`__e2e.scene()`);
  }
  const rows = ZOOMS.filter(z => z !== 1).map(zoom => ({
    zoom,
    ...compareScenes(scenes[zoom], scenes[1]),
  }));
  const pass = rows.every(r => !r.mismatch && r.maxDiff <= ZOOM_TOLERANCE);
  return { pass, rows };
}

/**
 * Each node's share of differing pixels against the screen at 100 %, for each named image. A node
 * larger than the free part of the sheet is captured in tiles.
 */
async function compareNodes(page, origin, images, fixtureName) {
  const container = await page.evaluate(`__e2e.containerRect()`);
  // The minimap covers the sheet's bottom-right corner: tiles stay above it
  const minimapTop = await page.evaluate(`(() => {
    const c = ${JSON.stringify(container)};
    const tops = [...document.querySelectorAll('[class*="minimap"]')]
      .map(m => m.getBoundingClientRect())
      .filter(r => r.width > 0 && r.bottom > c.y && r.top < c.y + c.height && r.right > c.x)
      .map(r => r.top);
    return tops.length ? Math.min(...tops) : null;
  })()`);
  const tileW = Math.floor(container.width - 2 * INSET);
  const bottom = minimapTop !== null ? minimapTop - 10 : container.y + container.height - INSET;
  const tileH = Math.floor(bottom - (container.y + INSET));

  await page.evaluate(`__e2e.setViewport({ x: ${INSET}, y: ${INSET}, zoom: 1 })`);
  const nodes = await page.evaluate(`__e2e.nodeRects()`);
  const rows = [];
  for (const n of nodes) {
    const x0 = n.x - MARGIN;
    const y0 = n.y - MARGIN;
    const w = Math.round(n.width + 2 * MARGIN);
    const h = Math.round(n.height + 2 * MARGIN);
    let pixels = 0;
    const bad = images.map(() => 0);
    let tiles = 0;
    for (let ty = 0; ty < h; ty += tileH) {
      for (let tx = 0; tx < w; tx += tileW) {
        await page.evaluate(
          `__e2e.setViewport({ x: ${INSET - (x0 + tx)}, y: ${INSET - (y0 + ty)}, zoom: 1 }, false)`
        );
        const clip = {
          x: container.x + INSET,
          y: container.y + INSET,
          width: Math.min(tileW, w - tx),
          height: Math.min(tileH, h - ty),
        };
        const shot = await page.screenshot(clip);
        const d = await page.evaluate(
          `__e2e.diffTile(${JSON.stringify(shot)}, ${JSON.stringify(images)}, ` +
            `${x0 + tx - origin.x}, ${y0 + ty - origin.y}, ${THRESHOLD})`
        );
        pixels += d.pixels;
        d.bad.forEach((b, i) => (bad[i] += b));
        if (outDir) {
          const file = `${fixtureName}-node-${n.id}${tiles ? `-${tiles}` : ''}-screen.png`;
          writeFileSync(join(outDir, file), Buffer.from(shot, 'base64'));
        }
        tiles++;
      }
    }
    rows.push({
      id: n.id,
      size: `${Math.round(n.width)}x${Math.round(n.height)}`,
      tiles,
      pct: bad.map(b => (b / pixels) * 100),
    });
  }
  return rows;
}

/** One fixture sheet: export, checks, per-node comparison */
async function runFixture(page, fixture, inkscape) {
  await loadFixture(page, fixture);
  await page.evaluate(`__e2e.setViewport({ x: ${INSET}, y: ${INSET}, zoom: 1 })`);

  const { svg } = await page.evaluate(`__e2e.exportAs('svg')`);
  const png = await page.evaluate(`__e2e.exportAs('png', 1)`);
  const scene = await page.evaluate(`__e2e.scene()`);
  const origin = { x: scene.bounds.x, y: scene.bounds.y };
  const failures = [];
  if (png.scale !== 1) failures.push(`PNG exported at ${png.scale}×, not 1×`);
  const foreignObject = svg.includes('foreignObject');
  if (foreignObject) failures.push('the SVG has a foreignObject');

  const images = ['chrome'];
  const size = await page.evaluate(`__e2e.putImage('chrome', ${JSON.stringify(png.png)})`);
  // The PNG is the scene plus the watermark's band below it
  const bounds = await page.evaluate(`__e2e.exportBounds(${JSON.stringify(scene)})`);
  const expected = [Math.round(bounds.width), Math.round(bounds.height)];
  if (size[0] !== expected[0] || size[1] !== expected[1]) {
    failures.push(
      `PNG is ${size.join('×')} px, the scene with the watermark ${expected.join('×')}`
    );
  }
  let inkscapePng = null;
  if (inkscape) {
    inkscapePng = inkscapeRender(inkscape.command, svg);
    await page.evaluate(`__e2e.putImage('inkscape', ${JSON.stringify(inkscapePng)})`);
    images.push('inkscape');
  }
  if (outDir) {
    writeFileSync(join(outDir, `${fixture.name}.svg`), svg);
    writeFileSync(
      join(outDir, `${fixture.name}-1x.png`),
      Buffer.from(png.png.split(',')[1], 'base64')
    );
    if (inkscapePng) {
      writeFileSync(
        join(outDir, `${fixture.name}-inkscape.png`),
        Buffer.from(inkscapePng.split(',')[1], 'base64')
      );
    }
  }

  const rows = await compareNodes(page, origin, images, fixture.name);
  const zoom = await checkZoom(page);
  if (!zoom.pass) failures.push('the scene changes with the zoom');

  const mean = i => rows.reduce((s, r) => s + r.pct[i], 0) / rows.length;
  const over = rows.filter(r => r.pct[0] > NODE_LIMIT);
  for (const r of over) failures.push(`node ${r.id}: ${round1(r.pct[0])} % > ${NODE_LIMIT} %`);
  if (mean(0) > MEAN_LIMIT) failures.push(`mean ${round1(mean(0))} % > ${MEAN_LIMIT} %`);

  const table = [
    `| node | size | tiles | PNG % |${inkscape ? ' Inkscape % |' : ''}`,
    `| --- | --- | --- | --- |${inkscape ? ' --- |' : ''}`,
    ...rows.map(
      r =>
        `| ${r.id} | ${r.size} | ${r.tiles} | ${round1(r.pct[0])}${r.pct[0] > NODE_LIMIT ? ' FAIL' : ''} |` +
        (inkscape ? ` ${round1(r.pct[1])} |` : '')
    ),
    `| **mean** | | | ${round1(mean(0))} |${inkscape ? ` ${round1(mean(1))} |` : ''}`,
  ].join('\n');

  return {
    name: fixture.name,
    pass: failures.length === 0,
    failures,
    svgBytes: svg.length,
    foreignObject,
    zoom,
    mean: round1(mean(0)),
    inkscapeMean: inkscape ? round1(mean(1)) : null,
    rows: rows.map(r => ({ ...r, pct: r.pct.map(round1) })),
    table,
  };
}

/** The empty calculator sheet: the Export button is shown and disabled */
async function runEmpty(page) {
  await loadFixture(page, EMPTY_FIXTURE);
  const button = await page.evaluate(`__e2e.exportButton()`);
  const pass = button?.disabled === true;
  return {
    name: EMPTY_FIXTURE.name,
    pass,
    failures: pass ? [] : [`Export button ${button ? 'enabled' : 'missing'}`],
  };
}

const results = [];
let inkscape = null;
let page;
try {
  inkscape = findInkscape();
  page = await openApp(options);
  for (const fixture of fixtures) {
    const r = await runFixture(page, fixture, inkscape);
    results.push(r);
    console.log(`\n## ${r.name}\n\n${r.table}\n`);
    console.log(
      `Zoom invariance (${ZOOMS.map(z => `${z * 100} %`).join(', ')}): ` +
        r.zoom.rows
          .map(
            z =>
              `${z.zoom * 100} %: max ${z.maxDiff} px over ${z.numbers} numbers${z.mismatch ? `, differs at ${z.mismatch}` : ''}`
          )
          .join('; ')
    );
    console.log(`foreignObject: ${r.foreignObject ? 'yes' : 'none'}; SVG ${r.svgBytes} bytes`);
    console.log(r.pass ? `${r.name}: PASS` : `${r.name}: FAIL\n  - ${r.failures.join('\n  - ')}`);
  }
  if (!options.fixture) {
    const r = await runEmpty(page);
    results.push(r);
    console.log(
      r.pass ? `\nempty: PASS (Export disabled)` : `\nempty: FAIL\n  - ${r.failures.join('\n  - ')}`
    );
  }
} catch (e) {
  console.error(e);
  process.exitCode = 2;
} finally {
  await page?.close();
}

if (outDir) writeFileSync(join(outDir, 'export-vs-screen.json'), JSON.stringify(results, null, 1));
if (process.exitCode !== 2) {
  console.log(
    inkscape
      ? `\nInkscape: ${inkscape.version} (per-node scores reported, not checked)`
      : '\nInkscape: not on PATH, skipped (use --inkscape <path>)'
  );
  const failed = results.filter(r => !r.pass).map(r => r.name);
  console.log(failed.length ? `\nFAIL: ${failed.join(', ')}` : '\nPASS');
  process.exitCode = failed.length ? 1 : 0;
}
