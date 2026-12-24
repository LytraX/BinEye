import { parseManifest } from '../bitsmixer/parse';
import { cleanFrameTitle, framesToDoc, readFrames, FRAMES_MAX, NO_FRAMES } from './frames';
import { parseDocument, serializeDocument } from '../words';
import { fromManifest, toManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';

const good = { id: 'f1', title: 'Header', colour: 'c3', x: 10, y: -20.5, width: 300, height: 200 };
/** What a document could hold in the place of a frame, none of it one */
const DAMAGED: unknown[] = [
  null,
  7,
  'f2',
  [],
  {},
  { ...good, id: '' },
  { ...good, id: 'a b' },
  { ...good, id: 5 },
  { ...good, id: 'f2', x: '10' },
  { ...good, id: 'f2', y: null },
  { ...good, id: 'f2', width: 0 },
  { ...good, id: 'f2', height: -80 },
  { ...good, id: 'f2', width: 1e300 },
  { id: 'f2', x: 0, y: 0 },
];
/** What could be there in the place of the list */
const NO_LISTS: unknown[] = [null, 5, 'frames', {}, { 0: good }];

describe('reading the list', () => {
  it('leaves out what is no frame, and reads the rest', () => {
    expect(readFrames([...DAMAGED, good, { ...good, x: 99 }])).toEqual([good]);
    for (const value of [undefined, ...NO_LISTS, DAMAGED])
      expect(readFrames(value)).toBe(NO_FRAMES);
  });

  it('takes a frame whose look can’t be read, or is too small', () => {
    expect(
      readFrames([{ id: 'a', title: 5, x: 0, y: 0, width: 1, height: 1, later: { any: [1] } }])
    ).toEqual([
      { id: 'a', colour: 'c1', x: 0, y: 0, width: 120, height: 80, extra: { later: { any: [1] } } },
    ]);
  });

  it('keeps a colour and the fields of a newer BinEye', () => {
    const newer = { ...good, colour: 'c99', locked: true };
    expect(framesToDoc(readFrames([newer]))).toEqual({ frames: [newer] });
  });

  it('holds to the limits', () => {
    const many = Array.from({ length: FRAMES_MAX + 5 }, (_, k) => ({ ...good, id: `f${k}` }));
    expect(readFrames(many)).toHaveLength(FRAMES_MAX);
    expect(readFrames([{ ...good, title: '😀'.repeat(300) }])[0].title).toBe('😀'.repeat(200));
    expect(cleanFrameTitle('  one\r\n\ttwo\u2028 ')).toBe('one two');
  });

  it('writes no field without frames', () => {
    expect(framesToDoc(NO_FRAMES)).toEqual({});
    expect(framesToDoc(undefined)).toEqual({});
  });
});

const bitsmixer = (frames: unknown) => ({
  tool: 'bitsmixer',
  version: 1,
  id: 'd',
  sheets: [
    { id: 's', displayName: 'S', zoom: 1, pan: { x: 0, y: 0 }, nodes: [], edges: [], frames },
  ],
  sources: [],
});
const words = (frames: unknown) => ({
  tool: 'words',
  version: 2,
  sheets: [
    {
      id: 's',
      displayName: 'S',
      type: 'calculator',
      zoom: 1,
      pan: { x: 0, y: 0 },
      nodes: [],
      edges: [],
      frames,
    },
  ],
});

/** The frames a document of either tool has after it's read and written */
const written = {
  bitsmixer(frames: unknown) {
    const read = parseManifest(bitsmixer(frames));
    if (!read.success) throw new Error(read.error.code);
    const { sheets, activeSheet, sources } = fromManifest(read.manifest);
    return toManifest(read.manifest, sheets, activeSheet, sources).sheets[0];
  },
  words(frames: unknown) {
    const read = parseDocument(JSON.stringify(words(frames)));
    if (!read.success) throw new Error(read.error.code);
    return JSON.parse(serializeDocument(read.document)).sheets[0];
  },
};

describe.each(['bitsmixer', 'words'] as const)('a %s document', tool => {
  it('has its frames back', () => {
    expect(written[tool]([good]).frames).toEqual([good]);
  });

  it('opens whatever its frames hold', () => {
    for (const value of [...NO_LISTS, DAMAGED])
      expect(Object.keys(written[tool](value))).not.toContain('frames');
    expect(written[tool]([...DAMAGED, good]).frames).toEqual([good]);
  });
});
