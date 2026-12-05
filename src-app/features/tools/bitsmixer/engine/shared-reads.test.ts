/**
 * Two views of one value (a monitor on the canvas and in the sidebar) ask the engine once: a
 * window in flight is joined and cancelled only when both cancel, a window of a finished value is
 * kept (within its bounds) and a new value is asked again.
 */
import type { BmRequest, BmWindow } from '@shared/tools/bitsmixer/client/types';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { sharedReadCounts, sharedRequest, type WindowSource } from './shared-reads';

interface Asked {
  node: string;
  offset: number;
  length: number;
  resolve: (w: BmWindow) => void;
  cancelled: boolean;
}

function engine(): WindowSource & { asked: Asked[] } {
  const asked: Asked[] = [];
  let id = 1;
  return {
    asked,
    request(node, _port, offset, length): BmRequest {
      let resolve: (w: BmWindow) => void = () => undefined;
      const result = new Promise<BmWindow>(r => (resolve = r));
      const entry: Asked = { node, offset, length, resolve, cancelled: false };
      asked.push(entry);
      return { id: id++, result, cancel: () => (entry.cancelled = true) };
    },
  };
}

const window = (bytes: number, size: number | null): BmWindow => ({
  bytes: new Uint8Array(bytes),
  offset: 0,
  size,
  state: 'done' as BmWindow['state'],
});

beforeEach(() => {
  useEngineStore.getState().setKeys({ n1: 'k1', n2: 'k2' });
});

describe('reads shared by two views', () => {
  it('join a window in flight, cancelled only when both views cancel', async () => {
    const client = engine();
    const canvas = sharedRequest(client, 'n1', undefined, 0, 65536, { priority: 10 });
    const sidebar = sharedRequest(client, 'n1', undefined, 0, 65536, { priority: 10 });
    expect(client.asked).toHaveLength(1);
    canvas.cancel();
    expect(client.asked[0].cancelled).toBe(false);
    client.asked[0].resolve(window(65536, 1 << 20));
    await expect(sidebar.result).resolves.toMatchObject({ size: 1 << 20 });
    const again = sharedRequest(client, 'n1', undefined, 0, 65536);
    again.cancel();
    sidebar.cancel();
    expect(client.asked).toHaveLength(1);

    const a = sharedRequest(client, 'n1', undefined, 65536, 65536);
    const b = sharedRequest(client, 'n1', undefined, 65536, 65536);
    a.cancel();
    b.cancel();
    expect(client.asked[1].cancelled).toBe(true);
  });

  it('keep a finished value’s window, not a prefix’s, and ask a new value again', async () => {
    const client = engine();
    const first = sharedRequest(client, 'n2', undefined, 0, 64);
    client.asked[0].resolve(window(64, null));
    await first.result;
    sharedRequest(client, 'n2', undefined, 0, 64);
    // A prefix (no size yet): asked again
    expect(client.asked).toHaveLength(2);
    client.asked[1].resolve(window(64, 64));
    await Promise.resolve();
    await Promise.resolve();
    const kept = sharedReadCounts.kept;
    await sharedRequest(client, 'n2', undefined, 0, 64).result;
    expect(sharedReadCounts.kept).toBe(kept + 1);
    expect(client.asked).toHaveLength(2);
    // An edit upstream: a new key, a new read
    useEngineStore.getState().setKeys({ n1: 'k1', n2: 'k2b' });
    sharedRequest(client, 'n2', undefined, 0, 64);
    expect(client.asked).toHaveLength(3);
  });

  it('keep at most 64 windows', async () => {
    const client = engine();
    for (let i = 0; i < 65; i++) {
      const r = sharedRequest(client, 'n1', undefined, i * 16, 16);
      client.asked[client.asked.length - 1].resolve(window(16, 4096));
      await r.result;
      await Promise.resolve();
    }
    const asked = client.asked.length;
    // The oldest went, the newest stayed
    void sharedRequest(client, 'n1', undefined, 64 * 16, 16);
    expect(client.asked).toHaveLength(asked);
    void sharedRequest(client, 'n1', undefined, 0, 16);
    expect(client.asked).toHaveLength(asked + 1);
  });

  it('pass through what has no value key yet', () => {
    const client = engine();
    sharedRequest(client, 'n9', undefined, 0, 16);
    sharedRequest(client, 'n9', undefined, 0, 16);
    expect(client.asked).toHaveLength(2);
  });
});
