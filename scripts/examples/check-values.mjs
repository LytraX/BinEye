// The BitsMixer examples' values on the real engine (docs/en/architecture/START_SCREEN.md#values):
// opens each example with a click on its card and compares what its nodes give with the
// expected.json beside it, which was computed outside the app. Run it by hand, with the dev server
// up, when an example, an op it uses or the engine changes. The calculator's are checked by Jest.
//
// Usage: node scripts/examples/check-values.mjs [--only id,id] [--port N] [--chrome path]
//   [--url http://localhost:5173] [--headless]

import { openApp, parseOptions } from '../e2e/cdp.mjs';
import { openExample, readExamples } from './library.mjs';

const options = parseOptions(process.argv.slice(2), {
  only: '',
  port: '',
  chrome: undefined,
  url: undefined,
  headless: Boolean,
});

/** In the page: each output's value as expected.json writes it, and the nodes that failed */
async function readValues(outputs) {
  const { runtime, useEngineStore } = window.__bitsmixer;
  const client = await runtime.engineClient();
  const hexOf = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  const values = {};
  for (const [output, expected] of Object.entries(outputs)) {
    const [node, port] = output.split('.');
    // A Check is the page's own node: what it says of all its rows
    if ('bool' in expected) {
      const said = document.querySelector(`[data-node-canvas-node="${node}"]`).innerText;
      values[output] = { bool: /\b(\d+) of \1 passed/.test(said) };
      continue;
    }
    const { bytes, size } = await client.request(node, port, 0, 65536, {}).result;
    const value = new Uint8Array(bytes.slice(0, size));
    if ('size' in expected) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', value));
      values[output] = { size, sha256: hexOf(hash) };
    } else if ('text' in expected) values[output] = { text: new TextDecoder().decode(value) };
    else values[output] = { hex: hexOf(value) };
  }
  const { status, results } = useEngineStore.getState();
  const failed = [...new Set([...Object.keys(status), ...Object.keys(results)])].filter(
    id => status[id]?.error || results[id]?.error
  );
  return { values, failed };
}

const page = await openApp(options);
let wrong = 0;
try {
  for (const { id, info, expected } of readExamples(options.only)) {
    if (info.kind !== 'bitsmixer') continue;
    await openExample(page, id);
    const { values, failed } = await page.evaluate(`(${readValues})(${JSON.stringify(expected)})`);
    for (const [output, value] of Object.entries(expected)) {
      const [want, got] = [JSON.stringify(value), JSON.stringify(values[output])];
      if (want !== got) wrong++;
      console.log(`${want === got ? 'ok   ' : 'WRONG'} ${id} ${output} ${got}`);
      if (want !== got) console.log(`      expected ${want}`);
    }
    for (const node of failed) {
      wrong++;
      console.log(`WRONG ${id} ${node} shows an error`);
    }
  }
} finally {
  await page.close();
}
process.exitCode = wrong ? 1 : 0;
