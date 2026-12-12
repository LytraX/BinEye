/**
 * Golden SVGs: each committed scene fixture (`__fixtures__/<name>.scene.json`, captured from the
 * fixture sheets by `scripts/e2e/export-scenes.mjs`) rendered with the placeholder fonts and the
 * internal `watermark: false` equals its committed SVG (`__fixtures__/<name>.svg`) exactly.
 * Regenerate the SVGs with
 * `UPDATE_EXPORT_GOLDENS=1` (scripts/e2e/README.md); a normal run never writes them. See
 * docs/en/architecture/sheets/calculator/EXPORT.md#golden-svgs-jest.
 */
import fs from 'node:fs';
import path from 'node:path';
import { renderSvg } from '@features/node-canvas/export/render-svg';
import type { ExportScene } from '@features/node-canvas/export/scene';

const FIXTURES_DIR = path.join(__dirname, '__fixtures__');
const UPDATE = process.env.UPDATE_EXPORT_GOLDENS === '1';
/** The fonts the goldens are rendered with, in place of the embedded woff2 */
const TEST_FONTS = '/* fonts */';
/** Differing lines a failure lists */
const MAX_DIFFS = 10;
/** Characters of a differing line shown around its first change */
const CONTEXT = 80;

const SCENES = fs
  .readdirSync(FIXTURES_DIR)
  .filter(file => file.endsWith('.scene.json'))
  .map(file => file.slice(0, -'.scene.json'.length))
  .sort();

function readScene(name: string): ExportScene {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, `${name}.scene.json`), 'utf8'));
}

/** A committed golden SVG; line endings as written, whatever the checkout did to them */
function readGolden(name: string): string | null {
  const file = path.join(FIXTURES_DIR, `${name}.svg`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
}

/** A line cut to the part around column `at` */
function excerpt(line: string | undefined, at: number): string {
  if (line === undefined) return '(no line)';
  const start = Math.max(0, at - CONTEXT / 2);
  const end = start + CONTEXT;
  return `${start > 0 ? '…' : ''}${line.slice(start, end)}${end < line.length ? '…' : ''}`;
}

/** The lines where `actual` differs from `expected`, as `line N: - expected / + actual` */
function lineDiffs(actual: string, expected: string): string[] {
  const a = actual.split('\n');
  const e = expected.split('\n');
  const diffs: string[] = [];
  let count = 0;
  for (let i = 0; i < Math.max(a.length, e.length); i++) {
    if (a[i] === e[i]) continue;
    count++;
    if (diffs.length < MAX_DIFFS) {
      let at = 0;
      while (a[i]?.[at] !== undefined && a[i]?.[at] === e[i]?.[at]) at++;
      diffs.push(`line ${i + 1}: - ${excerpt(e[i], at)} / + ${excerpt(a[i], at)}`);
    }
  }
  if (count > diffs.length) diffs.push(`… ${count - diffs.length} more differing lines`);
  return diffs;
}

describe('export golden SVGs', () => {
  it('has scene fixtures', () => {
    expect(SCENES).toEqual(expect.arrayContaining(['all-kinds', 'bits-1024']));
  });

  it.each(SCENES)('%s: renders its golden SVG', name => {
    // the goldens are the exports without the watermark: the internal parameter (watermark.ts)
    const svg = renderSvg(readScene(name), { fonts: TEST_FONTS, watermark: false });
    if (UPDATE) {
      fs.writeFileSync(path.join(FIXTURES_DIR, `${name}.svg`), svg);
      return;
    }
    const golden = readGolden(name);
    if (golden === null) {
      throw new Error(`No golden SVG for ${name}: run with UPDATE_EXPORT_GOLDENS=1`);
    }
    expect(lineDiffs(svg, golden)).toEqual([]);
  });

  it.each(SCENES)('%s: is stable (same output twice, export ids, no foreignObject)', name => {
    const svg = renderSvg(readScene(name), { fonts: TEST_FONTS, watermark: false });
    expect(renderSvg(readScene(name), { fonts: TEST_FONTS, watermark: false })).toBe(svg);
    expect(svg).not.toContain('foreignObject');
    // Ids are numbered per export (g1…) or per canvas drawer (c1-1…)
    const ids = [...svg.matchAll(/\sid="([^"]*)"/g)].map(m => m[1]);
    expect(ids.filter(id => !/^(g\d+|c\d+-\d+)$/.test(id))).toEqual([]);
  });
});
