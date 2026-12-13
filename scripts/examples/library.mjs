// What the examples' scripts share: the library's folders, and opening one in the app's page

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../e2e/cdp.mjs';

export const LIBRARY = join(ROOT, 'src-app/features/examples/library');

const read = (id, name) => JSON.parse(readFileSync(join(LIBRARY, id, name), 'utf8'));

/** The examples named in `--only a,b` (all when empty) */
export function readExamples(only) {
  return (only ? only.split(',') : readdirSync(LIBRARY)).map(id => ({
    id,
    info: read(id, 'example.json'),
    document: read(id, 'document.json'),
    expected: read(id, 'expected.json'),
  }));
}

/** In the page: clicks an example's card on the start screen */
async function clickCard(id) {
  const { sleep } = window.__e2e;
  history.pushState(null, '', '/');
  dispatchEvent(new PopStateEvent('popstate'));
  const card = () => document.querySelector(`[data-start-example="${id}"]`);
  for (let i = 0; i < 100 && !card()?.getClientRects().length; i++) await sleep(50);
  card().click();
}

/** In the page: waits until what the shown sheet's nodes show stays the same for a second */
async function settled() {
  const { sleep } = window.__e2e;
  const shown = () =>
    [...document.querySelectorAll('[data-node-canvas-node]')]
      .filter(node => node.getClientRects().length)
      .map(node => node.innerText)
      .join();
  let last = '';
  for (let i = 0, same = 0; i < 300 && same < 10; i++) {
    await sleep(100);
    const now = shown();
    same = now && now === last ? same + 1 : 0;
    last = now;
  }
}

export async function openExample(page, id) {
  await page.evaluate(`(${clickCard})(${JSON.stringify(id)})`);
  await page.evaluate(`(${settled})()`);
}

/** Shows another sheet of the open example, by a click on its tab */
export async function showSheet(page, sheet) {
  await page.evaluate(
    `document.querySelector('[data-bm-sheet-tabs] [data-sheet-tab="${sheet}"]').click()`
  );
  await page.evaluate(`(${settled})()`);
}
