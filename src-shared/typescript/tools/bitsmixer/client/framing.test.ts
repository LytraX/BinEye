import {
  MAX_SCHEME_PIECE,
  SlotPool,
  frameBody,
  parseFramedBody,
  splitWindow,
  windowUrl,
} from './framing';

describe('the custom scheme URL', () => {
  it('names every field, and encodes node ids', () => {
    expect(
      windowUrl({
        rid: 7,
        node: 'a b/ç',
        port: 'out',
        offset: 0,
        length: 65536,
        priority: 10,
        pin: true,
      })
    ).toBe(
      'bineye-bm://engine/w?rid=7&node=a%20b%2F%C3%A7&offset=0&length=65536&port=out&priority=10&pin=1'
    );
  });

  it('names the secrets that are shown as a list', () => {
    const url = windowUrl({ rid: 1, node: 'n', offset: 0, length: 3, shown: ['k 1', 'k&2'] });
    expect(JSON.parse(new URL(url).searchParams.get('shown') ?? '')).toEqual(['k 1', 'k&2']);
  });

  it('leaves out what is unset', () => {
    expect(windowUrl({ rid: 1, node: 'n', offset: 5, length: 3 })).toBe(
      'bineye-bm://engine/w?rid=1&node=n&offset=5&length=3'
    );
  });
});

describe('the framed body', () => {
  it('round-trips a reply and its bytes', () => {
    const bytes = new Uint8Array([1, 2, 3, 250]);
    const body = frameBody(
      { ok: true, outcome: 'value', length: 4, size: 10, state: 'done' },
      bytes
    );
    const { reply, bytes: got } = parseFramedBody(body);
    expect(reply).toEqual({ ok: true, outcome: 'value', length: 4, size: 10, state: 'done' });
    expect([...got]).toEqual([1, 2, 3, 250]);
  });

  it('carries an error without bytes', () => {
    const body = frameBody({ ok: false, error: { code: 'engine-gone', reason: 'crash' } });
    const { reply, bytes } = parseFramedBody(body);
    expect(reply.ok).toBe(false);
    expect(reply.error?.reason).toBe('crash');
    expect(bytes.byteLength).toBe(0);
  });

  it('refuses what is not a framed reply', () => {
    expect(() => parseFramedBody(new ArrayBuffer(2))).toThrow('too short');
    const short = new Uint8Array(8);
    new DataView(short.buffer).setUint32(0, 100, true);
    expect(() => parseFramedBody(short.buffer)).toThrow('shorter than its JSON');
    const notReply = frameBody({ ok: true } as never);
    const v = new Uint8Array(notReply);
    v.set(new TextEncoder().encode('[1,2'), 4);
    expect(() => parseFramedBody(notReply)).toThrow();
    // A length that disagrees with the bytes
    const lying = frameBody({ ok: true, outcome: 'value', length: 9 }, new Uint8Array(3));
    expect(() => parseFramedBody(lying)).toThrow('says 9 bytes');
  });
});

describe('splitting a window into pieces', () => {
  it('cuts at the largest piece, in order', () => {
    expect(splitWindow(10, 25, 10)).toEqual([
      { offset: 10, length: 10 },
      { offset: 20, length: 10 },
      { offset: 30, length: 5 },
    ]);
    expect(splitWindow(0, 64 * 1024, MAX_SCHEME_PIECE)).toEqual([{ offset: 0, length: 65536 }]);
  });

  it('refuses lengths and offsets that are not integers', () => {
    expect(() => splitWindow(-1, 5, 4)).toThrow(RangeError);
    expect(() => splitWindow(0, 0, 4)).toThrow(RangeError);
    expect(() => splitWindow(0.5, 5, 4)).toThrow(RangeError);
    expect(() => splitWindow(0, 5, 0)).toThrow(RangeError);
  });
});

describe('the slot pool', () => {
  it('hands out every slot, then makes a read wait for a free one', async () => {
    const pool = new SlotPool(16, 4);
    expect(pool.count).toBe(4);
    const got = await Promise.all([pool.acquire(), pool.acquire(), pool.acquire(), pool.acquire()]);
    expect(new Set(got).size).toBe(4);
    expect(pool.available).toBe(0);
    let fifth = -1;
    const waiting = pool.acquire().then(s => (fifth = s));
    await Promise.resolve();
    expect(fifth).toBe(-1);
    pool.release(got[2]);
    await waiting;
    expect(fifth).toBe(got[2]);
    expect(pool.offsetOf(3)).toBe(12);
  });

  it('refuses a slot it never had', () => {
    const pool = new SlotPool(16, 4);
    expect(() => pool.release(4)).toThrow(RangeError);
    expect(() => new SlotPool(3, 4)).toThrow(RangeError);
  });
});
