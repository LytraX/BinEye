/** @jest-environment node */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { childEnv, childNodeOptions, spawnNode } from './child-node';

const REPO = path.join(__dirname, '..', '..');
const LOADER = '--import ts-node-maintained/esm';

/** Test sources outside node_modules, build output and local folders */
function testFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!/^(node_modules|dist|build.*|docs|src-tmp|\.git)$/.test(e.name)) {
        testFiles(path.join(dir, e.name), out);
      }
    } else if (/\.test\.tsx?$/.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out;
}

describe('child node environment', () => {
  it('drops the TypeScript loader and keeps the other options', () => {
    expect(childNodeOptions(LOADER)).toBeUndefined();
    expect(childNodeOptions('--import=ts-node-maintained/esm')).toBeUndefined();
    expect(childNodeOptions(`--max-old-space-size=512 ${LOADER}`)).toBe('--max-old-space-size=512');
    expect(childNodeOptions(`${LOADER} --no-warnings`)).toBe('--no-warnings');
    expect(childNodeOptions(undefined)).toBeUndefined();
  });

  it('removes NODE_OPTIONS when only the loader was in it, and merges extra variables', () => {
    const before = process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS = LOADER;
    try {
      const env = childEnv({ BM_X: '1' });
      expect('NODE_OPTIONS' in env).toBe(false);
      expect(env.BM_X).toBe('1');
    } finally {
      if (before === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = before;
    }
  });

  it('runs from a folder outside the repository while the parent carries the loader', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-child-node-'));
    const before = process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS = LOADER;
    try {
      const plain = { cwd: dir, encoding: 'utf8' as const };
      // Jest gives a test its own copy of process.env; a child spawned without `env` gets the real one
      const raw = spawnSync(process.execPath, ['-e', 'console.log("ok")'], {
        ...plain,
        env: process.env,
      });
      expect(raw.stderr).toContain('ts-node-maintained');
      const r = spawnNode(['-e', 'console.log("ok")'], plain);
      expect(r.stderr).toBe('');
      expect(r.stdout.trim()).toBe('ok');
    } finally {
      if (before === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = before;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('is the only way a test starts this Node', () => {
    const offenders = testFiles(REPO)
      .filter(f => !f.endsWith('child-node.test.ts'))
      .filter(f => {
        const text = fs.readFileSync(f, 'utf8');
        return text.includes('process.execPath') && !/child-node/.test(text);
      })
      .map(f => path.relative(REPO, f));
    expect(offenders).toEqual([]);
  });
});
