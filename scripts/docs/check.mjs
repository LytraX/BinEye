#!/usr/bin/env node
// The documentation's checks, part of `npm run check` (docs/en/architecture/DOCS.md, "Checks"): the
// guides keep their limits, every link, op, example and heading named exists, every public op has a
// page, and every page has a text form. That each page draws in the app is docs-pages.test.tsx's.
//
//   node scripts/docs/check.mjs
import { importRepo } from '../bitsmixer/lib/ts-hooks.mjs';

const { loadSite } = await importRepo('scripts/docs/site.ts');
const { checkSite } = await importRepo('scripts/docs/check-site.ts');
const { readGuide } = await importRepo('scripts/docs/markdown.ts');

/** What no guide may have in its text, each on line 6: reading one has to fail there */
const REFUSED = [
  "import x from './x'",
  'export const x = 1',
  '{1 + 1}',
  'A line with {1 + 1} in it',
  '<div>text</div>',
  '<Op id={"encode.hex.decode"} />',
  '<Keys {...x} />',
  '<Keys />',
  '<Keys keys="A" other="b" />',
  '<Keys keys="A" keys="B" />',
  '<Keys keys="A" id="history.undo" />',
  '- [ ] to do',
  '- [x] done',
];

/** Links that lead nowhere the check knows */
const BROKEN = [
  '#none',
  '/help/en/none',
  '/help/en/#none',
  '/help/whats-new#none',
  '/settings#zzz',
  '/none',
  'http://example.com/',
];

/** The front matter no guide may have: its lines, and the one at fault */
const REFUSED_FRONT = [
  [['title: T', 'title: U', 'description: D', 'order: 1'], 3],
  [['title: T', 'description: D', 'order: 1', 'words: a', 'words: b'], 6],
  [['title: "T"', 'description: D', 'order: 1'], 2],
  [['title: T', 'description: D with `code`', 'order: 1'], 3],
  [['title: T', 'description: "D"', 'order: 1'], 3],
  [['title: T', 'description: D with a [link](/help/en/)', 'order: 1'], 3],
  [['title: **T**', 'description: D', 'order: 1'], 2],
];

// Quoted words at both ends aren't quotes around the whole
const FRONT = ['title: T', 'description: "A" and "B"', 'order: 1'];
const guideText = (front, line) => ['---', ...front, '---', line, ''].join('\n');

/** What a guide may not have is still refused, each at its line */
async function checkLimits(site) {
  const problems = [];
  const refused = [
    ...REFUSED.map(line => [FRONT, line, 6]),
    ...REFUSED_FRONT.map(([front, at]) => [front, 'Text', at]),
  ];
  for (const [front, line, at] of refused) {
    const message = await readGuide('guide.mdx', guideText(front, line), {}).then(
      () => 'it was read',
      error => error.message
    );
    if (!message.startsWith(`guide.mdx:${at}: `))
      problems.push(`a guide with ${front.join(' / ')} / ${line} isn't refused: ${message}`);
  }
  const { address } = site.pages.find(page => page.kind === 'guide');
  for (const href of BROKEN) {
    const { links } = await readGuide('guide.mdx', guideText(FRONT, `[a](${href})`), {});
    const found = checkSite({ ...site, written: [{ file: 'guide.mdx', address, links }] });
    if (!found.some(problem => problem.startsWith('guide.mdx:6: ')))
      problems.push(`a guide's link to ${href} isn't refused`);
  }
  return problems;
}

try {
  const site = await loadSite();
  const problems = [...checkSite(site), ...(await checkLimits(site))];
  for (const problem of problems) console.log(problem);
  console.log(
    problems.length
      ? `docs: ${problems.length} problem(s)`
      : `docs: ok (${site.pages.length} pages)`
  );
  process.exitCode = problems.length ? 1 : 0;
} catch (error) {
  // A guide's own problem says its file and line; anything else needs its stack
  console.log(error.name === 'PageError' ? error.message : error);
  process.exitCode = 1;
}
