/**
 * Decode image's facts on its node: the last ones stay while the next frame is made and through a
 * refused one, and none of them outlives its file. And the rows only an animation has
 */
import '@i18n';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { defaultParams } from '@shared/tools/bitsmixer/projection/op-defaults';
import { outputsShownOf, rowsShown } from '@shared/tools/bitsmixer/param-rows';
import { errorText, registerOpTexts, specOf } from '@shared/tools/bitsmixer/ops';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { ParamRow } from '@/bitsmixer/features/nodes/param-row';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { DecodeFacts } from '@shared/tools/bitsmixer/decode-facts';
import { hasFrames, useDecodeFacts } from './decode-facts';
import { DecodeNotes, DecodeView, OrientationNote } from './decode-view';

const mockRequest = jest.fn();
const mockToCome = jest.fn(() => ({}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: {
    ensureClient: () => Promise.resolve({ request: mockRequest }),
    keysToCome: () => mockToCome(),
  },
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

  it('take the numbers from the refusal of a frame that isn’t there', async () => {
    said.set('sixty', refused('noFrame', { first: '0', last: '48' }));
    setKeys('sixty');
    const { result } = renderHook(() => useDecodeFacts(node));
    await waitFor(() => expect(result.current.pick).toEqual({ first: 0, last: 48 }));
    expect(hasFrames({ first: 1, last: 1, still: true })).toBe(false);
    expect(hasFrames({ first: 0, last: 1 })).toBe(true);
  });

  it('know one frame that is a part of its canvas from a picture that is all there is', async () => {
    said.set('part', { frames: 1, first: 1, frame: 1, x: 1, y: 2, width: 4, height: 3 });
    said.set('whole', { frames: 1, first: 1, colours: 4 });
    said.set('second', refused('onePicture', {}));
    said.set('second of a part', refused('oneFrame', {}));
    setKeys('part');
    const { result } = renderHook(() => useDecodeFacts(node));
    await waitFor(() => expect(result.current.facts).not.toBeNull());
    expect(hasFrames(result.current.pick)).toBe(true);
    setKeys('whole', 'another file');
    await waitFor(() => expect(result.current.facts?.colours).toBe(4));
    expect(hasFrames(result.current.pick)).toBe(false);
    setKeys('second', 'a third');
    await waitFor(() => expect(result.current.pick?.last).toBe(1));
    expect(hasFrames(result.current.pick)).toBe(false);
    setKeys('second of a part', 'a fourth');
    await waitFor(() => expect(hasFrames(result.current.pick)).toBe(true));
    expect(result.current.pick).toEqual({ first: 1, last: 1 });
  });

  it('say that a file is refused for its damage, and not for what it asks for', () => {
    const { result } = renderHook(() => useDecodeFacts(node));
    const fails = (key: string) => {
      const error = { key: `${DECODE}.errors.${key}`, values: {} };
      act(() => useEngineStore.setState({ results: { [node]: { error } as never } }));
      return result.current.damaged;
    };
    for (const key of ['endsInRow', 'damagedRow', 'badIndex', 'checksum', 'fileEnds', 'notChunk'])
      expect([key, fails(key)]).toEqual([key, true]);
    for (const key of [
      'noData',
      'pastRow',
      'pastPicture',
      'endsInScan',
      'damagedScan',
      'badSegment',
    ])
      expect([key, fails(key)]).toEqual([key, true]);
    for (const key of ['oneFrame', 'tooLarge', 'packing', 'mask', 'arithmetic', 'inks'])
      expect([key, fails(key)]).toEqual([key, false]);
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
    expect(result.current).toEqual({ facts: null, pick: null, file: null });
  });

  it('are there at once on a sheet shown again, by the value and not by the node', async () => {
    said.set('kept', { ...frame(5), profile: 'Display P3' });
    setKeys('kept', 'the ball');
    const first = renderHook(() => useDecodeFacts(node));
    await waitFor(() => expect(first.result.current.facts?.frame).toBe(5));
    first.unmount();
    act(() => useEngineStore.setState({ keys: {} }));
    mockToCome.mockReturnValue({ [node]: 'kept', [file]: 'the ball' });
    expect(renderHook(() => useDecodeFacts(node)).result.current.facts?.frame).toBe(5);
    // Another frame of the same file: its frames, and what the file says
    mockToCome.mockReturnValue({ [node]: 'not made yet', [file]: 'the ball' });
    expect(renderHook(() => useDecodeFacts(node)).result.current).toMatchObject({
      facts: null,
      pick: { first: 1, last: 48 },
      file: { profile: 'Display P3' },
    });
    mockToCome.mockReturnValue({ [node]: 'kept?', [file]: 'another' });
    expect(renderHook(() => useDecodeFacts(node)).result.current.pick).toBeNull();
    mockToCome.mockReturnValue({});
  });
});

describe('the rows of a file with one picture', () => {
  const outputs = (many: boolean, wired = none, oriented = false) =>
    outputsShownOf(spec, defaultParams(spec), wired, many, oriented).map(p => p.id);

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
    expect(outputs(true)).toEqual(['image', 'all', 'palette', 'frames', 'delay', 'delays']);
    expect(outputs(false, new Set(['all']))).toEqual(['image', 'all', 'palette']);
    expect(outputs(false, none, true)).toEqual(['image', 'palette', 'orientation']);
    expect(outputs(false, new Set(['orientation']))).toEqual(['image', 'palette', 'orientation']);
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

  it('steps nowhere when there is none', () => {
    const param = spec.params.find(p => p.id === 'frame') as OpSpec['params'][number];
    const row = { nodeId: 'n1', opId: DECODE, param, value: 2, wiredFrom: null };
    const { container, rerender } = render(<ParamRow {...row} pick={{ first: 1, last: 0 }} />);
    const [back, on] = container.querySelectorAll('button');
    expect(back).toBeDisabled();
    expect(on).toBeDisabled();
    expect(container.textContent).not.toContain('/');
    rerender(<ParamRow {...row} pick={{ first: 1, last: null }} />);
    expect(back).toBeEnabled();
    expect(on).toBeEnabled();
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
  render(<DecodeNotes opId={DECODE} facts={facts} file={facts} />);
  expect(
    screen.getByText('Not applied: Display P3, gamma 0.45455, turned right by 90°')
  ).toBeInTheDocument();
  expect(
    screen.getByText('1,511 rows kept. The data ends in row 1,512 of 3,024, at offset 0x1A2F40')
  ).toBeInTheDocument();
});

it('says each way a picture is stored turned', () => {
  const lines = ([1, 2, 3, 4, 5, 6, 7, 8] as const).map(orientation => {
    const facts: DecodeFacts = { frames: 1, first: 1, orientation };
    const { container, unmount } = render(<DecodeNotes opId={DECODE} facts={facts} file={facts} />);
    const text = container.textContent;
    unmount();
    return text;
  });
  expect(lines).toEqual([
    '',
    'Not applied: mirrored',
    'Not applied: turned by 180°',
    'Not applied: flipped top to bottom',
    'Not applied: mirrored and turned left by 90°',
    'Not applied: turned right by 90°',
    'Not applied: mirrored and turned right by 90°',
    'Not applied: turned left by 90°',
  ]);
});

it('says beside the orientation’s number what sets the picture upright', () => {
  const said = (orientation?: DecodeFacts['orientation']) => {
    const file: DecodeFacts = { frames: 1, first: 1, ...(orientation && { orientation }) };
    const { container, unmount } = render(<OrientationNote file={file} />);
    const text = container.textContent;
    unmount();
    return text;
  };
  expect(([1, 2, 3, 4, 5, 6, 7, 8] as const).map(said)).toEqual([
    'upright',
    'mirror',
    'turn by 180°',
    'flip top to bottom',
    'mirror, then turn left by 90°',
    'turn right by 90°',
    'mirror, then turn right by 90°',
    'turn left by 90°',
  ]);
  expect(said()).toBe('upright');
});

it('leaves out an sRGB profile, whose colours are shown as they are', () => {
  const said = (profile: string, rest: Partial<DecodeFacts> = {}) => {
    const facts: DecodeFacts = { frames: 1, first: 1, profile, ...rest };
    const { container, unmount } = render(<DecodeNotes opId={DECODE} facts={facts} file={facts} />);
    const text = container.textContent;
    unmount();
    return text;
  };
  for (const name of ['sRGB', 'sRGB built-in', 'sRGB IEC61966-2.1']) expect(said(name)).toBe('');
  expect(said('sRGB', { orientation: 3 })).toBe('Not applied: turned by 180°');
  for (const name of ['sRGB linear', 'Display P3', 'Adobe RGB (1998)', 'Not sRGB'])
    expect(said(name)).toBe(`Not applied: ${name}`);
});

it('says what a BMP has that its pixels don’t show', () => {
  const facts: DecodeFacts = { frames: 1, first: 1, colours: 16, spare: 4, skipped: 1200 };
  const { rerender } = render(<DecodeNotes opId={DECODE} facts={facts} file={facts} />);
  expect(screen.getByText('The fourth byte of each pixel isn’t used')).toBeInTheDocument();
  expect(screen.getByText('1,200 left-out pixels have colour 0')).toBeInTheDocument();
  rerender(<DecodeNotes opId={DECODE} facts={facts} file={{ ...facts, spare: 1 }} />);
  expect(screen.getByText('The first byte of each pixel isn’t used')).toBeInTheDocument();
});

it('says what a JPEG has besides its pixels', () => {
  const facts: DecodeFacts = { frames: 1, first: 1, coarse: true, pictures: 1 };
  const { rerender } = render(<DecodeNotes opId={DECODE} facts={facts} file={facts} />);
  expect(screen.getByText('The file stops before its finest details')).toBeInTheDocument();
  expect(screen.getByText('One more picture in the file isn’t read')).toBeInTheDocument();
  expect(screen.queryByText('The file’s end mark is missing')).toBeNull();
  rerender(<DecodeNotes opId={DECODE} facts={{ ...facts, noEnd: true }} file={facts} />);
  expect(screen.getByText('The file’s end mark is missing')).toBeInTheDocument();
  rerender(<DecodeNotes opId={DECODE} facts={null} file={{ ...facts, pictures: 3 }} />);
  expect(screen.getByText('3 more pictures in the file aren’t read')).toBeInTheDocument();
});

it('says that the end of a file is empty', () => {
  const facts: DecodeFacts = { frames: 1, first: 1 };
  const text = 'The file’s end is empty. The last rows may be missing';
  const { rerender } = render(<DecodeNotes opId={DECODE} facts={facts} file={facts} />);
  expect(screen.queryByText(text)).toBeNull();
  rerender(<DecodeNotes opId={DECODE} facts={{ ...facts, emptyEnd: true }} file={facts} />);
  expect(screen.getByText(text)).toBeInTheDocument();
});

it('writes the thousands of a size, also of one below zero', () => {
  const values = { width: '-70000', height: '5000' };
  expect(errorText({ key: `${DECODE}.errors.badSize`, values }, DECODE)).toBe(
    'The file says -70,000 × 5,000, which no picture can be'
  );
});

it('says when Keep damaged has nothing to keep', () => {
  render(<DecodeNotes opId={DECODE} facts={null} file={null} nothingKept />);
  expect(screen.getByText('No rows are sure to be right')).toBeInTheDocument();
});

it('has two lines for every frame, and for one that is refused', () => {
  const state = { pick: { first: 0, last: 48 }, file: null };
  const lines = (facts: DecodeFacts | null) => {
    const { container, unmount } = render(
      <DecodeView nodeId={node} opId={DECODE} state={{ ...state, facts }} />
    );
    const said = [...container.querySelectorAll('[data-bm-frame-line] > div')].map(
      line => line.textContent
    );
    unmount();
    return said;
  };
  const place = { width: 60, height: 60, x: 99, y: 105 };
  expect(lines({ ...frame(7), ...place, colours: 256 })).toEqual([
    '33.33 ms · 1/30 s · 256 colours',
    '60 × 60 at 99, 105',
  ]);
  expect(
    lines({ ...frame(7), ...place, delay: 80, delayOf: 1000, colours: 64, own: true })
  ).toEqual(['80 ms · own palette, 64 colours', '60 × 60 at 99, 105']);
  const { delay: _, delayOf: __, ...outside } = frame(0);
  expect(lines({ ...outside, ...place })).toEqual(['Not in the animation', '60 × 60 at 99, 105']);
  expect(lines(null)).toEqual(['', '']);
});
