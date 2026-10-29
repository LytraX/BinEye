// Sets the version of BinEye. The root package.json holds it; this script writes the other literal
// copies (package-lock.json, src-vscode/package.json and its lock file). Everything else (CMake,
// the MSIX manifest, Info.plist, NSIS, VERSIONINFO, file names, the app's About text) is derived
// at build time from the root package.json.
//
//   npm run set-version -- <version> [--dry-run]   write <version> everywhere (or only show it)
//   npm run set-version -- --check [--tag <tag>]   exit 1 if a copy differs from the root (or the
//                                                  tag isn't v<version>)
//
// <version> is X.Y.Z or X.Y.Z-rc.N. Plain JSON edits: no `npm version`, no lifecycle scripts, no
// commit and no tag. The parsing and derived values live in scripts/utils/version.ts (tested).
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

import {
  changelogHasVersion,
  compareVersions,
  derivedValues,
  formatVersion,
  mismatches,
  parseVersion,
  tagFor,
  versionCopies,
  withVersion,
} from './utils/version.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Every file that holds a literal copy; the first is the source */
const FILES = [
  'package.json',
  'package-lock.json',
  'src-vscode/package.json',
  'src-vscode/package-lock.json',
];
const CHANGELOGS = ['CHANGELOG.md', 'src-vscode/CHANGELOG.md'];

const USAGE = `Usage:
  npm run set-version -- <X.Y.Z | X.Y.Z-rc.N> [--dry-run]
  npm run set-version -- --check [--tag <tag>]`;

/** A JSON file, with its formatting, so it is written back the way npm writes it */
function readJsonFile(file) {
  const text = readFileSync(join(root, file), 'utf8');
  const json = JSON.parse(text);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = /^[{[]\r?\n([ \t]+)/.exec(text)?.[1] ?? '  ';
  const finalNewline = text.endsWith('\n');
  const serialize = value =>
    JSON.stringify(value, null, indent).replace(/\n/g, eol) + (finalNewline ? eol : '');
  if (serialize(json) !== text) {
    throw new Error(`${file} isn't formatted as JSON.stringify would write it; not touching it`);
  }
  return { file, json, serialize };
}

function rootVersion() {
  const { version } = readJsonFile(FILES[0]).json;
  return parseVersion(String(version));
}

function printDerived(version) {
  const derived = derivedValues(version);
  console.log('\nDerived at build time (not written):');
  console.log(`  tag                       ${derived.tag}`);
  console.log(`  app (About, --version)    ${derived.full}`);
  console.log(`  MSIX Identity Version     ${derived.msix}`);
  console.log(`  Info.plist versions       ${derived.infoPlist}`);
  console.log(`  VERSIONINFO               ${derived.versionInfo} ("${derived.full}")`);
  console.log(`  NSIS DisplayVersion       ${derived.full}`);
  console.log('  file names');
  for (const name of derived.fileNames) console.log(`    ${name}`);
  console.log(
    derived.publishesToMarketplace
      ? '  Marketplace / Open VSX    publishable'
      : '  Marketplace / Open VSX    not published (pre-release): install the .vsix by hand'
  );
}

function check(tag) {
  const version = rootVersion();
  const expected = formatVersion(version);
  const copies = FILES.flatMap(file => versionCopies(file, readJsonFile(file).json));
  const wrong = mismatches(copies, expected);
  for (const copy of wrong) {
    console.error(`✗ ${copy.file} ${copy.field} is ${JSON.stringify(copy.value)}, not ${expected}`);
  }
  let ok = wrong.length === 0;
  if (tag !== undefined && tag !== tagFor(version)) {
    console.error(`✗ tag ${tag} doesn't match the version: expected ${tagFor(version)}`);
    ok = false;
  }
  if (!ok) process.exit(1);
  console.log(`✓ ${expected} in every copy` + (tag !== undefined ? `, tag ${tag}` : ''));
}

function setVersion(text, dryRun) {
  const version = parseVersion(text);
  const current = rootVersion();
  if (compareVersions(version, current) < 0) {
    throw new Error(`${text} is lower than the current version ${formatVersion(current)}`);
  }
  const target = formatVersion(version);

  console.log(`${dryRun ? 'Would set' : 'Setting'} version ${target}:`);
  const writes = [];
  for (const file of FILES) {
    const { json, serialize } = readJsonFile(file);
    for (const copy of versionCopies(file, json)) {
      const change = copy.value === target ? 'unchanged' : `${copy.value} → ${target}`;
      console.log(`  ${file.padEnd(30)} ${copy.field.padEnd(22)} ${change}`);
    }
    if (mismatches(versionCopies(file, json), target).length > 0) {
      writes.push({ file, text: serialize(withVersion(json, target)) });
    }
  }

  if (version.rc === null) {
    for (const file of CHANGELOGS) {
      const changelog = readFileSync(join(root, file), 'utf8');
      if (!changelogHasVersion(changelog, target)) {
        console.warn(`  warning: ${file} has no "## ${target}" heading`);
      }
    }
  }

  printDerived(version);

  if (dryRun) {
    console.log('\nDry run: nothing written.');
    return;
  }
  for (const { file, text: content } of writes) writeFileSync(join(root, file), content);
  console.log(
    writes.length > 0
      ? `\nWrote ${writes.map(({ file }) => file).join(', ')}.`
      : '\nEvery copy already had this version.'
  );
}

// A bare `--` (npm passes it on when run as `node scripts/set-version.mjs -- …`) is ignored
const args = process.argv.slice(2).filter(arg => arg !== '--');
try {
  if (args.includes('--check')) {
    const tagIndex = args.indexOf('--tag');
    const tag = tagIndex === -1 ? undefined : args[tagIndex + 1];
    if (tagIndex !== -1 && (tag === undefined || tag.startsWith('--'))) {
      throw new Error('--tag needs a value');
    }
    check(tag);
  } else {
    const positional = args.filter(arg => !arg.startsWith('--'));
    const unknown = args.filter(arg => arg.startsWith('--') && arg !== '--dry-run');
    if (positional.length !== 1 || unknown.length > 0) {
      console.error(USAGE);
      process.exit(2);
    }
    setVersion(positional[0], args.includes('--dry-run'));
  }
} catch (error) {
  console.error('Error:', error instanceof Error ? error.message : error);
  process.exit(2);
}
