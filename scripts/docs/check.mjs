#!/usr/bin/env node
// The documentation's checks, part of `npm run check` (docs/en/architecture/DOCS.md, "Checks"): the
// guides keep their limits, every link, op, example and heading named exists, every public op has a
// page, every page has a text form, every picture of a guide has the scene it is taken from, and a
// link to a heading of a Markdown page, from another page or from the sources, finds it. That each
// page draws in the app is docs-pages.test.tsx's.
//
//   node scripts/docs/check.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { importRepo } from '../bitsmixer/lib/ts-hooks.mjs';
import { REPO } from '../utils/repo.mjs';
import { isThirdParty, SCOPE } from '../utils/source-scope.mjs';
import { documentFile, GUIDES, MODES, pictureFile } from './pictures/files.mjs';
import { SCENES } from './pictures/scenes.mjs';

const { loadSite } = await importRepo('scripts/docs/site.ts');
const { checkSite, pictureProblems } = await importRepo('scripts/docs/check-site.ts');
const { brokenPageLinks, brokenSourceLinks } = await importRepo('scripts/docs/check-anchors.ts');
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

/** The guides' pictures and the scenes they are taken from belong together */
function checkPictures(site) {
  const shown = site.files
    .map(file => path.relative(REPO, file).replaceAll('\\', '/'))
    .filter(file => file.startsWith(`${GUIDES}/`) && file.endsWith('.png'));
  const scenes = Object.keys(SCENES).map(name => [pictureFile(name, MODES[0]), documentFile(name)]);
  return pictureProblems(shown, Object.fromEntries(scenes));
}

function git(...args) {
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 });
  // git grep ends with 1 when it finds nothing
  if (r.status !== 0 && !(args[0] === 'grep' && r.status === 1))
    throw new Error(`git ${args[0]}: ${r.stderr || r.error}`);
  return r.stdout.split('\n').filter(Boolean);
}

/** A file's text, or undefined when it isn't there */
function read(file) {
  try {
    return readFileSync(path.join(REPO, file), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** The headings that the pages and the sources link to are there */
function checkHeadings() {
  const listed = git('ls-files', '--cached', '--others', '--exclude-standard', '--', 'docs/en');
  // A page deleted in the working tree is still listed
  const pages = [...new Set(listed)]
    .filter(file => /\.mdx?$/.test(file))
    .map(file => ({ file, text: read(file) }))
    .filter(page => page.text !== undefined);
  const outsidePages = SCOPE.filter(folder => folder !== 'docs/en');
  // The check's own test has links that lead nowhere
  const own = ':!scripts/docs/check-anchors.test.ts';
  const lines = git('grep', '--untracked', '-nIE', '\\.mdx?#', '--', ...outsidePages, own)
    .map(found => /^(.*?):(\d+):(.*)$/.exec(found))
    .filter(found => found && !isThirdParty(found[1]))
    .map(([, file, line, text]) => ({ file, line: Number(line), text }));
  return [
    ...brokenPageLinks(pages, { read }),
    ...brokenSourceLinks(
      lines,
      pages.map(page => page.file),
      { read }
    ),
  ];
}

try {
  const site = await loadSite();
  const problems = [
    ...checkSite(site),
    ...(await checkLimits(site)),
    ...checkPictures(site),
    ...checkHeadings(),
  ];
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
