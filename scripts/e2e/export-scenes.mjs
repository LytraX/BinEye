// Capture the ExportScene of each fixture sheet in the browser and write the scene fixtures of the
// golden SVG tests (features/calculator/export/__fixtures__/<name>.scene.json). Run it by hand when
// the screen changes; the diff of the scene JSON shows what moved. Then regenerate the goldens
// (scripts/e2e/README.md).
//
// Usage: node scripts/e2e/export-scenes.mjs [--fixture all-kinds,bits-1024] [--check] [--port N]
//   [--chrome path] [--url http://localhost:5173] [--headless] [--out dir]

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadFixture, openApp, parseOptions, SCENES_DIR, selectFixtures } from './cdp.mjs';

const options = parseOptions(process.argv.slice(2), {
  fixture: '',
  check: Boolean,
  port: '',
  chrome: undefined,
  url: undefined,
  headless: Boolean,
  out: '',
});
const fixtures = selectFixtures(options.fixture);
const outDir = options.out ? resolve(options.out) : SCENES_DIR;

/** The scene's JSON as committed: 2-space indent, final newline */
const sceneJson = scene => JSON.stringify(scene, null, 2) + '\n';

const read = file => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

const page = await openApp(options);
let stale = 0;
try {
  for (const fixture of fixtures) {
    await loadFixture(page, fixture);
    // A fixed, committed viewport at 100 %; the export's prepare step runs before the measurement
    await page.evaluate(`__e2e.setViewport({ x: 40, y: 40, zoom: 1 })`);
    await page.evaluate(`__e2e.exportAs('svg').then(() => undefined)`);
    const json = sceneJson(await page.evaluate(`__e2e.scene()`));

    const file = join(outDir, `${fixture.name}.scene.json`);
    const before = read(join(SCENES_DIR, `${fixture.name}.scene.json`));
    const state = before === null ? 'new' : before === json ? 'unchanged' : 'changed';
    if (state !== 'unchanged') stale++;
    if (!options.check) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(file, json);
    }
    const nodes = JSON.parse(json).nodes.length;
    console.log(`${fixture.name}: ${nodes} nodes, ${json.length} bytes, ${state}`);
  }
} finally {
  await page.close();
}

if (options.check && stale > 0) {
  console.error(`${stale} scene fixture(s) differ from the screen: run without --check to update`);
  process.exitCode = 1;
} else if (!options.check && stale > 0 && !options.out) {
  console.log('Scene fixtures updated: review the diff, then regenerate the golden SVGs.');
}
