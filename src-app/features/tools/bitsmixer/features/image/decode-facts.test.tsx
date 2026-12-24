/**
 * Decode image's facts on its node: the last ones stay while the next frame is made and through a
 * refused one, and none of them outlives its file. And the rows only an animation has
 */
import '@i18n';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import { outputsShownOf, rowsShown } from '@shared/tools/bitsmixer/param-rows';
import { registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { ParamRow } from '@/bitsmixer/features/nodes/param-row';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { hasFrames, useDecodeFacts, type DecodeFacts } from './decode-facts';
import { DecodeNotes } from './decode-view';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }) },
}));

const DECODE = 'image.file.decode';
const spec = specOf(DECODE) as OpSpec;
const none = new Set<string>();

registerOpTexts();

/** What the engine says of each value, by the node's key */
const said = new Map<string, DecodeFacts | BmError>();
let node: string;
let file: string;

const setKeys = (value: string, of = 'a file') =>
  act(() => useEngineStore.setState({ keys: { [node]: value, [file]: of } }));

beforeEach(() => {
  useEngineStore.getState().reset();
  const s = useSheetStore.getState();
  s.reset();
  file = s.addNode({ kind: 'op', op: 'encode.hex.decode' }, { x: 0, y: 0 });
  node = s.addNode({ kind: 'op', op: DECODE }, { x: 300, y: 0 });
  s.connect({ node: file, port: 'out' }, { node, port: 'in' });
  said.clear();
  mockRequest.mockImplementation(() => {
    const answer = said.get(useEngineStore.getState().keys[node]);
    return {
      result: !answer
        ? new Promise(() => undefined)
        : answer instanceof BmError
          ? Promise.reject(answer)
          : Promise.resolve({ bytes: new TextEncoder().encode(JSON.stringify(answer)) }),
      cancel: jest.fn(),
    };
  });
});

const frame = (n: number): DecodeFacts => ({
  frames: 48,
  first: 1,
  frame: n,
  delay: 1,
  delayOf: 30,
});
const refused = (key: string, values: Record<string, string>) =>
  new BmError('op-error', key, { key: `${DECODE}.errors.${key}`, values });

describe('the facts of the picture', () => {
  it('stay while the next frame is made', async () => {
    said.set('one', frame(1));
    said.set('three', frame(3));
    setKeys('one');
    const { result } = renderHook(() => useDecodeFacts(node));
    await waitFor(() => expect(result.current.facts?.frame).toBe(1));
    setKeys('two');
    expect(result.current.facts?.frame).toBe(1);
    setKeys('three');
    await waitFor(() => expect(result.current.facts?.frame).toBe(3));
    expect(result.current.pick).toEqual({ first: 1, last: 48 });
  });

  it('keep the frames to pick from when one of the same file is refused', async () => {
    said.set('one', { ...frame(0), first: 0 });
    said.set('bad', refused('damagedRow', { row: '1', rows: '2', offset: '0x20' }));
    setKeys('one');
    const { result } = renderHook(() => useDecodeFacts(node));
    await waitFor(() => expect(result.current.pick).toEqual({ first: 0, last: 48 }));
    setKeys('bad');
    await waitFor(() => expect(result.current.facts).toBeNull());
    expect(result.current.pick).toEqual({ first: 0, last: 48 });
    setKeys('bad', 'another file');
    await waitFor(() => expect(result.current.pick).toBeNull());
  });

  it('take the count from the refusal of a frame that isn’t there', async () => {
    said.set('sixty', refused('noFrame', { frame: '60', count: '48' }));
    setKeys('sixty');
    const { result } = renderHook(() => useDecodeFacts(node));
    await waitFor(() => expect(result.current.pick).toEqual({ first: 1, last: 48 }));
    expect(hasFrames({ first: 1, last: 1 })).toBe(false);
    expect(hasFrames({ first: 0, last: 1 })).toBe(true);
  });

  it('go with the wire', async () => {
    said.set('one', frame(1));
    setKeys('one');
    const { result } = renderHook(() => useDecodeFacts(node));
    await waitFor(() => expect(result.current.facts).not.toBeNull());
    await act(async () => {
      useSheetStore.getState().disconnect({ node, port: 'in' });
      await Promise.resolve();
    });
    expect(result.current).toEqual({ facts: null, pick: null });
  });
});

describe('the rows of a file with one picture', () => {
  const outputs = (many: boolean, wired = none) =>
    outputsShownOf(spec, defaultParams(spec), wired, many).map(p => p.id);

  it('have none of an animation’s, but what is set or wired', () => {
    expect(rowsShown(spec, defaultParams(spec), none)).toEqual(['keepRows']);
    expect(rowsShown(spec, defaultParams(spec), none, true)).toEqual(['frame', 'take', 'keepRows']);
    expect(rowsShown(spec, { ...defaultParams(spec), frame: 7 }, none)).toEqual([
      'frame',
      'keepRows',
    ]);
    expect(rowsShown(spec, defaultParams(spec), new Set(['frame']))).toEqual(['frame', 'keepRows']);
    expect(outputs(false)).toEqual(['image', 'palette']);
    expect(outputs(false, new Set(['delay']))).toEqual(['image', 'palette', 'delay']);
    expect(outputs(true)).toEqual(['image', 'palette', 'frames', 'delay']);
  });

  it('draws the frame out of how many, and alone while that isn’t known', () => {
    const param = spec.params.find(p => p.id === 'frame') as OpSpec['params'][number];
    const row = { nodeId: 'n1', opId: DECODE, param, value: 7, wiredFrom: null };
    const { container, rerender } = render(<ParamRow {...row} pick={{ first: 1, last: 48 }} />);
    expect(container.textContent).toContain('/ 48');
    expect(container.textContent).not.toContain('..');
    rerender(<ParamRow {...row} />);
    expect(container.textContent).not.toContain('/');
    expect(container.textContent).not.toContain('2147483647');
  });
});

it('says what isn’t applied, and the rows kept of a damaged file', () => {
  const facts: DecodeFacts = {
    frames: 1,
    first: 1,
    profile: 'Display P3',
    gamma: '0.45455',
    orientation: 6,
    rows: 1511,
    of: 3024,
    damage: {
      key: `${DECODE}.errors.endsInRow`,
      values: { row: '1512', rows: '3024', offset: '0x1A2F40' },
    },
  };
  render(<DecodeNotes opId={DECODE} facts={facts} />);
  expect(
    screen.getByText('Not applied: Display P3, gamma 0.45455, Exif orientation 6')
  ).toBeInTheDocument();
  expect(
    screen.getByText('1,511 rows kept. The data ends in row 1,512 of 3,024, at offset 0x1A2F40')
  ).toBeInTheDocument();
});
