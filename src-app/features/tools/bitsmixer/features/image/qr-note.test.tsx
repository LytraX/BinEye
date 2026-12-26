/** Read QR's node: which encoding its text is in and why, and how far its search is */
import { i18n } from '@i18n';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { READ_QR } from '@shared/tools/bitsmixer/projection/converters';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { searchLine } from '@/bitsmixer/features/nodes/status/state-line';
import { ResultStrip } from '@/bitsmixer/features/nodes/result-strip';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useQrFacts, type QrFacts } from './qr-facts';
import { QrEncodingNote } from './qr-note';

let mockFacts = '';
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () =>
      Promise.resolve({
        request: () => ({
          result: Promise.resolve({
            bytes: new TextEncoder().encode(mockFacts),
            size: mockFacts.length,
            state: 'done',
          }),
          cancel: jest.fn(),
        }),
      }),
  },
}));

registerOpTexts();

const note = (facts: QrFacts | null) =>
  render(<QrEncodingNote facts={facts} />).container.textContent;

describe('the encoding of a code’s text', () => {
  it('is named as the encoding picker names it', () => {
    expect(note({ count: 1, code: 1, rule: 'utf8', encodings: ['utf-8'] })).toBe('UTF-8');
    expect(note({ count: 1, code: 1, rule: 'mode', encodings: ['shift_jis'] })).toMatch(/JIS/i);
    expect(
      note({ count: 1, code: 1, rule: 'stated', encodings: ['utf-8', 'iso-8859-1'] })
    ).toContain(' + ');
  });

  it('says nothing where there is no text', () => {
    expect(note(null)).toBe('');
    expect(note({ count: 0 })).toBe('');
    expect(note({ count: 1, code: 1, rule: 'unknown' })).toBe('');
    expect(note({ count: 1, code: 1, rule: 'bytes' })).toBe('');
  });
});

describe('the search', () => {
  const tr = asTr(i18n.t);

  it('is a share first, then the number of the possible code', () => {
    const at = (done: number, tried: number, of: number) =>
      searchLine(tr, { done, total: 1000, search: { at: tried, of } });
    expect(at(0, 0, 0)).toBe('Searching: 0%');
    expect(at(999, 0, 0)).toBe('Searching: 99%');
    expect(at(999, 37, 1210)).toBe('Trying possible code 37 of 1,210');
  });

  it('shows on the first output, and on that one alone', () => {
    const sheet = useSheetStore.getState();
    const picture = sheet.addNode({ kind: 'input', mode: 'hex' }, { x: 0, y: 0 });
    const id = sheet.addNode({ kind: 'op', op: READ_QR }, { x: 400, y: 0 });
    sheet.connect({ node: picture, port: 'out' }, { node: id, port: 'in' });
    act(() => {
      useEngineStore.getState().setKeys({ [id]: 'k1' });
      useEngineStore.setState({
        status: { [id]: { state: 'running', done: 5, total: 10, search: { at: 0, of: 0 } } },
      });
    });
    const { container } = render(
      <>
        <ResultStrip nodeId={id} opId={READ_QR} />
        <ResultStrip nodeId={id} opId={READ_QR} port="count" />
      </>
    );
    expect(container).toHaveTextContent('Searching: 50%');
    expect(container.textContent?.match(/Searching/g)).toHaveLength(1);
  });
});

it('reads what the op says of the picture', async () => {
  mockFacts = '{"count":4,"code":2,"rule":"latin1","encodings":["iso-8859-1"]}';
  const id = useSheetStore.getState().addNode({ kind: 'op', op: READ_QR }, { x: 0, y: 0 });
  act(() => {
    useEngineStore.getState().setKeys({ [id]: 'k2' });
    useEngineStore.getState().setResult(id, {
      head: new Uint8Array([65]),
      size: 1,
      known: 1,
      state: 'done',
      key: 'k2',
    } as never);
  });
  const { result } = renderHook(() => useQrFacts(id));
  await waitFor(() => expect(result.current?.count).toBe(4));
  expect(result.current).toMatchObject({ code: 2, rule: 'latin1' });
});
