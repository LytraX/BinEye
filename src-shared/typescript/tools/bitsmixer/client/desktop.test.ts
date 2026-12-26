/** @jest-environment jsdom */
import {
  BM_HOST_BINDINGS,
  hostMatch,
  hostMatchOf,
  revealFile,
  SchemeTransport,
  type BmHostWindow,
} from './desktop';

describe("the desktop host's bindings against the page's", () => {
  it('a host without the version is older', () => {
    expect(hostMatchOf({ ok: true, route: 'shared-buffer', protocol: 2 })).toBe('older');
    expect(hostMatchOf({ bindings: '1' })).toBe('older');
    expect(hostMatchOf({ bindings: 0.5 })).toBe('older');
  });

  it('compares the version', () => {
    expect(hostMatchOf({ bindings: BM_HOST_BINDINGS })).toBe('same');
    expect(hostMatchOf({ bindings: BM_HOST_BINDINGS - 1 })).toBe('older');
    expect(hostMatchOf({ bindings: BM_HOST_BINDINGS + 1 })).toBe('newer');
  });

  it("asks the host, and answers 'same' outside the desktop", async () => {
    expect(await hostMatch({})).toBe('same');
    const host = (info: unknown) => ({
      __bmCommand: () => Promise.resolve({}),
      __bmInfo: () => (info instanceof Error ? Promise.reject(info) : Promise.resolve(info)),
    });
    expect(await hostMatch(host({ bindings: BM_HOST_BINDINGS }))).toBe('same');
    expect(await hostMatch(host({}))).toBe('older');
    expect(await hostMatch(host(new Error('gone')))).toBe('older');
  });
});

// Show in folder: the host shows only a path it knows (a file picked this
// session, an approved link); its refusal reaches the page as an error, never as a shown folder
describe('revealFile', () => {
  const known = new Set(['/home/me/data/key.bin']);
  const calls: unknown[] = [];
  // The host's rule (EngineHost, `known`), as the binding answers it
  const host = {
    __bmReveal: (req: Record<string, unknown>) => {
      calls.push(req);
      return Promise.resolve(
        known.has(req.path as string)
          ? { ok: true }
          : {
              ok: false,
              error: {
                code: 'not-approved',
                message: 'only a file picked in this session or an approved link is shown',
              },
            }
      );
    },
  };

  it('shows a path the host knows', async () => {
    await expect(
      revealFile(host, { path: '/home/me/data/key.bin', doc: 'd1' })
    ).resolves.toBeUndefined();
    expect(calls.at(-1)).toEqual({ path: '/home/me/data/key.bin', doc: 'd1', docPath: '' });
  });

  it('a path the host refuses is an error', async () => {
    await expect(
      revealFile(host, { path: '/etc/shadow', doc: 'd1', docPath: null })
    ).rejects.toMatchObject({ code: 'refused', message: expect.stringContaining('picked') });
  });

  it('an older host has no binding: unavailable', async () => {
    await expect(revealFile({}, { path: 'x' })).rejects.toMatchObject({ code: 'unavailable' });
  });
});

// A dropped or a pasted file has no path for the page: its bytes go to the host in pieces
describe('a File opened on the desktop', () => {
  interface Piece {
    op: string;
    id?: string;
    data?: string;
    last?: boolean;
    drop?: boolean;
  }
  const pieces: Piece[] = [];
  let refuse: number | null = null;
  const host = {
    __bmDocFile: (req: Piece) => {
      pieces.push(req);
      if (pieces.length === refuse)
        return Promise.resolve({ ok: false, error: { code: 'disk-full', message: 'full' } });
      return Promise.resolve(
        req.last ? { ok: true, file: 'f7', size: 42 } : { ok: true, id: 't3' }
      );
    },
  } as unknown as BmHostWindow;
  const bytesOf = (sent: Piece[]) =>
    Buffer.concat(sent.map(p => Buffer.from(p.data ?? '', 'base64')));
  beforeEach(() => {
    pieces.length = 0;
    refuse = null;
  });

  it('sends all of it, in order, and gets the engine’s file', async () => {
    const bytes = new Uint8Array(7 * 1024 * 1024 + 1).map((_, i) => (i * 31) >> 3);
    const ref = await new SchemeTransport(host).openFile(new File([bytes], 'a.bin'));
    expect(ref).toEqual({ file: 'f7', size: 42, writable: false });
    expect(pieces.map(p => [p.id, p.last])).toEqual([
      ['', false],
      ['t3', false],
      ['t3', true],
    ]);
    expect(bytesOf(pieces).equals(Buffer.from(bytes))).toBe(true);
  });

  it('one of another window is a file too', async () => {
    const frame = document.body.appendChild(document.createElement('iframe'));
    const other = frame.contentWindow as Window & typeof globalThis;
    await new SchemeTransport(host).openFile(new other.File(['abc'], 'a.bin'));
    expect(bytesOf(pieces).toString()).toBe('abc');
  });

  it('an empty one is a file too', async () => {
    await new SchemeTransport(host).openFile(new File([], 'a.bin'));
    expect(pieces).toEqual([{ op: 'take', id: '', data: '', last: true }]);
  });

  it('gives it up when a piece fails', async () => {
    refuse = 2;
    const file = new File([new Uint8Array(4 * 1024 * 1024)], 'a.bin');
    await expect(new SchemeTransport(host).openFile(file)).rejects.toMatchObject({
      code: 'refused',
    });
    expect(pieces.at(-1)).toEqual({ op: 'take', id: 't3', drop: true });
  });
});
