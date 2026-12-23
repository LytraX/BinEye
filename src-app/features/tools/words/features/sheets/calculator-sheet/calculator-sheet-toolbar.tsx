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
import { CalculatorMonitorsControls } from '@/words/features/calculator/monitor-sidebar/monitor-sidebar';
import { CalculatorPortLegend } from './calculator-port-legend';
import { CalculatorSidebarToggles } from './calculator-sidebar';

export function CalculatorSheetToolbar() {
  const engine = useNodeCanvasEngine();
  const sheetId = useCalculatorStore(state => state.sheetId);
  const hasNodes = useDocumentStore(
    state => (selectCalculatorSheet(state, sheetId)?.nodes.length ?? 0) > 0
  );
  const dragLock = useWordsSettingsStore(state => state.sheets.calculator.dragLock);
  const pngScale = useExportPngScale();

  return (
    <ViewBar>
      <ViewControls
        start={<CalculatorSidebarToggles />}
        end={<CalculatorMonitorsControls />}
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
            <CalculatorPortLegend />
            {/* Last: its width follows the zoom's digits, and would move what came after it */}
            <ZoomChip />
          </>
        }
      />
    </ViewBar>
  );
}
