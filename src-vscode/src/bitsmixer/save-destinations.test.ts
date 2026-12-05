import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { SaveDestinations } from './save-destinations';

it('opens only saved bindings under the exact document owner and node', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bineye-save-destinations-'));
  try {
    const destinations = new SaveDestinations(dir);
    const a = 'doc-id /sheets/a';
    const b = 'doc-id /sheets/b';
    const c = 'doc-id /sheets/c';
    const node = 'save';
    const target = path.join(dir, 'value.bin');
    const dialog = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(target);
    expect(await destinations.choose(a, node, dialog)).toBeNull();
    expect(await destinations.get(a, node)).toBeNull();
    expect(await destinations.choose(a, node, dialog)).toBe(target);
    expect(await destinations.get(a, 'other')).toBeNull();
    expect(await destinations.get(b, node)).toBeNull();
    expect(await destinations.offer(b, node)).toBe(target);
    expect(await destinations.get('different-id /sheets/b', node)).toBeNull();
    await destinations.copy(a, c);
    expect(await destinations.get(c, node)).toBe(target);
    expect(await destinations.get(b, node)).toBeNull();
    expect(await destinations.adopt(b, node)).toBe(target);
    expect(await destinations.get(b, node)).toBe(target);
    await destinations.forget(b, node);
    await destinations.prune(c, []);
    const reopened = new SaveDestinations(dir);
    expect(await reopened.get(a, node)).toBe(target);
    expect(await reopened.get(b, node)).toBeNull();
    expect(await reopened.get(c, node)).toBeNull();
    await Promise.all([
      destinations.choose(a, 'first', () => Promise.resolve(target)),
      reopened.choose(a, 'second', () => Promise.resolve(target)),
    ]);
    expect(await destinations.get(a, 'first')).toBe(target);
    expect(await reopened.get(a, 'second')).toBe(target);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
