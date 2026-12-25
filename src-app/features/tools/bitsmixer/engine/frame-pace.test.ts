import type { BmEdit, BmGraph } from '@shared/tools/bitsmixer/client/types';
import { FramePace, pictureReading } from './frame-pace';

const GRAPH = {
  nodes: {
    d: { type: 'op', op: 'image.file.decode', params: {} },
    x: { type: 'op', op: 'bytes.range.slice', params: {} },
  },
  wires: [],
} as unknown as BmGraph;
const set = (node: string, param: string): BmEdit =>
  ({ setParam: { node, param, value: 2 } }) as unknown as BmEdit;
const frame = set('d', 'frame');

let now = 0;
beforeEach(() => {
  now = 10_000;
  jest.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => jest.restoreAllMocks());

describe('FramePace', () => {
  it('lets the first frame go, and the next once the one under way is drawn', () => {
    let busy = false;
    const pace = new FramePace(() => busy);
    expect(pace.hold([frame], GRAPH)).toBeNull();
    // The views haven't asked yet
    now += 20;
    expect(pace.hold([frame], GRAPH)).not.toBeNull();
    busy = true;
    now += 60;
    expect(pace.hold([frame], GRAPH)).not.toBeNull();
    // Made, and a view reads its picture
    busy = false;
    const over = pictureReading('d');
    expect(pace.hold([frame], GRAPH)).not.toBeNull();
    over();
    expect(pace.hold([frame], GRAPH)).toBeNull();
  });

  it('gives a frame up after a second', () => {
    const pace = new FramePace(() => true);
    expect(pace.hold([frame], GRAPH)).toBeNull();
    now += 999;
    expect(pace.hold([frame], GRAPH)).not.toBeNull();
    now += 1;
    expect(pace.hold([frame], GRAPH)).toBeNull();
  });

  it('holds nothing but Decode image’s frame', () => {
    const pace = new FramePace(() => true);
    expect(pace.hold([frame], GRAPH)).toBeNull();
    expect(pace.hold([set('d', 'take')], GRAPH)).toBeNull();
    expect(pace.hold([set('x', 'frame')], GRAPH)).toBeNull();
    expect(pace.hold([{ removeNode: 'd' } as unknown as BmEdit], GRAPH)).toBeNull();
  });

  it('counts each view that reads, however often one says it is over', () => {
    const pace = new FramePace(() => false);
    const [one, two] = [pictureReading('d'), pictureReading('d')];
    expect(pace.hold([frame], GRAPH)).toBeNull();
    now += 100;
    one();
    one();
    expect(pace.hold([frame], GRAPH)).not.toBeNull();
    two();
    expect(pace.hold([frame], GRAPH)).toBeNull();
  });
});
