/**
 * An output's preview summary (op.json's `previewSummary`): Generate QR's Text row says "Text art ·
 * <characters> × <lines>" from the value, in the muted preview style, with the value's size chip as
 * before; its Image row keeps its hex. Every op's output row says its output's name on hover, as
 * an input's row shows its name.
 */
import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { ResultStrip, outputHint } from './result-strip';
import { textGrid } from './text-art';

const mockRequest = jest.fn();
jest.mock('@/bitsmixer/engine/runtime', () => ({
  ...jest.requireActual<object>('@/bitsmixer/engine/runtime'),
  runtime: { ensureClient: () => Promise.resolve({ request: mockRequest }), run: jest.fn() },
}));

beforeAll(() => registerOpTexts());

// The QR's Data comes from a source the test has none of: its value counts as there
jest.mock('@/bitsmixer/stores/ports', () => ({
  ...jest.requireActual<object>('@/bitsmixer/stores/ports'),
  missingInput: () => null,
  wireIsEmpty: () => false,
}));

const utf8 = (s: string) => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

/** A QR's art: 37 characters by 19 lines, its first line the quiet zone's full blocks */
const ART = Array.from({ length: 19 }, (_, k) =>
  k === 0 ? '█'.repeat(37) : '▀▄ '.repeat(12) + '█'
)
  .join('\n')
  .concat('\n');

function qrNode(): string {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  const id = useSheetStore
    .getState()
    .addNode({ kind: 'op', op: 'generate.qr.make' }, { x: 0, y: 0 });
  useEngineStore.getState().setKeys({ [id]: 'k1' });
  useEngineStore
    .getState()
    .setResult(id, { head: PNG, size: 293, known: 293, state: 'done', key: 'k1' });
  mockRequest.mockImplementation((_node: string, port: string | undefined) => {
    const bytes = port === 'text' ? utf8(ART) : PNG;
    return {
      result: Promise.resolve({ bytes, size: bytes.length, state: 'done' }),
      cancel: jest.fn(),
    };
  });
  return id;
}

describe('a text’s grid', () => {
  it('counts its widest line’s characters and its lines', () => {
    expect(textGrid(ART)).toEqual({ columns: 37, lines: 19 });
    expect(textGrid('ab\r\nabcd\r\n')).toEqual({ columns: 4, lines: 2 });
    expect(textGrid('one line')).toEqual({ columns: 8, lines: 1 });
    // Characters, not UTF-16 units: an emoji is one
    expect(textGrid('😀😀\n')).toEqual({ columns: 2, lines: 1 });
    expect(textGrid('')).toEqual({ columns: 0, lines: 0 });
  });
});

describe('Generate QR’s output rows', () => {
  it('shows the Text output as "Text art · 37 × 19" with its size, the Image output its hex', async () => {
    const id = qrNode();
    const { container } = render(
      <>
        <ResultStrip nodeId={id} opId="generate.qr.make" />
        <ResultStrip nodeId={id} opId="generate.qr.make" port="text" previewSummary="textArt" />
      </>
    );
    const summary = await waitFor(() => {
      const el = container.querySelector('[data-bm-preview-summary="textArt"]');
      expect(el?.textContent).toBe('Text art · 37 × 19');
      return el as HTMLElement;
    });
    const [image, text] = [...container.querySelectorAll('[data-node-canvas-port-row]')];
    // The size chip as before, then the summary in the preview's place
    expect(text.textContent).toBe('1.7 KiBText art · 37 × 19');
    expect(text.textContent).not.toContain('█');
    expect(summary.tagName).toBe('SPAN');
    expect(image.textContent).toContain('89 50 4e 47');
  });

  it('says each output’s name and what it gives on its row’s hover', () => {
    jest.useFakeTimers();
    const id = qrNode();
    const { container, unmount } = render(
      <ResultStrip nodeId={id} opId="generate.qr.make" port="text" previewSummary="textArt" />
    );
    const row = container.querySelector('[data-node-canvas-port-row]') as HTMLElement;
    fireEvent.mouseEnter(row);
    act(() => jest.advanceTimersByTime(200));
    expect(screen.getByRole('tooltip').textContent).toBe(
      'Text\nThe QR code in block characters, two module rows per line, quiet zone included'
    );
    fireEvent.mouseLeave(row);
    // Before its value comes: these look at the hints alone
    unmount();
    jest.useRealTimers();
  });

  it('names the output from the row’s own area only, never with a part’s own hint or title', () => {
    jest.useFakeTimers();
    const id = qrNode();
    const { container, unmount } = render(
      <ResultStrip
        nodeId={id}
        opId="generate.qr.make"
        port="image"
        note={
          <>
            <span style={{ position: 'relative' }} data-bm-own-hint data-test-chip>
              chip
              <HoverHint hint={() => 'The chip’s own hint'} />
            </span>
            <span title="An error’s text" data-test-error>
              error
            </span>
          </>
        }
      />
    );
    const row = container.querySelector('[data-node-canvas-port-row]') as HTMLElement;
    const chip = container.querySelector('[data-test-chip]') as HTMLElement;
    const error = container.querySelector('[data-test-error]') as HTMLElement;
    const tips = () => screen.queryAllByRole('tooltip').map(t => t.textContent);
    // The pointer comes in over the chip: its hint alone
    fireEvent.mouseEnter(row);
    fireEvent.mouseOver(chip);
    fireEvent.mouseEnter(chip);
    act(() => jest.advanceTimersByTime(200));
    expect(tips()).toEqual(['The chip’s own hint']);
    // Over a part with a title: nothing of the row's, the title its own
    fireEvent.mouseLeave(chip);
    fireEvent.mouseOver(error);
    act(() => jest.advanceTimersByTime(200));
    expect(tips()).toEqual([]);
    // The row's own area: its name
    fireEvent.mouseOver(row);
    act(() => jest.advanceTimersByTime(200));
    expect(tips()).toEqual(['Image\nThe QR code as a PNG (1-bit greyscale) or an SVG']);
    fireEvent.mouseLeave(row);
    // Before its value comes: these look at the hints alone
    unmount();
    jest.useRealTimers();
  });

  it('names every op’s outputs, and nothing for an output without texts', () => {
    expect(outputHint('generate.qr.make', 'image')).toBe(
      'Image\nThe QR code as a PNG (1-bit greyscale) or an SVG'
    );
    expect(outputHint('bytes.measure.size', 'out')).toBe(
      'Size\nThe bytes, an integer (0 for an empty value)'
    );
    expect(outputHint('generate.qr.make', 'nope')).toBeNull();
    expect(outputHint(undefined, 'out')).toBeNull();
  });
});
