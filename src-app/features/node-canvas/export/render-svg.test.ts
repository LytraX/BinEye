import { escapeXml, fitRadii, num, renderSvg, roundPathData } from './render-svg';
import type { ExportScene, ScenePrimitive } from './scene';

const FONTS = '/* fonts */';

/** A node with every primitive kind: header, bordered body, two texts, icon, bitmap, dot */
const SCENE: ExportScene = {
  bounds: { x: -60, y: -60, width: 320, height: 220 },
  background: { color: '#1f2937', opacity: 1 },
  lines: [
    {
      d: 'M 10.123 20.456 C 30.001 20.456, 40 80.556, 60.4 80',
      stroke: { color: '#f87171', opacity: 1 },
      width: 1,
    },
  ],
  nodes: [
    {
      id: 'n1',
      rect: { x: 0, y: 0, width: 200, height: 100 },
      primitives: [
        {
          type: 'box',
          rect: { x: 0, y: 0, width: 200, height: 24 },
          radius: [8, 8, 0, 0],
          fill: { color: '#00f5e4', opacity: 1 },
          border: null,
        },
        {
          type: 'box',
          rect: { x: 0, y: 24, width: 200, height: 76 },
          radius: [0, 0, 8, 8],
          fill: { color: '#1e293b', opacity: 1 },
          border: { width: 1, paint: { color: '#ffffff', opacity: 0.1 } },
        },
        {
          type: 'text',
          x: 100,
          y: 16.456,
          anchor: 'middle',
          text: 'Number & <co>',
          font: { family: 'Inter, "Segoe UI", sans-serif', size: 13, weight: 600, style: 'normal' },
          fill: { color: '#000000', opacity: 0.77 },
          letterSpacing: 0,
        },
        {
          type: 'text',
          x: 10,
          y: 50,
          anchor: 'start',
          text: 'A',
          font: { family: 'monospace', size: 12, weight: 400, style: 'italic' },
          fill: { color: '#e2e8f0', opacity: 1 },
          letterSpacing: 0.5,
        },
        {
          type: 'icon',
          rect: { x: 180, y: 4, width: 16, height: 16 },
          viewBox: '0 0 24 24',
          content: '<path d="M0 0h24v24H0z"/>',
          fill: { color: '#9fa6ad', opacity: 1 },
          stroke: null,
        },
        {
          type: 'image',
          rect: { x: 10, y: 60, width: 100.004, height: 20 },
          href: 'data:image/png;base64,AAAA',
        },
        {
          type: 'box',
          rect: { x: 194, y: 44, width: 12, height: 12 },
          radius: [6, 6, 6, 6],
          fill: { color: '#3b82f6', opacity: 1 },
          border: { width: 2, paint: { color: '#1e293b', opacity: 1 } },
        },
      ],
    },
  ],
};

const GOLDEN = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220" viewBox="-60 -60 320 220">',
  '<defs><style>/* fonts */</style></defs>',
  '<rect x="-60" y="-60" width="320" height="220" fill="#1f2937"/>',
  '<path d="M 10.12 20.46 C 30 20.46, 40 80.56, 60.4 80" fill="none" stroke="#f87171" stroke-width="1" stroke-linecap="round"/>',
  '<g data-node="n1">',
  '<path d="M8 0 H192 A8 8 0 0 1 200 8 V24 H0 V8 A8 8 0 0 1 8 0 Z" fill="#00f5e4"/>',
  '<path d="M0.5 24.5 H199.5 V92 A7.5 7.5 0 0 1 192 99.5 H8 A7.5 7.5 0 0 1 0.5 92 V24.5 Z" fill="#1e293b" stroke="#ffffff" stroke-opacity="0.1" stroke-width="1"/>',
  `<text x="100" y="16.46" text-anchor="middle" font-family="Inter, 'Segoe UI', sans-serif" font-size="13" font-weight="600" fill="#000000" fill-opacity="0.77" xml:space="preserve">Number &amp; &lt;co&gt;</text>`,
  '<text x="10" y="50" font-family="monospace" font-size="12" font-weight="400" font-style="italic" letter-spacing="0.5" fill="#e2e8f0" xml:space="preserve">A</text>',
  '<svg x="180" y="4" width="16" height="16" viewBox="0 0 24 24" fill="#9fa6ad"><path d="M0 0h24v24H0z"/></svg>',
  '<image x="10" y="60" width="100" height="20" preserveAspectRatio="none" href="data:image/png;base64,AAAA"/>',
  '<rect x="195" y="45" width="10" height="10" rx="5" fill="#3b82f6" stroke="#1e293b" stroke-width="2"/>',
  '</g>',
  '</svg>',
  '',
].join('\n');

/** The SVG of one node holding `primitives`, without fonts and without the watermark */
function renderPrimitives(primitives: ScenePrimitive[]): string[] {
  const svg = renderSvg(
    { ...SCENE, lines: [], nodes: [{ id: 'x', rect: SCENE.nodes[0].rect, primitives }] },
    { fonts: '', watermark: false }
  );
  const lines = svg.split('\n');
  return lines.slice(lines.indexOf('<g data-node="x">') + 1, lines.lastIndexOf('</g>'));
}

const WHITE = { color: '#ffffff', opacity: 1 };
const ACCENT = { color: '#3b82f6', opacity: 1 };

/**
 * The scene's primitives: gradient, checkerboards, shadows, per-side borders, rotation, opacity,
 * canvas
 */
const SCENE_26: ExportScene = {
  bounds: { x: 0, y: 0, width: 200, height: 120 },
  background: { color: '#1f2937', opacity: 1 },
  lines: [],
  nodes: [
    {
      id: 'n',
      rect: { x: 0, y: 0, width: 200, height: 120 },
      primitives: [
        {
          type: 'shadow',
          rect: { x: 0, y: 25, width: 200, height: 57 },
          radius: [0, 0, 8, 8],
          offsetX: 0,
          offsetY: 4,
          blur: 6,
          spread: -1,
          paint: { color: '#000000', opacity: 0.5 },
        },
        {
          type: 'box',
          rect: { x: 0, y: 0, width: 200, height: 25 },
          radius: [8, 8, 0, 0],
          fill: ACCENT,
          border: null,
          sides: { widths: [1, 1, 0, 1], paints: [ACCENT, ACCENT, null, ACCENT] },
        },
        {
          type: 'box',
          rect: { x: 10, y: 30, width: 50, height: 10 },
          radius: [0, 0, 0, 0],
          fill: null,
          border: null,
          sides: {
            widths: [1, 0, 1, 2],
            paints: [WHITE, null, ACCENT, ACCENT],
          },
        },
        {
          type: 'box',
          rect: { x: 10, y: 50, width: 100, height: 16 },
          radius: [0, 0, 0, 0],
          fill: { color: '#000000', opacity: 1 },
          border: null,
          image: {
            type: 'linear-gradient',
            x1: 10,
            y1: 58,
            x2: 110,
            y2: 58,
            stops: [
              { offset: 0, color: '#785634', opacity: 0 },
              { offset: 1, color: '#785634', opacity: 1 },
            ],
          },
        },
        {
          type: 'box',
          rect: { x: 120, y: 50, width: 16, height: 16 },
          radius: [4, 4, 4, 4],
          fill: { color: '#dddddd', opacity: 1 },
          border: { width: 1, paint: WHITE },
          image: { type: 'checkerboard', size: 8, colors: ['#dddddd', '#ffffff'] },
        },
        {
          type: 'box',
          rect: { x: 140, y: 50, width: 16, height: 16 },
          radius: [0, 0, 0, 0],
          fill: null,
          border: null,
          image: { type: 'checkerboard', size: 8, colors: ['#dddddd', '#ffffff'] },
        },
        {
          type: 'shadow',
          rect: { x: 160, y: 50, width: 10, height: 10 },
          radius: [0, 0, 0, 0],
          offsetX: 0,
          offsetY: 4,
          blur: 6,
          spread: 0,
          paint: { color: '#000000', opacity: 0.5 },
        },
        {
          type: 'box',
          rect: { x: 194.6, y: 94.6, width: 10.8, height: 10.8 },
          radius: [0, 0, 0, 0],
          fill: ACCENT,
          border: { width: 0.9, paint: WHITE },
          rotate: 45,
        },
        {
          type: 'text',
          x: 100,
          y: 15,
          anchor: 'middle',
          text: 'Mapper',
          font: { family: 'Inter', size: 12, weight: 400, style: 'normal' },
          fill: WHITE,
          letterSpacing: 0,
          opacity: 0.9,
        },
        {
          type: 'icon',
          rect: { x: 0, y: 0, width: 8, height: 8 },
          viewBox: '0 0 24 24',
          content: '<path d="M0 0h24v24H0z"/>',
          fill: WHITE,
          stroke: null,
          opacity: 0.5,
        },
        {
          type: 'canvas',
          rect: { x: 10, y: 70, width: 90, height: 20 },
          width: 90,
          height: 20,
          content: '<circle cx="5" cy="5" r="4" fill="#f9e65c"/>',
          opacity: 0.8,
        },
      ],
    },
  ],
};

const text = (anchor: 'start' | 'middle' | 'end'): ScenePrimitive => ({
  type: 'text',
  x: 5,
  y: 10,
  anchor,
  text: 't',
  font: { family: 'Inter', size: 12, weight: 400, style: 'normal' },
  fill: { color: '#ffffff', opacity: 1 },
  letterSpacing: 0,
});

describe('renderSvg', () => {
  it('writes the golden SVG of a hand-made scene', () => {
    expect(renderSvg(SCENE, { fonts: FONTS, watermark: false })).toBe(GOLDEN);
  });

  it('is deterministic', () => {
    expect(renderSvg(SCENE, { fonts: FONTS, watermark: false })).toBe(
      renderSvg(SCENE, { fonts: FONTS, watermark: false })
    );
  });

  it('writes no defs without fonts', () => {
    expect(renderSvg(SCENE, { fonts: '', watermark: false })).not.toContain('<defs>');
  });

  it('draws the frames under the wires, and a sheet without any as it was', () => {
    const [node] = SCENE.nodes;
    const svg = renderSvg({ ...SCENE, frames: [{ ...node, id: 'f1' }] }, { fonts: '' });
    const [frame, line, first] = ['data-frame="f1"', '<path d="M 10.12', 'data-node="n1"'].map(
      part => svg.indexOf(part)
    );
    expect(frame).toBeGreaterThan(0);
    expect(line).toBeGreaterThan(frame);
    expect(first).toBeGreaterThan(line);
    expect(renderSvg({ ...SCENE, frames: [] }, { fonts: '' })).toBe(
      renderSvg(SCENE, { fonts: '' })
    );
  });

  it('keeps the primitives in scene order and the nodes in scene order', () => {
    const svg = renderSvg(
      {
        ...SCENE,
        nodes: [
          { id: 'b', rect: SCENE.nodes[0].rect, primitives: [] },
          { id: 'a', rect: SCENE.nodes[0].rect, primitives: [] },
        ],
      },
      { fonts: '', watermark: false }
    );
    expect(svg.indexOf('data-node="b"')).toBeLessThan(svg.indexOf('data-node="a"'));
    // Lines are drawn under the nodes
    expect(svg.indexOf('<path')).toBeLessThan(svg.indexOf('<g '));
  });

  it('anchors text as its block aligns it', () => {
    expect(renderPrimitives([text('start'), text('middle'), text('end')])).toEqual([
      '<text x="5" y="10" font-family="Inter" font-size="12" font-weight="400" fill="#ffffff" xml:space="preserve">t</text>',
      '<text x="5" y="10" text-anchor="middle" font-family="Inter" font-size="12" font-weight="400" fill="#ffffff" xml:space="preserve">t</text>',
      '<text x="5" y="10" text-anchor="end" font-family="Inter" font-size="12" font-weight="400" fill="#ffffff" xml:space="preserve">t</text>',
    ]);
  });

  it('writes a paint opacity only below 1', () => {
    const box = (opacity: number): ScenePrimitive => ({
      type: 'box',
      rect: { x: 0, y: 0, width: 10, height: 10 },
      radius: [0, 0, 0, 0],
      fill: { color: '#ffffff', opacity },
      border: null,
    });
    expect(renderPrimitives([box(1), box(0.054)])).toEqual([
      '<rect x="0" y="0" width="10" height="10" fill="#ffffff"/>',
      '<rect x="0" y="0" width="10" height="10" fill="#ffffff" fill-opacity="0.05"/>',
    ]);
  });

  it('draws nothing for a box without fill and border, or without room inside its border', () => {
    expect(
      renderPrimitives([
        {
          type: 'box',
          rect: { x: 0, y: 0, width: 10, height: 10 },
          radius: [0, 0, 0, 0],
          fill: null,
          border: null,
        },
        {
          type: 'box',
          rect: { x: 0, y: 0, width: 1, height: 10 },
          radius: [0, 0, 0, 0],
          fill: null,
          border: { width: 1, paint: { color: '#000000', opacity: 1 } },
        },
      ])
    ).toEqual([]);
  });
});

const GOLDEN_26 = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120">',
  '<defs><style>/* fonts */</style>' +
    '<filter id="g1" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter>' +
    '<linearGradient id="g2" gradientUnits="userSpaceOnUse" x1="10" y1="58" x2="110" y2="58">' +
    '<stop offset="0" stop-color="#785634" stop-opacity="0"/><stop offset="1" stop-color="#785634"/></linearGradient>' +
    '<pattern id="g3" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#dddddd"/>' +
    '<rect x="4" width="4" height="4" fill="#ffffff"/><rect y="4" width="4" height="4" fill="#ffffff"/></pattern></defs>',
  '<rect x="0" y="0" width="200" height="120" fill="#1f2937"/>',
  '<g data-node="n">',
  // The shadow: moved down 4, shrunk by the spread, radii shrunk with it, blurred by the shared filter
  '<path d="M1 30 H199 V78 A7 7 0 0 1 192 85 H8 A7 7 0 0 1 1 78 V30 Z" fill="#000000" fill-opacity="0.5" filter="url(#g1)"/>',
  // A header: its fill, then its border of one colour as a ring (no bottom side: square inner corners)
  '<path d="M8 0 H192 A8 8 0 0 1 200 8 V25 H0 V8 A8 8 0 0 1 8 0 Z" fill="#3b82f6"/>',
  '<path d="M8 0 H192 A8 8 0 0 1 200 8 V25 H0 V8 A8 8 0 0 1 8 0 Z M8 1 H192 A7 7 0 0 1 199 8 V25 H1 V8 A7 7 0 0 1 8 1 Z" fill-rule="evenodd" fill="#3b82f6"/>',
  // Sides of different colours: one mitred quadrilateral per side
  '<path d="M10 30 L60 30 L60 31 L12 31 Z" fill="#ffffff"/>',
  '<path d="M60 40 L10 40 L12 39 L60 39 Z" fill="#3b82f6"/>',
  '<path d="M10 40 L10 30 L12 31 L12 39 Z" fill="#3b82f6"/>',
  // The gradient over the background colour
  '<rect x="10" y="50" width="100" height="16" fill="#000000"/>',
  '<rect x="10" y="50" width="100" height="16" fill="url(#g2)"/>',
  // Checkerboards share one pattern, tiled from each box's corner; the border on top
  '<rect x="120" y="50" width="16" height="16" rx="4" fill="#dddddd"/>',
  '<g transform="translate(120 50)"><rect x="0" y="0" width="16" height="16" rx="4" fill="url(#g3)"/></g>',
  '<rect x="120.5" y="50.5" width="15" height="15" rx="3.5" fill="none" stroke="#ffffff" stroke-width="1"/>',
  '<g transform="translate(140 50)"><rect x="0" y="0" width="16" height="16" fill="url(#g3)"/></g>',
  // A second shadow of the same blur shares the filter
  '<rect x="160" y="54" width="10" height="10" fill="#000000" fill-opacity="0.5" filter="url(#g1)"/>',
  // A diamond: rotated about its centre
  '<rect x="195.05" y="95.05" width="9.9" height="9.9" fill="#3b82f6" stroke="#ffffff" stroke-width="0.9" transform="rotate(45 200 100)"/>',
  '<text x="100" y="15" text-anchor="middle" font-family="Inter" font-size="12" font-weight="400" fill="#ffffff" opacity="0.9" xml:space="preserve">Mapper</text>',
  '<svg x="0" y="0" width="8" height="8" viewBox="0 0 24 24" fill="#ffffff" opacity="0.5"><path d="M0 0h24v24H0z"/></svg>',
  // A canvas drawn by its drawer, in its CSS px
  '<svg x="10" y="70" width="90" height="20" viewBox="0 0 90 20" preserveAspectRatio="none" opacity="0.8">',
  '<circle cx="5" cy="5" r="4" fill="#f9e65c"/>',
  '</svg>',
  '</g>',
  '</svg>',
  '',
].join('\n');

describe('renderSvg: the primitives (gradient, checkerboards, shadows, borders, rotation, opacity)', () => {
  it('writes the golden SVG of gradients, checkerboards, shadows, sides, rotation, canvases', () => {
    expect(renderSvg(SCENE_26, { fonts: FONTS, watermark: false })).toBe(GOLDEN_26);
  });

  it('writes defs without fonts when a primitive needs one', () => {
    const svg = renderSvg(SCENE_26, { fonts: '', watermark: false });
    expect(svg).toContain('<defs><filter id="g1"');
    expect(svg).not.toContain('<style>');
  });

  it('numbers ids per export, in order of first use', () => {
    const [shadow, , , gradient] = SCENE_26.nodes[0].primitives;
    const svg = renderSvg(
      { ...SCENE_26, nodes: [{ ...SCENE_26.nodes[0], primitives: [gradient, shadow, gradient] }] },
      { fonts: '', watermark: false }
    );
    expect(svg.match(/ id="g\d+"/g)).toEqual([' id="g1"', ' id="g2"', ' id="g3"']);
    expect(svg).toContain('<linearGradient id="g1"');
    expect(svg).toContain('<filter id="g2"');
  });

  it('groups a box of several parts for its rotation and opacity', () => {
    expect(
      renderPrimitives([
        {
          type: 'box',
          rect: { x: 0, y: 0, width: 10, height: 10 },
          radius: [0, 0, 0, 0],
          fill: WHITE,
          border: null,
          sides: { widths: [1, 0, 0, 0], paints: [ACCENT, null, null, null] },
          rotate: 90,
          opacity: 0.5,
        },
      ])
    ).toEqual([
      '<g transform="rotate(90 5 5)" opacity="0.5">',
      '<rect x="0" y="0" width="10" height="10" fill="#ffffff"/>',
      '<path d="M0 0 H10 V10 H0 V0 Z M0 1 H10 V10 H0 V1 Z" fill-rule="evenodd" fill="#3b82f6"/>',
      '</g>',
    ]);
  });
});

describe('render helpers', () => {
  it('rounds numbers to 2 decimals without -0', () => {
    expect(num(1.23456)).toBe('1.23');
    expect(num(-0.001)).toBe('0');
    expect(num(12)).toBe('12');
  });

  it('rounds every number of path data', () => {
    expect(roundPathData('M10.126 -0.001 L1e-7 3 C-4.444,.555 2 2')).toBe(
      'M10.13 0 L0 3 C-4.44,0.56 2 2'
    );
  });

  it('escapes XML and drops characters XML does not allow', () => {
    expect(escapeXml('a<b>&"c"\u0001')).toBe('a&lt;b&gt;&amp;&quot;c&quot;');
  });

  it('scales overlapping corner radii down as CSS does', () => {
    expect(fitRadii([10, 10, 10, 10], 12, 30)).toEqual([6, 6, 6, 6]);
    expect(fitRadii([4, 4, 0, 0], 100, 20)).toEqual([4, 4, 0, 0]);
  });
});

describe('renderSvg: cuts, lines, pictures and what sits on the wires', () => {
  const dot: ScenePrimitive = {
    type: 'box',
    rect: { x: 0, y: 0, width: 10, height: 10 },
    radius: [0, 0, 0, 0],
    fill: WHITE,
    border: null,
  };
  const cut = (radius: [number, number, number, number], primitives: ScenePrimitive[]) =>
    ({ type: 'clip', rect: { x: 1, y: 2, width: 30, height: 20 }, radius, primitives }) as const;
  const whole = (primitives: ScenePrimitive[]) =>
    renderSvg(
      { ...SCENE, lines: [], nodes: [{ id: 'x', rect: SCENE.nodes[0].rect, primitives }] },
      { fonts: '', watermark: false }
    );

  it('cuts a group at its box, one clipPath for each', () => {
    const svg = whole([cut([0, 0, 0, 0], [dot, cut([4, 4, 4, 4], [dot])])]);
    expect(svg.match(/<clipPath id="g\d+">\n?.*?\n?<\/clipPath>/gs)).toHaveLength(2);
    expect(svg).toContain('<rect x="1" y="2" width="30" height="20"/>');
    expect(svg).toContain('<rect x="1" y="2" width="30" height="20" rx="4"/>');
    // Nested groups: each uses a clip of its own
    const used = [...svg.matchAll(/<g clip-path="url\(#(g\d+)\)">/g)].map(m => m[1]);
    expect(new Set(used).size).toBe(2);
    for (const id of used) expect(svg).toContain(`<clipPath id="${id}">`);
  });

  it('cuts at corners of their own as a path', () => {
    expect(whole([cut([0, 0, 6, 6], [dot])])).toContain(
      '<path d="M1 2 H31 V16 A6 6 0 0 1 25 22 H7 A6 6 0 0 1 1 16 V2 Z"/>'
    );
  });

  it('writes a line with its pattern', () => {
    expect(
      renderPrimitives([
        { type: 'stroke', d: 'M0 1.234 H50', paint: ACCENT, width: 2, dash: [6, 4], opacity: 0.5 },
      ])
    ).toEqual([
      '<path d="M0 1.23 H50" fill="none" stroke="#3b82f6" stroke-width="2" stroke-dasharray="6 4" opacity="0.5"/>',
    ]);
  });

  it('writes a picture in its box, its pixels kept when it is enlarged without smoothing', () => {
    const href = 'data:image/png;base64,AA==';
    const image = { type: 'image', rect: { x: 1, y: 2, width: 3, height: 4 }, href } as const;
    const [smooth, pixels] = renderPrimitives([image, { ...image, pixelated: true }]);
    expect(smooth).toContain(`href="${href}"`);
    expect(smooth).toContain('x="1" y="2" width="3" height="4"');
    expect(smooth).not.toContain('pixelated');
    expect(pixels).toContain('image-rendering:pixelated');
  });

  it('writes a radial gradient by its circle', () => {
    const svg = whole([
      {
        ...dot,
        image: {
          type: 'radial-gradient',
          cx: 5,
          cy: 5,
          r: 4,
          stops: [
            { offset: 0, color: '#ffffff', opacity: 1 },
            { offset: 1, color: '#ffffff', opacity: 0 },
          ],
        },
      },
    ]);
    expect(svg).toMatch(
      /<radialGradient id="g1" gradientUnits="userSpaceOnUse" cx="5" cy="5" r="4"/
    );
  });

  it('draws the wires, then what sits on them, then the nodes', () => {
    const rect = { x: 0, y: 0, width: 10, height: 10 };
    const svg = renderSvg(
      { ...SCENE, labels: [{ id: 'wire', rect, primitives: [text('start')] }] },
      { fonts: '', watermark: false }
    );
    const line = svg.indexOf('stroke="#f87171"');
    const label = svg.indexOf('>t</text>');
    expect(line).toBeGreaterThan(0);
    expect(label).toBeGreaterThan(line);
    expect(svg.indexOf('data-node="n1"')).toBeGreaterThan(label);
  });
});
