import {
  setCalculatorSetting,
  useExportPngScale,
  useWordsSettingsStore,
} from '@/words/stores/words-settings';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { ExportMenu } from '@features/node-canvas/ui/export-menu';
import { ViewBar } from '@features/node-canvas/ui/view-bar';
import { ViewControls, ZoomChip } from '@features/node-canvas/ui/view-controls';
import { saveCalculatorSheetExport } from '@/words/features/calculator/export/export-sheet';
import { CalculatorPortLegend } from './calculator-port-legend';
import { CalculatorSidebarToggles } from './calculator-sidebar';

export function CalculatorSheetToolbar() {
  const engine = useNodeCanvasEngine();
  // Persisted zoom (updates once a pan/zoom gesture settles)
  const sheetId = useCalculatorStore(state => state.sheetId);
  const zoom = useDocumentStore(state => selectCalculatorSheet(state, sheetId)?.zoom ?? 1);
  const hasNodes = useDocumentStore(
    state => (selectCalculatorSheet(state, sheetId)?.nodes.length ?? 0) > 0
  );
  const dragLock = useWordsSettingsStore(state => state.sheets.calculator.dragLock);
  const pngScale = useExportPngScale();

  return (
    <ViewBar>
      {/* The sheet's view controls (node-canvas/ui), Drag Lock kept in Words' settings */}
      <ViewControls
        start={<CalculatorSidebarToggles />}
        dragLock={dragLock}
        onDragLockChange={on => setCalculatorSetting('dragLock', on)}
        trail={
          <>
            <ExportMenu
              disabled={!hasNodes}
              pngScale={pngScale}
              onPngScaleChange={scale => setCalculatorSetting('exportPngScale', scale)}
              onExport={(format, scale) => saveCalculatorSheetExport(engine, format, scale)}
            />
            <ZoomChip zoom={zoom} />
            <CalculatorPortLegend />
          </>
        }
      />
    </ViewBar>
  );
}
