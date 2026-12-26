/**
 * @jest-environment node
 *
 * The reader behind check-colours.mjs: a colour written out, a shade by its number and an unknown
 * role are found in a stylesheet and in a component; what only looks like one isn't.
 */
import { coloursOf, rolesOf } from './colours';

const KNOWN = new Set(['app.text.soft', 'app.led.red', 'app.led.off']);
const found = (text: string, file: string) =>
  coloursOf(text, file, KNOWN).findings.map(({ line, text, kind }) => `${line} ${kind} ${text}`);
const roles = (text: string, file: string) => [...coloursOf(text, file, KNOWN).roles];

describe('a stylesheet', () => {
  it.each([
    ['color: #1e293b;', 'literal #1e293b'],
    ['color: #fff8;', 'literal #fff8'],
    ['box-shadow: 0 1px rgb(0 0 0 / 0.2);', 'literal rgb(0 0 0 / 0.2)'],
    ['background: hsla(10, 5%, 5%, 0.5);', 'literal hsla(10, 5%, 5%, 0.5)'],
    ['border: 1px solid white;', 'literal white'],
    ['--ground: Black;', 'literal Black'],
    ['color: var(--x, #ddd);', 'literal #ddd'],
    ['color: color(srgb 1 0 0);', 'literal color(srgb 1 0 0)'],
    ['color: var(--joy-palette-neutral-500);', 'shade --joy-palette-neutral-500'],
    ['color: var(--joy-palette-common-white);', 'shade --joy-palette-common-white'],
    ['color: var(--joy-colour-app-text-sofd);', 'unknown app.text.sofd'],
  ])('%s', (declaration, finding) => {
    expect(found(`.a {\n  ${declaration}\n}`, 'a.scss')).toEqual([`2 ${finding}`]);
  });

  it('finds one in a mixin’s argument, in a rule in a rule and in a last value', () => {
    expect(found('.a { @include ring(#abc); .b:hover { color: red } }', 'a.scss')).toEqual([
      '1 literal #abc',
      '1 literal red',
    ]);
  });

  it.each([
    'color: var(--joy-colour-app-text-soft);',
    'color: var(--joy-palette-text-primary);',
    'background: transparent; color: currentColor;',
    'white-space: nowrap; transition: background-color 1s;',
    'color: color-mix(in srgb, var(--a) 20%, transparent);',
    'grid-area: red; animation: tan 1s;',
    'mask: url(red.svg); width: calc(#{$red-width} * 2);',
    '// was #fff\n  /* white */',
  ])('leaves %s', declaration => {
    expect(found(`#add:hover, .red {\n  ${declaration}\n}`, 'a.scss')).toEqual([]);
  });
});

describe('a component', () => {
  it.each([
    [`<path stroke="#0f172a" />`, 'literal #0f172a'],
    [`<path fill="white" />`, 'literal white'],
    [`<b style={{ color: on ? 'red' : undefined }} />`, 'literal red'],
    [`<b style={{ border: \`1px solid \${'#202022'}\` }} />`, 'literal #202022'],
    [
      `<b style={{ boxShadow: \`0 0 \${n}px rgba(0, 0, 0, 0.5)\` }} />`,
      'literal rgba(0, 0, 0, 0.5)',
    ],
    [`<b style={{ border: '1px solid red' }} />`, 'literal red'],
    [`<b style={{ background: 'linear-gradient(red, transparent)' }} />`, 'literal red'],
    [`<b style={{ boxShadow: \`0 0 \${n}px black\` }} />`, 'literal black'],
    ['`rgba(0, 0, 0, ${alpha})`', 'literal rgba(0, 0, 0, '],
    [`(ctx.fillStyle = 'red')`, 'literal red'],
    [`(ctx.shadowColor = 'black')`, 'literal black'],
    [`theme.vars.palette.neutral[500]`, 'shade theme.vars.palette.neutral[500]'],
    [`<Box sx={{ bgcolor: 'neutral.500' }} />`, 'shade neutral.500'],
    [
      `<b style={{ color: 'var(--joy-palette-primary-300)' }} />`,
      'shade --joy-palette-primary-300',
    ],
    [`<b style={{ color: themeCssColor('app.text.sofd') }} />`, 'unknown app.text.sofd'],
    [`<b style={{ color: themeCssColor(\`app.light.\${on}\`) }} />`, 'unknown app.light.'],
  ])('%s', (jsx, finding) => {
    expect(found(`// one\nconst a = ${jsx};`, 'a.tsx')).toEqual([`2 ${finding}`]);
  });

  it.each([
    `<a href="#add" />`,
    `<b style={{ color: \`rgb(\${r}, \${g}, \${b})\` }} />`,
    `<b title="red">red #fff</b>`,
    `'issue #123'`,
    `document.querySelector('#add')`,
    `<b style={{ gridArea: 'red', border: 'var(--red)' }} />`,
    `<b style={{ color: 'inherit', background: 'transparent' }} />`,
    `<b /> // #fff`,
  ])('leaves %s', jsx => {
    expect(found(`const a = ${jsx}`, 'a.tsx')).toEqual([]);
  });
});

it('tells which roles a file uses: by a variable, by a path, and all under a path’s start', () => {
  expect(roles('.a { color: var(--joy-colour-app-text-soft); }', 'a.css')).toEqual([
    'app.text.soft',
  ]);
  expect(roles(`const PATHS = { red: 'app.led.red' };`, 'a.ts')).toEqual(['app.led.red']);
  expect(roles('themeCssColor(`app.led.${light}`)', 'a.ts')).toEqual(['app.led.']);
  expect(rolesOf({ app: { led: { red: { dark: '#f00', light: '#a00' } } } })).toEqual([
    'app.led.red',
  ]);
});
