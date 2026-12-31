/** An agent's picture of a sheet, with the page's own stores: the drawing itself is stood in for */
import '@i18n';
import { TextDecoder, TextEncoder } from 'node:util';
import type { StandIn } from '@shared/headless/test-host';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import {
  drawSheet,
  measureSheet,
  type ExportedSheet,
  type MeasuredSheet,
} from '@features/node-canvas/export/export-sheet';
import type { ShownCanvas } from '@features/node-canvas/export/shown-canvas';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { historyStepIds } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useViewStateStore } from '@/words/stores';
import { shownCanvas as bitsMixerCanvas } from '@/bitsmixer/features/sheets/bitsmixer-sheet/shown-sheet';
import { shownCanvas as wordsCanvas } from '@/words/features/calculator/export/shown-sheet';
import { useDrawnTool } from '@ui/drawn-tool';
import { markLoad } from '@utils/load-marks';
import '@utils/blob-test-utils';
import { askPage, connectPage, TestAgent } from './agent-test-utils';
import { documentCalled, showsTool, type SheetDrawing } from './open-documents';
import { bitsMixerSide, wordsSide, type Side } from './open-edits-test-utils';

Object.assign(globalThis, { TextDecoder, TextEncoder });

jest.mock('@features/node-canvas/export/export-sheet', () => ({
  measureSheet: jest.fn(),
  drawSheet: jest.fn(),
}));

/** What each picture showed, as its sheet was measured */
const drawn: { sheet: string; nodes: readonly string[]; part?: true; scale: unknown }[] = [];
/** Runs while a sheet is measured */
let measuring: (() => void) | null = null;
/** Runs while what was measured is drawn */
let drawing: (() => void) | null = null;
const container = document.createElement('div');
document.body.append(container);
const engine = { getContainer: () => container } as unknown as NodeCanvasEngine;
const canvases: [Side, ShownCanvas][] = [
  [bitsMixerSide, bitsMixerCanvas],
  [wordsSide, wordsCanvas],
];

beforeAll(() => {
  markLoad('react-commit');
  markLoad('doc-restored');
  connectPage();
  useDrawnTool.subscribe(({ tool }) => {
    for (const [side, canvas] of canvases) if (side.tool === tool) canvas.engine = engine;
  });
});

beforeEach(() => {
  drawn.length = 0;
  measuring = null;
  drawing = null;
  container.replaceChildren();
  useEngineStore.setState({ problem: { kind: 'unavailable', message: '' }, cancelled: {} });
  jest.mocked(measureSheet).mockImplementation((sheet: ExportedSheet) => {
    const side = sheet.tool === 'words' ? wordsSide : bitsMixerSide;
    const { nodeIds: nodes, part } = sheet;
    drawn.push({ sheet: side.shown(), nodes, scale: undefined, ...(part ? { part } : {}) });
    measuring?.();
    return Promise.resolve({ tool: sheet.tool } as MeasuredSheet);
  });
  jest.mocked(drawSheet).mockImplementation((_measured, format, scale) => {
    drawn[drawn.length - 1].scale = scale;
    drawing?.();
    return Promise.resolve({
      blob: new Blob([format === 'svg' ? '<svg/>' : 'png']),
      ...{ scale: format === 'svg' ? null : typeof scale === 'number' ? scale : 0.4 },
      ...{ width: 300, height: 200 },
    });
  });
});

async function opened(side: Side, more: StandIn = {}, isShown = true) {
  side.open();
  const first = side.shown();
  const canvas = side.tool === 'words' ? wordsCanvas : bitsMixerCanvas;
  canvas.engine = isShown ? engine : null;
  showsTool(isShown ? side.tool : null);
  const agent = new TestAgent({
    folders: ['/out'],
    allowed: { read: [], write: ['/out'] },
    ...more,
  });
  globalThis.bineyeHost.guardFolders([], ['/out']);
  const id = await agent.idOf(side.tool);
  const picture = (args: object = {}) => agent.finish('export_sheet', { document: id, ...args });
  return { agent, id, first, picture };
}
/** The nodes' elements, made anew whenever another sheet is shown, as the tools make them */
function nodesOnPage(side: Side): () => void {
  let shown: string | null = null;
  const show = () => {
    if (side.shown() === shown) return;
    shown = side.shown();
    container.innerHTML = `<div data-node-canvas-node="${shown}">
      <textarea></textarea><textarea class="text">A text</textarea><ul class="rows"></ul></div>`;
  };
  show();
  const later = () => queueMicrotask(show);
  const offs = [useSheetsStore.subscribe(later), useViewStateStore.subscribe(later)];
  return () => offs.forEach(off => off());
}
const fields = () =>
  [
    container.querySelector('.text') as HTMLTextAreaElement,
    container.querySelector('.rows') as HTMLElement,
  ] as const;

const textOf = (bytes?: Uint8Array) => bytes && new TextDecoder().decode(bytes);

describe.each([
  ['bitsmixer', bitsMixerSide],
  ['words', wordsSide],
])('%s', (_tool, side) => {
  /** The user's sheet, one with two nodes of its own that isn't shown, and a view of theirs */
  async function two(more: StandIn = {}, isShown = true) {
    const made = await opened(side, more, isShown);
    const other = side.addSheet();
    const nodes = [side.add('source', 10, 20), side.add('view', 400, 20)];
    side.select(made.first);
    side.look(31, 47, side.tool === 'bitsmixer' ? 'use' : null);
    side.flush();
    side.save();
    const { windows } = await made.agent.call('list_open');
    const said = async () => (await made.agent.call('list_open')).windows;
    return { ...made, other, nodes, said, windows };
  }

  it('is of the sheet shown without any other named, and small text is told', async () => {
    const { picture, first } = await two();
    const reply = await picture();
    expect(reply).toMatchObject({ sheet: { id: first }, width: 300, height: 200, scale: 0.4 });
    expect(reply.text).toMatch(/too small to read/);
    expect(drawn).toMatchObject([{ sheet: first, scale: { scale: 2, side: 1568 } }]);
    expect(drawn[0].part).toBeUndefined();
  });

  it.each([true, false])('brings the user’s sheet back as it was (tool shown: %s)', async shown => {
    const { picture, other, nodes, said, windows } = await two({}, shown);
    const view = side.view();
    const steps = historyStepIds();
    expect(await picture({ sheet: other.name })).toMatchObject({ sheet: other });
    expect(drawn).toMatchObject([{ sheet: other.id, nodes }]);
    expect(side.view()).toEqual(view);
    expect(historyStepIds()).toEqual(steps);
    expect(await said()).toEqual(windows);
    expect(useDrawnTool.getState().tool).toBeNull();
  });

  it('takes only the nodes named', async () => {
    const { picture, other, nodes } = await two();
    await picture({ sheet: other.id, nodes: [nodes[1]] });
    expect(drawn).toMatchObject([{ sheet: other.id, nodes: [nodes[1]], part: true }]);
  });

  it('ends as the user does anything, whose key reaches nothing', async () => {
    const { picture, other, said, windows } = await two();
    const view = side.view();
    const heard = jest.fn();
    document.addEventListener('keydown', heard);
    const asked = picture({ sheet: other.id });
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(side.shown()).toBe(other.id);
    const key = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true });
    document.body.dispatchEvent(key);
    expect((await asked).error?.key).toBe('mcp.app.pictureBusy');
    document.removeEventListener('keydown', heard);
    expect(heard).not.toHaveBeenCalled();
    expect(key.defaultPrevented).toBe(true);
    expect([drawn, side.view()]).toEqual([[], view]);
    expect(await said()).toEqual(windows);
  });

  it('lets no agent’s change in until the user’s sheet is back', async () => {
    const { agent, id, picture, other } = await two();
    const { revision = '' } = await agent.call('describe_document', { document: id });
    const answers: unknown[] = [];
    const apply = () => askPage({ type: 'apply', id, revision, content: '{}', wait: 0 });
    measuring = () => answers.push(apply()?.result);
    await picture({ sheet: other.id });
    expect(answers).toEqual([{ busy: true }]);
    expect(apply()?.result).not.toEqual({ busy: true });
  });

  it('gives the sheet back when it can’t be drawn, and says why', async () => {
    const { picture, other } = await two();
    const view = side.view();
    const told = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.mocked(measureSheet).mockRejectedValueOnce(new Error('Not measured.'));
    const { error } = await picture({ sheet: other.id });
    expect(error).toEqual({
      key: 'mcp.app.notDrawn',
      text: 'BinEye couldn’t draw this sheet: Not measured.',
    });
    told.mockRestore();
    expect(side.view()).toEqual(view);
  });

  it('gives the user their sheet and keys back before it is drawn', async () => {
    const { picture, other } = await two();
    const view = side.view();
    const heard = jest.fn();
    document.addEventListener('keydown', heard);
    let meanwhile: unknown;
    drawing = () => {
      meanwhile = side.view();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    };
    expect(await picture({ sheet: other.id })).toMatchObject({ scale: 0.4 });
    document.removeEventListener('keydown', heard);
    expect(meanwhile).toEqual(view);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('keeps the caret and what is scrolled (of another: %s)', async away => {
    const { picture, other, first } = await two();
    const end = nodesOnPage(side);
    const [field, list] = fields();
    field.focus();
    field.setSelectionRange(2, 5, 'backward');
    list.scrollTop = 40;
    await picture({ sheet: away ? other.id : first });
    const [now, scrolled] = fields();
    end();
    expect(now === field).toBe(!away);
    expect(document.activeElement).toBe(now);
    expect([now.selectionStart, now.selectionEnd, now.selectionDirection]).toEqual([
      ...[2, 5, 'backward'],
    ]);
    expect(scrolled.scrollTop).toBe(40);
  });

  it('leaves a user who goes on in the sheet shown where they are', async () => {
    const { picture, first } = await two();
    const end = nodesOnPage(side);
    const [field, list] = fields();
    const other = container.querySelector('textarea') as HTMLTextAreaElement;
    field.focus();
    list.scrollTop = 40;
    measuring = () => {
      other.focus();
      list.scrollTop = 80;
    };
    expect((await picture({ sheet: first })).error).toBeUndefined();
    end();
    expect(document.activeElement).toBe(other);
    expect(list.scrollTop).toBe(80);
  });

  it('waits for a user in a text that is there only while they edit it', async () => {
    const { picture, other, first } = await two();
    const end = nodesOnPage(side);
    const [field] = fields();
    field.setAttribute('data-while-editing', '');
    field.focus();
    for (const sheet of [other.id, first])
      expect((await picture({ sheet })).error?.key).toBe('mcp.app.pictureBusy');
    expect(document.activeElement).toBe(field);
    expect(drawn).toEqual([]);
    end();
  });

  it('leaves a document opened meanwhile as it is', async () => {
    const { picture, other } = await two();
    let view: unknown;
    measuring = () => {
      side.open();
      side.addSheet();
      view = side.view();
    };
    expect((await picture({ sheet: other.id })).error?.key).toBe('mcp.app.pictureBusy');
    expect(side.view()).toEqual(view);
  });

  it('lets go of everything and answers when something throws', async () => {
    const { id, picture, other, first } = await two();
    const told = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const source = documentCalled(id)?.source.live?.drawing as SheetDrawing;
    const heard = jest.fn();
    document.addEventListener('keydown', heard);
    const fail = (what: string) => () => {
      throw new Error(what);
    };
    const visit = jest.spyOn(source, 'visit').mockReturnValueOnce(fail('No way back.'));
    expect((await picture({ sheet: other.id })).error?.text).toMatch(/: No way back\./);
    const waits = jest.spyOn(source, 'waits').mockImplementationOnce(fail('Not told.'));
    expect((await picture({ sheet: first })).error?.text).toMatch(/: Not told\./);
    const nodes = jest.spyOn(source, 'nodes').mockImplementationOnce(fail('No nodes.'));
    expect((await picture({ sheet: first })).error?.text).toMatch(/: No nodes\./);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(told).toHaveBeenCalledTimes(3);
    expect(useDrawnTool.getState().tool).toBeNull();
    document.removeEventListener('keydown', heard);
    for (const spy of [told, visit, waits, nodes]) spy.mockRestore();
    expect((await picture({ sheet: first })).error).toBeUndefined();
  });

  it('is of no sheet the user went on to while theirs was measured', async () => {
    const { agent, id, picture, other, first } = await two();
    const { revision = '' } = await agent.call('describe_document', { document: id });
    let change: unknown;
    measuring = () => {
      change = askPage({ type: 'apply', id, revision, content: '{}', wait: 0 })?.result;
      side.select(other.id);
    };
    expect((await picture({ sheet: first })).error?.key).toBe('mcp.app.pictureBusy');
    expect(change).toEqual({ busy: true });
    expect(side.shown()).toBe(other.id);
  });

  it('says so when a node went meanwhile', async () => {
    const { agent, picture, nodes, other, first } = await two();
    agent.beforeAsk = type => {
      if (type !== 'picture') return;
      agent.beforeAsk = null;
      side.select(other.id);
      side.remove(nodes[1]);
      side.select(first);
    };
    const { error } = await picture({ sheet: other.id, nodes: [nodes[1]] });
    expect(error?.key).toBe('mcp.app.pictureChanged');
    expect(drawn).toEqual([]);
  });

  it('writes an SVG or a PNG, and replaces only what this server made', async () => {
    const taken = { '/out/theirs.png': new Uint8Array([1]) };
    const { agent, picture, first } = await two({ files: taken });
    const written = () => agent.log.written;
    expect(await picture({ file: '/out/a.svg' })).toMatchObject({ file: '/out/a.svg', width: 300 });
    expect(textOf(written()['/out/a.svg'])).toBe('<svg/>');
    const png = await picture({ file: '/out/b.png' });
    expect(png).toMatchObject({ file: '/out/b.png', scale: 2 });
    expect(png.text).toBeUndefined();
    expect(textOf(written()['/out/b.png'])).toBe('png');
    expect(await picture({ file: '/out/b.png', scale: 4 })).toMatchObject({ scale: 4 });
    expect(drawn.map(({ scale }) => scale)).toEqual([undefined, 2, 4]);
    const { error } = await picture({ file: '/out/theirs.png' });
    expect(error?.key).toBe('mcp.write.exists');
    expect(written()['/out/theirs.png']).toBeUndefined();
    expect(drawn).toHaveLength(3);
    expect(side.shown()).toBe(first);
  });

  it('is refused before anything is drawn', async () => {
    const { picture } = await two();
    const why = async (args: object) => (await picture(args)).error?.key;
    expect(await why({ scale: 2 })).toBe('mcp.app.pictureFile');
    expect(await why({ format: 'svg' })).toBe('mcp.app.pictureFile');
    expect(await why({ file: '/out/a.svg', scale: 2 })).toBe('mcp.app.pictureScale');
    expect(await why({ file: '/out/a.gif' })).toBe('mcp.app.pictureEnding');
    expect(await why({ file: '/out/a.png', format: 'svg' })).toBe('mcp.app.pictureEnding');
    expect(await why({ file: '/away/a.png' })).toBe('cli.write.outside');
    expect(await why({ document: '/out/closed.bineye' })).toBe('mcp.app.pictureOpen');
    expect(await why({ sheet: 'Nowhere' })).toBe('cli.names.noSheet');
    const empty = side.addSheet();
    expect(await why({ sheet: empty.id })).toBe('mcp.app.pictureEmpty');
    expect(drawn).toEqual([]);
  });
});

it('has no picture of a number sheet', async () => {
  const { picture } = await opened(wordsSide);
  expect((await picture({ sheet: 'Value' })).error?.key).toBe('mcp.app.pictureNumber');
});

it('leaves out what is made with a secret, on a sheet that isn’t shown too', async () => {
  const { picture, first } = await opened(bitsMixerSide);
  const { id: signed } = bitsMixerSide.addSheet();
  const sheet = useSheetStore.getState();
  const key = sheet.addNode({ kind: 'secret' }, { x: 0, y: 0 });
  const bend = sheet.addNode({ kind: 'reroute' }, { x: 100, y: 0 });
  const check = sheet.addNode({ kind: 'monitor.hex' }, { x: 200, y: 0 });
  const plain = bitsMixerSide.add('source', 0, 200);
  const view = bitsMixerSide.add('view', 200, 200);
  bitsMixerSide.connect(key, bend);
  bitsMixerSide.connect(bend, check);
  bitsMixerSide.connect(plain, view);
  bitsMixerSide.flush();
  const reply = await picture();
  expect(drawn).toEqual([expect.objectContaining({ nodes: [plain, view], part: true })]);
  expect(reply.text).toContain('3 of the nodes');
  bitsMixerSide.select(first);
  await picture({ sheet: signed, nodes: [check, view] });
  expect(drawn[1].nodes).toEqual([view]);
  const { error } = await picture({ sheet: signed, nodes: [check] });
  expect(error?.key).toBe('mcp.app.pictureSecret');
  expect(drawn).toHaveLength(2);
  await picture();
  expect(drawn[2]).not.toHaveProperty('part');
});

it('leaves a definition open over the tab, and opens it again', async () => {
  const { picture, first } = await opened(bitsMixerSide);
  bitsMixerSide.definition();
  bitsMixerSide.look(5, 6, 'k');
  const view = bitsMixerSide.view();
  const { levels } = useOpenChain.getState();
  expect(levels).toHaveLength(1);
  await picture();
  expect(drawn[0].nodes).toEqual(expect.arrayContaining(['use', 'view']));
  expect(drawn[0].sheet).toBe(first);
  expect(bitsMixerSide.view()).toEqual(view);
  expect(useOpenChain.getState().levels).toEqual(levels);
});

it('doesn’t leave a sheet whose runs the user stopped', async () => {
  const { picture } = await opened(bitsMixerSide);
  const { id } = bitsMixerSide.addSheet();
  bitsMixerSide.add('source', 1, 1);
  bitsMixerSide.select('sheet-1');
  useEngineStore.setState({ cancelled: { use: true } });
  jest.useFakeTimers();
  const asked = picture({ sheet: id });
  await jest.advanceTimersByTimeAsync(11_000);
  jest.useRealTimers();
  expect((await asked).error?.key).toBe('mcp.app.pictureHeld');
  expect(bitsMixerSide.shown()).toBe('sheet-1');
});
