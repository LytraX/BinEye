/**
 * The Report editor and a text with CR LF line ends (written elsewhere): its text area holds LF
 * alone, so the editor keeps each line end's kind beside it. A keystroke keeps the CRs, and the
 * slots' marks stay at their places in the area.
 */
import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { ReportMonitorView } from './report-monitor-node';

jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: jest.fn() }) },
}));

const sheet = useSheetStore.getState;
const size = { width: 840, height: 380, resizing: false };

function Drawn({ id }: { id: string }) {
  const node = useSheetStore(s => s.nodes.find(n => n.id === id)) as ReportNode;
  return <ReportMonitorView node={node} place="node" size={size} />;
}

/** Typing or a delete in the area: the browser's beforeinput, the new value and caret, the change */
function input(area: HTMLTextAreaElement, from: number, to: number, text: string) {
  const after = area.value.slice(0, from) + text + area.value.slice(to);
  act(() => {
    area.focus();
    area.setSelectionRange(from, to);
    area.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: text ? 'insertText' : 'deleteContentBackward',
      })
    );
    Reflect.set(HTMLTextAreaElement.prototype, 'value', after, area);
    area.setSelectionRange(from + text.length, from + text.length);
    fireEvent.change(area);
  });
}

it('keeps a CR LF text’s line ends through a keystroke, its marks at their places', () => {
  sheet().reset();
  const src = sheet().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  sheet().editReport(
    id,
    { text: 'a\r\nb\r\n${n}' },
    { name: 'n', from: { node: src, port: 'out' } }
  );
  const node = () => sheet().nodes.find(n => n.id === id) as ReportNode;
  const view = render(<Drawn id={id} />);
  const area = view.container.querySelector('[data-bm-report-text]') as HTMLTextAreaElement;
  // The area holds LF alone; the slot's mark is at its place there ("a\nb\n" before it)
  expect(area.value).toBe('a\nb\n${n}');
  const slotAt = () =>
    view.container
      .querySelector('[data-report-slot-start]')
      ?.getAttribute('data-report-slot-start');
  expect(slotAt()).toBe('4');
  // One character typed after the a: the CRs stay, the mark moves with the text
  input(area, 1, 1, 'x');
  expect(node().text).toBe('ax\r\nb\r\n${n}');
  expect(area.value).toBe('ax\nb\n${n}');
  expect(slotAt()).toBe('5');
  // Enter types the text's own kind
  input(area, 5, 5, '\n');
  expect(node().text).toBe('ax\r\nb\r\n\r\n${n}');
  expect(slotAt()).toBe('6');
  // A character deleted after the line ends: they stay
  input(area, 6, 7, '');
  expect(node().text).toBe('ax\r\nb\r\n\r\n{n}');
  view.unmount();
});
