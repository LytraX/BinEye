/** What the sidebar's own window draws (node-canvas/monitor-sidebar/sidebar-window-view.tsx) */
import { useTranslation } from 'react-i18next';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import {
  SidebarWindowView,
  useSidebarWindowHost,
} from '@features/node-canvas/monitor-sidebar/sidebar-window-view';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { installWindowHistory } from '@/bitsmixer/features/document/history-controls';
import { MonitorSidebarColumn, reveal } from './monitor-sidebar';
import { startSidebarSync } from './sidebar';
import { sidebarWindow } from './sidebar-window';

const draw = (engine: NodeCanvasEngine) => <SidebarWindow engine={engine} />;

export function SidebarWindowHost() {
  useSidebarWindowHost({ name: 'bitsmixer-sidebar', sidebarWindow, reveal, draw });
  return null;
}

function needs(win: Window): () => void {
  const stops = [startSidebarSync(), installWindowHistory(win)];
  return () => stops.forEach(stop => stop());
}

function SidebarWindow({ engine }: { engine: NodeCanvasEngine }) {
  const { t } = useTranslation();
  const name = useDocStore(s => s.name);
  return (
    <SidebarWindowView
      sidebarWindow={sidebarWindow}
      title={t('tools.bitsmixer.sidebar.window.title', { name })}
      engine={engine}
      needs={needs}
    >
      <MonitorSidebarColumn />
    </SidebarWindowView>
  );
}
