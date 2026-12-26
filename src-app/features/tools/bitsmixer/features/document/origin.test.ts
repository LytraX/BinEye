/**
 * An embedded source's file read again: Update from the file, Link to this file, and
 * the approval a pick records. The desktop host is played by the rules it shares with VS Code
 * (`@shared/tools/bitsmixer/links/rules`, Links.cpp ported): its approvals and its `resolve`, which
 * touches nothing it hasn't approved.
 */
import {
  Approvals,
  normcase,
  ownerKey,
  resolveLink,
  type LinkRefInput,
} from '@shared/tools/bitsmixer/links/rules';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';

const DOC = 'doc-0123456789abcdef0123456789abcdef';
const SHEET = 'C:\\cases\\x\\sheet.bitsmixer.bineye';

/** The disk: real path (normcase) → its bytes' size and quick hash */
const disk = new Map<string, { size: number; quick: string; mtime: string }>();
/** Paths the open dialog gave this session (the host's `approved`) */
const picked = new Set<string>();
let approvals = new Approvals();
const networkAllowed = new Set<string>();
/** Every path the host touched (realpath or open) */
const touched: string[] = [];
const owner = ownerKey(DOC, SHEET, 'windows');
let nextFile = 1;
const files = new Map<string, { size: number; quick: string }>();

const docFile = jest.fn(async (_w: unknown, req: Record<string, unknown>) => {
  const path = typeof req.path === 'string' ? req.path : '';
  switch (req.op) {
    case 'linkCreated':
      if (!picked.has(path)) throw Object.assign(new Error('no'), { code: 'not-approved' });
      approvals.add(owner, [normcase(path, 'windows')]);
      return { ok: true };
    case 'allow':
      if (/^\\\\/.test(path)) networkAllowed.add(normcase(path, 'windows'));
      else approvals.add(owner, [normcase(path, 'windows')]);
      return { ok: true };
    case 'stat':
      return { ok: true, exists: true, mtime: disk.get(normcase(path, 'windows'))?.mtime };
    case 'resolve': {
      const r = await resolveLink(
        req.ref as LinkRefInput,
        String(req.docPath),
        { platform: 'windows', owner, approvals, networkAllowed, trusted: true },
        {
          realPath: p => {
            touched.push(p);
            return Promise.resolve(
              disk.has(normcase(p, 'windows')) ? normcase(p, 'windows') : null
            );
          },
          open: real => {
            touched.push(real);
            const f = disk.get(real) ?? { size: 0, quick: '', mtime: '' };
            const id = `f${nextFile++}`;
            files.set(id, f);
            return Promise.resolve({ ok: true as const, file: { id, ...f } });
          },
        }
      );
      if (r.state !== 'ready') return { ok: true, ...r };
      const { file, ...rest } = r;
      return { ok: true, ...rest, file: file.id, size: file.size, mtime: file.mtime };
    }
  }
  throw new Error(`op ${String(req.op)}`);
});

jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  docFile: (w: unknown, req: Record<string, unknown>) => docFile(w, req),
}));

const client = {
  fileStamp: jest.fn((file: string) => Promise.resolve(file)),
  fileQuick: jest.fn((file: string) => {
    const f = files.get(file);
    return Promise.resolve({ size: f?.size ?? 0, quick: f?.quick ?? '' });
  }),
  closeFile: jest.fn(() => Promise.resolve()),
};
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve(client) },
}));

const embedFile = jest.fn(
  (id: string, file: string, name: string, size: number, kind: 'file' | 'data'): SourceRuntime => ({
    ref: {
      id,
      kind,
      kindVersion: 1,
      mode: 'embedded',
      name,
      size,
      entry: `sources/${id}/2.bin`,
      masking: null,
    } as SourceDoc,
    state: 'ready',
    value: { file },
    size,
    file,
  })
);
const forget = jest.fn();
jest.mock('./document', () => ({
  documents: {
    host: 'desktop',
    docId: 'doc-0123456789abcdef0123456789abcdef',
    embedFile: (...a: Parameters<typeof embedFile>) => embedFile(...a),
    forget: (id: string) => forget(id),
  },
}));
jest.mock('./links', () => ({
  linkedFileValue: jest.requireActual('./links').linkedFileValue,
  noteLinkCopy: jest.fn(),
  parentDir: (p: string) => p.slice(0, p.lastIndexOf('\\')),
  relativePath: () => null,
}));
jest.mock('./vscode-host', () => ({ request: jest.fn() }));
jest.mock('./vscode-pick', () => ({ copyOpened: jest.fn() }));
jest.mock('./web-storage', () => ({
  getLinkHandle: jest.fn(),
  putLinkHandle: jest.fn(),
}));

// After the mocks
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { EMBED_ADDED_BYTES, useBmSettings } from '@/bitsmixer/stores/bm-settings';
import {
  linkToOrigin,
  recordOrigin,
  sameAsOrigin,
  updateFromFile,
  type OriginOutcome,
} from './origin';

const FILE = 'D:\\Projects\\Acc\\pom.xml';

function put(file: { size: number; quick: string; mtime: string }, at = FILE): void {
  disk.set(normcase(at, 'windows'), file);
}

/** An embedded File node's source whose origin is `at`, with the fingerprint it was taken with */
function embedded(
  fp: { size: number; quick: string; mtime: string } | null,
  at = FILE,
  kind: 'file' | 'data' = 'file'
): void {
  useSourceStore.getState().put('src-1', {
    ref: {
      id: 'src-1',
      kind,
      kindVersion: 1,
      mode: 'embedded',
      name: 'pom.xml',
      size: fp?.size ?? 10,
      entry: 'sources/src-1/1.bin',
      masking: null,
      origin: {
        name: 'pom.xml',
        path: { absolute: at, platform: 'windows' },
        size: fp?.size ?? 10,
        ...(fp ? { fingerprint: fp } : {}),
      },
    } as SourceDoc,
    state: 'ready',
    value: { entry: { doc: 'w', name: 'sources/src-1/1.bin' } },
    size: fp?.size ?? 10,
  });
}

const V1 = { size: 10, quick: 'blake3:aa', mtime: '2026-11-22T09:00:00.000Z' };
const V2 = { size: 12, quick: 'blake3:bb', mtime: '2026-11-22T09:05:00.000Z' };

beforeEach(() => {
  disk.clear();
  picked.clear();
  approvals = new Approvals();
  networkAllowed.clear();
  touched.length = 0;
  files.clear();
  jest.clearAllMocks();
  useSourceStore.getState().reset();
  useDocStore.getState().set({ path: SHEET });
});

describe('sameAsOrigin: the fingerprint of 2.2', () => {
  it('the same size and quick hash: unchanged up to 192 KiB, whatever the time', () => {
    expect(sameAsOrigin(V1, { ...V1, mtime: 'later' })).toBe(true);
    expect(sameAsOrigin(V1, { ...V1, quick: 'blake3:ab' })).toBe(false);
    expect(sameAsOrigin(V1, { ...V1, size: 11 })).toBe(false);
  });
  it('above 192 KiB the samples miss bytes: the time must match too', () => {
    const big = { size: 300_000, quick: 'blake3:cc', mtime: 't1' };
    expect(sameAsOrigin(big, big)).toBe(true);
    expect(sameAsOrigin(big, { ...big, mtime: 't2' })).toBe(false);
  });
  it('an origin without a quick hash (an older file’s) is never taken as unchanged', () => {
    expect(sameAsOrigin({ size: 10, quick: null, mtime: null }, V1)).toBe(false);
  });
});

describe('Update from the file', () => {
  it.each([
    [128, 100, 0],
    [0, 16, 0],
    [0, 16, 1],
    [64, 64, 0],
    [64, 64, 1],
  ])(
    'updates an Input at %i MiB setting from %i MiB plus %i bytes',
    async (setting, mib, extra) => {
      const size = mib * 1024 * 1024;
      const settings = useBmSettings.getState();
      settings.setEmbedAddedMaxBytes(setting * 1024 * 1024);
      try {
        approvals.add(owner, [normcase(FILE, 'windows')]);
        embedded({ ...V1, size }, FILE, 'data');
        put({ ...V2, size: size + extra });
        const before = useSourceStore.getState().sources['src-1'];
        const result = await updateFromFile('src-1');
        if (extra) {
          expect(result).toMatchObject({ kind: 'failed', key: 'origin.tooLarge' });
          expect(useSourceStore.getState().sources['src-1']).toBe(before);
          expect(client.closeFile).toHaveBeenCalled();
        } else {
          expect(result).toEqual({ kind: 'done', note: 'updated' });
          expect(embedFile).toHaveBeenCalledWith(
            'src-1',
            expect.any(String),
            'pom.xml',
            size,
            'data'
          );
        }
      } finally {
        settings.setEmbedAddedMaxBytes(EMBED_ADDED_BYTES.default);
      }
    }
  );

  it('own pick: approved when embedded, so it reads without asking', async () => {
    put(V1);
    picked.add(FILE);
    files.set('f0', V1);
    const taken = await recordOrigin('src-1', 'f0', { name: 'a.bin', source: FILE });
    expect(taken).toEqual({ size: 10, quick: 'blake3:aa', mtime: V1.mtime });
    const fp = { ...V1, ...taken, mtime: taken?.mtime ?? '' };
    expect(docFile).toHaveBeenCalledWith(
      globalThis,
      expect.objectContaining({ op: 'linkCreated' })
    );
    embedded(fp);
    put(V2);
    const o = await updateFromFile('src-1');
    expect(o).toEqual({ kind: 'done', note: 'updated' });
    expect(embedFile).toHaveBeenCalledWith('src-1', expect.any(String), 'pom.xml', 12, 'file');
    const ref = useSourceStore.getState().sources['src-1'].ref as unknown as {
      entry: string;
      origin: { path: { absolute: string }; fingerprint: unknown };
    };
    expect(ref.entry).toBe('sources/src-1/2.bin');
    // The origin is kept, with the new fingerprint
    expect(ref.origin.path.absolute).toBe(FILE);
    expect(ref.origin.fingerprint).toEqual({ size: 12, quick: 'blake3:bb', mtime: V2.mtime });
  });

  it('unchanged bytes: "The file hasn’t changed", and nothing changes', async () => {
    put(V1);
    approvals.add(owner, [normcase(FILE, 'windows')]);
    embedded(V1);
    const before = useSourceStore.getState().sources['src-1'];
    const o = await updateFromFile('src-1');
    expect(o).toEqual({ kind: 'done', note: 'unchanged' });
    expect(embedFile).not.toHaveBeenCalled();
    expect(useSourceStore.getState().sources['src-1']).toBe(before);
    expect(client.closeFile).toHaveBeenCalled();
  });

  it('a foreign origin (a sheet from someone else): asks first, touching nothing', async () => {
    put(V2);
    embedded(V1);
    const o = await updateFromFile('src-1');
    expect(o).toMatchObject({ kind: 'ask', ask: 'read', path: FILE });
    expect(touched).toEqual([]);
    expect(embedFile).not.toHaveBeenCalled();
    // Allow: approved for this document, then read
    const after = await (o as Extract<OriginOutcome, { kind: 'ask' }>).proceed();
    expect(after).toEqual({ kind: 'done', note: 'updated' });
    expect(approvals.has(owner, normcase(FILE, 'windows'))).toBe(true);
  });

  it('a network origin always asks, and nothing is resolved before the answer', async () => {
    const unc = '\\\\nohost-126\\share\\pom.xml';
    embedded(V1, unc);
    // Approved for the document before: a network path asks anyway (7.2)
    approvals.add(owner, [normcase(unc, 'windows')]);
    const o = await updateFromFile('src-1');
    expect(o).toMatchObject({ kind: 'ask', ask: 'readNetwork', path: unc });
    expect(touched).toEqual([]);
  });

  it('a refused path stays refused (an alternate data stream)', async () => {
    embedded(V1, 'D:\\Projects\\Acc\\pom.xml:secret');
    const o = await updateFromFile('src-1');
    expect(o).toMatchObject({ kind: 'failed', key: 'unsupported.stream' });
    expect(touched).toEqual([]);
  });
});

describe('Link to this file', () => {
  it('the same bytes: linked at once, with Reload and the rest of a link', async () => {
    put(V1);
    approvals.add(owner, [normcase(FILE, 'windows')]);
    embedded(V1);
    const o = await linkToOrigin('src-1');
    expect(o).toEqual({ kind: 'done', note: 'linked' });
    const s = useSourceStore.getState().sources['src-1'];
    expect(s.ref).toMatchObject({
      mode: 'linked',
      name: 'pom.xml',
      path: { absolute: normcase(FILE, 'windows') },
      fingerprint: { size: 10, quick: 'blake3:aa' },
      follow: 'snapshot',
    });
    expect(s.state).toBe('ready');
    expect(forget).toHaveBeenCalledWith('src-1');
  });

  it('changed since it was embedded: says so before switching', async () => {
    put(V2);
    approvals.add(owner, [normcase(FILE, 'windows')]);
    embedded(V1);
    const o = await linkToOrigin('src-1');
    expect(o).toMatchObject({ kind: 'ask', ask: 'differs' });
    expect((useSourceStore.getState().sources['src-1'].ref as { mode: string }).mode).toBe(
      'embedded'
    );
    await (o as Extract<OriginOutcome, { kind: 'ask' }>).proceed();
    expect(useSourceStore.getState().sources['src-1'].ref).toMatchObject({
      mode: 'linked',
      fingerprint: { size: 12, quick: 'blake3:bb' },
    });
  });
});
