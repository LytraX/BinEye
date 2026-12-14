import '@i18n';
import {
  chainWith,
  instanceOf,
  openInStores,
  sheetWith,
  wire,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { setPortType } from './chain-port-type';

const fromInput = () =>
  useSheetStore
    .getState()
    .edges.filter(e => e.from.node === 'a')
    .map(e => e.to.node);

it('a Chain input’s new type takes its wires that don’t fit, and none of a newer node', () => {
  const chain = chainWith();
  const input = {
    id: 'a',
    type: 'chainInput',
    port: 'i9',
    name: 'A',
    valueType: 'bytes',
    order: 0,
  };
  const newer = instanceOf(chain, { id: 'new', kindVersion: 2 });
  openInStores(sheetWith([newer], [wire('in', 'new', 'i1')], [chain]));
  // A Chain input is only in a chain's definition: here it stands in the sheet that is open
  const { nodes, edges } = useSheetStore.getState();
  useSheetStore.setState({
    nodes: [...nodes, { id: 'a', kind: 'chainInput', x: 0, y: 0, raw: input } as never],
    edges: [...edges, wire('a', 'new', 'i1')],
  });
  const before = useSheetStore.getState().edges;
  setPortType('a', 'record');
  expect(fromInput()).toEqual(['new']);
  expect(useSheetStore.getState().edges).toEqual(before);
});
