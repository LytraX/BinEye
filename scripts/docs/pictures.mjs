#!/usr/bin/env node
// Takes the guides' pictures again and says which ones changed
// (docs/en/architecture/DOCS.md#a-guides-picture).
//
//   npm run docs:pictures -- [name ...] [--write] [--url <address>] [--chrome <path>]
//
// A name is a picture's, with its section or without it: all of them unless it says so. `--write`
// puts the changed and the new ones into docs/en/guides. `--url`: an app that a dev server of this
// folder serves already, in the place of one started here.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DEFAULT_CHROME, freePort, NotThere } from '../e2e/cdp.mjs';
import { REPO } from '../utils/repo.mjs';
import { compare, encode } from './pictures/compare.mjs';
import { documentFile, GUIDES, MODES, pictureFile } from './pictures/files.mjs';
import { SCENES } from './pictures/scenes.mjs';
import { openStage } from './pictures/stage.mjs';

/** What was taken, and a picture of each difference: the last run's only */
const TAKEN = 'build/docs-pictures';
/** A scene that isn't done by now never is */
const LONGEST = 150_000;

function readArguments(argv) {
  const options = { names: [], write: false, url: undefined, chrome: DEFAULT_CHROME };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--write') options.write = true;
    else if ((argv[i] === '--url' || argv[i] === '--chrome') && argv[i + 1])
      options[argv[i].slice(2)] = argv[++i];
    else if (argv[i].startsWith('-')) throw new Error(`What is ${argv[i]}?`);
    else options.names.push(argv[i]);
  }
  const all = Object.keys(SCENES);
  for (const name of options.names)
    if (!all.some(scene => scene === name || basename(scene) === name))
      throw new Error(`No picture is called ${name}. There are: ${all.join(', ')}`);
  const wanted = options.names;
  options.names = all.filter(
    scene => !wanted.length || wanted.includes(scene) || wanted.includes(basename(scene))
  );
  return options;
}

/** The app as this folder's sources make it, on a port of its own */
async function serveApp() {
  // Where Vite listens
  const port = await freePort('localhost');
  process.env.BINEYE_DEV_PORT = String(port);
  const vite = await import('vite');
  const server = await vite.createServer({
    configFile: join(REPO, 'vite.config.ts'),
    // Another dev server of this folder keeps its own
    cacheDir: join(REPO, 'node_modules/.vite-docs-pictures'),
    logLevel: 'error',
    server: { hmr: false, watch: null, open: false },
  });
  await server.listen();
  return { url: `http://localhost:${port}`, close: () => server.close() };
}

function inTime(promise) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('it took too long')), LONGEST);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function save(file, content) {
  mkdirSync(dirname(join(REPO, file)), { recursive: true });
  writeFileSync(join(REPO, file), content);
}

function readPicture(file) {
  try {
    return readFileSync(join(REPO, file));
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Compares a picture with the repository's, and says what came of it */
async function settle(file, taken, write) {
  const copy = file.replace(GUIDES, TAKEN);
  save(copy, taken);
  const before = readPicture(file);
  const difference = before && (await compare(before, taken));
  if (before && !difference) return { state: 'same' };
  if (write) save(file, taken);
  if (!before) return { state: 'new' };
  const { share, from, to, picture } = difference;
  const shown = copy.replace(/png$/, 'difference.png');
  save(shown, picture);
  const size = from === to ? '' : `, ${from} is now ${to}`;
  const much = share ? `${Math.max(share * 100, 0.01).toFixed(2)} %` : 'only shades of its colours';
  return { state: 'changed', words: `${much}${size}: ${shown}` };
}

let options;
try {
  options = readArguments(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
// The app's config finds its files from here
process.chdir(REPO);
rmSync(join(REPO, TAKEN), { recursive: true, force: true });

let server;
let stage;
let closing;
async function closeStage() {
  const open = stage;
  stage = undefined;
  await open?.then(({ close }) => close()).catch(() => {});
}
const closeAll = () =>
  (closing ??= (async () => {
    await closeStage();
    await server?.close();
  })());
// A signal that comes again while it closes ends nothing earlier. SIGHUP: the terminal was closed
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(signal, () => void closeAll().finally(() => process.exit(130)));

let gone;
const counts = { same: 0, changed: 0, new: 0, failed: 0 };
try {
  if (!options.url) server = await serveApp();
  const url = options.url ?? server.url;
  const pictures = options.names.flatMap(name => MODES.map(mode => ({ name, mode })));
  for (const picture of pictures) {
    const { name, mode } = picture;
    const file = pictureFile(name, mode);
    const result = await (async () => {
      const document = documentFile(name);
      if (!document) throw new Error('it has no document');
      stage ??= openStage({ url, chrome: options.chrome });
      const scene = { document: join(REPO, document), scene: SCENES[name], mode };
      const taken = await encode(await inTime((await stage).take(scene)));
      return settle(file, taken, options.write);
    })().catch(async error => {
      // The next scene doesn't go on from what this one left
      await closeStage();
      if (error instanceof NotThere) gone = error;
      return { state: 'failed', words: error.message.split('\n')[0] };
    });
    if (closing) break;
    if (gone) {
      const left = pictures.slice(pictures.indexOf(picture)).length;
      console.error(`${gone.message}. Not taken: ${left}, from ${name} on`);
      break;
    }
    counts[result.state]++;
    const said = file.slice(GUIDES.length + 1, -'.png'.length);
    console.log(`${result.state.padEnd(8)} ${said}${result.words ? `  ${result.words}` : ''}`);
  }
} finally {
  await closeAll();
}
const some = Object.entries(counts).filter(([, count]) => count);
if (some.length) console.log(some.map(([state, count]) => `${count} ${state}`).join(', '));
process.exitCode = counts.failed || gone ? 1 : 0;
