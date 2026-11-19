/**
 * Show in folder in VS Code (task 114 fix 1): the extension reveals only a path it knows (links-host.ts,
 * `known`): a file its dialog gave this session, a link the document's approvals hold, an allowed
 * network link. Anything else is refused, whatever the page asks.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { LinksHost } from './links-host';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-links-host-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('LinksHost.known', () => {
  it('knows a file its open dialog gave, and nothing else', async () => {
    const h = new LinksHost(dir);
    const owner = await h.owner('doc-1', null, 'untitled:Untitled-1');
    const picked = path.join(dir, 'picked.bin');
    fs.writeFileSync(picked, 'x');
    expect(await h.known(owner, picked)).toBe(false);
    h.notePicked(picked);
    expect(await h.known(owner, picked)).toBe(true);
    // Another file in the same folder, and a system file: refused
    expect(await h.known(owner, path.join(dir, 'other.bin'))).toBe(false);
    const system = process.platform === 'win32' ? 'C:\\Windows\\win.ini' : '/etc/hosts';
    expect(await h.known(owner, system)).toBe(false);
  });

  it("knows a link the document's approvals hold, for that document only", async () => {
    const h = new LinksHost(dir);
    const owner = await h.owner('doc-1', null, 'untitled:Untitled-1');
    const other = await h.owner('doc-2', null, 'untitled:Untitled-2');
    const linked = path.join(dir, 'linked.bin');
    fs.writeFileSync(linked, 'x');
    await h.allow(owner, linked, undefined, true);
    expect(await h.known(owner, linked)).toBe(true);
    expect(await h.known(other, linked)).toBe(false);
  });
});
