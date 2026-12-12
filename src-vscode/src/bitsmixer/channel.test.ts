/** One BitsMixer webview's messages in the extension (channel.ts), without VS Code */
import { BM_PIECE, BM_VSCODE_PROTOCOL } from '@shared/tools/bitsmixer/vscode/protocol';
import { BmChannel, BmHostError } from './channel';

const flush = (): Promise<void> => new Promise(r => setTimeout(r, 0));

function setup(handle = jest.fn(() => Promise.resolve({ done: true }))) {
  const posted: Record<string, unknown>[] = [];
  const ch = new BmChannel(m => posted.push(m as Record<string, unknown>), handle);
  return { ch, posted, handle };
}

describe('BmChannel', () => {
  it('takes requests only after ready with its protocol; another protocol is refused', async () => {
    const { ch, posted, handle } = setup();
    ch.receive({ type: 'bm', id: 1, op: 'edit', step: 1, label: 'Add node', dirty: true });
    ch.receive({ type: 'bm', id: 2, op: 'ready', protocol: BM_VSCODE_PROTOCOL + 1 });
    await flush();
    expect(posted).toEqual([
      expect.objectContaining({
        id: 1,
        ok: false,
        error: expect.objectContaining({ code: 'not-ready' }),
      }),
      expect.objectContaining({
        id: 2,
        ok: false,
        error: expect.objectContaining({ code: 'protocol' }),
      }),
    ]);
    expect(handle).not.toHaveBeenCalled();
    ch.receive({ type: 'bm', id: 3, op: 'ready', protocol: BM_VSCODE_PROTOCOL });
    ch.receive({ type: 'bm', id: 4, op: 'edit', step: 1, label: 'Add node', dirty: true });
    await flush();
    expect(handle).toHaveBeenCalledTimes(2);
    expect(posted.slice(2)).toEqual([
      { type: 'bmReply', id: 3, ok: true, done: true },
      { type: 'bmReply', id: 4, ok: true, done: true },
    ]);
  });

  it("answers a malformed request by its id, and a handler's refusal with its code", async () => {
    const { ch, posted } = setup(
      jest.fn(() => Promise.reject(new BmHostError('not-approved', 'no')))
    );
    ch.receive({ type: 'bm', id: 1, op: 'ready', protocol: BM_VSCODE_PROTOCOL });
    await flush();
    posted.length = 0;
    ch.receive({ type: 'bm', id: 2, op: 'read', token: 'x', offset: -1, length: 1 });
    ch.receive({ type: 'bm', id: 3, op: 'stat', doc: 'doc-1', path: 'C:\\a' });
    await flush();
    expect(posted).toEqual([
      expect.objectContaining({ id: 2, error: expect.objectContaining({ code: 'bad-request' }) }),
      expect.objectContaining({ id: 3, error: { code: 'not-approved', message: 'no' } }),
    ]);
  });

  it('pulls a served file in order, a few pieces in flight, and checks each piece', async () => {
    const { ch, posted } = setup();
    const size = BM_PIECE * 2 + 5;
    const writes: [number, number][] = [];
    const done = ch.pull('save-1.bitsmixer.bineye', 0, size, (o, b) => {
      writes.push([o, b.byteLength]);
      return Promise.resolve();
    });
    await flush();
    const asks = posted.filter(m => m.type === 'bmAsk');
    expect(asks.map(a => [a.offset, a.length])).toEqual([
      [0, BM_PIECE],
      [BM_PIECE, BM_PIECE],
      [BM_PIECE * 2, 5],
    ]);
    // Answered out of order: written in order
    for (const a of [...asks].reverse()) {
      ch.receive({
        type: 'bmAnswer',
        id: a.id,
        ok: true,
        bytes: new Uint8Array(a.length as number),
      });
    }
    await done;
    expect(writes).toEqual([
      [0, BM_PIECE],
      [BM_PIECE, BM_PIECE],
      [BM_PIECE * 2, 5],
    ]);
  });

  it('a short piece or a refused one fails the pull; closing fails what waits', async () => {
    const { ch, posted } = setup();
    const short = ch.pull('a', 0, 10, () => Promise.resolve());
    await flush();
    const a = posted.find(m => m.type === 'bmAsk') as Record<string, unknown>;
    ch.receive({ type: 'bmAnswer', id: a.id, ok: true, bytes: new Uint8Array(3) });
    await expect(short).rejects.toMatchObject({ code: 'short' });
    const waiting = ch.ask({ op: 'revert' });
    ch.dispose();
    await expect(waiting).rejects.toMatchObject({ code: 'closed' });
  });
});
