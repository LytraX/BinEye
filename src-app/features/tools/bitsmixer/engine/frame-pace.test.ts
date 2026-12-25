import type { BmChain, BmEdit, BmGraph } from '@shared/tools/bitsmixer/client/types';
import { FramePace, pictureReading } from './frame-pace';
import { diffGraphs } from './graph-glue';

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
    // The views don't know of it yet, however long the engine takes to answer
    now += 200;
    expect(pace.hold([frame], GRAPH)).not.toBeNull();
    pace.told();
    // They haven't asked yet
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
    expect(pace.hold([{ removeNode: 'd' }], GRAPH)).toBeNull();
  });

  it('counts each view that reads, however often one says it is over', () => {
    const pace = new FramePace(() => false);
    const [one, two] = [pictureReading('d'), pictureReading('d')];
    expect(pace.hold([frame], GRAPH)).toBeNull();
    pace.told();
    now += 100;
    one();
    one();
    expect(pace.hold([frame], GRAPH)).not.toBeNull();
    two();
    expect(pace.hold([frame], GRAPH)).toBeNull();
  });

  describe('inside an opened chain', () => {
    /** A chain in a chain: c/i/d is Decode image, whose frame changes the version of both */
    const at = (frame: number | null, take = 'drawn'): BmGraph => {
      const v = `${frame}${take}`;
      const chain = (id: string, nodes: BmChain['nodes']): BmChain => ({
        id,
        nodes,
        wires: [],
        outputs: [{ port: 'out', from: 'd.out', valueType: 'bytes' }],
        params: [],
      });
      const params = { ...(frame !== null && { frame }), take };
      return {
        nodes: { c: { type: 'chain', chain: `outer${v}`, params: {} }, x: GRAPH.nodes.x },
        wires: [{ from: 'x.out', to: 'c.in' }],
        chains: {
          [`outer${v}`]: chain('o', { i: { type: 'chain', chain: `inner${v}`, params: {} } }),
          [`inner${v}`]: chain('i', { d: { type: 'op', op: 'image.file.decode', params } }),
        },
      };
    };
    const from = (frame: number | null, to: BmGraph) =>
      [diffGraphs(at(frame), to), at(frame)] as const;

    it('waits for the frame under way too, known by its path', () => {
      const busy = jest.fn((path: string) => path === 'c/i/d');
      const pace = new FramePace(busy);
      expect(pace.hold(...from(null, at(2)))).toBeNull();
      pace.told();
      now += 100;
      expect(pace.hold(...from(2, at(3)))).not.toBeNull();
      busy.mockReturnValue(false);
      const over = pictureReading('c/i/d');
      expect(pace.hold(...from(2, at(4)))).not.toBeNull();
      over();
      expect(pace.hold(...from(2, at(5)))).toBeNull();
    });

    it('sends any other change at once', () => {
      const pace = new FramePace(() => true);
      expect(pace.hold(...from(1, at(2)))).toBeNull();
      pace.told();
      now += 100;
      expect(pace.hold(...from(2, at(3)))).not.toBeNull();
      expect(pace.hold(...from(2, at(3, 'stored')))).toBeNull();
      const more = at(3);
      more.nodes.y = GRAPH.nodes.x;
      expect(pace.hold(...from(2, more))).toBeNull();
    });
  });
});
