import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...path: string[]) => readFileSync(join(process.cwd(), ...path), 'utf8');

// The desktop host lets a page send only the commands it lists, and one it doesn't fails there alone
test('the desktop host takes every command the client sends', () => {
  const client = ['client.ts', 'desktop.ts']
    .map(file => read('src-shared/typescript/tools/bitsmixer/client', file))
    .join('\n');
  const host = read('src-bin/bitsmixer/EngineHost.cpp');
  const sent = [...client.matchAll(/cmd: '(\w+)'/g)].map(([, name]) => name);
  const list = /allowed\{([^}]*)\}/.exec(host)?.[1] ?? '';
  const taken = [...list.matchAll(/"(\w+)"/g)].map(([, name]) => name);
  expect(taken).toContain('load');
  expect(sent).toEqual(expect.arrayContaining(['load', 'valueWrite']));
  expect([...new Set(sent)].filter(name => !taken.includes(name))).toEqual([]);
});
