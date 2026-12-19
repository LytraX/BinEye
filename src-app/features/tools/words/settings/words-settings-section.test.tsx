/**
 * Words' settings section next to the calculator toolbar: the PNG export scale is one value,
 * chosen on the settings page or in the toolbar's Export menu, and each shows the other's choice.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { i18n } from '@i18n';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { CalculatorSheetToolbar } from '@/words/features/sheets/calculator-sheet/calculator-sheet-toolbar';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import { setCalculatorSetting } from '@/words/stores/words-settings';
import { WordsSettingsSection } from './words-settings-section';

// The export itself (it measures the page with Vite's `import.meta`) is not run here
jest.mock('@/words/features/calculator/export/export-sheet', () => ({
  saveCalculatorSheetExport: jest.fn(),
}));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));

void i18n;

// What jsdom lacks and the toolbar's row measures its room with
beforeAll(() => {
  const nothing = () => undefined;
  window.ResizeObserver ??= class {
    observe = nothing;
    unobserve = nothing;
    disconnect = nothing;
  } as unknown as typeof ResizeObserver;
});

/** A calculator sheet with one node, shown, so the Export menu is enabled */
function showCalculator() {
  useDocumentStore.getState().reset();
  useDocumentStore.getState().addSheet({
    ...createCalculatorSheet('calc', 'Calculator A'),
    nodes: [
      {
        id: 'n',
        type: CalculatorNodeTypes.Number,
        x: 0,
        y: 0,
        refId: null,
        int: 0n,
        intResolution: 8,
        signMap: {},
      },
    ],
  });
  useCalculatorStore.getState().reset();
  useCalculatorStore.getState().setSheet('calc');
}

function renderBoth() {
  return render(
    <NodeCanvasEngineProvider>
      <CalculatorSheetToolbar />
      <section data-testid="settings">
        <WordsSettingsSection />
      </section>
    </NodeCanvasEngineProvider>
  );
}

/** The scales the settings page shows as chosen */
const chosenInSettings = () =>
  within(screen.getByTestId('settings'))
    .getAllByRole('button', { pressed: true })
    .map(b => b.textContent);

describe('PNG export scale on the settings page and in the Export menu', () => {
  beforeEach(() => {
    showCalculator();
    act(() => setCalculatorSetting('exportPngScale', 2));
  });

  it('marks the stored scale as chosen on the settings page', () => {
    renderBoth();
    expect(chosenInSettings()).toEqual(['2×']);
  });

  it('shows on the settings page the scale chosen in the Export menu', async () => {
    renderBoth();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('radio', { name: '3×' }));
    expect(within(menu).getByRole('radio', { name: '3×' })).toBeChecked();
    expect(chosenInSettings()).toEqual(['3×']);
  });

  it('shows in the Export menu the scale chosen on the settings page', async () => {
    renderBoth();
    fireEvent.click(within(screen.getByTestId('settings')).getByRole('button', { name: '4×' }));
    expect(chosenInSettings()).toEqual(['4×']);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('radio', { name: '4×' })).toBeChecked();
  });
});
