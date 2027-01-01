#!/usr/bin/env node
// THIRD-PARTY-NOTICES.txt: the name, version, license, copyright and license text of everything by
// others that is in a file BinEye ships. A license's text is written once, with what it covers.
//
//   node scripts/third-party-notices.mjs            writes the file
//   node scripts/third-party-notices.mjs --check    fails when the file isn't what this would write
//   node scripts/third-party-notices.mjs --native --vcpkg <root>
//                                                   compares components.json with vcpkg's ports
//   node scripts/third-party-notices.mjs --update --vcpkg <root> --installed <folder>
//                                                   takes the vcpkg packages again, with their texts
//                                                   from <folder>/share (build/vcpkg_installed/<triplet>)
//
// Where it comes from:
// - npm packages: the bundler's own record of the modules it kept code of (BINEYE_BUNDLED_MODULES,
//   scripts/vite/vite-plugin-bundled-modules.ts and src-vscode/esbuild.js). Without --modules
//   <folder> the app is built for it, in a temporary folder; CI gives the records of the builds it
//   makes anyway. Their licenses and texts are read from node_modules.
// - Everything else is in scripts/third-party/components.json, its texts in licenses/: the vcpkg
//   packages, the icon sets inside react-icons, data, and what the installers and packages add.
//
// The license list is check-licenses.mjs's. The run fails on a package without a license, a text or
// a place on that list (the Visual C++ runtime's is NOTICE.md's additional permission).
//
// --check needs npm's packages only, so it can't read a vcpkg port. It sees what moves one: another
// baseline, a new dependency in vcpkg.json, another version in a file a component's "pin" names,
// another version of an icon set. --native, where vcpkg is there, compares every package.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ALLOWED,
  ALLOWED_BY_PERMISSION,
  ALLOWED_FONTS,
  ALLOWED_RUNTIME,
  ALLOWED_SEPARATE,
  allowed,
  sourceLibraries,
  vcpkgManifest,
  vcpkgPackages,
} from './bitsmixer/check-licenses.mjs';
import { readPackage, REPO } from './utils/repo.mjs';
import { parseArgs } from './bitsmixer/lib/toolchain.mjs';

const OUT = path.join(REPO, 'THIRD-PARTY-NOTICES.txt');
const DIR = path.join(REPO, 'scripts', 'third-party');
const COMPONENTS = path.join(DIR, 'components.json');
const WIDTH = 78;

const read = file =>
  fs
    .readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a, b) =>
  compare(a.name.toLowerCase(), b.name.toLowerCase()) || compare(a.version, b.version);

/** Where a component ships, as its heading in the file; the order of the headings */
const SHIPS = {
  app: 'In the app, in every form of BinEye',
  everywhere: 'Data in the app and the engine',
  offline: "In the web app's offline worker",
  engine: "In BitsMixer's engine (desktop, command line, web and VS Code)",
  wasm: "In the engine's WebAssembly build (web and VS Code)",
  desktop: 'In the desktop app',
  headless: 'In the desktop app and the command-line program',
  'cli-linux': 'In the command-line program on Linux',
  windows: 'In the desktop app on Windows',
  'windows-packages': 'Beside the desktop app, in the Windows installer and the MSIX package',
  installer: "The Windows installer's own program (separate from BinEye)",
  appimage: "The AppImage's own program, which starts BinEye (separate from BinEye)",
  snap: 'In the snap (separate from BinEye)',
};

/** The app's own modules, made by its build (scripts/vite, scripts/docs) */
const OWN_MODULE = /^\0virtual:(bitsmixer-|bineye-docs)/;

const errors = [];

// ---- npm ----------------------------------------------------------------------------------------

/** Runs the app's two bundles and the extension's, which write their records into `folder` */
function buildRecords(folder) {
  const run = (args, cwd = REPO) => {
    const r = spawnSync(process.execPath, args, {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, BINEYE_BUNDLED_MODULES: folder },
      maxBuffer: 64 * 1024 * 1024,
    });
    if (r.status !== 0) throw new Error(`${args.join(' ')} failed:\n${r.stdout}${r.stderr}`);
  };
  const vite = path.join('node_modules', 'vite', 'bin', 'vite.js');
  const out = name => ['--outDir', path.join(folder, name), '--emptyOutDir'];
  run([vite, 'build', ...out('web-out')]);
  run([vite, 'build', '--mode', 'vscode', ...out('vscode-out')]);
  run(['esbuild.js', '--record-only'], path.join(REPO, 'src-vscode'));
}

/** The records in `folder`, as one: every module kept, and the parts of Workbox */
function readRecords(folder) {
  const modules = new Set();
  const workbox = new Set();
  for (const name of ['web', 'vscode', 'extension']) {
    const file = path.join(folder, `${name}.json`);
    if (!fs.existsSync(file)) throw new Error(`no record of the ${name} bundle in ${folder}`);
  }
  for (const file of fs.readdirSync(folder).filter(f => f.endsWith('.json'))) {
    const record = JSON.parse(read(path.join(folder, file)));
    for (const m of record.modules) modules.add(m);
    for (const w of record.workbox ?? []) workbox.add(w);
  }
  if (!workbox.size) throw new Error("the web app's record has no part of Workbox");
  return { modules, workbox };
}

/** An npm package's license file, or what stands for it */
function npmText(dir, name) {
  const file = fs
    .readdirSync(dir)
    .filter(f => /^(licen[sc]e|copying)(\.(md|txt))?$/i.test(f))
    .sort()[0];
  if (!file) return null;
  const text = read(path.join(dir, file));
  // After its own license, Vite's file has the ones of the packages its build tool is made of, and
  // react-icons' a list of every icon set it has
  if (name === 'vite') return text.split(/^# Licenses of bundled dependencies$/m)[0];
  if (name === 'react-icons') return text.split(/^---$/m)[0];
  return text;
}

function npmComponents({ modules, workbox }, icons) {
  const dirs = new Map();
  const add = (dir, ships) => {
    if (dirs.get(dir) !== 'app') dirs.set(dir, ships);
  };
  const sets = new Set();
  for (const id of modules) {
    const dir = id.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (dir) {
      add(dir, 'app');
      const set = id.match(/node_modules\/react-icons\/([^/]+)\//)?.[1];
      if (set && set !== 'lib') sets.add(set);
    } else if (/^\0(vite\/|commonjsHelpers)/.test(id)) {
      add('node_modules/vite', 'app');
    } else if (id.startsWith('\0') && !OWN_MODULE.test(id)) {
      errors.push(`the bundle holds ${JSON.stringify(id)}, which nothing here knows`);
    }
  }
  for (const part of workbox) add(`node_modules/workbox-${part}`, 'offline');

  const result = [...dirs].map(([dir, ships]) => {
    const pkg = readPackage(dir);
    return {
      name: pkg.name,
      version: pkg.version,
      license: pkg.license ?? null,
      kind: pkg.name.startsWith('@fontsource/') ? 'font' : 'part',
      ships,
      home: pageOf(pkg),
      body: npmText(path.join(REPO, dir), pkg.name),
    };
  });
  // The icon sets, each under its own license: the versions react-icons says it took them at
  const table = read(path.join(REPO, 'node_modules', 'react-icons', 'README.md'));
  for (const set of [...sets].sort()) {
    const icon = icons.find(i => i.set === set);
    if (!icon) {
      errors.push(`react-icons' set "${set}" is in the bundle and not in components.json`);
      continue;
    }
    const row = table.split('\n').find(l => l.startsWith(`| [${icon.name}]`));
    const version = row?.split('|')[3]?.trim();
    if (version !== icon.version) {
      errors.push(
        `${icon.name} is at ${version} in react-icons, ${icon.version} in components.json: ` +
          'read its license again'
      );
    }
    result.push({ ...icon, ships: 'app', note: 'icons, through react-icons' });
  }
  return result;
}

// ---- the rest -----------------------------------------------------------------------------------

/**
 * The part of a license file that is taken: one license of a vcpkg `copyright` that holds several,
 * each after its file's name (`section`), then the lines from the one that starts with `from` and
 * before the one that starts with `to`
 */
function cut(text, { name, section, from, to }) {
  const missing = what => new Error(`${name}'s license file has no ${what}`);
  let part = text;
  if (section) {
    part = text
      .split(/^(?=(?:LICENSE|COPYING)[\w.-]*:$)/m)
      .find(s => s.startsWith(`${section}:\n`))
      ?.slice(section.length + 2);
    if (part === undefined) throw missing(section);
  }
  let lines = part.split('\n');
  const at = start => {
    const i = lines.findIndex(l => l.startsWith(start));
    if (i < 0) throw missing(start);
    return i;
  };
  if (from) lines = lines.slice(at(from));
  if (to) lines = lines.slice(0, at(to));
  return lines.join('\n');
}

function componentText(c) {
  if (!c.text) return null;
  const file = c.text.startsWith('src-')
    ? path.join(REPO, c.text)
    : path.join(DIR, 'licenses', c.text);
  if (!fs.existsSync(file)) {
    errors.push(`${c.name}: no file ${c.text}`);
    return null;
  }
  return cut(read(file), c);
}

function nativeComponents(data) {
  const { manifest, baseline } = vcpkgManifest();
  const { vcpkg } = data;
  const refresh = 'run --update (this script says how)';
  if (vcpkg.baseline !== baseline)
    errors.push(`vcpkg's baseline is ${baseline}, components.json's ${vcpkg.baseline}: ${refresh}`);
  const features = Object.values(manifest.features).flatMap(f => f.dependencies);
  for (const d of [...manifest.dependencies, ...features]) {
    const name = typeof d === 'string' ? d : d.name;
    if (!vcpkg.packages.some(p => p.name === name))
      errors.push(`vcpkg.json has ${name}, components.json not: ${refresh}`);
  }
  for (const lib of sourceLibraries()) {
    if (!data.components.some(c => c.name === lib.name && c.license === lib.license))
      errors.push(`${lib.what} (${lib.license}) is in src-shared/cpp and not in components.json`);
  }
  for (const c of data.components) {
    if (c.pin && !read(path.join(REPO, c.pin.file)).includes(c.pin.text)) {
      errors.push(
        `${c.name} ${c.version}: ${c.pin.file} has no ${c.pin.text} any more: ` +
          'bring components.json and its license text up to date'
      );
    }
  }
  return [...vcpkg.packages, ...data.components].map(c => ({ ...c, body: componentText(c) }));
}

/** components.json's vcpkg packages against the ports at the baseline */
function checkNative(data, vcpkg) {
  const ports = vcpkgPackages(vcpkg).filter(p => p.name === p.what);
  const line = p => `${p.name} ${p.version} ${p.license}`;
  const here = new Set(data.vcpkg.packages.map(line));
  const there = new Set(ports.map(line));
  for (const l of there) if (!here.has(l)) errors.push(`vcpkg has ${l}, components.json not`);
  for (const l of here) if (!there.has(l)) errors.push(`components.json has ${l}, vcpkg not`);
}

/** Takes the vcpkg packages and their texts again; what components.json says besides stays */
function update(data, vcpkg, installed) {
  const { manifest, baseline } = vcpkgManifest();
  const names = deps => new Set(deps.map(d => (typeof d === 'string' ? d : d.name)));
  const own = names(manifest.dependencies);
  const engine = names(manifest.features.engine.dependencies);
  const headless = names(manifest.features.headless.dependencies);
  const requests = names(manifest.features.requests.dependencies);
  // The app has the headless library too: what that library needs is in both programs
  const ships = name =>
    engine.has(name) || !(own.has(name) || headless.has(name) || requests.has(name))
      ? 'engine'
      : headless.has(name)
        ? 'headless'
        : 'desktop';
  const packages = new Map();
  for (const p of vcpkgPackages(vcpkg).filter(q => q.name === q.what)) {
    const old = data.vcpkg.packages.find(q => q.name === p.name);
    const text = `vcpkg/${p.name}.txt`;
    const whole = read(path.join(installed, 'share', p.name, 'copyright')).replace(/[ \t]+$/gm, '');
    // A port can give a whole source file for the license at its top
    const end = old?.textEnd ? whole.indexOf(old.textEnd) : -1;
    if (old?.textEnd && end < 0) errors.push(`${p.name}'s license text has no "${old.textEnd}"`);
    fs.writeFileSync(
      path.join(DIR, 'licenses', text),
      end < 0 ? whole : `${whole.slice(0, end + old.textEnd.length)}\n`
    );
    packages.set(p.name, {
      home: '',
      ...old,
      name: p.name,
      version: p.version,
      license: p.license,
      ships: ships(p.name),
      text,
    });
  }
  data.vcpkg = { baseline, packages: [...packages.values()].sort(byName) };
  fs.writeFileSync(COMPONENTS, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`components.json: ${packages.size} packages at ${baseline.slice(0, 7)}`);
}

// ---- the file -----------------------------------------------------------------------------------

const COPYRIGHT = /^[\s*#]*(?:copyright\s*(?:\(c\)|©|\d{4})|(?:\(c\)|©)\s*\d{4})/i;

/** A license's own name, over its text */
const TITLE = /^[\s#(*]*(the |licensed under the )?[\w*. -]{0,30}licen[sc]e\b[^,;:]{0,12}$/i;

/**
 * A license's text in three: the copyright lines over it, the text without them, and what makes it
 * the same as another's (the words alone: no title, wrapping, quotes or Markdown). Apache-2.0's
 * appendix, which says how to apply the license, is left out but for a copyright line it holds
 */
function parts(text) {
  const lines = text.split('\n').map(l => l.replace(/^> ?/, '').trimEnd());
  const appendix = lines.findIndex(l => /^\s*APPENDIX: How to apply the Apache License/.test(l));
  const applied = lines.findIndex(
    (l, i) => appendix >= 0 && i > appendix && /limitations under the License\.$/.test(l)
  );
  const copyright = [];
  const shown = [];
  const counted = [];
  for (const [i, line] of lines.entries()) {
    const inAppendix = appendix >= 0 && i >= appendix && i <= applied;
    const holder = COPYRIGHT.test(line) && !/\[yyyy\]|\{yyyy\}|<year>/.test(line);
    const reserved = /^all rights reserved\.?$/i.test(line.trim());
    if ((holder && (inAppendix || !counted.length)) || (reserved && !counted.length)) {
      copyright.push(line.replace(/^[\s*#]+/, '').trim());
    } else if (!inAppendix) {
      shown.push(line);
      if (line.trim() && (counted.length || !TITLE.test(line))) counted.push(line);
    }
  }
  const words = counted
    .join(' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ');
  return {
    copyright,
    shown: shown
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\n+|\s+$/g, ''),
    words: words.trim(),
  };
}

/** Lines of at most WIDTH, broken at spaces; a line's own indent is kept */
function wrap(line, indent = line.match(/^\s*/)[0]) {
  const out = [];
  let now = '';
  for (const word of line.trim().split(/\s+/)) {
    if (now && indent.length + now.length + 1 + word.length > WIDTH) {
      out.push(indent + now);
      now = word;
    } else now = now ? `${now} ${word}` : word;
  }
  out.push(indent + now);
  return out.join('\n');
}

/** A package's page: npm also takes `owner/repo` for GitHub, and any text as a homepage */
function pageOf({ name, homepage, repository }) {
  const urls = [homepage, repository?.url ?? repository].map(url =>
    url
      ?.replace(/^(?:github:)?([\w-]+\/[\w.-]+)$/, 'https://github.com/$1')
      .replace(/^git\+/, '')
      .replace(/^git:/, 'https:')
      .replace(/\.git(#|$)/, '$1')
      .replace(/#readme$/, '')
  );
  return urls.find(url => /^https?:/.test(url)) ?? `https://www.npmjs.com/package/${name}`;
}

/** The license BinEye takes it under, as the file names it */
const licenseName = c =>
  ({
    'LicenseRef-Public-Domain': 'public domain',
    'LicenseRef-Microsoft-Distributable-Code': "Microsoft's terms",
  })[c.take ?? c.license] ??
  c.take ??
  c.license;

function verify(components) {
  for (const c of components) {
    const list =
      {
        font: ALLOWED_FONTS,
        separate: ALLOWED_SEPARATE,
        permitted: ALLOWED_BY_PERMISSION,
        runtime: ALLOWED_RUNTIME,
      }[c.kind] ?? ALLOWED;
    const name = `${c.name} ${c.version}`;
    if (!c.license) errors.push(`${name} names no license`);
    else if (!allowed(c.license, list) || (c.take && !allowed(c.take, list)))
      errors.push(`${name}: ${c.license} isn't on check-licenses.mjs's list`);
    else if (c.kind === 'runtime' && !/ WITH GCC-exception-3\.1$/.test(c.license))
      errors.push(`${name}: a runtime is allowed only with its exception`);
    const free = /^(CC0-1\.0|LicenseRef-Public-Domain)$/.test(c.license ?? '');
    if (!c.body?.trim() && !free) errors.push(`${name} has no license text`);
    if (!SHIPS[c.ships]) errors.push(`${name}: where it ships (${c.ships}) isn't a known place`);
  }
}

function compose(components) {
  const out = [];
  const rule = char => out.push(char.repeat(WIDTH));
  rule('=');
  out.push('BinEye: third-party notices');
  rule('=');
  out.push(
    '',
    wrap(
      'BinEye includes the software and data by others listed here, each under its own license. ' +
        'The list says where each one ships; the license texts follow it, each written once, with ' +
        "the copyright notices of what it covers. BinEye's own license is in LICENSE.txt."
    ),
    '',
    wrap("This file is made by scripts/third-party-notices.mjs. Don't edit it."),
    ''
  );
  for (const [ships, heading] of Object.entries(SHIPS)) {
    const here = components.filter(c => c.ships === ships).sort(byName);
    if (!here.length) continue;
    out.push('', heading, '-'.repeat(heading.length), '');
    for (const c of here) {
      out.push(wrap(`${c.name} ${c.version} - ${licenseName(c)}`, '  '));
      out.push(`      ${c.home}`);
      if (c.note) out.push(wrap(c.note, '      '));
    }
  }

  const groups = new Map();
  for (const c of [...components].sort(byName)) {
    if (!c.body) continue;
    const p = parts(c.body);
    const group = groups.get(p.words) ?? { shown: p.shown, license: licenseName(c), covers: [] };
    group.covers.push({ ...c, copyright: p.copyright });
    groups.set(p.words, group);
  }
  // The one that covers most comes first
  const ordered = [...groups.values()].sort(
    (a, b) => b.covers.length - a.covers.length || byName(a.covers[0], b.covers[0])
  );
  out.push('', '');
  rule('=');
  out.push('License texts');
  rule('=');
  for (const { shown, license, covers } of ordered) {
    out.push('', '');
    rule('-');
    out.push(wrap(`${license}, for:`), '');
    const seen = new Set();
    for (const c of covers) {
      const key = `${c.name} ${c.copyright.join()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(wrap(c.name, '  '));
      for (const line of c.copyright) out.push(wrap(line, '      '));
    }
    rule('-');
    out.push('', ...shown.split('\n').map(l => (l.length > WIDTH + 22 ? wrap(l) : l)));
  }
  return `${out.join('\n')}\n`;
}

/** The first lines that differ, for the log */
function firstDifference(now, want) {
  const a = now.split('\n');
  const b = want.split('\n');
  const i = b.findIndex((line, at) => line !== a[at]);
  const at = i < 0 ? b.length : i;
  return `line ${at + 1}:\n  the file: ${a[at] ?? '(its end)'}\n  expected: ${b[at] ?? '(the end)'}`;
}

// ---- the run ------------------------------------------------------------------------------------

/** Everything that ships, with its license's text; fills `errors` */
export function collect(records) {
  const data = JSON.parse(read(COMPONENTS));
  const npm = npmComponents(records, data.icons).map(c =>
    c.set ? { ...c, body: componentText(c) } : c
  );
  const components = [...npm, ...nativeComponents(data)];
  verify(components);
  return components;
}

export function records(folder) {
  if (folder) return readRecords(path.resolve(folder));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bineye-notices-'));
  try {
    console.log('building the app, for the modules its bundles hold (about a minute)');
    buildRecords(temp);
    return readRecords(temp);
  } finally {
    // On Windows another program (a virus scanner) can hold a new file for a moment
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

function finish(done) {
  for (const e of errors) console.error(`FAILED ${e}`);
  if (!errors.length) console.log(done);
  process.exit(errors.length ? 1 : 0);
}

function main() {
  const a = parseArgs();
  const vcpkg = a.vcpkg ?? process.env.VCPKG_ROOT;
  if (a.native || a.update) {
    const data = JSON.parse(read(COMPONENTS));
    if (!vcpkg || (a.update && !a.installed)) {
      console.error('--native needs --vcpkg <root>; --update needs --installed <folder> too');
      process.exit(2);
    }
    if (a.update) update(data, vcpkg, a.installed);
    checkNative(data, vcpkg);
    finish(`${data.vcpkg.packages.length} vcpkg packages as the baseline has them`);
  }
  const components = collect(records(a.modules));
  const want = errors.length ? '' : compose(components);
  if (a.check) {
    const now = fs.existsSync(OUT) ? read(OUT) : '';
    if (want && now !== want) {
      errors.push(
        `THIRD-PARTY-NOTICES.txt isn't up to date, ${firstDifference(now, want)}\n` +
          'node scripts/third-party-notices.mjs writes it'
      );
    }
  } else if (want) fs.writeFileSync(OUT, want);
  finish(`THIRD-PARTY-NOTICES.txt: ${components.length} components, up to date`);
}

if (import.meta.main) main();
