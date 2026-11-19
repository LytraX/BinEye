import { BM_HOST_BINDINGS, hostMatch, hostMatchOf } from './desktop';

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
