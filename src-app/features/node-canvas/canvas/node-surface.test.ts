/**
 * What on the canvas is a control, and that every one is told: the components are read for elements
 * that take a press, and each must be one that `CONTROL` finds
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { CONTROL, isSurface } from './node-surface';

const ROOT = path.resolve(__dirname, '../../../');

/** Never on a sheet's canvas: a new folder isn't here, so its controls are looked at */
const OFF_CANVAS = [
  'features/docs/',
  'features/node-canvas/minimap/',
  'features/node-canvas/monitor-sidebar/sidebar-panes.tsx',
  'features/node-canvas/picker/',
  'features/node-canvas/ui/port-legend.tsx',
  'features/tools/bitsmixer/features/variables/variables-tab.tsx',
  'features/tools/words/features/bitnum/',
  'features/tools/words/features/colornum/',
  'features/tools/words/ui/blocks-minimap/',
  'ui/menu/',
];

/** The surface itself, how many elements a file has: a press selects a node, moves it, pans */
const SURFACE: Record<string, number> = {
  'features/node-canvas/canvas/node-canvas.tsx': 1,
  // A frame's title and its edges
  'features/node-canvas/frames/frame-layer.tsx': 2,
  'features/node-canvas/nodes/junction-node.tsx': 1,
  'features/node-canvas/nodes/node-header.tsx': 1,
  'features/node-canvas/nodes/node-shell.tsx': 1,
  // A wire, by a double-click or Alt+click
  'features/node-canvas/ui/connection-edge.tsx': 1,
  'features/tools/bitsmixer/features/nodes/bm-node-frame.tsx': 1,
  'features/tools/bitsmixer/features/sheets/bitsmixer-sheet/bitsmixer-sheet.tsx': 1,
  'features/tools/words/features/calculator/nodes/base/node-header.tsx': 1,
  'features/tools/words/features/sheets/calculator-sheet/calculator-sheet.tsx': 1,
};

const PRESS = /^(on(Click|DoubleClick|MouseDown|PointerDown|TouchStart)(Capture)?|draggable)$/;

function components(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const at = path.join(folder, entry.name);
    if (entry.isDirectory()) return components(at);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [at] : [];
  });
}

/** A handler that only keeps the press from what is around the element, under an `if` or not */
function onlyStops(handler: ts.Expression | undefined): boolean {
  if (handler && ts.isIdentifier(handler)) return handler.text === 'stop';
  if (handler && ts.isConditionalExpression(handler))
    return [handler.whenTrue, handler.whenFalse].every(
      side => side.getText() === 'undefined' || onlyStops(side)
    );
  if (!handler || !ts.isArrowFunction(handler)) return false;
  const stops = (node: ts.Node): boolean => {
    if (ts.isBlock(node)) return node.statements.every(stops);
    if (ts.isIfStatement(node)) return stops(node.thenStatement) && !node.elseStatement;
    if (ts.isExpressionStatement(node)) return stops(node.expression);
    return (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ['stopPropagation', 'preventDefault'].includes(node.expression.name.text)
    );
  };
  return stops(handler.body);
}

/** The element as it's written: its tag and the attributes that tell a control */
function drawn(
  tag: string,
  attributes: Map<string, ts.JsxAttributeValue | undefined>
): HTMLElement {
  const element = document.createElement(tag);
  for (const name of ['role', 'tabIndex', 'data-node-control']) {
    if (!attributes.has(name)) continue;
    const value = attributes.get(name);
    const inner = value && ts.isJsxExpression(value) ? value.expression : value;
    // A role or a tab stop it has only sometimes tells nothing
    const text =
      inner && (ts.isLiteralExpression(inner) || ts.isPrefixUnaryExpression(inner))
        ? inner.getText().replace(/^['"]|['"]$/g, '')
        : undefined;
    if (name === 'data-node-control' || text !== undefined) element.setAttribute(name, text ?? '');
  }
  return element;
}

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;
type Attributes = Map<string, ts.JsxAttributeValue | undefined>;

function eachTag(
  file: string,
  source: string,
  see: (node: Tag, tag: string, attributes: Attributes, tree: ts.SourceFile) => void
) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attributes = node.attributes.properties
        .filter(ts.isJsxAttribute)
        .map(attribute => [attribute.name.getText(), attribute.initializer] as const);
      see(node, node.tagName.getText(), new Map(attributes), tree);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
}

/** The components that give an element that is no control whatever props they get, a press's too */
function passing(file: string, source: string): string[] {
  const found: string[] = [];
  eachTag(file, source, (node, tag, attributes) => {
    if (!/^[a-z]/.test(tag) || !node.attributes.properties.some(ts.isJsxSpreadAttribute)) return;
    if (drawn(tag, attributes).matches(CONTROL)) return;
    let around: ts.Node = node;
    while (around.parent && !ts.isSourceFile(around.parent)) around = around.parent;
    const name = ts.isFunctionDeclaration(around)
      ? around.name?.text
      : ts.isVariableStatement(around) && around.declarationList.declarations[0].name.getText();
    if (name) found.push(name);
  });
  return found;
}

/**
 * `file:line` of each element that takes a press and is no control to `CONTROL`, and of each use of
 * a component in `passes` that gives it one
 */
function unmarked(file: string, source: string, passes: readonly string[] = []): string[] {
  const found: string[] = [];
  eachTag(file, source, (node, tag, attributes, tree) => {
    const reacts = [...attributes].some(([name, value]) => {
      const handler = value && ts.isJsxExpression(value) ? value.expression : undefined;
      return PRESS.test(name) && !onlyStops(handler);
    });
    const plain = /^[a-z]/.test(tag) || passes.includes(tag);
    if (plain && reacts && !drawn(tag, attributes).matches(CONTROL))
      found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
  });
  return found;
}

const all = components(ROOT).map(at => path.relative(ROOT, at).split(path.sep).join('/'));
const source = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const passes = all
  .filter(file => !OFF_CANVAS.some(place => file.startsWith(place)))
  .flatMap(file => passing(file, source(file)));
const read = (file: string) => unmarked(file, source(file), passes);

it('every element that takes a press is a control, by its tag, role, tab stop or mark', () => {
  const files = all.filter(
    file => !(file in SURFACE) && !OFF_CANVAS.some(place => file.startsWith(place))
  );
  expect(files.length).toBeGreaterThan(100);
  expect(files.flatMap(read)).toEqual([]);
});

it('the surface’s files have no control unmarked, and no place is left out for nothing', () => {
  expect(Object.keys(SURFACE).map(file => [file, read(file).length])).toEqual(
    Object.entries(SURFACE)
  );
  const idle = OFF_CANVAS.filter(
    place => !all.some(file => file.startsWith(place) && read(file).length)
  );
  expect(idle).toEqual([]);
});

it.each([
  ['<div onClick={toggle} />', 1],
  ['<span onPointerDown={locked ? undefined : press} />', 1],
  ['<span role={on ? "button" : undefined} onClick={toggle} />', 1],
  ['<div draggable={missing} />', 1],
  ['<div onMouseDown={e => { e.stopPropagation(); pick(); }} />', 1],
  ['<div data-node-control onClick={toggle} />', 0],
  ['<div role="button" onClick={toggle} />', 0],
  ['<div tabIndex={0} onClick={toggle} />', 0],
  ['<button onClick={toggle} />', 0],
  ['<div onMouseDown={action ? e => e.stopPropagation() : undefined} />', 0],
  ['<div tabIndex={-1} onClick={toggle} />', 0],
  ['<div onMouseDown={e => { if (!space) e.stopPropagation(); }} />', 0],
])('reads %s', (source, count) => {
  expect(unmarked('a.tsx', source)).toHaveLength(count);
});

it('reads a press given through a component to a plain element, and through one to a button', () => {
  const strip = 'export function Strip(props) { return <div {...props} />; }';
  const chip = 'export const Chip = props => <button {...props} />;';
  expect([passing('a.tsx', strip), passing('a.tsx', chip)]).toEqual([['Strip'], []]);
  expect(passes).toEqual(expect.arrayContaining(['EdgeStrip', 'EdgeValue']));
  expect(unmarked('a.tsx', '<Strip onMouseDown={pick} />', ['Strip'])).toHaveLength(1);
  expect(unmarked('a.tsx', '<Strip onMouseDown={stop} />', ['Strip'])).toEqual([]);
  expect(unmarked('a.tsx', '<Strip data-node-control onClick={pick} />', ['Strip'])).toEqual([]);
});

describe('the surface', () => {
  const at = (html: string) => {
    document.body.innerHTML = `<main tabindex="0"><div id="canvas" tabindex="-1">
      <div data-node-canvas-node="a">${html}</div></div><p id="beside"></p></main>`;
    const canvas = document.getElementById('canvas') as HTMLElement;
    return isSurface(canvas.querySelector('#x') ?? canvas, canvas);
  };

  it.each([
    ['the canvas', ''],
    ['text in a body', '<div><span id="x">DEC</span></div>'],
    ['a header', '<div data-node-header><span id="x">ADD</span></div>'],
    ['a header’s button', '<div data-node-header><button><svg id="x"></svg></button></div>'],
    ['a header’s badge', '<div data-node-header><i role="button" tabindex="0" id="x"></i></div>'],
    ['a picture that is only read', '<canvas role="img" id="x"></canvas>'],
  ])('is %s', (_name, html) => expect(at(html)).toBe(true));

  it.each([
    ['a button in a body', '<button><svg id="x"></svg></button>'],
    ['a strip of bits', '<canvas role="application" id="x"></canvas>'],
    ['what is marked', '<div data-node-control><b id="x">MIN</b></div>'],
    ['a view with its own keys', '<div tabindex="0"><p id="x"></p></div>'],
    ['a name typed in a header', '<div data-node-header><input id="x" /></div>'],
    [
      'a popover in a header',
      '<div data-node-header><div role="dialog"><button id="x"></button></div></div>',
    ],
  ])('is not %s', (_name, html) => expect(at(html)).toBe(false));

  it('is not beside the canvas', () => {
    at('');
    const canvas = document.getElementById('canvas') as HTMLElement;
    expect(isSurface(document.getElementById('beside') as Element, canvas)).toBe(false);
  });
});
