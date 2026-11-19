import { BM_HOST_BINDINGS, hostMatch, hostMatchOf, revealFile } from './desktop';

describe("the desktop host's bindings against the page's", () => {
  it('a host without the version is older (before task 114)', () => {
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

// Show in folder (task 114 fix 1): the host shows only a path it knows (a file picked this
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
