/** @jest-environment node */
import path from 'node:path';
import { spawnNode } from '../jest/child-node';

// The page's build stops at an import the page can't have (a package, an alias, a missing file).
// Only the desktop build makes the page: this test tells a change to the client or the script
it('the desktop self-test page has every module it imports', () => {
  const script = path.join(__dirname, 'build-selftest-page.mjs');
  const run = spawnNode([script, '--list'], { encoding: 'utf8' });
  expect(run.stderr).toBe('');
  expect(run.status).toBe(0);
  expect(run.stdout.trim().split(/\r?\n/)).toEqual(
    expect.arrayContaining([
      'tools/bitsmixer/client/client.ts',
      'tools/bitsmixer/selftest/index.html',
      'tools/bitsmixer/selftest/selftest.ts',
    ])
  );
});
