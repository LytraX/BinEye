/** A place in an open document that an agent shows the user, with the page's own stores */
import '@i18n';
import { TextDecoder, TextEncoder } from 'node:util';
import '@/bitsmixer/features/document/open';
import { sidebarTabs } from '@/bitsmixer/features/sidebar/sidebar';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { sheetFit } from '@/bitsmixer/stores/sheet-fit';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { sheetFit as wordsFit } from '@/words/stores/sheet-fit';
import { markLoad } from '@utils/load-marks';
import { connectPage, TestAgent } from './agent-test-utils';
import { bitsMixerSide, wordsSide, type Side } from './open-edits-test-utils';

Object.assign(globalThis, { TextDecoder, TextEncoder });

let agent: TestAgent;

beforeAll(() => {
  markLoad('react-commit');
  markLoad('doc-restored');
  connectPage();
});
beforeEach(() => {
  agent = new TestAgent();
  sheetFit.cancel();
  wordsFit.cancel();
});

/** Two nodes on the first sheet, with the second one shown */
async function two(side: Side) {
  side.open();
  const first = side.shown();
  const nodes = [side.add('source', 900, 900), side.add('view', 1500, 900)];
  const { id: second } = side.addSheet();
  side.select(second);
  side.flush();
  const id = await agent.idOf(side.tool);
  const { revision } = await agent.call('describe_document', { document: id });
  const show = (more: object) => agent.call('show', { document: id, ...more });
  return { first, second, nodes, id, revision, show };
}

describe.each([
  ['bitsmixer', bitsMixerSide, sheetFit],
  ['words', wordsSide, wordsFit],
])('%s', (_tool, side, fit) => {
  it('shows nodes on their sheet, and changes nothing of the document', async () => {
    const { first, nodes, id, revision, show } = await two(side);
    expect(await show({ nodes })).toMatchObject({ window: 'w1', front: true });
    expect(side.shown()).toBe(first);
    expect(fit.pending && fit.nodes).toEqual(nodes);
    const store = side.tool === 'bitsmixer' ? useSheetStore : useCalculatorStore;
    expect(store.getState().selected).toEqual(nodes);
    const after = await agent.call('describe_document', { document: id });
    expect(after.revision).toBe(revision);
  });

  it('shows a sheet alone with the view it had', async () => {
    const { first, show } = await two(side);
    expect((await show({ sheet: first })).error).toBeUndefined();
    expect(side.shown()).toBe(first);
    expect(fit.pending).toBe(false);
  });

  it('says what isn’t there, or is elsewhere, and stays where it is', async () => {
    const { first, second, nodes, show } = await two(side);
    expect((await show({ nodes: ['nowhere'] })).error?.key).toBe('mcp.node.unknown');
    expect((await show({ sheet: 'nowhere' })).error?.key).toBe('cli.names.noSheet');
    expect((await show({ sheet: second, nodes: [`${first}/${nodes[0]}`] })).error?.key).toBe(
      'mcp.edits.nodeElsewhere'
    );
    expect((await show({ nodes: [nodes[0]], monitor: true })).error?.key).toBe(
      'mcp.app.notMonitor'
    );
    expect((await show({ nodes, monitor: true })).error?.key).toBe('mcp.app.notMonitor');
    expect((await agent.call('show', { window: 'w1', nodes })).error?.key).toBe(
      'mcp.app.showNeeds'
    );
    expect(side.shown()).toBe(second);
    expect(fit.pending).toBe(false);
    expect(agent.log.asked.some(({ type }) => type === 'front')).toBe(false);
  });

  it('waits for a user in the middle of something', async () => {
    const { second, nodes, show } = await two(side);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    const reply = await show({ nodes });
    document.body.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(reply.error?.key).toBe('mcp.app.busy');
    expect(side.shown()).toBe(second);
    expect((await show({ nodes })).error).toBeUndefined();
  });
});

it('opens a monitor in the sidebar', async () => {
  const { nodes, show } = await two(bitsMixerSide);
  useBmSettings.getState().setSidebarSetting('open', false);
  expect((await show({ nodes: [nodes[1]], monitor: true })).error).toBeUndefined();
  expect(useBmSettings.getState().sidebar.open).toBe(true);
  expect(JSON.stringify(sidebarTabs.state.tabs)).toContain(nodes[1]);
});

it('leaves a definition open over the sheet', async () => {
  const { first, nodes, show } = await two(bitsMixerSide);
  bitsMixerSide.select(first);
  bitsMixerSide.definition();
  expect(useOpenChain.getState().levels).toHaveLength(1);
  expect((await show({ nodes })).error).toBeUndefined();
  expect(useOpenChain.getState().levels).toEqual([]);
  expect(useSheetStore.getState().selected).toEqual(nodes);
});
