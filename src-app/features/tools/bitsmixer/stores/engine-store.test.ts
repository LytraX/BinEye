/**
 * A node is busy only while a run of it is live: the orders of messages that left
 * a node spinning for ever, and the ones that must still keep it busy.
 */
import type { BmNodeStatus } from '@shared/tools/bitsmixer/client/types';
import { inRun, RUN_GRACE_MS, useEngineStore, type StripResult } from './engine-store';

const running: BmNodeStatus = { state: 'running' };
const done: BmNodeStatus = { state: 'done' };

function busy(id: string, at = performance.now()): boolean {
  return inRun(useEngineStore.getState(), id, at);
}

beforeEach(() => useEngineStore.getState().reset());

describe('a run ends whatever order the messages come in', () => {
  it('the engine says running, then done: not busy (the usual order)', () => {
    const s = useEngineStore.getState();
    s.mergeStatus({ a: running }, 1);
    expect(busy('a')).toBe(true);
    s.mergeStatus({ a: done }, 1);
    expect(busy('a')).toBe(false);
  });

  it('running, then the engine goes, and the next one says nothing: not busy (the user’s case)', () => {
    const s = useEngineStore.getState();
    s.mergeStatus({ a: running, b: running, c: done }, 4);
    // The worker terminated (a cancel past its deadline); the replayed run was quick, so the new
    // engine posted no status at all
    s.engineGone();
    const st = useEngineStore.getState();
    expect(busy('a')).toBe(false);
    expect(busy('b')).toBe(false);
    expect(st.runningSince).toEqual({});
    // A running node's status is unknown now, not running; a finished one keeps its own
    expect(st.status.a).toBeUndefined();
    expect(st.status.c).toEqual(done);
    // Long after: still not busy (no grace keeps it)
    expect(busy('a', performance.now() + 10 * RUN_GRACE_MS)).toBe(false);
  });

  it('running, then a complete value comes before any final status: not busy', () => {
    const s = useEngineStore.getState();
    s.mergeStatus({ a: running }, 2);
    s.endRuns(['a'], 'done');
    expect(busy('a')).toBe(false);
    expect(useEngineStore.getState().status.a).toEqual({ state: 'done' });
    // The engine's own final status after it changes nothing
    s.mergeStatus({ a: done }, 2);
    expect(busy('a')).toBe(false);
  });

  it('Cancel ends the run at once, though the engine never answers', () => {
    const s = useEngineStore.getState();
    s.mergeStatus({ a: running, b: { state: 'waiting', waitingOn: 'a' } }, 3);
    s.setCancelled(['a', 'b'], true);
    s.endRuns(['a', 'b'], 'cancelled');
    const st = useEngineStore.getState();
    expect(busy('a')).toBe(false);
    expect(busy('b')).toBe(false);
    expect(st.status.a?.state).toBe('cancelled');
    expect(st.status.b?.state).toBe('cancelled');
  });

  it('clears a previous error when a cached value arrives without a running event', () => {
    const store = useEngineStore.getState();
    const error: BmNodeStatus = { state: 'error', error: { key: 'k', values: {} } };
    store.mergeStatus({ a: error, b: error }, 2);
    store.endRuns(['a'], 'done');
    expect(useEngineStore.getState().status.a).toEqual({ state: 'done' });
    expect(useEngineStore.getState().status.b).toEqual(error);
  });

  it('a run of the new engine after it went is busy again (what is live still shows)', () => {
    const s = useEngineStore.getState();
    s.mergeStatus({ a: running }, 4);
    s.engineGone();
    s.mergeStatus({ a: running }, 6);
    expect(busy('a')).toBe(true);
    s.mergeStatus({ a: done }, 6);
    expect(busy('a')).toBe(false);
  });

  it('ending a run leaves other nodes as they are', () => {
    const s = useEngineStore.getState();
    s.mergeStatus({ a: running, b: running }, 5);
    s.endRuns(['a'], 'done');
    expect(busy('a')).toBe(false);
    expect(busy('b')).toBe(true);
  });

  it('a node that isn’t running keeps its status (an error stays an error)', () => {
    const s = useEngineStore.getState();
    const error: BmNodeStatus = { state: 'error', error: { key: 'k', values: {} } };
    s.mergeStatus({ a: error }, 5);
    s.endRuns(['a'], 'cancelled');
    expect(useEngineStore.getState().status.a).toEqual(error);
  });
  it('keeps a node cancelled whose value was made again, until its error or Run', () => {
    const store = useEngineStore.getState();
    store.reset();
    const cancelled = (key: string, state: 'done' | 'error') => {
      store.setKeys({ a: 'now' });
      store.setResult('a', { head: new Uint8Array(0), size: 1, state: 'done', key } as StripResult);
      store.mergeStatus({ a: { state: 'running' } }, 1);
      store.setCancelled(['a'], true);
      store.endRuns(['a'], 'cancelled');
      store.mergeStatus({ a: { state } }, 1);
      return useEngineStore.getState().cancelled.a === true;
    };
    expect(cancelled('now', 'done')).toBe(true);
    store.setCancelled(['a'], false);
    expect(cancelled('before', 'done')).toBe(false);
    expect(cancelled('now', 'error')).toBe(false);
  });

  it('keeps a done status after cancel and ignores a late running status', () => {
    const store = useEngineStore.getState();
    store.mergeStatus({ a: running }, 1);
    store.endRuns(['a'], 'cancelled');
    store.setCancelled(['a'], true);
    store.mergeStatus({ a: running }, 1);
    expect(useEngineStore.getState().status.a?.state).toBe('cancelled');
    store.mergeStatus({ a: { state: 'idle' } }, 1);
    store.mergeStatus({ a: { state: 'stale' } }, 1);
    expect(useEngineStore.getState().status.a?.state).toBe('cancelled');
    store.mergeStatus({ a: done }, 1);
    expect(useEngineStore.getState().status.a).toEqual(done);
    expect(useEngineStore.getState().cancelled.a).toBeUndefined();
  });
});

it('says nothing when there is nothing to forget, and forgets the nodes that are gone', () => {
  const store = useEngineStore.getState();
  store.mergeStatus({ a: done, b: done }, 1);
  const told = jest.fn();
  const off = useEngineStore.subscribe(told);
  store.prune(new Set(['a', 'b', 'c']));
  expect(told).not.toHaveBeenCalled();
  store.prune(new Set(['a']));
  off();
  expect(told).toHaveBeenCalledTimes(1);
  expect(Object.keys(useEngineStore.getState().status)).toEqual(['a']);
});
