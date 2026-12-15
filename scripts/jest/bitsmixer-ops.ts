/**
 * Jest's `virtual:bitsmixer-ops` (jest.config.ts): what scripts/bitsmixer/vite-plugin-bitsmixer.mjs
 * gives the app, read from src-shared/ops/ with plain fs (Jest can't run Vite's plugin).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  resolveSharedParams,
  type OpSpec,
  type OpTexts,
  type SharedParams,
} from '../../src-shared/typescript/tools/bitsmixer/op-spec';
import { findOpDirs, loadChains } from '../../src-shared/typescript/tools/bitsmixer/op-folders';
import { buildOpTexts } from '../../src-shared/typescript/tools/bitsmixer/op-texts';

const OPS_DIR = path.join(__dirname, '..', '..', 'src-shared', 'ops');

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

// The parameters several ops share (Most output), as lib/ops.mjs resolves them
const shared = readJson<SharedParams>(path.join(OPS_DIR, 'shared-params.json'));

const ops = findOpDirs(OPS_DIR).map(dir => ({
  folder: path.relative(OPS_DIR, dir).split(path.sep).join('/'),
  spec: resolveSharedParams(readJson(path.join(dir, 'op.json')), shared) as OpSpec,
  texts: readJson<OpTexts>(path.join(dir, 'texts.en.json')),
}));

export const opSpecs: OpSpec[] = ops.map(o => o.spec).sort((a, b) => a.id.localeCompare(b.id));

export const opFolders = Object.fromEntries(ops.map(o => [o.spec.id, o.folder]));

export const bitsmixerTexts = buildOpTexts(
  ops.map(o => ({ id: o.spec.id, texts: o.texts })),
  readJson<{ errors: Record<string, string> }>(path.join(OPS_DIR, 'engine.texts.en.json')),
  loadChains(OPS_DIR).map(c => ({ id: c.chain.id, texts: c.texts as object }))
);
