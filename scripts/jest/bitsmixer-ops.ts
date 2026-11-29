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
import { buildOpTexts } from '../../src-shared/typescript/tools/bitsmixer/op-texts';

const OPS_DIR = path.join(__dirname, '..', '..', 'src-shared', 'ops');

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

/** The folders holding `file` (op.json, or a built-in chain's chain.json) */
function dirsWith(dir: string, file: string): string[] {
  const found: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const sub = path.join(dir, e.name);
    if (fs.existsSync(path.join(sub, file))) found.push(sub);
    else if (!fs.existsSync(path.join(sub, 'op.json'))) found.push(...dirsWith(sub, file));
  }
  return found;
}
const opDirs = (dir: string) => dirsWith(dir, 'op.json');

// The parameters several ops share (Most output), as lib/ops.mjs resolves them
const shared = readJson<SharedParams>(path.join(OPS_DIR, 'shared-params.json'));

const ops = opDirs(OPS_DIR).map(dir => ({
  spec: resolveSharedParams(readJson(path.join(dir, 'op.json')), shared) as OpSpec,
  texts: readJson<OpTexts>(path.join(dir, 'texts.en.json')),
}));

export const opSpecs: OpSpec[] = ops.map(o => o.spec).sort((a, b) => a.id.localeCompare(b.id));

export const bitsmixerTexts = buildOpTexts(
  ops.map(o => ({ id: o.spec.id, texts: o.texts })),
  readJson<{ errors: Record<string, string> }>(path.join(OPS_DIR, 'engine.texts.en.json')),
  dirsWith(OPS_DIR, 'chain.json').map(dir => ({
    id: readJson<{ id: string }>(path.join(dir, 'chain.json')).id,
    texts: readJson<object>(path.join(dir, 'texts.en.json')),
  }))
);
