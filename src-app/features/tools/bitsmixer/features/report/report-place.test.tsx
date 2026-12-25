/**
 * A Report's tab drawn again, in another pane of the sidebar's window: the part of it that was read is
 * there, whatever the pane's width
 */
import '@i18n';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { ReportMode, ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { keepReadingAnchors } from '../nodes/monitor-view';
import { ReportMonitorView } from './report-monitor-node';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: jest.fn() }) },
}));

const sheet = useSheetStore.getState;
const size = { width: 840, height: 380, resizing: false };
const TOP = 40;
const HEIGHT = 200;
/** A block's height, larger in a narrower pane */
let block: number;
let id: string;

beforeAll(() => {
  jest.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element
  ) {
    const preview = this.parentElement;
    if (!preview?.matches('[data-bm-report-preview]')) return new DOMRect(0, TOP, 400, HEIGHT);
    const at = [...preview.children].indexOf(this);
    return this.matches('input')
      ? new DOMRect()
      : new DOMRect(0, TOP + at * block - preview.scrollTop, 400, block);
  });
  jest.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => 20 * block);
  jest.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => HEIGHT);
});
afterAll(() => jest.restoreAllMocks());

beforeEach(() => {
  block = 50;
  sheet().reset();
  id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  const text = Array.from({ length: 20 }, (_, i) => `Words ${i}`).join('\n\n');
  sheet().editReport(id, { text });
});

function draw(mode: ReportMode, viewKey?: string) {
  const node = sheet().nodes.find(n => n.id === id) as ReportNode;
  const settings = { value: { mode }, set: () => undefined };
  render(
    <ReportMonitorView
      node={node}
      place="sidebar"
      size={size}
      viewKey={viewKey}
      settings={settings}
    />
  );
  const area = document.querySelector<HTMLTextAreaElement>('[data-bm-report-text]');
  const preview = document.querySelector<HTMLElement>('[data-bm-report-preview]');
  return { area: area as HTMLTextAreaElement, preview: preview as HTMLElement };
}

it('shows the block that was at the top, by the same share of it', () => {
  // The sixth, a fifth of it above
  draw('preview', 'window a').preview.scrollTop = 260;
  cleanup();
  expect(draw('preview', 'window a').preview.scrollTop).toBe(260);
  cleanup();
  block = 100;
  expect(draw('preview', 'window a').preview.scrollTop).toBe(520);
});

it('keeps the text’s place and selection, and the preview’s own beside it', async () => {
  const was = draw('split', 'window b');
  was.area.scrollTop = 300;
  was.area.setSelectionRange(3, 9, 'backward');
  was.preview.scrollTop = 110;
  cleanup();
  block = 100;
  const { area, preview } = draw('split', 'window b');
  expect(area.scrollTop).toBe(600);
  expect([area.selectionStart, area.selectionEnd, area.selectionDirection]).toEqual([
    3,
    9,
    'backward',
  ]);
  // The browser's event for the text's scroll, which takes the preview along
  fireEvent.scroll(area);
  expect(preview.scrollTop).not.toBe(220);
  await waitFor(() => expect(preview.scrollTop).toBe(220));
});

it('starts at the top in another place, on the canvas and once the tab was closed', () => {
  draw('preview', 'window c').preview.scrollTop = 260;
  cleanup();
  for (const key of ['panel c', undefined]) {
    expect(draw('preview', key).preview.scrollTop).toBe(0);
    cleanup();
  }
  keepReadingAnchors(key => key !== 'window c');
  expect(draw('preview', 'window c').preview.scrollTop).toBe(0);
});
