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

/** What no guide may have, each on line 6: reading one has to fail there */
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
];

/** The reader still refuses what a guide may not have */
async function checkLimits() {
  const problems = [];
  for (const line of REFUSED) {
    const text = `---\ntitle: T\ndescription: D\norder: 1\n---\n${line}\n`;
    const message = await readGuide('guide.mdx', text, {}).then(
      () => 'it was read',
      error => error.message
    );
    if (!message.startsWith('guide.mdx:6: '))
      problems.push(`a guide with ${line} isn't refused at its line: ${message}`);
  }
  return problems;
}

try {
  const site = await loadSite();
  const problems = [...checkSite(site), ...(await checkLimits())];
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
