/**
 * A number parameter's field with prefixes: typed in its decimal base, `0x…` is read,
 * stored and its base chip turns to 16 (kept in the node's forms); xxHash's seed, a text number
 * (an int to 2^64 − 1), takes 0xFFFFFFFFFFFFFFFF exactly through BigInt and refuses one more;
 * 0b and 0o keep their bases through a save and a load.
 */
import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { createManifest, parseManifest, serializeManifest } from '@shared/format/bitsmixer';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { nodeFromDoc } from '@shared/tools/bitsmixer/projection/document-sheet';
import { nodeToDoc } from '@/bitsmixer/features/document/manifest-glue';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { NumberParamField } from './number-param-field';

function opNode(id: string) {
  const n = useSheetStore.getState().nodes.find(x => x.id === id);
  if (n?.kind !== 'op') throw new Error('no op node');
  return n;
}

function Field({ id, param }: { id: string; param: string }) {
  const node = useSheetStore(s => s.nodes.find(x => x.id === id));
  if (node?.kind !== 'op') return null;
  const p = specOf(node.op)?.params.find(q => q.id === param);
  if (!p) return null;
  return (
    <div data-testid="host">
      <NumberParamField
        nodeId={id}
        param={p}
        value={node.params[param]}
        form={node.forms?.[param]}
        locked={false}
      />
    </div>
  );
}

const root = () => document.querySelector('[data-testid=host]') as HTMLElement;
const view = () =>
  root().querySelector('[data-bm-number-param]')?.firstElementChild
    ?.firstElementChild as HTMLElement;
const typeIn = (text: string) => {
  fireEvent.click(view());
  const editor = root().querySelector('textarea') as HTMLTextAreaElement;
  act(() => editor.focus());
  fireEvent.change(editor, { target: { value: text } });
  fireEvent.keyDown(editor, { key: 'Enter' });
};

describe('a number parameter’s prefixes', () => {
  beforeEach(() => useSheetStore.getState().reset());

  it('takes xxHash’s largest seed as 0xFFFFFFFFFFFFFFFF typed in decimal, and refuses one more', () => {
    const id = useSheetStore
      .getState()
      .addNode({ kind: 'op', op: 'hash.xxhash.digest' }, { x: 0, y: 0 });
    render(<Field id={id} param="seed" />);
    typeIn('0xFFFFFFFFFFFFFFFF');
    expect(opNode(id).params.seed).toBe('0xffffffffffffffff');
    expect(opNode(id).forms).toEqual({ seed: 'hex' });
    expect(root().textContent).toContain('BASE 16');
    typeIn('0x10000000000000000');
    expect(opNode(id).params.seed).toBe('0xffffffffffffffff');
  });

  it('reads 0x400 in a byte parameter as 1024 (1 KiB)', () => {
    const id = useSheetStore
      .getState()
      .addNode({ kind: 'op', op: 'bytes.range.slice' }, { x: 0, y: 0 });
    render(<Field id={id} param="length" />);
    typeIn('0x400');
    expect(opNode(id).params.length).toBe(1024);
    expect(opNode(id).forms).toEqual({ length: 'hex' });
    expect(root().querySelector('[data-size-hint]')?.getAttribute('data-size-hint')).toBe('1 KiB');
  });

  it('keeps 0b’s and 0o’s bases through a save and a load', () => {
    const id = useSheetStore
      .getState()
      .addNode({ kind: 'op', op: 'bytes.range.slice' }, { x: 0, y: 0 });
    render(<Field id={id} param="start" />);
    typeIn('0b1010');
    expect(opNode(id).params.start).toBe(10);
    expect(opNode(id).forms).toEqual({ start: 'bin' });
    // Through the document's own parser, as a saved file is opened
    const m = createManifest('doc-150');
    m.sheets[0].nodes = [nodeToDoc(opNode(id))];
    const parsed = parseManifest(serializeManifest(m));
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
    const back = nodeFromDoc(parsed.manifest.sheets[0].nodes[0]);
    expect(back.kind === 'op' && back.forms).toEqual({ start: 'bin' });
    typeIn('0o17');
    expect(opNode(id).params.start).toBe(15);
    expect(opNode(id).forms).toEqual({ start: 'oct' });
  });
});
