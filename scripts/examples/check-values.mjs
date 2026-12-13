// The BitsMixer examples' values on the real engine (docs/en/architecture/START_SCREEN.md#values):
// opens each example with a click on its card, goes through its tabs and compares what the nodes
// give with the expected.json beside it, which was computed outside the app. Run it by hand, with
// the dev server up, when an example, an op it uses or the engine changes. The calculator's are
// checked by Jest.
//
// Usage: node scripts/examples/check-values.mjs [--only id,id] [--port N] [--chrome path]
//   [--url http://localhost:5173] [--headless]

import { openApp, parseOptions } from '../e2e/cdp.mjs';
import { openExample, readExamples, showSheet } from './library.mjs';

const options = parseOptions(process.argv.slice(2), {
  only: '',
  port: '',
  chrome: undefined,
  url: undefined,
  headless: Boolean,
});

/**
 * In the page: each output's value as expected.json writes it, and the nodes that failed by
 * themselves (a node after one of them shows its error). `checks`: the Check monitors
 */
async function readValues(outputs, checks) {
  const { runtime, useEngineStore } = window.__bitsmixer;
  const client = await runtime.engineClient();
  const hexOf = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  const { status, results } = useEngineStore.getState();
  const errorOf = id => status[id]?.error ?? results[id]?.error;
  const values = {};
  for (const [output, expected] of Object.entries(outputs)) {
    const [node, port] = output.split('.');
    // A Check is the page's own node: what it says of all its rows
    if (checks.includes(node)) {
      const said = document.querySelector(`[data-node-canvas-node="${node}"]`).innerText;
      values[output] = { bool: /\b(\d+) of \1 passed/.test(said) };
      continue;
    }
    const error = errorOf(node);
    if (error || 'error' in expected) {
      values[output] = { error: error?.key ?? null };
      continue;
    }
    const { bytes, size } = await client.request(node, port, 0, 65536, {}).result;
    const value = new Uint8Array(bytes.slice(0, size));
    if ('size' in expected) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', value));
      values[output] = { size, sha256: hexOf(hash) };
    } else if ('bool' in expected) values[output] = { bool: value[0] === 1 };
    else if ('text' in expected) values[output] = { text: new TextDecoder().decode(value) };
    else values[output] = { hex: hexOf(value) };
  }
  const failed = [...Object.keys(status), ...Object.keys(results)]
    .filter(errorOf)
    .map(id => errorOf(id).node ?? id);
  return { values, failed: [...new Set(failed)] };
}

const nodeOf = output => output.split('.')[0];

const page = await openApp(options);
let wrong = 0;
try {
  for (const { id, info, document, expected } of readExamples(options.only)) {
    if (info.kind !== 'bitsmixer') continue;
    await openExample(page, id);
    for (const [at, sheet] of document.sheets.entries()) {
      if (at > 0) await showSheet(page, sheet.id);
      const nodes = new Map(sheet.nodes.map(node => [node.id, node]));
      const outputs = Object.entries(expected).filter(([output]) => nodes.has(nodeOf(output)));
      const checks = [...nodes.keys()].filter(node => nodes.get(node).monitorType === 'check');
      const { values, failed } = await page.evaluate(
        `(${readValues})(${JSON.stringify(Object.fromEntries(outputs))}, ${JSON.stringify(checks)})`
      );
      for (const [output, value] of outputs) {
        const [want, got] = [JSON.stringify(value), JSON.stringify(values[output])];
        if (want !== got) wrong++;
        console.log(`${want === got ? 'ok   ' : 'WRONG'} ${id} ${output} ${got}`);
        if (want !== got) console.log(`      expected ${want}`);
      }
      const meant = outputs.filter(([, value]) => 'error' in value).map(([out]) => nodeOf(out));
      for (const node of failed.filter(node => !meant.includes(node))) {
        wrong++;
        console.log(`WRONG ${id} ${node} shows an error`);
      }
    }
  }
} finally {
  await page.close();
}
process.exitCode = wrong ? 1 : 0;
