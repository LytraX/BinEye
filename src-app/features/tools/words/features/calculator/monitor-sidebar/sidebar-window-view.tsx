/** What the sidebar's own window draws (node-canvas/monitor-sidebar/sidebar-window-view.tsx) */
import { useTranslation } from 'react-i18next';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import {
  SidebarWindowView,
  useSidebarWindowHost,
} from '@features/node-canvas/monitor-sidebar/sidebar-window-view';
import { installWindowHistory } from '@/words/features/history-controls';
import { useViewStateStore } from '@/words/stores/view-state-store';
import { CalculatorMonitorColumn, reveal } from './monitor-sidebar';
import { startMonitorTabs } from './monitor-tabs';
import { sidebarWindow } from './sidebar-window';

const draw = (engine: NodeCanvasEngine) => <SidebarWindow engine={engine} />;

export function SidebarWindowHost() {
  useSidebarWindowHost({ name: 'words-sidebar', sidebarWindow, reveal, draw });
  return null;
}

function needs(win: Window): () => void {
  const stops = [startMonitorTabs(), installWindowHistory(win)];
  return () => stops.forEach(stop => stop());
}

function SidebarWindow({ engine }: { engine: NodeCanvasEngine }) {
  const { t } = useTranslation();
  const name = useViewStateStore(s => s.file?.name);
  return (
    <SidebarWindowView
      sidebarWindow={sidebarWindow}
      title={
        name === undefined
          ? t('tools.words.sidebar.window.titleAlone')
          : t('tools.words.sidebar.window.title', { name })
      }
      engine={engine}
      needs={needs}
    >
      <CalculatorMonitorColumn />
    </SidebarWindowView>
  );
}
