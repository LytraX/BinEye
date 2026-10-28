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

/** The SVG of one node holding `primitives`, without fonts */
function renderPrimitives(primitives: ScenePrimitive[]): string[] {
  const svg = renderSvg(
    { ...SCENE, lines: [], nodes: [{ id: 'x', rect: SCENE.nodes[0].rect, primitives }] },
    { fonts: '' }
  );
  const lines = svg.split('\n');
  return lines.slice(lines.indexOf('<g data-node="x">') + 1, lines.indexOf('</g>'));
}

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
    expect(renderSvg(SCENE, { fonts: FONTS })).toBe(GOLDEN);
  });

  it('is deterministic', () => {
    expect(renderSvg(SCENE, { fonts: FONTS })).toBe(renderSvg(SCENE, { fonts: FONTS }));
  });

  it('writes no defs without fonts', () => {
    expect(renderSvg(SCENE, { fonts: '' })).not.toContain('<defs>');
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
      { fonts: '' }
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
