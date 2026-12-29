/**
 * A parameter whose wire brings nothing: the node waits and says which parameter it is, and never
 * says that the wire's value is used.
 */
import '@i18n';
import { render } from '@testing-library/react';
import { registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import { missingInput } from '@/bitsmixer/stores/ports';
import { emptyInlineSource } from '@/bitsmixer/stores/source-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { nodePortHover } from './port-hover';
import { ParamRow } from './param-row';
import { ResultStrip } from './result-strip';

const XOR = 'bits.logic.xor';

beforeAll(() => registerOpTexts());
beforeEach(() => useSheetStore.getState().reset());

it('names the parameter on the strip and on the port', () => {
  const store = useSheetStore.getState();
  const at = { x: 0, y: 0 };
  const input = store.addNode({ kind: 'input' }, at);
  const source = emptyInlineSource('text');
  useSheetStore.setState(s => ({
    nodes: s.nodes.map(n => (n.id === input ? ({ ...n, source } as typeof n) : n)),
  }));
  const file = store.addNode({ kind: 'file' }, at);
  const xor = store.addNode({ kind: 'op', op: XOR }, at);
  store.setParam(xor, 'key', { hex: '01' });
  const wire = (from: string, port: string) =>
    store.connect({ node: from, port: 'out' }, { node: xor, port });
  expect(wire(input, 'in')).toBe(true);
  expect(missingInput(useSheetStore.getState(), xor)).toBeNull();
  expect(nodePortHover(useSheetStore.getState(), xor, 'key', true)).toBeUndefined();
  expect(wire(file, 'key')).toBe(true);
  const sheet = useSheetStore.getState();
  expect(missingInput(sheet, xor)).toBe('key');
  const { container } = render(<ResultStrip nodeId={xor} opId={XOR} />);
  expect(container.textContent).toBe('no input: Key');
  const key = specOf(XOR)?.params.find(p => p.id === 'key');
  if (!key) throw new Error('no key');
  const row = render(
    <ParamRow
      nodeId={xor}
      opId={XOR}
      param={key}
      value={{ hex: '01' }}
      form={undefined}
      wiredFrom={file}
    />
  );
  expect(row.container.textContent).toBe('Keyno value');
  expect(nodePortHover(sheet, xor, 'key')).toContain('Wired from File, which has no value.');
  expect(nodePortHover(sheet, xor, 'key', true)).toBe('Wired from File, which has no value.');
});
