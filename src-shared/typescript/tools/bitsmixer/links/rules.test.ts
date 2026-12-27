/**
 * The links' rules in TypeScript (VS Code's extension host), against the cases the desktop's
 * `bm-links-tests` (src-bin/bitsmixer/tests/links_tests.cpp) checks, one for one, plus the path
 * rules of Links.cpp's classify and EngineHost.cpp's resolve.
 */
import {
  allow,
  Approvals,
  candidates,
  classify,
  inside,
  isOwnerKey,
  join,
  normcase,
  ownerKey,
  parentOf,
  resolveLink,
  type LinkIo,
  type LinkPlatform,
  type ResolveContext,
} from './rules';

const ID = 'doc-0123456789abcdef0123456789abcdef';

describe.each<[LinkPlatform, string, string]>([
  ['windows', 'C:\\Cases\\X\\', 'D:\\Data\\capture.pcap'],
  ['posix', '/cases/x/', '/data/capture.pcap'],
])("bm-links-tests' key rule (%s)", (platform, dir, link) => {
  const a = ownerKey(ID, `${dir}a.bitsmixer.bineye`, platform);
  const b = ownerKey(ID, `${dir}b.bitsmixer.bineye`, platform);
  const c = ownerKey(ID, `${dir}c.bitsmixer.bineye`, platform);
  const linkKey = normcase(link, platform);

  it('one id, two files: two owners', () => expect(a).not.toBe(b));
  it('two ids, one file: two owners', () =>
    expect(ownerKey('doc-1', `${dir}a.bitsmixer.bineye`, platform)).not.toBe(a));
  it('an owner key has the id and the file', () => expect(isOwnerKey(a)).toBe(true));
  it("the id alone isn't an owner (an older build's entries)", () =>
    expect(isOwnerKey(ID)).toBe(false));
  if (platform === 'windows') {
    it("Windows: the file's case doesn't make another owner", () =>
      expect(ownerKey(ID, 'C:\\CASES\\x\\A.bitsmixer.bineye', platform)).toBe(a));
  }

  it('approvals: A, its copy B, Save As to C', () => {
    const ap = new Approvals();
    ap.add(a, [linkKey]);
    expect(ap.has(a, linkKey)).toBe(true); // approved in sheet A
    expect(ap.has(b, linkKey)).toBe(false); // a copy B of A (same id) doesn't have A's approval
    ap.copy(a, c);
    expect(ap.has(c, linkKey)).toBe(true); // Save As A to C: C has A's approval
    expect(ap.has(a, linkKey)).toBe(true); // and A keeps it
    expect(ap.has(b, linkKey)).toBe(false); // B still doesn't
    // the same after reading the file again
    const again = new Approvals(JSON.parse(JSON.stringify(ap)));
    expect(again.has(a, linkKey) && again.has(c, linkKey) && !again.has(b, linkKey)).toBe(true);
  });

  it('an entry keyed by the id alone is ignored; an owner entry beside it is read', () => {
    const ap = new Approvals({ [ID]: [linkKey], [c]: [linkKey] });
    expect(ap.has(c, linkKey)).toBe(true);
    expect(ap.has(ID, linkKey) || ap.has(a, linkKey)).toBe(false);
  });
});

describe('classify (Links.cpp)', () => {
  const w = (p: string, remote = '') => classify(p, 'windows', l => remote.includes(l));

  it('a local path, normalised', () => {
    expect(w('C:/Data/./x/../capture.pcap')).toEqual({
      kind: 'local',
      path: 'C:\\Data\\capture.pcap',
    });
    expect(w('\\\\?\\C:\\Data\\a.bin')).toEqual({ kind: 'local', path: 'C:\\Data\\a.bin' });
    expect(w('C:\\..\\..\\a.bin')).toEqual({ kind: 'local', path: 'C:\\a.bin' });
  });

  it('device names, anywhere in the path, with or without an extension', () => {
    for (const p of [
      'C:\\CON',
      'C:\\x\\nul.txt',
      'C:\\com1',
      'C:\\LPT9.log',
      'C:\\x\\aux \\y',
      'C:\\conin$',
    ]) {
      expect(w(p)).toMatchObject({ kind: 'refused', reason: 'device' });
    }
    expect(w('C:\\console.txt').kind).toBe('local');
    expect(w('C:\\com10').kind).toBe('local');
  });

  it('\\\\.\\, \\??\\ and \\\\?\\ paths other than a drive or UNC', () => {
    expect(w('\\\\.\\PhysicalDrive0')).toMatchObject({ kind: 'refused', reason: 'device' });
    expect(w('\\??\\C:\\x')).toMatchObject({ kind: 'refused', reason: 'device' });
    expect(w('\\\\?\\GLOBALROOT\\Device\\HarddiskVolume1\\x')).toMatchObject({
      kind: 'refused',
      reason: 'globalroot',
    });
    expect(w('\\\\?\\Volume{0000}\\x')).toMatchObject({ kind: 'refused', reason: 'device' });
  });

  it('alternate data streams, and paths that are not absolute', () => {
    expect(w('C:\\x\\a.txt:secret')).toMatchObject({ kind: 'refused', reason: 'stream' });
    expect(w('C:\\x\\a.txt::$DATA')).toMatchObject({ kind: 'refused', reason: 'stream' });
    expect(w('x\\a.txt')).toMatchObject({ kind: 'refused', reason: 'notAbsolute' });
    expect(w('C:a.txt')).toMatchObject({ kind: 'refused', reason: 'notAbsolute' });
  });

  it('network paths: UNC, \\\\?\\UNC\\, mapped drives', () => {
    expect(w('\\\\host\\share\\a.bin')).toEqual({
      kind: 'network',
      path: '\\\\host\\share\\a.bin',
    });
    expect(w('\\\\?\\UNC\\host\\share\\a.bin')).toEqual({
      kind: 'network',
      path: '\\\\host\\share\\a.bin',
    });
    expect(w('Z:\\a.bin', 'Z').kind).toBe('network');
    expect(w('z:\\a.bin', 'Z').kind).toBe('network');
    expect(w('Y:\\a.bin', 'Z').kind).toBe('local');
  });

  it('POSIX: /proc, /sys and /dev refused, the rest local', () => {
    for (const p of ['/proc/self/mem', '/sys/x', '/dev/zero', '/dev', '/x/../proc/1/environ']) {
      expect(classify(p, 'posix')).toMatchObject({ kind: 'refused', reason: 'system' });
    }
    expect(classify('/devices/a', 'posix')).toEqual({ kind: 'local', path: '/devices/a' });
    expect(classify('rel/a', 'posix')).toMatchObject({ kind: 'refused', reason: 'notAbsolute' });
    expect(classify('/a//b/./c', 'posix')).toEqual({ kind: 'local', path: '/a/b/c' });
  });

  it('paths: parent, join, inside', () => {
    expect(parentOf('C:\\a\\b.bin', 'windows')).toBe('C:\\a');
    expect(parentOf('C:\\b.bin', 'windows')).toBe('C:\\');
    expect(parentOf('/a/b.bin', 'posix')).toBe('/a');
    expect(join('C:\\cases\\x', 'data/../data/a.bin', 'windows')).toBe('C:\\cases\\x\\data\\a.bin');
    expect(join('\\\\h\\s\\x', '../a.bin', 'windows')).toBe('\\\\h\\s\\a.bin');
    expect(join('/cases/x', '../y/a.bin', 'posix')).toBe('/cases/y/a.bin');
    expect(inside('C:\\Cases', 'c:\\cases\\x.bin', 'windows')).toBe(true);
    expect(inside('/cases', '/casesx/a', 'posix')).toBe(false);
  });
});

describe('resolveLink (EngineHost.cpp resolve)', () => {
  const doc = 'C:\\cases\\x\\sheet.bitsmixer.bineye';
  const owner = ownerKey(ID, doc, 'windows');

  /** A disk of real paths (normcase) → the file; every call recorded */
  function io(
    files: Record<string, string>,
    opts: { locked?: string[]; links?: Record<string, string> } = {}
  ) {
    const calls: string[] = [];
    const x: LinkIo<string> = {
      realPath: p => {
        calls.push(`real ${p}`);
        const k = normcase(p, 'windows');
        const to = opts.links?.[k] ?? k;
        return Promise.resolve(files[to] !== undefined ? to : null);
      },
      open: real => {
        calls.push(`open ${real}`);
        if (opts.locked?.includes(real))
          return Promise.resolve({ ok: false, why: 'locked', reason: 'CreateFile failed (32)' });
        return Promise.resolve({ ok: true, file: files[real] });
      },
    };
    return { io: x, calls };
  }

  function ctx(over: Partial<ResolveContext> = {}): ResolveContext {
    return {
      platform: 'windows',
      owner,
      approvals: new Approvals(),
      networkAllowed: new Set(),
      trusted: true,
      ...over,
    };
  }

  const ref = {
    name: 'big.bin',
    path: { relative: 'data/big.bin', absolute: 'D:\\elsewhere\\big.bin', platform: 'windows' },
  };

  it('the order: relative, absolute (this platform only), the same name', () => {
    expect(candidates(ref, doc, 'windows').list.map(c => c.tag)).toEqual([
      'relative',
      'absolute',
      'name',
    ]);
    expect(
      candidates({ ...ref, path: { ...ref.path, platform: 'posix' } }, doc, 'windows').list.map(
        c => c.tag
      )
    ).toEqual(['relative', 'name']);
    expect(candidates(ref, '', 'windows').list.map(c => c.tag)).toEqual(['absolute']);
  });

  it('a link not approved: awaiting-approval, and nothing is touched', async () => {
    const { io: x, calls } = io({ 'c:\\cases\\x\\data\\big.bin': 'f1' });
    const r = await resolveLink(ref, doc, ctx(), x);
    expect(r).toEqual({
      state: 'awaiting-approval',
      path: 'C:\\cases\\x\\data\\big.bin',
      network: false,
    });
    expect(calls).toEqual([]);
  });

  it('approved: ready, through the first candidate that is there', async () => {
    const approvals = new Approvals();
    approvals.add(owner, ['c:\\cases\\x\\data\\big.bin', 'd:\\elsewhere\\big.bin']);
    const { io: x } = io({ 'd:\\elsewhere\\big.bin': 'f2' });
    const r = await resolveLink(ref, doc, ctx({ approvals }), x);
    expect(r).toMatchObject({ state: 'ready', file: 'f2', via: 'absolute' });
  });

  it('the same-name fallback is tried only when approved, and never asked about', async () => {
    const { io: x, calls } = io({ 'c:\\cases\\x\\big.bin': 'f3' });
    const only = { name: 'big.bin', path: { relative: 'gone/big.bin' } };
    const approvals = new Approvals();
    approvals.add(owner, ['c:\\cases\\x\\gone\\big.bin']);
    expect(await resolveLink(only, doc, ctx({ approvals }), x)).toMatchObject({ state: 'missing' });
    expect(calls).toEqual(['real C:\\cases\\x\\gone\\big.bin']);
    approvals.add(owner, ['c:\\cases\\x\\big.bin']);
    expect(await resolveLink(only, doc, ctx({ approvals }), x)).toMatchObject({
      state: 'ready',
      via: 'name',
    });
  });

  it('a real path elsewhere (a junction) asks again, naming it', async () => {
    const approvals = new Approvals();
    approvals.add(owner, ['c:\\cases\\x\\data\\big.bin']);
    const { io: x, calls } = io(
      { 'e:\\secret\\keys.bin': 'f4' },
      { links: { 'c:\\cases\\x\\data\\big.bin': 'e:\\secret\\keys.bin' } }
    );
    const r = await resolveLink(
      { name: 'big.bin', path: { relative: 'data/big.bin' } },
      doc,
      ctx({ approvals }),
      x
    );
    expect(r).toEqual({
      state: 'awaiting-approval',
      path: 'C:\\cases\\x\\data\\big.bin',
      network: false,
      real: 'e:\\secret\\keys.bin',
    });
    expect(calls.some(c => c.startsWith('open'))).toBe(false);
  });

  it('a network path always asks, allowed for the session only; nothing touched before', async () => {
    const net = { name: 'a.bin', path: { absolute: '\\\\host\\share\\a.bin' } };
    const approvals = new Approvals();
    approvals.add(owner, ['\\\\host\\share\\a.bin']); // a kept approval doesn't count for it
    const { io: x, calls } = io({ '\\\\host\\share\\a.bin': 'f5' });
    expect(await resolveLink(net, doc, ctx({ approvals }), x)).toEqual({
      state: 'awaiting-approval',
      path: '\\\\host\\share\\a.bin',
      network: true,
    });
    expect(calls).toEqual([]);
    const allowed = new Set(['\\\\host\\share\\a.bin']);
    expect(await resolveLink(net, doc, ctx({ networkAllowed: allowed }), x)).toMatchObject({
      state: 'ready',
      network: true,
    });
  });

  it('a mapped drive’s file, really on its share, is read once both are allowed, and no other', async () => {
    const mapped = { name: 'a.bin', path: { absolute: 'Z:\\x\\a.bin' } };
    const share = '\\\\host\\share\\x\\a.bin';
    const { io: x, calls } = io({ [share]: 'f8' }, { links: { 'z:\\x\\a.bin': share } });
    const over = { approvals: new Approvals(), networkAllowed: new Set<string>() };
    const at = ctx({ ...over, remoteDrive: letter => letter === 'Z' });
    const waits = { state: 'awaiting-approval', path: 'Z:\\x\\a.bin', network: true };
    expect(await resolveLink(mapped, doc, at, x)).toEqual(waits);
    expect(calls).toEqual([]);
    expect(allow(['Z:\\x\\a.bin'], at)).toBe(false);
    expect(await resolveLink(mapped, doc, at, x)).toEqual({ ...waits, real: share });
    allow(['Z:\\x\\a.bin', share], at);
    expect(await resolveLink(mapped, doc, at, x)).toMatchObject({
      ...{ state: 'ready', file: 'f8', network: true },
    });
    expect(over.approvals.toJSON()).toEqual({});
    const other = { name: 'b.bin', path: { absolute: '\\\\host\\share\\x\\b.bin' } };
    expect(await resolveLink(other, doc, at, x)).toMatchObject({ state: 'awaiting-approval' });
  });

  it('a local path that leads to a share is asked about as a network one, for the session', async () => {
    const share = '\\\\host\\share\\a.bin';
    const local = { name: 'a.bin', path: { absolute: 'C:\\link\\a.bin' } };
    const { io: x } = io({ [share]: 'f9' }, { links: { 'c:\\link\\a.bin': share } });
    const at = ctx();
    allow(['C:\\link\\a.bin'], at);
    expect(await resolveLink(local, doc, at, x)).toMatchObject({ real: share, network: true });
    expect(allow(['C:\\link\\a.bin', share], at)).toBe(true);
    expect(await resolveLink(local, doc, at, x)).toMatchObject({ state: 'ready' });
    expect(at.approvals.toJSON()).toEqual({ [owner]: ['c:\\link\\a.bin'] });
  });

  it('refused paths: unsupported-here, never offered through the same name', async () => {
    const { io: x, calls } = io({});
    expect(
      await resolveLink({ name: 'CON', path: { absolute: 'C:\\CON' } }, doc, ctx(), x)
    ).toMatchObject({
      state: 'unsupported-here',
      why: 'device',
    });
    expect(
      await resolveLink({ name: 'a', path: { absolute: 'C:\\a.txt:s' } }, doc, ctx(), x)
    ).toMatchObject({
      state: 'unsupported-here',
      why: 'stream',
    });
    expect(calls).toEqual([]);
  });

  it('a lock: blocked; another platform without a relative path: unsupported-here', async () => {
    const approvals = new Approvals();
    approvals.add(owner, ['d:\\elsewhere\\big.bin']);
    const { io: x } = io(
      { 'd:\\elsewhere\\big.bin': 'f6' },
      { locked: ['d:\\elsewhere\\big.bin'] }
    );
    expect(
      await resolveLink(
        { name: 'big.bin', path: { absolute: 'D:\\elsewhere\\big.bin' } },
        doc,
        ctx({ approvals }),
        x
      )
    ).toMatchObject({
      state: 'blocked',
      why: 'locked',
    });
    expect(
      await resolveLink(
        { name: 'b', path: { absolute: '/data/b', platform: 'posix' } },
        '',
        ctx(),
        x
      )
    ).toEqual({
      state: 'unsupported-here',
      why: 'otherPlatform',
    });
  });

  it('Restricted Mode: every link waits, approved or not, and nothing is touched', async () => {
    const approvals = new Approvals();
    approvals.add(owner, ['c:\\cases\\x\\data\\big.bin', 'd:\\elsewhere\\big.bin']);
    const { io: x, calls } = io({ 'c:\\cases\\x\\data\\big.bin': 'f7' });
    expect(await resolveLink(ref, doc, ctx({ approvals, trusted: false }), x)).toEqual({
      state: 'awaiting-approval',
      path: 'C:\\cases\\x\\data\\big.bin',
      network: false,
      restricted: true,
    });
    expect(calls).toEqual([]);
  });
});
