/**
 * What the walker makes of an element, of every kind it reads, on a page laid out by hand
 * (`layout-test-utils.ts`): what a box cuts, where a line ends in `…`, the lines of a text area,
 * pictures, generated boxes.
 */
import { registerCanvasExport } from './canvas-export';
import { CHAR, el, icon, LINE, stubLayout, walked } from './layout-test-utils';
import type { ClipPrimitive, ImagePrimitive, ScenePrimitive, TextPrimitive } from './scene';

let mockDev = true;
jest.mock('./dev', () => ({
  get DEV() {
    return mockDev;
  },
}));

/** The width of a character in the page by its font, in em; a canvas here has `CHAR / 100` for any */
let mockPageFonts: Record<string, number> = {};
jest.mock('@ui/controls/compact-number/shared/number-font', () => ({
  measureCharWidthRatio: (family: string) => mockPageFonts[family],
}));

beforeAll(stubLayout);
beforeEach(() => {
  mockDev = true;
  mockPageFonts = {};
});
afterEach(() => {
  jest.restoreAllMocks();
  document.body.replaceChildren();
});

const CUTS = { overflow: 'hidden' };
const RED = 'rgb(255, 0, 0)';
const BLUE = 'rgb(0, 0, 255)';
const flat = (list: ScenePrimitive[]): ScenePrimitive[] =>
  list.flatMap(p => (p.type === 'clip' ? flat(p.primitives) : [p]));
const texts = (list: ScenePrimitive[]) =>
  flat(list).filter((p): p is TextPrimitive => p.type === 'text');
const written = (list: ScenePrimitive[]) => texts(list).map(p => p.text);
const clips = (list: ScenePrimitive[]): ClipPrimitive[] =>
  list.flatMap(p => (p.type === 'clip' ? [p, ...clips(p.primitives)] : []));
const boxes = (list: ScenePrimitive[]) => flat(list).filter(p => p.type === 'box');

it('writes an icon’s colours as values: a file has no theme to read a variable from', () => {
  const css = { color: RED, '--joy-colour-a': ' #0f172a' };
  const markup = '<path stroke="var(--joy-colour-a)"/><path fill="currentColor"/>';
  const [drawn] = flat(walked([icon({ at: [0, 0, 12, 12], css }, markup)]));
  expect(drawn).toMatchObject({
    type: 'icon',
    content: '<path stroke="#0f172a"/><path fill="#ff0000"/>',
  });
});

it('measures a box that fills its parent from the parent, whatever its place is rounded to', () => {
  const ring = (y: number) => {
    const sides = ['top', 'right', 'bottom', 'left'];
    const border = Object.fromEntries(
      sides.flatMap(side => [
        [`border-${side}-width`, '1.75px'],
        [`border-${side}-style`, 'solid'],
        [`border-${side}-color`, RED],
      ])
    );
    const inside = { at: [1.75, y + 1.75, 8.5, 8.5], css: { 'background-color': BLUE } } as const;
    const child = el('span', {
      ...inside,
      at: [...inside.at],
      attributes: { 'data-export': 'fill' },
    });
    return boxes(walked([el('div', { at: [0, y, 12, 12], css: border }, child)]));
  };
  for (const y of [0, 0.3, 0.49, 0.51, 0.8]) {
    const [outer, inner] = ring(y).map(b => (b.type === 'box' ? b.rect : null));
    expect(inner).toEqual({ x: 1.75, y: (outer?.y ?? 0) + 1.75, width: 8.5, height: 8.5 });
  }
});

describe('boxes that cut their content', () => {
  it('cuts what reaches past the box, once', () => {
    const scene = walked([
      el(
        'div',
        { at: [10, 10, 100, 50], css: CUTS },
        el('p', { at: [10, 10, 300, 20] }, 'a line longer than its box'),
        el('p', { at: [10, 30, 300, 20] }, 'another line of that kind')
      ),
    ]);
    expect(clips(scene)).toHaveLength(1);
    expect(clips(scene)[0].rect).toEqual({ x: 10, y: 10, width: 100, height: 50 });
    expect(written(scene)).toEqual(['a line longer than its box', 'another line of that kind']);
  });

  it('makes no cut for content that fits, and leaves out what is wholly outside', () => {
    const scene = walked([
      el(
        'div',
        { at: [0, 0, 100, 40], css: CUTS },
        el('p', { at: [0, 0, 100, 20] }, 'shown'),
        el('p', { at: [0, 60, 100, 20] }, 'scrolled'),
        el('p', { at: [0, -30, 100, 20] }, 'gone by')
      ),
    ]);
    expect(clips(scene)).toEqual([]);
    expect(written(scene)).toEqual(['shown']);
  });

  it('cuts inside the borders, with the corners the borders leave', () => {
    const css = { ...CUTS, border: `2px solid ${RED}`, 'border-radius': '8px' };
    const [clip] = clips(
      walked([
        el(
          'div',
          { at: [0, 0, 100, 60], css },
          el('p', { at: [2, 2, 300, 20] }, 'past the right border')
        ),
      ])
    );
    expect(clip.rect).toEqual({ x: 2, y: 2, width: 96, height: 56 });
    expect(clip.radius).toEqual([6, 6, 6, 6]);
  });

  it('cuts a square box that only reaches into a round corner', () => {
    const css = { ...CUTS, 'border-radius': '12px' };
    const filled = { 'background-color': RED };
    const inCorner = el('div', { at: [0, 0, 100, 60], css: filled });
    const inMiddle = el('div', { at: [20, 20, 40, 20], css: filled });
    expect(clips(walked([el('div', { at: [0, 0, 100, 60], css }, inCorner)]))).toHaveLength(1);
    expect(clips(walked([el('div', { at: [0, 0, 100, 60], css }, inMiddle)]))).toEqual([]);
  });

  it('nests the cuts, and leaves out what only one of the two would show', () => {
    const scene = walked([
      el(
        'div',
        { at: [0, 0, 100, 100], css: CUTS },
        el(
          'div',
          { at: [50, 0, 200, 100], css: CUTS },
          el('p', { at: [50, 0, 300, 20] }, 'in both, and past each of them'),
          el('p', { at: [120, 20, 100, 20] }, 'inner only')
        )
      ),
    ]);
    const [outer, inner] = clips(scene);
    expect(outer.primitives).toEqual([inner]);
    expect(written(scene)).toEqual(['in both, and past each of them']);
  });

  it('does not cut a positioned element whose containing block is outside the box', () => {
    const scene = walked([
      el(
        'div',
        { at: [0, 0, 50, 50], css: CUTS },
        el('p', { at: [200, 200, 100, 20], css: { position: 'absolute' } }, 'elsewhere')
      ),
    ]);
    expect(clips(scene)).toEqual([]);
    expect(written(scene)).toEqual(['elsewhere']);
  });

  it('reads only the lines of a long text that show', () => {
    const read = jest.spyOn(Range.prototype, 'getBoundingClientRect');
    const text = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    const css = { 'white-space': 'pre' };
    const scene = walked([
      el(
        'div',
        { at: [0, 0, 200, 60], css: CUTS },
        el('pre', { at: [0, -2000, 200, 4000], css }, text)
      ),
    ]);
    expect(written(scene)).toEqual(['line 100', 'line 101', 'line 102']);
    expect(texts(scene).map(p => p.y)).toEqual([15, 35, 55]);
    expect(read.mock.calls.length).toBeLessThan(150);
  });
});

describe('an ellipsis', () => {
  const ELLIPSIS = { ...CUTS, 'text-overflow': 'ellipsis', 'white-space': 'nowrap' };

  it('ends the line at the last character that fits before it', () => {
    const scene = walked([el('div', { at: [0, 0, 100, 20], css: ELLIPSIS }, 'a name too long')]);
    expect(written(scene)).toEqual(['a name to', '…']);
    expect(texts(scene)[1].x).toBe(9 * CHAR);
    expect(clips(scene)).toEqual([]);
  });

  it('is not there when the line fits', () => {
    const scene = walked([el('div', { at: [0, 0, 100, 20], css: ELLIPSIS }, 'ten chars.')]);
    expect(written(scene)).toEqual(['ten chars.']);
  });

  it('hides what follows it on the line', () => {
    const inline = { display: 'inline' };
    const scene = walked([
      el(
        'div',
        { at: [0, 0, 60, 20], css: ELLIPSIS },
        el('span', { at: [0, 0, 90, 20], css: inline }, 'Καλημέρα!'),
        el('span', { at: [90, 0, 60, 20], css: inline }, 'second')
      ),
    ]);
    expect(written(scene)).toEqual(['Καλημ', '…']);
  });

  it('is where WebKit cuts the line, whose boxes end there', () => {
    const inline = { display: 'inline' };
    const name = el('div', { at: [0, 0, 100, 20], css: ELLIPSIS, cutAt: 88 }, 'a name too long');
    const second = el(
      'div',
      { at: [0, 40, 60, 20], css: ELLIPSIS },
      el('span', { at: [0, 40, 50, 20], css: inline, cutAt: 50 }, 'first'),
      el('span', { at: [50, 40, 60, 20], css: inline, cutAt: 50 }, 'second')
    );
    const scene = walked([name, second]);
    expect(written(scene)).toEqual(['a name to', '…', 'first', '…']);
    expect(texts(scene)[1].x).toBe(88);
    expect(texts(scene)[3].x).toBe(50);
  });

  it('keeps the last character that WebKit shows, whose box it rounds up over the limit', () => {
    const scene = walked([
      el(
        'div',
        { at: [0, 0, 99.6, 20], css: ELLIPSIS, cutAt: 89, roundedTo: 90 },
        'a name too long'
      ),
    ]);
    expect(written(scene)).toEqual(['a name to', '…']);
  });

  it('is in the colour of the block, not of the text it cuts', () => {
    const scene = walked([
      el(
        'div',
        { at: [0, 0, 50, 20], css: { ...ELLIPSIS, color: RED } },
        el('b', { at: [0, 0, 90, 20], css: { display: 'inline', color: BLUE } }, 'blue text')
      ),
    ]);
    expect(texts(scene).map(p => p.fill.color)).toEqual(['#0000ff', '#ff0000']);
  });
});

describe('text', () => {
  it('is one line per line on the screen', () => {
    const scene = walked([el('p', { at: [0, 0, 50, 40], cols: 5 }, 'seven words')]);
    expect(written(scene)).toEqual(['seven', 'words']);
    expect(texts(scene).map(p => p.y)).toEqual([15, 15 + LINE]);
  });

  it('keeps the spaces of preformatted text and gives what follows a tab its own place', () => {
    const css = { 'white-space': 'pre' };
    const scene = walked([el('pre', { at: [0, 0, 300, 20], css }, 'a  b\tc')]);
    expect(texts(scene).map(p => [p.text, p.x])).toEqual([
      ['a  b', 0],
      ['c', 5 * CHAR],
    ]);
  });

  it('carries an underline to the elements inside, under the text', () => {
    const inline = { display: 'inline' };
    const scene = walked([
      el(
        'a',
        { at: [0, 0, 60, 20], css: { ...inline, 'text-decoration-line': 'underline' } },
        el('b', { at: [0, 0, 60, 20], css: inline }, 'linked')
      ),
    ]);
    expect(flat(scene).map(p => p.type)).toEqual(['stroke', 'text']);
  });

  it('strikes through over the text', () => {
    const css = { 'text-decoration-line': 'line-through' };
    const scene = walked([el('del', { at: [0, 0, 60, 20], css }, 'struck')]);
    expect(scene.map(p => p.type)).toEqual(['text', 'stroke']);
  });
});

describe("the page's monospace", () => {
  const family = (css: string) =>
    texts(walked([el('p', { at: [0, 0, 60, 20], css: { 'font-family': css } }, '7b 22')]))[0].font
      .family;

  it('is named where a picture has another font for it, as in WebKit on macOS', () => {
    mockPageFonts = { monospace: 0.602, Menlo: 0.602 };
    expect(family('monospace')).toBe('Menlo, monospace');
    expect(family('ui-monospace, monospace')).toBe('ui-monospace, monospace');
    expect(family('Inter')).toBe('Inter');
  });

  it('stays as it is where the picture has the same, or its name is not known', () => {
    mockPageFonts = { monospace: CHAR / 100, Menlo: CHAR / 100 };
    expect(family('monospace')).toBe('monospace');
    mockPageFonts = { monospace: 0.602, Menlo: 0.44 };
    expect(family('monospace')).toBe('monospace');
  });
});

describe('marks under hidden text', () => {
  const pre = { color: 'rgba(0, 0, 0, 0)', 'white-space': 'pre' };
  const wavy = {
    'text-decoration-line': 'underline',
    'text-decoration-style': 'wavy',
    'text-decoration-color': RED,
  };

  it('are there without the text', () => {
    const scene = walked([
      el(
        'div',
        { at: [0, 0, 200, 20], css: pre },
        'a(b',
        el('span', { at: [30, 0, 10, 20], css: wavy }, '[')
      ),
    ]);
    expect(texts(scene)).toEqual([]);
    expect(flat(scene)).toMatchObject([{ type: 'stroke', paint: { color: '#ff0000' } }]);
    expect(clips(scene)[0].rect).toMatchObject({ x: 30, width: 10 });
  });

  it('are there on a space, past the end of the text', () => {
    const scene = walked([el('span', { at: [50, 0, 10, 20], css: { ...pre, ...wavy } }, ' ')]);
    expect(flat(scene).map(p => p.type)).toEqual(['stroke']);
    expect(clips(scene)[0].rect).toMatchObject({ x: 50, width: 10 });
  });

  it('are not made for hidden text without any', () => {
    expect(walked([el('span', { at: [0, 0, 100, 20], css: pre }, 'a mirror')])).toEqual([]);
  });
});

describe('inputs and text areas', () => {
  it('shows a text area as it is wrapped and scrolled, cut at its edges', () => {
    const css = { padding: '5px', 'white-space': 'pre-wrap' };
    const area = el('textarea', { at: [0, 0, 110, 50], css });
    area.value = 'one\ntwo\nthree\nfour\nfive';
    area.scrollTop = 30;
    const scene = walked([area]);
    expect(clips(scene)[0].rect).toEqual({ x: 0, y: 0, width: 110, height: 50 });
    const baseline = (line: number) => 5 - 30 + line * LINE + 15;
    expect(texts(scene).map(p => [p.text, p.x, p.y])).toEqual([
      ['two', 5, baseline(1)],
      ['three', 5, baseline(2)],
      ['four', 5, baseline(3)],
    ]);
    // The stand-in that laid it out is gone
    expect(document.body.children).toHaveLength(1);
  });

  it('keeps every wrapped line whole and on its own line where WebKitGTK gives two boxes', () => {
    const area = el('textarea', { at: [0, 0, 100, 200], css: { 'white-space': 'pre-wrap' } });
    area.value = 'abcdefghijKLMNOPQRSTuv\n\nxyz';
    const lines = (webkitGtk: boolean) =>
      texts(walked([area], undefined, webkitGtk)).map(p => [p.text, p.x, p.y]);
    expect(lines(true)).toEqual([
      ['abcdefghij', 0, 15],
      ['KLMNOPQRST', 0, LINE + 15],
      ['uv', 0, 2 * LINE + 15],
      ['xyz', 0, 4 * LINE + 15],
    ]);
    expect(lines(false)).toEqual(lines(true));
  });

  it('shows the placeholder of an empty text area in its own colour', () => {
    const area = el('textarea', {
      at: [0, 0, 200, 50],
      pseudo: { '::placeholder': { color: RED, opacity: '0.5' } },
      attributes: { placeholder: 'Type here' },
    });
    const [text] = texts(walked([area]));
    expect([text.text, text.fill.color, text.opacity]).toEqual(['Type here', '#ff0000', 0.5]);
  });

  it('shows a key as it is and a password field as its dots', () => {
    const key = el('input', { at: [0, 0, 300, 20] });
    key.value = '00112233';
    const password = el('input', { at: [0, 30, 300, 20], attributes: { type: 'password' } });
    password.value = 'κωδικός';
    expect(written(walked([key, password]))).toEqual(['00112233', '•••••••']);
  });

  it('cuts a value longer than its field, from where the field is scrolled', () => {
    const input = el('input', { at: [0, 0, 100, 20] });
    input.value = 'a value longer than the field';
    input.scrollLeft = 40;
    const scene = walked([input]);
    expect(clips(scene)).toHaveLength(1);
    expect(texts(scene)[0]).toMatchObject({ text: input.value, x: -40 });
  });

  it('ends the value of a field that has an ellipsis in one', () => {
    const input = el('input', { at: [0, 0, 100, 20], css: { 'text-overflow': 'ellipsis' } });
    input.value = 'a value longer than the field';
    expect(written(walked([input]))).toEqual(['a value l…']);
  });

  it('draws a checkbox, with its mark when checked', () => {
    const check = el('input', { at: [0, 0, 13, 13], attributes: { type: 'checkbox' } });
    expect(walked([check]).map(p => p.type)).toEqual(['box']);
    check.checked = true;
    expect(walked([check]).map(p => p.type)).toEqual(['box', 'stroke']);
  });

  it('draws a checkbox as light as the page is', () => {
    const fill = (scheme: string) => {
      const attributes = { type: 'checkbox' };
      const css = { 'color-scheme': scheme };
      const [box] = walked([el('input', { at: [0, 0, 13, 13], css, attributes })]);
      return box.type === 'box' && box.fill;
    };
    expect(fill('light')).toMatchObject({ color: '#ffffff' });
    expect(fill('dark')).toMatchObject({ color: '#3b3b3b' });
  });
});

describe('pictures', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';
  /** What the canvas gives for a picture: its type and size, so nothing of the picture's own file */
  const written = (type: string, width: number, height: number) =>
    `data:${type};base64,${width}x${height}`;
  const FRAME = { type: 'box', fill: null, border: { width: 1, dash: [4, 3] } };
  beforeEach(() => {
    const { prototype } = HTMLCanvasElement;
    jest.spyOn(prototype, 'getContext').mockReturnValue({ drawImage: jest.fn() } as never);
    jest.spyOn(prototype, 'toDataURL').mockImplementation(function (
      this: HTMLCanvasElement,
      type = 'image/png'
    ) {
      return written(type, this.width, this.height);
    });
  });
  const unreadable = () =>
    jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => {
      throw new DOMException('Tainted canvases may not be exported.', 'SecurityError');
    });
  const picture = (css: Record<string, string>, src = PNG) => {
    const img = el('img', { at: [0, 0, 100, 100], css, attributes: { src } });
    const loaded = { complete: true, naturalWidth: 40, naturalHeight: 20 };
    for (const [name, value] of Object.entries(loaded)) Object.defineProperty(img, name, { value });
    return img;
  };

  it.each([
    ['fill', { x: 0, y: 0, width: 100, height: 100 }, 0],
    ['contain', { x: 0, y: 25, width: 100, height: 50 }, 0],
    ['cover', { x: -50, y: 0, width: 200, height: 100 }, 1],
    ['none', { x: 30, y: 40, width: 40, height: 20 }, 0],
    ['scale-down', { x: 30, y: 40, width: 40, height: 20 }, 0],
  ])('places one by its object-fit: %s', (fit, rect, cuts) => {
    const scene = walked([picture({ 'object-fit': fit })]);
    expect(flat(scene)).toEqual([{ type: 'image', rect, href: written('image/png', 40, 20) }]);
    expect(clips(scene)).toHaveLength(cuts);
  });

  it('keeps the pixels of one enlarged without smoothing', () => {
    const [image] = flat(walked([picture({ 'image-rendering': 'pixelated' })]));
    expect(image).toMatchObject({ pixelated: true });
  });

  it('writes its pixels again, never its own file: that may say where it was taken', () => {
    const href = (src: string) => (flat(walked([picture({}, src)]))[0] as ImagePrimitive).href;
    expect(href('data:image/jpeg;base64,/9j/4Q==')).toBe(written('image/jpeg', 40, 20));
    expect(href('data:image/gif;base64,R0lGODlh')).toBe(written('image/png', 40, 20));
  });

  it('gives an SVG the pixels of the size it is drawn at, smooth', () => {
    const svg = picture(
      { 'object-fit': 'contain', 'image-rendering': 'pixelated' },
      'data:image/svg+xml,<svg/>'
    );
    const [image] = flat(walked([svg]));
    expect(image).toMatchObject({ href: written('image/png', 400, 200) });
    expect(image).not.toHaveProperty('pixelated');
  });

  it('draws the whole of an SVG wherever it is on the sheet', () => {
    const drawImage = jest.fn();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
    const svg = picture({ 'object-fit': 'none' }, 'data:image/svg+xml,<svg/>');
    walked([svg]);
    expect(drawImage).toHaveBeenCalledWith(svg, -0, -0, 160, 80);
  });

  it('writes only what its box shows of an SVG larger than it', () => {
    const svg = picture({ 'object-fit': 'cover' }, 'data:image/svg+xml,<svg/>');
    const scene = walked([svg]);
    expect(flat(scene)).toMatchObject([
      { rect: { x: 0, y: 0, width: 100, height: 100 }, href: written('image/png', 400, 400) },
    ]);
    expect(clips(scene)).toHaveLength(0);
  });

  it('shows one that cannot be read as an empty frame', () => {
    unreadable();
    const warn = jest.spyOn(console, 'warn').mockReturnValue(undefined);
    const rect = { x: 0, y: 0, width: 100, height: 100 };
    expect(walked([picture({})])).toMatchObject([{ ...FRAME, rect }]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('shows a canvas that cannot be read as an empty frame, and the rest of the node', () => {
    unreadable();
    const warn = jest.spyOn(console, 'warn').mockReturnValue(undefined);
    const own = globalThis.DOMMatrix;
    globalThis.DOMMatrix = jest.fn() as unknown as typeof DOMMatrix;
    const canvas = el('canvas', { at: [0, 0, 100, 60] });
    registerCanvasExport(canvas, () => {
      throw new Error("the picture can't be read");
    });
    const scene = walked([canvas, el('p', { at: [0, 80, 100, 20] }, 'after it')]);
    globalThis.DOMMatrix = own;
    expect(scene[0]).toMatchObject({ ...FRAME, rect: { x: 0, y: 0, width: 100, height: 60 } });
    expect(texts(scene).map(p => p.text)).toEqual(['after it']);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('generated boxes', () => {
  it('puts a ::before in front of the text and an ::after behind it', () => {
    const pseudo = {
      '::before': { content: '"«"' },
      '::after': { content: '"»"' },
    };
    const scene = walked([el('q', { at: [10, 0, 80, 20], text: [20, 0], pseudo }, 'quoted')]);
    expect(texts(scene).map(p => [p.text, p.x])).toEqual([
      ['«', 10],
      ['quoted', 20],
      ['»', 80],
    ]);
  });

  it('places a positioned one by its offsets in its block', () => {
    const line = {
      content: '""',
      position: 'absolute',
      left: '4px',
      top: '6px',
      width: '2px',
      height: '10px',
      'background-color': RED,
    };
    const css = { position: 'relative' };
    const scene = walked([el('div', { at: [20, 20, 50, 50], css, pseudo: { '::before': line } })]);
    expect(boxes(scene)[0]).toMatchObject({ rect: { x: 24, y: 26, width: 2, height: 10 } });
  });

  it('doesn’t cut a positioned one by its element, when its block is outside it', () => {
    const frame = {
      ...{ content: '""', position: 'absolute', left: '0px', top: '0px' },
      ...{ width: '50px', height: '50px', 'box-sizing': 'border-box' },
      border: `1px solid ${RED}`,
    };
    const cut = { overflow: 'hidden', border: '1px solid transparent' };
    const framed = (css: Record<string, string>) =>
      walked([
        el(
          'div',
          { at: [20, 20, 50, 50], css: { position: 'relative' } },
          el(
            'div',
            { at: [20, 20, 50, 50], css: { ...cut, ...css }, pseudo: { '::after': frame } },
            el('div', { at: [0, 30, 90, 9], css: { 'background-color': BLUE } })
          )
        ),
      ]);
    const scene = framed({});
    const last = scene[scene.length - 1];
    expect(last).toMatchObject({ type: 'box', rect: { x: 20, y: 20, width: 50, height: 50 } });
    expect(clips(scene)).toHaveLength(1);
    expect(clips(framed({ position: 'relative' }))[0].primitives).toHaveLength(2);
  });

  it.each([
    ['inset(1px -2px -2px)', { x: 18, y: 20, width: 54, height: 52 }],
    ['inset(-2px -2px 1px)', { x: 18, y: 17, width: 54, height: 52 }],
    ['inset(0px 3px)', { x: 23, y: 19, width: 44, height: 51 }],
    ['inset(5px)', { x: 25, y: 24, width: 40, height: 41 }],
    ['inset(1px round 4px)', null],
    ['inset(10% 0px)', null],
    ['circle(40%)', null],
  ])('cuts one by its clip-path in px, and by no other: %s', (path, rect) => {
    const frame = {
      ...{ content: '""', position: 'absolute', left: '0px', top: '-1px', 'clip-path': path },
      ...{ width: '50px', height: '51px', 'box-sizing': 'border-box' },
      border: `1px solid ${RED}`,
    };
    const scene = walked([
      el('div', {
        at: [20, 20, 50, 50],
        css: { position: 'relative' },
        pseudo: { '::after': frame },
      }),
    ]);
    expect(boxes(scene)).toMatchObject([{ rect: { x: 20, y: 19, width: 50, height: 51 } }]);
    expect(clips(scene).map(clip => clip.rect)).toEqual(rect ? [rect] : []);
  });

  const item = (y: number, text: string) =>
    el('li', { at: [40, y, 200, 20], css: { display: 'list-item' } }, text);

  it('numbers a list from its start', () => {
    const css = { 'list-style-type': 'lower-roman' };
    const list = el(
      'ol',
      { at: [0, 0, 300, 40], css, attributes: { start: '9' } },
      item(0, 'nine'),
      item(20, 'ten')
    );
    expect(written(walked([list]))).toEqual(['ix. ', 'nine', 'x. ', 'ten']);
  });

  it('marks the items of an unordered list with a dot beside them', () => {
    const [dot, text] = walked([el('ul', { at: [0, 0, 300, 20] }, item(0, 'one'))]);
    expect(text).toMatchObject({ type: 'text', text: 'one' });
    expect(dot).toMatchObject({ type: 'box', rect: { x: 22, width: 5.5, height: 5.5 } });
  });
});

describe('boxes', () => {
  it('puts the first of several shadows on top', () => {
    const css = { 'box-shadow': `${RED} 0px 0px 0px 1px, ${BLUE} 0px 0px 0px 2px` };
    const shadows = walked([el('div', { at: [0, 0, 50, 50], css })]);
    expect(shadows.map(p => p.type === 'shadow' && p.spread)).toEqual([2, 1]);
  });

  it('draws a gradient of a size of its own over a part of the box, the colour under it', () => {
    const css = {
      'background-color': RED,
      'background-image': `linear-gradient(90deg, rgb(0, 0, 0) 0%, ${BLUE} 100%)`,
      'background-size': '30% 4px',
      'background-position': '0% 100%',
      'background-repeat': 'no-repeat',
    };
    const [ground, part] = boxes(walked([el('div', { at: [0, 0, 100, 20], css })]));
    expect(ground).toMatchObject({ rect: { x: 0, y: 0, width: 100, height: 20 } });
    expect(part).toMatchObject({
      rect: { x: 0, y: 16, width: 30, height: 4 },
      image: { type: 'linear-gradient' },
    });
  });

  it('draws a dashed side as a line', () => {
    const css = { 'border-top': `2px dashed ${RED}` };
    expect(walked([el('div', { at: [0, 0, 50, 20], css })])).toEqual([
      {
        type: 'stroke',
        d: 'M0 1 H50',
        paint: { color: '#ff0000', opacity: 1 },
        width: 2,
        dash: [6, 4],
      },
    ]);
  });

  it('leaves out what is marked, hidden or cut to nothing', () => {
    const unseen = (css: Record<string, string>, attributes = {}) =>
      el('div', { at: [0, 0, 9, 9], css: { 'background-color': RED, ...css }, attributes });
    const scene = walked([
      unseen({}, { 'data-export': 'skip' }),
      unseen({ display: 'none' }),
      unseen({ opacity: '0' }),
      unseen({ visibility: 'hidden' }),
      unseen({ clip: 'rect(0px, 0px, 0px, 0px)' }),
      unseen({ 'clip-path': 'inset(50%)' }),
    ]);
    expect(scene).toEqual([]);
  });
});

it('is the same at any zoom and pan', () => {
  // On the browser's layout grid of 1/64 px, where a rounding to 2 decimals can go either way
  const content = () => [
    el(
      'div',
      { at: [10.375, 20.140625, 100.453125, 33.390625], css: CUTS },
      el('p', { at: [10.375, 20.140625, 300, 20] }, 'a line longer than its box')
    ),
    el('p', { at: [61.375, 80.015625, 100, 20] }, 'on a 64th'),
  ];
  const plain = walked(content());
  for (const at of [
    { zoom: 0.64, x: -645.6000000000001, y: 71.78624999999977 },
    { zoom: 1.1, x: 1234.567, y: -0.3333 },
  ]) {
    expect(walked(content(), at)).toEqual(plain);
  }
});

describe('what the walker cannot translate', () => {
  const blurred = () => el('div', { at: [0, 0, 50, 50], css: { filter: 'blur(2px)' } });

  it('is told in development, once', () => {
    const warn = jest.spyOn(console, 'warn').mockReturnValue(undefined);
    const element = blurred();
    walked([element]);
    walked([element]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toBe('Node canvas export: filter blur(2px) is not exported');
  });

  it('is not told in a build', () => {
    mockDev = false;
    const warn = jest.spyOn(console, 'warn').mockReturnValue(undefined);
    walked([blurred()]);
    expect(warn).not.toHaveBeenCalled();
  });
});

it('keeps the last line of a table that cuts its content, wherever it stands', () => {
  const css = { 'border-collapse': 'collapse', display: 'table-cell', border: `1px solid ${RED}` };
  for (const at of [0, 0.2, 0.3, 0.5, 0.7]) {
    // Two rows, measured to the middle of their lines
    const cells = [16.5, 46.5].map(y => el('td', { at: [16.5, y + at, 60, 30], css }));
    const scene = walked([el('div', { at: [16, 16 + at, 300, 61], css: CUTS }, ...cells)]);
    const [first, last] = boxes(scene).map(({ rect }) => rect);
    // Nothing is past the table's edge, and the two rows share a line
    expect([at, clips(scene)]).toEqual([at, []]);
    expect([at, last.y]).toEqual([at, first.y + first.height - 1]);
  }
});

it('writes what stands for an element in the place of all that it holds', () => {
  const held = [el('p', { at: [10, 10, 80, 20] }, 'the value'), icon({ at: [0, 0, 12, 12] }, '')];
  const attributes = { 'data-export-text': '(covered)' };
  const drawn = walked([
    el('div', { at: [0, 0, 200, 100], css: { color: RED }, attributes }, ...held),
  ]);
  expect(written(drawn)).toEqual(['(covered)']);
  expect(flat(drawn).filter(p => p.type === 'icon')).toEqual([]);
});

it('writes what stands for a field from the start of its line', () => {
  const css = { color: RED, 'padding-left': '7px' };
  const attributes = { 'data-export-text': 'Type here', 'data-export-text-start': '' };
  const drawn = walked([el('div', { at: [20, 0, 200, 24], css, attributes })]);
  const [text] = flat(drawn).filter(p => p.type === 'text');
  expect(text).toMatchObject({ text: 'Type here', x: 27, anchor: 'start' });
});
