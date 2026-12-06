import '@i18n';
import type { BmGraph, BmNodeStatus } from '@shared/tools/bitsmixer/client/types';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { clearGoneDiffs, diffMonitorStatus } from './runtime';

beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
});

const status = (state: BmNodeStatus['state']): BmNodeStatus => ({ state });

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
    const graph = (ids: string[]): BmGraph =>
      ({
        nodes: Object.fromEntries(ids.map(id => [id, { type: 'op', op: 'x', params: {} }])),
        wires: [],
      }) as unknown as BmGraph;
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
});
