#!/usr/bin/env node
// Every colour of the app is a role: a name in src-shared/config/theme/colors.json, with its value
// in the dark and in the light mode (docs/en/architecture/COLOURS.md). Fails with file:line for
// - a colour written out in a stylesheet or a component (`#1e293b`, `rgb(0 0 0 / 0.2)`, `white`),
// - one of Joy's shades by its number (`--joy-palette-neutral-500`, `neutral.500`), or its white,
// - a role the table doesn't have,
// - a role nothing uses, one without a dark value, and an exception below that has no colour.
// A role's name is checked by its type too (`ThemeRole`), wherever code writes or composes one. Not
// seen: a named colour under a name of the code's own ('--x': 'red'), a colour worked out from
// another (`rgb(from …)`, `rgb(calc(…) …)`) and one inside a `url("data:…")`.
//
//   npm run check-colours            every file in scope
//   npm run check-colours -- --open  the roles whose light value nobody has chosen yet
//   node scripts/check-colours.mjs <file...>   only these: the findings in them
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { importRepo } from './bitsmixer/lib/ts-hooks.mjs';

const { coloursOf, rolesOf } = await importRepo('scripts/utils/colours.ts');

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TABLE = 'src-shared/config/theme/colors.json';
const SCOPE = ['src-app', 'src-shared/typescript', 'scripts/docs'];

/** The files whose colours aren't the theme's, each with why. A path ending in `/` is a folder's */
const EXCEPTIONS = {
  'src-shared/typescript/theme/theme.ts': 'what a light value shows that nobody has chosen yet',
  // Drawn with no theme
  'src-app/ui/app-error-boundary.tsx': 'the page of a render error, which may be the theme’s own',
  'src-app/ui/start-loader/start-loader.css': 'shown before the theme is there: its fallbacks',
  // An image or a page that leaves the app takes no mode with it
  'src-app/features/node-canvas/export/':
    'the sheet’s images: the browser’s own defaults, the logo',
  'src-app/utils/graphics/css-color.ts': 'what a transparent colour is in an SVG',
  'src-app/utils/graphics/svg-context-2d.ts': 'a canvas’s first colours, by the standard',
  'src-app/features/tools/bitsmixer/features/report/report-pictures.ts': 'the exported report’s',
  'src-shared/typescript/tools/bitsmixer/report/': 'the exported report’s page, always light',
  // Colours that are the value, not the look
  'src-app/styles/mixins/_background.scss': 'the checkerboard behind a transparent colour',
  'src-app/ui/controls/color-controls/color-circle.tsx': 'the colour tool’s wheel',
  'src-app/features/tools/words/features/colornum/colornum.tsx': 'the colour tool’s channels',
  'src-app/features/tools/words/ui/mappers/color32-mapper/color32-mapper.tsx':
    'the colour tool’s channels',
  'src-app/features/tools/words/features/docs/examples.ts': 'a value in an example',
  'src-app/features/tools/bitsmixer/features/docs/examples.ts': 'pictures in the examples',
  'src-shared/typescript/tools/words/node-types/monitor-led/model.ts':
    'the names of an LED’s lights, as a document has them',
  'scripts/docs/pictures/scenes.mjs': 'a value in a picture’s document',
  // A script's own picture
  'scripts/docs/pictures/compare.mjs': 'the ground between the old and the new picture',
};

const inScope = file =>
  /\.(tsx?|mjs|s?css)$/.test(file) &&
  SCOPE.some(folder => file.startsWith(`${folder}/`)) &&
  !/\.test\.tsx?$|\/__fixtures__\/|\/__frozen__\/|\/test-utils|-test-utils\.tsx?$/.test(file);

function listed() {
  const git = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '--', ...SCOPE],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }
  );
  if (git.status !== 0) {
    console.error(git.stderr);
    process.exit(2);
  }
  return git.stdout.split('\n').filter(inScope);
}

const started = performance.now();
const open = process.argv.includes('--open');
const given = process.argv.slice(2).filter(argument => argument !== '--open');
const files = given.length
  ? given.map(file => path.relative(root, path.resolve(file)).split(path.sep).join('/'))
  : listed();
const table = JSON.parse(readFileSync(path.join(root, TABLE), 'utf8'));
const roles = rolesOf(table);
const entryOf = role => role.split('.').reduce((at, name) => at[name], table);
if (open) {
  const without = roles.filter(role => !('light' in entryOf(role)));
  for (const role of without) console.log(`${role}  ${entryOf(role).dark}`);
  console.log(`\n${without.length} of ${roles.length} roles have no light value yet`);
  process.exit(0);
}
const known = new Set(roles);
const used = new Set();
const excused = new Set();
const problems = [];

const WHY = {
  literal: 'a colour written out',
  shade: "one of Joy's shades, which doesn't follow the mode",
  unknown: `not a role of ${TABLE}`,
};
for (const file of files) {
  let text;
  try {
    text = readFileSync(path.join(root, file), 'utf8');
  } catch {
    continue; // listed but deleted in the working tree
  }
  const found = coloursOf(text, file, known);
  for (const role of found.roles) used.add(role);
  const exception = Object.keys(EXCEPTIONS).find(to =>
    to.endsWith('/') ? file.startsWith(to) : file === to
  );
  for (const { line, text: colour, kind } of found.findings) {
    if (exception && kind !== 'unknown') excused.add(exception);
    else problems.push(`${file}:${line}: ${colour}: ${WHY[kind]}`);
  }
}

for (const role of roles)
  for (const [mode, value] of Object.entries(entryOf(role)))
    if (typeof value !== 'string' || !value) problems.push(`${TABLE}: ${role}: no ${mode} value`);
if (!given.length) {
  const starts = [...used].filter(role => role.endsWith('.'));
  for (const role of roles)
    if (!used.has(role) && !starts.some(start => role.startsWith(start)))
      problems.push(`${TABLE}: ${role}: nothing uses it`);
  for (const exception of Object.keys(EXCEPTIONS))
    if (!excused.has(exception))
      problems.push(`scripts/check-colours.mjs: ${exception}: an exception with no colour in it`);
}

const ms = Math.round(performance.now() - started);
if (problems.length) {
  console.log(problems.join('\n'));
  console.error(
    `\n${problems.length} problem(s) with colours (${files.length} files, ${ms} ms). A colour of the app is a role of ${TABLE}: docs/en/architecture/COLOURS.md`
  );
  process.exit(1);
}
console.log(`Every colour is a role (${roles.length} roles, ${files.length} files, ${ms} ms)`);
