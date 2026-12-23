/**
 * A Report shown in two places: the canvas keeps the node's mode, a sidebar tab its own, and the
 * text, being the node's, is the same in both
 */
import '@i18n';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import type { ReportMode, ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { ReportMonitorView } from '../report/report-monitor-node';
import { MonitorSidebar } from './monitor-sidebar';
import { sidebarTabs } from './sidebar';
import { ReportTabs as SidebarTabs } from './report-tabs';
import { hostPins } from './pins-host';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: jest.fn() }) },
}));
jest.mock('@/bitsmixer/features/document/document', () => ({ documents: { docId: 'doc-1' } }));
jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => new Proxy({}, { get: () => () => undefined }),
  useNodeLayout: () => null,
}));
// The device: a map that outlives the store, as a restart finds it. No file until a test says
jest.mock('./pins-host', () => {
  const device = { file: null as string | null, pins: new Map<string, readonly string[]>() };
  return {
    device,
    hostPins: {
      scope: () => device.file,
      read: (file: string, sheet: string) =>
        Promise.resolve(device.pins.get(`${file} ${sheet}`) ?? null),
      write: (file: string, sheet: string, pins: readonly string[]) => {
        device.pins.set(`${file} ${sheet}`, [...pins]);
        return Promise.resolve();
      },
    },
    // The sidebar's window: not open here
    windowPins: {
      scope: () => null,
      read: () => Promise.resolve(null),
      write: () => Promise.resolve(),
    },
  };
});
const { device } = jest.requireMock<{
  device: { file: string | null; pins: Map<string, readonly string[]> };
}>('./pins-host');

const MODES: ReportMode[] = ['edit', 'split', 'preview'];
const LABEL = { edit: 'Edit', split: 'Split', preview: 'Preview' };
const size = { width: 840, height: 380, resizing: false };
const sheet = useSheetStore.getState;
const reportNode = (id: string) => sheet().nodes.find(n => n.id === id) as ReportNode;

beforeAll(() => {
  window.matchMedia = () =>
    ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }) as never;
  // The panel's body measures as drawn, so the tab's view is mounted
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 700,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 500,
  });
});

// A test that timed out keeps running in the background: each test is a run of its own, and a
// step resumed after its run ended stops before it acts on the next test's views
let run = 0;

/** One turn of the event loop, so the pending promise chains (the pins read and written) have run */
const flush = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));

/** The pending work run, then `check` waited for, within a bound */
async function settle(check: () => void = () => undefined) {
  const at = run;
  await flush();
  await waitFor(check, { timeout: 5000 });
  if (at !== run) throw new Error('the test has ended');
}

/** Model tests of 50 or 60 steps: about 3 s each alone, and much more on a loaded machine */
const SEEDED_TIMEOUT = 30_000;

function Canvas({ id }: { id: string }) {
  const node = useSheetStore(s => s.nodes.find(n => n.id === id)) as ReportNode | undefined;
  if (!node) return null;
  return (
    <section aria-label="Canvas">
      <ReportMonitorView node={node} place="node" size={size} />
    </section>
  );
}

const canvasView = () => within(screen.getByRole('region', { name: 'Canvas' }));
const sidebarBody = () =>
  document.querySelector<HTMLElement>('[data-monitor-sidebar-view] [data-bm-report]');
const modeOf = (el: Element | null | undefined) => el?.getAttribute('data-bm-report-mode');
const canvasMode = () =>
  modeOf(screen.getByRole('region', { name: 'Canvas' }).querySelector('[data-bm-report]'));

async function pick(place: 'canvas' | 'sidebar', mode: ReportMode) {
  const root =
    place === 'canvas'
      ? screen.getByRole('region', { name: 'Canvas' })
      : (sidebarBody() as HTMLElement);
  fireEvent.click(root.querySelector('[data-bm-check-chip="report-mode"]') as HTMLElement);
  fireEvent.click(screen.getByRole('option', { name: LABEL[mode] }));
  await settle(() => expect(place === 'canvas' ? canvasMode() : modeOf(sidebarBody())).toBe(mode));
}

/** A new sheet with a Report and a Hex monitor, the Report in the sidebar's tab */
async function setup(load: number) {
  const id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  const other = sheet().addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
  act(() => {
    useSheetsStore.setState({ documentLoad: load });
    useBmSettings.getState().setSidebarSetting('open', true);
    sidebarTabs.show(
      { doc: `doc-1#${load}`, sheet: 'sheet-1', level: '' },
      candidate => candidate === id || candidate === other
    );
    sidebarTabs.choose(id);
  });
  await settle();
  return { id, other };
}

/** The app started again: a fresh store over the same device */
const restart = () => Object.assign(sidebarTabs, new SidebarTabs(hostPins));

beforeEach(() => {
  device.file = null;
  device.pins.clear();
  restart();
  sheet().reset();
  useDocStore.setState({ busy: null });
});

afterEach(async () => {
  run++;
  cleanup();
  await flush();
});

it(
  'keeps each place’s mode apart and the text together, over random changes (seeded)',
  async () => {
    let seed = 209;
    const random = (n: number) => {
      seed = (Math.imul(seed, 48271) >>> 0) % 2147483647;
      return seed % n;
    };
    const { id, other } = await setup(1);
    render(
      <>
        <Canvas id={id} />
        <MonitorSidebar />
      </>
    );
    await settle(() => expect(sidebarBody()).not.toBeNull());
    let canvas: ReportMode = reportNode(id).mode;
    // The tab starts from the node's mode when first drawn
    let tab: ReportMode = canvas;
    let text = reportNode(id).text;
    let open = true;
    for (let step = 0; step < 60; step++) {
      const action = random(6);
      if (action === 0) {
        canvas = MODES[random(3)];
        await pick('canvas', canvas);
      } else if (action === 1 && open) {
        tab = MODES[random(3)];
        await pick('sidebar', tab);
      } else if (action === 2) {
        text = `step ${step} ${random(1000)}`;
        act(() => {
          sheet().editReport(id, { text });
        });
      } else if (action === 3) {
        open = !open;
        act(() => useBmSettings.getState().setSidebarSetting('open', open));
      } else if (action === 4) {
        // Another tab, then back: the Report's mode is as it was
        act(() => sidebarTabs.choose(other));
        await settle(() => expect(sidebarBody()).toBeNull());
        act(() => sidebarTabs.pin(other));
        act(() => sidebarTabs.choose(id));
      }
      await settle(() => {
        expect(reportNode(id).mode).toBe(canvas);
        expect(canvasMode()).toBe(canvas);
        const editor = canvasView().queryByRole<HTMLTextAreaElement>('textbox');
        if (editor) expect(editor.value).toBe(text);
        if (open) {
          expect(modeOf(sidebarBody())).toBe(tab);
          const there = sidebarBody()?.querySelector('textarea');
          if (there) expect(there.value).toBe(text);
        }
      });
    }
  },
  SEEDED_TIMEOUT
);

it('starts a tab from the node’s mode on a document just opened, and after the tab is closed', async () => {
  const { id } = await setup(2);
  act(() => {
    sheet().editReport(id, { mode: 'preview' });
  });
  render(<MonitorSidebar />);
  await settle(() => expect(modeOf(sidebarBody())).toBe('preview'));
  await pick('sidebar', 'edit');
  expect(reportNode(id).mode).toBe('preview');
  // The panel closed and opened again: the tab keeps its mode
  act(() => useBmSettings.getState().setSidebarSetting('open', false));
  await settle();
  act(() => useBmSettings.getState().setSidebarSetting('open', true));
  await settle(() => expect(modeOf(sidebarBody())).toBe('edit'));
  // The tab closed and chosen again: it starts from the node's mode
  act(() => sidebarTabs.close(id));
  await settle();
  act(() => sidebarTabs.choose(id));
  await settle(() => expect(modeOf(sidebarBody())).toBe('preview'));
  // The document opened again: a new session, from the node's mode
  await pick('sidebar', 'split');
  act(() => {
    sidebarTabs.show({ doc: 'doc-1#3', sheet: 'sheet-1', level: '' }, other => other === id);
    sidebarTabs.choose(id);
  });
  await settle(() => expect(modeOf(sidebarBody())).toBe('preview'));
});

it(
  'brings a pinned tab back in its mode after restarts, over random changes (seeded)',
  async () => {
    let seed = 213;
    const random = (n: number) => {
      seed = (Math.imul(seed, 48271) >>> 0) % 2147483647;
      return seed % n;
    };
    device.file = 'file';
    const { id } = await setup(4);
    const show = () =>
      act(() => {
        sidebarTabs.show({ doc: 'doc-1#4', sheet: 'sheet-1', level: '' }, other => other === id);
      });
    let view = render(<MonitorSidebar />);
    await settle();
    let node: ReportMode = reportNode(id).mode;
    let tab: ReportMode | null = node;
    let pinned = false;
    for (let step = 0; step < 50; step++) {
      const action = random(5);
      if (action === 0 && tab) {
        tab = MODES[random(3)];
        await pick('sidebar', tab);
      } else if (action === 1) {
        node = MODES[random(3)];
        act(() => {
          sheet().editReport(id, { mode: node });
        });
      } else if (action === 2 && tab) {
        pinned = !pinned;
        act(() => (pinned ? sidebarTabs.pin(id) : sidebarTabs.unpin(id)));
      } else if (action === 3) {
        // The tab closed, then chosen again: from the node's mode, pinned no more
        act(() => sidebarTabs.close(id));
        await settle();
        act(() => sidebarTabs.choose(id));
        pinned = false;
        tab = node;
      } else if (action === 4) {
        view.unmount();
        restart();
        show();
        view = render(<MonitorSidebar />);
        await settle();
        // Only a pin comes back; without one there is no tab until the monitor is chosen
        if (!pinned) {
          expect(sidebarBody()).toBeNull();
          act(() => sidebarTabs.choose(id));
          tab = node;
        }
      }
      await settle(() => {
        expect(modeOf(sidebarBody())).toBe(tab);
        expect(reportNode(id).mode).toBe(node);
        expect(device.pins.get('file sheet-1') ?? []).toEqual(pinned ? [`${id}..${tab}`] : []);
      });
    }
  },
  SEEDED_TIMEOUT
);
