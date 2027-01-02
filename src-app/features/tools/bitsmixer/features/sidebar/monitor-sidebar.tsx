/**
 * BitsMixer's monitor sidebar (UI.md, "The monitor sidebar"): the shared one
 * (features/node-canvas/monitor-sidebar/) with BitsMixer's monitors, each in its own view with its
 * bar and tools (one monitor in two places, monitor-view.tsx), and the menu's item for the
 * sidebar's own window (sidebar-window.ts).
 * - **An Input's or a List's tab** edits it (input-tab.tsx); its menu moves it to the other place.
 * - **Reveal** from the window with the page on the settings or another tool: the page goes to the
 *   sheet first.
 */
import { useEffect, useMemo } from 'react';
import { TOOL_ROUTES } from '@shared/domain/tools';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { themeCssColor } from '@shared/theme/theme';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import {
  MonitorSidebarPanel,
  type MonitorSidebarParts,
  type ViewKeys,
} from '@features/node-canvas/monitor-sidebar/monitor-sidebar';
import {
  MonitorViewBox,
  type ViewBox,
} from '@features/node-canvas/monitor-sidebar/monitor-view-box';
import { createReveal } from '@features/node-canvas/monitor-sidebar/reveal';
import { MonitorSidebarColumn as SidebarColumn } from '@features/node-canvas/monitor-sidebar/sidebar-panes';
import { useSidebar } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { hasSidebarWindow } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { useSidebarWindowItem } from '@features/node-canvas/monitor-sidebar/sidebar-window-controls';
import { editedNode } from '@features/node-canvas/monitor-sidebar/tab-model';
import { ContextMenu } from '@ui/menu';
import type { BmUiNode, ReportMode, ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { isMonitorKind, MonitorIcon } from '@/bitsmixer/features/nodes/monitor-icon';
import { INPUT_ICONS } from '@/bitsmixer/features/nodes/input-icons';
import { nodeTitle, outputLabel, viewTitle } from '@/bitsmixer/features/nodes/node-look';
import { NodeStatus } from '@/bitsmixer/features/nodes/status/node-status';
import { keepReadingAnchors, type MonitorViewProps } from '@/bitsmixer/features/nodes/monitor-view';
import { HexMonitorView } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { TextMonitorView } from '@/bitsmixer/features/nodes/text-monitor-node';
import { TreeMonitorView } from '@/bitsmixer/features/nodes/tree-monitor-node/tree-monitor-view';
import { ImageMonitorView } from '@/bitsmixer/features/image/image-monitor-node';
import { EntropyMonitorView } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { CheckMonitorView } from '@/bitsmixer/features/check/check-monitor-node';
import { DiffMonitorView } from '@/bitsmixer/features/diff/diff-monitor-node';
import { ReportMonitorView } from '@/bitsmixer/features/report/report-monitor-node';
import { RequestTab } from '@/bitsmixer/features/request/request-editor';
import { SaveNotice } from '@/bitsmixer/features/sheets/bitsmixer-sheet/save-notice';
import { outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { usePanelAsks } from '@/bitsmixer/features/surface/panel-toggles';
import { VariablesTab } from '@/bitsmixer/features/variables/variables-tab';
import { editInSidebar, editInWindow, editVariables } from './edit-input';
import { InputTab } from './input-tab';
import type { ReportTabs } from './report-tabs';
import {
  isSidebarInput,
  isSidebarMonitor,
  startSidebarSync,
  sidebarTabs,
  VARIABLES_TAB,
  windowTabs,
} from './sidebar';
import { sidebarWindow } from './sidebar-window';
import styles from './sidebar-window.module.scss';

const COLORS = {
  background: themeCssColor('tools.bitsmixer.nodes.background'),
  text: themeCssColor('tools.bitsmixer.nodes.text'),
  title: themeCssColor('tools.bitsmixer.nodes.monitorText'),
};

export const reveal = createReveal(id => useSheetStore.getState().select(id, false));

/** What the panel and the window have in common, over the tabs of each */
function useParts(
  tabs: ReportTabs
): Omit<MonitorSidebarParts<ReportMode>, 'place' | 'empty' | 'onReveal'> {
  const { t } = useTranslation();
  const nodes = useSheetStore(s => s.nodes);
  const edges = useSheetStore(s => s.edges);
  const byId = new Map(nodes.map(n => [n.id, n]));
  return {
    tabs,
    colors: COLORS,
    tabOf(id) {
      if (id === VARIABLES_TAB) {
        const Icon = INPUT_ICONS.variables;
        return {
          title: t('tools.bitsmixer.nodes.variables.title'),
          icon: <Icon aria-hidden />,
        };
      }
      const edited = byId.get(editedNode(id) ?? '');
      if (edited && isSidebarInput(edited)) {
        const Icon = INPUT_ICONS[edited.kind];
        return { title: nodeTitle(edited), icon: <Icon aria-hidden /> };
      }
      const node = byId.get(id);
      const wire = edges.find(e => e.to.node === id);
      const title = node ? viewTitle(node, wire && outputTypeOf({ nodes, edges }, wire.from)) : '';
      return {
        title,
        icon: node && isMonitorKind(node.kind) && <MonitorIcon kind={node.kind} />,
        status: node && <NodeStatus nodeId={id} title={title} />,
      };
    },
    sourceOf(id) {
      const edited = editedNode(id);
      if (edited !== null) {
        // Nothing comes into it: where its value goes
        const reader = byId.get(edges.find(e => e.from.node === edited)?.to.node ?? '');
        return reader ? { node: nodeTitle(reader), output: '' } : null;
      }
      const wire = edges.find(e => e.to.node === id);
      const source = wire && byId.get(wire.from.node);
      return source
        ? { node: nodeTitle(source), output: outputLabel(source, wire.from.port) }
        : null;
    },
    view(id, keys) {
      if (id === VARIABLES_TAB) return <VariablesTab />;
      const edited = byId.get(editedNode(id) ?? '');
      if (edited && isSidebarInput(edited)) {
        const place = tabs === windowTabs ? 'window' : 'panel';
        return edited.kind === 'request.http' ? (
          <RequestTab node={edited} place={place} />
        ) : (
          <InputTab node={edited} place={place} />
        );
      }
      const node = byId.get(id);
      return (
        node && isSidebarMonitor(node) && <SidebarMonitor node={node} tabs={tabs} keys={keys} />
      );
    },
    canReveal: id => id !== VARIABLES_TAB,
    onOpenTabs: keepReadingAnchors,
  };
}

/** A tab's node: a monitor, or the one it edits */
const nodeOf = (id: string) => editedNode(id) ?? id;

export function MonitorSidebar() {
  const engine = useNodeCanvasEngine();
  const { t } = useTranslation();
  const settings = useBmSettings(s => s.sidebar);
  // A closed ops panel takes no width
  const beside = useBmSettings(s => (s.picker.open ? s.picker.width : 0));
  const setSidebar = useBmSettings(s => s.setSidebarSetting);
  const focusAsk = usePanelAsks(s => s.sidebarFocus);
  const windowItem = useSidebarWindowItem(sidebarWindow);
  const parts = useParts(sidebarTabs);
  useEffect(() => startSidebarSync(), []);

  return (
    <MonitorSidebarPanel
      {...parts}
      place="panel"
      empty={t('ui.monitorSidebar.empty')}
      onReveal={id => reveal.onCanvas(engine, nodeOf(id))}
      menuItems={(id, close) => {
        const edited = editedNode(id);
        if (edited === null) return windowItem(id, close);
        return (
          hasSidebarWindow && (
            <ContextMenu.Item
              label={t('tools.bitsmixer.sidebar.editInWindow')}
              onAction={() => {
                if (id === VARIABLES_TAB) editVariables('window');
                else editInWindow(edited);
                close();
              }}
            />
          )
        );
      }}
      settings={settings}
      onWidthChange={w => setSidebar('width', w)}
      beside={beside}
      focusAsk={focusAsk}
      dataName="bm-monitors"
    />
  );
}

/**
 * The sidebar as its own window draws it, over the window's tabs, with the notice of the saves asked
 * there
 */
export function MonitorSidebarColumn() {
  const engine = useNodeCanvasEngine();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const parts = useParts(windowTabs);
  return (
    <SidebarColumn
      {...parts}
      place="window"
      empty={t('tools.bitsmixer.sidebar.window.empty')}
      onReveal={id =>
        reveal.fromWindow(engine, nodeOf(id), () => void navigate(TOOL_ROUTES.bitsmixer))
      }
      menuItems={(id, close) => {
        const edited = editedNode(id);
        return (
          edited !== null && (
            <ContextMenu.Item
              label={t('tools.bitsmixer.sidebar.edit')}
              onAction={() => {
                close();
                if (id === VARIABLES_TAB) editVariables('panel');
                else editInSidebar(edited);
              }}
            />
          )
        );
      }}
      className={styles.column}
    >
      <SaveNotice />
    </SidebarColumn>
  );
}

/** Where a tab's own mode is kept: its place's tabs, and its key there */
interface TabModes {
  tabs: ReportTabs;
  modeKey: string;
}

/** A Report in a tab: its mode is the tab's own, everything else the node's */
function SidebarReport({
  node,
  viewKey,
  tabs,
  modeKey,
  ...props
}: MonitorViewProps<ReportNode> & { viewKey: string } & TabModes) {
  const mode = useSidebar(tabs, s => s.modes[modeKey]) ?? node.mode;
  useEffect(() => tabs.startMode(modeKey, node.mode), [tabs, modeKey, node.mode]);
  const settings = useMemo(
    () => ({
      value: { mode },
      set: (change: { mode?: ReportMode }) => {
        if (change.mode) tabs.setMode(modeKey, change.mode);
      },
    }),
    [mode, tabs, modeKey]
  );
  return <ReportMonitorView node={node} {...props} viewKey={viewKey} settings={settings} />;
}

function SidebarMonitor({
  node,
  tabs,
  keys,
}: {
  node: BmUiNode;
  tabs: ReportTabs;
  keys: ViewKeys;
}) {
  const wired = useSheetStore(
    s => node.kind === 'monitor.report' || s.edges.some(e => e.to.node === node.id)
  );
  return (
    <MonitorViewBox id={node.id} kind={node.kind} wired={wired}>
      {box => monitorView(node, box, tabs, keys)}
    </MonitorViewBox>
  );
}

function monitorView(node: BmUiNode, box: ViewBox, tabs: ReportTabs, keys: ViewKeys) {
  // The node's width counts its border: the view's own is the box's
  const size = { ...box, width: box.width + 2 };
  const props = { place: 'sidebar' as const, size, viewKey: keys.view };
  switch (node.kind) {
    case 'monitor.hex':
      return <HexMonitorView node={node} {...props} />;
    case 'monitor.text':
      return <TextMonitorView node={node} {...props} />;
    case 'monitor.tree':
      return <TreeMonitorView node={node} {...props} />;
    case 'monitor.image':
      return <ImageMonitorView node={node} {...props} />;
    case 'monitor.entropy':
      return <EntropyMonitorView node={node} {...props} />;
    case 'monitor.check':
      return <CheckMonitorView node={node} {...props} />;
    case 'monitor.diff':
      return <DiffMonitorView node={node} {...props} />;
    case 'monitor.report':
      return <SidebarReport node={node} tabs={tabs} modeKey={keys.tab} {...props} />;
    default:
      return null;
  }
}
