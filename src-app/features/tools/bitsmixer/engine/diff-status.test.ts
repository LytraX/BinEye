import '@i18n';
import type { BmGraph, BmNodeStatus } from '@shared/tools/bitsmixer/client/types';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { clearGoneDiffs, diffMonitorStatus, shownNodes } from './runtime';

beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
});

const status = (state: BmNodeStatus['state']): BmNodeStatus => ({ state });
const nodesOf = (ids: string[]) =>
  Object.fromEntries(ids.map(id => [id, { type: 'op', op: 'x', params: {} }]));

describe('a Diff monitor’s status', () => {
  it('is its diffs’ own, the one at work first', () => {
    const of = (given: Record<string, BmNodeStatus>) =>
      diffMonitorStatus('d', id => given[id])?.state ?? null;
    // In Auto one diff is gated off (done at once) while the other runs
    expect(of({ 'd~diff': status('done'), 'd~bytes': status('running') })).toBe('running');
    expect(of({ 'd~diff': status('error'), 'd~bytes': status('done') })).toBe('error');
    expect(of({ 'd~bytes': status('cancelled') })).toBe('cancelled');
    expect(of({ 'd~a~detect': status('running') })).toBeNull();
  });

  it('clears when its diffs leave the graph (an input unwired mid-run), and only then', () => {
    const d = useSheetStore.getState().addNode({ kind: 'monitor.diff' }, { x: 0, y: 0 });
    const running = status('running');
    useEngineStore.setState({
      status: { [d]: running, [`${d}~diff`]: running, other: running },
      runningSince: { [d]: 1, [`${d}~diff`]: 1 },
      cancelled: {},
    });
    const graph = (ids: string[]) => nodesOf(ids);
    // Still in the graph: its ring stays
    clearGoneDiffs(graph([`${d}~diff`, `${d}~pick`]));
    expect(useEngineStore.getState().status[d]).toBe(running);
    // Unwired: no diff in the graph, the ring and the run's start go; other nodes keep theirs
    clearGoneDiffs(graph(['other']));
    const s = useEngineStore.getState();
    expect(s.status[d]).toBeUndefined();
    expect(s.status[`${d}~diff`]).toBeUndefined();
    expect(s.runningSince[d]).toBeUndefined();
    expect(s.status.other).toBe(running);
  });

  it('drops the diff that left the graph, so the one that stayed decides', () => {
    const d = useSheetStore.getState().addNode({ kind: 'monitor.diff' }, { x: 0, y: 0 });
    const cases: [string, BmNodeStatus['state'], string, BmNodeStatus['state']][] = [
      // Lines refused, then Bytes picked and done
      [`${d}~diff`, 'error', `${d}~bytes`, 'done'],
      // Bytes cancelled, then Lines picked and done
      [`${d}~bytes`, 'cancelled', `${d}~diff`, 'done'],
    ];
    for (const [old, was, kept, now] of cases) {
      useEngineStore.getState().reset();
      useEngineStore.setState({
        status: { [d]: status(was), [old]: status(was), [kept]: status(now) },
        cancelled: was === 'cancelled' ? { [d]: true, [old]: true } : {},
      });
      clearGoneDiffs(nodesOf([kept, `${d}~pick`]));
      const s = useEngineStore.getState();
      expect(s.status[old]).toBeUndefined();
      expect(s.cancelled[d]).toBeUndefined();
      expect(s.status[d]?.state).toBe(now);
    }
  });

  it('inside an instance, clears by the version shown’s nodes', () => {
    const d = useSheetStore.getState().addNode({ kind: 'monitor.diff' }, { x: 0, y: 0 });
    const running = status('running');
    useEngineStore.setState({
      status: { [d]: running, [`${d}~diff`]: running },
      runningSince: { [d]: 1, [`${d}~diff`]: 1 },
      cancelled: {},
    });
    const inner = { hash: 'sha256:inner' };
    const graph = (ids: string[]) =>
      ({
        nodes: nodesOf([`${d}~diff`]),
        wires: [],
        chains: { [inner.hash]: { nodes: nodesOf(ids) } },
      }) as unknown as BmGraph;
    const scope = { prefix: 'n5/', inner } as unknown as Parameters<typeof shownNodes>[1];
    // The tab's own nodes still have an id like it: only the definition's count
    clearGoneDiffs(shownNodes(graph([`${d}~diff`]), scope) ?? {});
    expect(useEngineStore.getState().status[d]).toBe(running);
    // Unwired inside the definition: its diff left the version's nodes
    clearGoneDiffs(shownNodes(graph(['other']), scope) ?? {});
    expect(useEngineStore.getState().status[d]).toBeUndefined();
    expect(useEngineStore.getState().runningSince[d]).toBeUndefined();
  });
});
