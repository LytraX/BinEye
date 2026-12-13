/**
 * The canvas drawings written as SVG: text joined into runs that stay selectable, cuts, pictures.
 * The font is 10 px wide a character.
 */
import { pictureUrl, svgPictureUrl } from './picture-url';
import { SvgContext2D } from './svg-context-2d';

jest.mock('./picture-url', () => ({
  ...jest.requireActual<typeof import('./picture-url')>('./picture-url'),
  pictureUrl: jest.fn(() => 'data:image/png;base64,AA=='),
  svgPictureUrl: jest.fn(() => 'data:image/png;base64,AA=='),
}));

/** What the drawings here need of a matrix; jsdom has none */
class Matrix {
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;
  static fromMatrix(m: Partial<Matrix>) {
    return Object.assign(new Matrix(), m);
  }
  translate(x: number, y: number) {
    return Matrix.fromMatrix({ ...this, e: this.e + x, f: this.f + y });
  }
}

const own = globalThis.DOMMatrix;
beforeAll(() => {
  globalThis.DOMMatrix = Matrix as unknown as typeof DOMMatrix;
});
afterAll(() => {
  globalThis.DOMMatrix = own;
});
beforeEach(() => {
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText: (text: string) => ({ width: [...text].length * 10, alphabeticBaseline: -4 }),
  } as never);
});
afterEach(() => {
  (HTMLCanvasElement.prototype.getContext as jest.Mock).mockRestore();
});

function drawn(draw: (ctx: SvgContext2D) => void, textRuns = true): string[] {
  const ctx = new SvgContext2D({ idPrefix: 'c1-', textRuns });
  ctx.font = '12px monospace';
  draw(ctx);
  return ctx.toSvgContent().split('\n');
}

const FONT = 'fill="#000000" font-size="12px" font-family="monospace"';

describe('filled rects', () => {
  const bars = (draw: (ctx: SvgContext2D) => void) => drawn(draw, false);
  const FILL = 'fill="#000000"';

  it('writes the bars of a chart as one shape, equal ones as one bar', () => {
    const chart = bars(ctx => {
      for (const [i, h] of [5, 5, 8, 2].entries()) ctx.fillRect(i, 10 - h, 1, h);
    });
    expect(chart).toEqual([
      `<path d="M0 5 H2 V10 H0 Z M2 2 H3 V10 H2 Z M3 8 H4 V10 H3 Z" ${FILL}/>`,
    ]);
  });

  it('writes lines of cells as one shape, where they touch and where they do not', () => {
    const block = bars(ctx => {
      ctx.fillRect(0, 0, 10, 20);
      ctx.fillRect(20, 10, 10, 10);
      ctx.fillRect(0, 20, 10, 20);
      ctx.fillRect(10, 20, 10, 20);
    });
    expect(block).toEqual([
      `<path d="M0 0 H10 V20 H0 Z M20 10 H30 V20 H20 Z M0 20 H20 V40 H0 Z" ${FILL}/>`,
    ]);
  });

  it('writes cells of one width under each other as one rect', () => {
    const column = bars(ctx => {
      for (const y of [0, 20, 40]) {
        ctx.fillRect(0, y, 10, 20);
        ctx.fillRect(10, y, 10, 20);
      }
    });
    expect(column).toEqual([`<rect x="0" y="0" width="20" height="60" ${FILL}/>`]);
  });

  it('keeps apart what is drawn over another, looks different, or has something between', () => {
    const rect = (x: number, fill = FILL) => `<rect x="${x}" y="0" width="1" height="5" ${fill}/>`;
    const apart = bars(ctx => {
      ctx.fillRect(0, 0, 1, 5);
      ctx.fillRect(0, 0, 1, 5);
      ctx.fillStyle = '#ff0000';
      ctx.fillRect(3, 0, 1, 5);
    });
    expect(apart).toEqual([rect(0), rect(0), rect(3, 'fill="#ff0000"')]);
    const between = bars(ctx => {
      ctx.fillRect(0, 0, 1, 5);
      ctx.fillText('a', 0, 20);
      ctx.fillRect(1, 0, 1, 5);
    });
    expect(between).toEqual([rect(0), expect.stringContaining('<text'), rect(1)]);
  });

  it('does not join a rect to one in another clip', () => {
    const lines = bars(ctx => {
      ctx.fillRect(0, 0, 1, 5);
      ctx.save();
      ctx.beginPath();
      ctx.rect(1, 0, 5, 5);
      ctx.clip();
      ctx.fillRect(1, 0, 1, 5);
      ctx.restore();
      ctx.fillRect(2, 0, 1, 5);
    });
    expect(lines.filter(line => line.startsWith('<rect') && line.includes(FILL))).toHaveLength(3);
  });
});

describe('text runs', () => {
  it('joins what is drawn character by character into one text', () => {
    expect(
      drawn(ctx => {
        for (const [i, c] of [...'κλειδί'].entries()) ctx.fillText(c, 5 + i * 10, 20);
      })
    ).toEqual([`<text x="5" y="20" ${FONT}>κλειδί</text>`]);
  });

  it('leaves each right-to-left letter in its own text, where it was drawn', () => {
    expect(
      drawn(ctx => {
        for (const [i, c] of [...'a عb'].entries()) ctx.fillText(c, i * 10, 20);
      })
    ).toEqual([
      `<text x="0" y="20" ${FONT} xml:space="preserve">a  b</text>`,
      `<text x="20" y="20" ${FONT}>ع</text>`,
    ]);
  });

  it.each([
    ['an accent', 'e\u0301'],
    ['a Thai vowel sign', '\u0e17\u0e35'],
    ['a Devanagari sign', '\u0928\u094d'],
    ['a joiner', 'a\u200d'],
  ])('leaves %s in its own text, not joined to the letter before it', (_name, pair) => {
    const lines = drawn(ctx => {
      for (const [i, c] of [...pair].entries()) ctx.fillText(c, i * 10, 20);
    });
    expect(lines).toEqual(
      [...pair].map((c, i) => `<text x="${i * 10}" y="20" ${FONT}>${c}</text>`)
    );
  });

  it('writes the gaps of whole characters as spaces', () => {
    expect(
      drawn(ctx => {
        ctx.fillText('ce', 0, 20);
        ctx.fillText('9a', 30, 20);
      })
    ).toEqual([`<text x="0" y="20" ${FONT}>ce 9a</text>`]);
  });

  it('gives characters off the font’s own steps an x each', () => {
    expect(
      drawn(ctx => {
        ctx.fillText('钥', 0, 20);
        ctx.fillText('匙', 14, 20);
      })
    ).toEqual([`<text x="0 14" y="20" ${FONT}>钥匙</text>`]);
  });

  it('keeps another line and another colour apart', () => {
    const lines = drawn(ctx => {
      ctx.fillText('a', 0, 20);
      ctx.fillStyle = '#ff0000';
      ctx.fillText('b', 10, 20);
      ctx.fillText('c', 20, 40);
    });
    expect(lines.map(line => />(.*)</.exec(line)?.[1])).toEqual(['a', 'b', 'c']);
  });

  it('writes text before what is painted over it, and after what is painted beside it', () => {
    const kinds = (x: number) =>
      drawn(ctx => {
        ctx.fillText('a', 0, 20);
        ctx.fillRect(x, 10, 10, 10);
        ctx.fillText('b', 10, 20);
      }).map(line => line.slice(1, 5));
    expect(kinds(5)).toEqual(['text', 'rect', 'text']);
    expect(kinds(100)).toEqual(['rect', 'text']);
  });

  it('do not part the blocks of a text’s drawing at its spaces', () => {
    const lines = drawn(ctx => {
      for (const y of [0, 20]) {
        ctx.fillRect(0, y, 10, 20);
        ctx.fillText(' ', 10, y + 15);
        ctx.fillText(' ', 20, y + 15);
        ctx.fillRect(30, y, 10, 20);
      }
    });
    expect(lines).toEqual([`<path d="M0 0 H10 V40 H0 Z M30 0 H40 V40 H30 Z" fill="#000000"/>`]);
  });

  it('are not made unless asked for', () => {
    const texts = drawn(ctx => {
      ctx.fillText('a', 0, 20);
      ctx.fillText('b', 10, 20);
    }, false);
    expect(texts).toHaveLength(2);
  });

  it('puts text on its baseline whatever line it was drawn by', () => {
    const [text] = drawn(ctx => {
      ctx.textBaseline = 'middle';
      ctx.fillText('a', 0, 20);
    });
    expect(text).toContain('y="24"');
  });
});

describe('cuts', () => {
  it('groups what is drawn from a clip until its restore', () => {
    const lines = drawn(ctx => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(1, 2, 30, 20);
      ctx.clip();
      ctx.fillText('cut', 0, 20);
      ctx.restore();
      ctx.fillText('whole', 0, 60);
    });
    expect(lines).toEqual([
      '<clipPath id="c1-1"><path d="M1 2 L31 2 L31 22 L1 22 Z"/></clipPath>',
      '<g clip-path="url(#c1-1)">',
      `<text x="0" y="20" ${FONT}>cut</text>`,
      '</g>',
      `<text x="0" y="60" ${FONT}>whole</text>`,
    ]);
  });

  it('cuts a clip inside another at both', () => {
    const lines = drawn(ctx => {
      for (const x of [0, 10]) {
        ctx.beginPath();
        ctx.rect(x, 0, 20, 20);
        ctx.clip();
      }
      ctx.fillRect(0, 0, 50, 50);
    });
    expect(lines[1]).toContain('<clipPath id="c1-2" clip-path="url(#c1-1)">');
    expect(lines[2]).toBe('<g clip-path="url(#c1-2)">');
  });
});

describe('boxes and pictures', () => {
  it('strokes a rectangle and keeps the path begun before it', () => {
    const lines = drawn(ctx => {
      ctx.beginPath();
      ctx.rect(0, 0, 5, 5);
      ctx.strokeRect(1, 1, 8, 8);
      ctx.fill();
    });
    expect(lines[0]).toContain('M1 1 L9 1 L9 9 L1 9 Z');
    expect(lines[0]).toContain('stroke-width="1"');
    expect(lines[1]).toContain('M0 0 L5 0 L5 5 L0 5 Z');
  });

  it('puts a picture where it is drawn, at its own pixels', () => {
    const picture = document.createElement('canvas');
    picture.width = 4;
    picture.height = 3;
    const [smooth, pixels] = drawn(ctx => {
      ctx.drawImage(picture, 1, 2, 40, 30);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(picture, 1, 2);
    });
    expect(smooth).toContain('x="1" y="2" width="40" height="30" preserveAspectRatio="none" href=');
    expect(pixels).toContain('width="4" height="3"');
    expect(pixels).toContain('image-rendering:pixelated');
    expect(pictureUrl).toHaveBeenLastCalledWith(picture, { width: 4, height: 3 });
  });

  it('writes an SVG as large as it is drawn, smooth, and only the part that shows', () => {
    const icon = Object.assign(new Image(), { src: 'data:image/svg+xml,<svg/>' });
    const ctx = new SvgContext2D({ size: { width: 200, height: 100 } });
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(icon, -50, 20, 400, 300);
    const image = ctx.toSvgContent();
    expect(image).toContain('x="0" y="20" width="200" height="80"');
    expect(image).not.toContain('pixelated');
    expect(svgPictureUrl).toHaveBeenLastCalledWith(
      icon,
      { width: 400, height: 300 },
      { x: 50, y: 0, width: 200, height: 80 }
    );
  });

  it('fails when the browser does not give the picture', () => {
    (pictureUrl as jest.Mock).mockReturnValueOnce(null);
    const picture = document.createElement('canvas');
    expect(() => drawn(ctx => ctx.drawImage(picture, 0, 0))).toThrow("can't be read");
  });
});
