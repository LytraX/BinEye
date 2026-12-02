/**
 * @jest-environment node
 *
 * BitsMixer's chain library in the extension host (library-host.ts), in a temp folder: two takers contending for one dead lock
 * (library-host-support.ts)
 */
import * as fs from 'node:fs';
import { contend, lib, lockFile, sleep, setUpTempDir } from './library-host-support';

setUpTempDir();

describe('the lock file', () => {
  test('two takers at once over one dead lock: only one is ever inside', async () => {
    for (let round = 0; round < 20; round++) {
      fs.mkdirSync(lib(), { recursive: true });
      fs.writeFileSync(lockFile(), 'dead');
      const old = new Date(Date.now() - 60_000);
      fs.utimesSync(lockFile(), old, old);
      const r = await contend(6, { wait: () => sleep(1) }, 15);
      expect(r).toEqual({ most: 1, ran: 6 });
      expect(fs.existsSync(lockFile())).toBe(false);
    }
  }, 60_000);
});
