/**
 * The calculator's monitor sidebar: the shared one (features/node-canvas/monitor-sidebar/) with the
 * sheet's monitors, as a panel and in a window of its own (sidebar-window.ts). The panel's width and
 * whether it's open are preferences (words-settings.ts).
 */
import { memo, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from '@i18n';
import { TOOL_ROUTES } from '@shared/domain/tools';
import { themeCssColor } from '@shared/theme/theme';
import type { CalculatorNodeId } from '@shared/tools/words/domain/nodes';
import type { SheetId } from '@shared/tools/words/domain/sheet';
import { nodeHeaderTextColor } from '@shared/tools/words/node-types/node-colors';
import type { MonitorKind } from '@shared/tools/words/node-types/monitor-number/model';
import { isReferencedNumberNode } from '@shared/tools/words/node-types/number/model';
import { nodeTitle } from '@shared/tools/words/node-titles';
import { getNodeConnectionDefinitions } from '@shared/tools/words/edit/connection-helpers';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import {
  MonitorSidebarPanel,
  type MonitorSidebarParts,
} from '@features/node-canvas/monitor-sidebar/monitor-sidebar';
import { MonitorSidebarToggle } from '@features/node-canvas/monitor-sidebar/monitor-sidebar-toggle';
import { MonitorViewBox } from '@features/node-canvas/monitor-sidebar/monitor-view-box';
import { createReveal } from '@features/node-canvas/monitor-sidebar/reveal';
import { allTabs } from '@features/node-canvas/monitor-sidebar/panes';
import { MonitorSidebarColumn } from '@features/node-canvas/monitor-sidebar/sidebar-panes';
import { useSidebar, type SidebarTabs } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import {
  SidebarWindowControls,
  useSidebarWindowItem,
} from '@features/node-canvas/monitor-sidebar/sidebar-window-controls';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useViewStateStore } from '@/words/stores/view-state-store';
import {
  selectCalculatorSheet,
  selectNumberSheet,
  useDocumentStore,
  type DocumentData,
} from '@/words/stores/document-store';
import { setActiveSheet } from '@/words/stores/sheet-actions';
import { setMonitorsSetting, useWordsSettingsStore } from '@/words/stores/words-settings';
import { selectSheetSources, sheetEdges, sheetNodes } from '../hooks/sheet-values';
import { MONITOR_ICONS } from '../nodes/monitor/monitor-icon';
import { monitorKindOf, monitorTabs, startMonitorTabs, windowTabs } from './monitor-tabs';
import { MonitorView } from './monitor-view';
import { sidebarWindow } from './sidebar-window';
import styles from './sidebar-window.module.scss';

/** The panel's name in the page (`data-side-panel`) */
export const MONITOR_PANEL = 'words-monitors';

const COLORS = {
  background: themeCssColor('tools.words.sheets.calculator.nodes.background'),
  text: nodeHeaderTextColor('monitor'),
  title: nodeHeaderTextColor('monitor'),
};

export const reveal = createReveal(id => useCalculatorStore.getState().select(id, false));

/** How many times the toggle asked for the focus in the panel */
const useFocusAsks = create(() => 0);

/** The toolbar's last controls: the sidebar in a window of its own, and its toggle */
export function CalculatorMonitorsControls() {
  const open = useWordsSettingsStore(s => s.sheets.calculator.sidebar.open);
  return (
    <SidebarWindowControls sidebarWindow={sidebarWindow} data-words-sidebar-window-button>
      <MonitorSidebarToggle
        open={open}
        onOpenChange={next => setMonitorsSetting('open', next)}
        onFocusAsk={() => useFocusAsks.setState(asks => asks + 1, true)}
      />
    </SidebarWindowControls>
  );
}

/** The words of a tab, flat, so they are compared one by one */
const FACTS = 5;

/** A monitor's kind, title, "wired" or nothing, and where its input comes from */
function factsOf(state: DocumentData, sheetId: SheetId, id: CalculatorNodeId): string[] {
  const sheet = selectCalculatorSheet(state, sheetId);
  const nodes = sheetNodes(sheet);
  const node = nodes.find(n => n.id === id);
  const kind = node && monitorKindOf(node);
  if (!kind) return Array<string>(FACTS).fill('');
  const intoIt = (edges: ReturnType<typeof sheetEdges>) => edges.find(e => e.to.node === id);
  const wire = intoIt(sheetEdges(sheet));
  // Through Reroutes, to the node that sends the value
  const from = intoIt([...selectSheetSources(state, sheetId)])?.from ?? wire?.from;
  const source = from && nodes.find(n => n.id === from.node);
  const linked = isReferencedNumberNode(source) ? selectNumberSheet(state, source.refId) : null;
  return [
    kind,
    nodeTitle(node),
    wire ? 'wired' : '',
    source ? nodeTitle(source, linked?.displayName) : '',
    (source && getNodeConnectionDefinitions(source).find(p => p.id === from.port)?.label) ?? '',
  ];
}

/** What the panel and the window have in common, over the tabs of each */
function useParts(
  tabs: SidebarTabs
): Omit<MonitorSidebarParts<never>, 'place' | 'empty' | 'onReveal'> {
  /** How far down each open tab's view is, by its key */
  const [scrolled] = useState(() => new Map<string, number>());
  const sheetId = useSidebar(tabs, s => s.shown?.sheet ?? '');
  const ids = allTabs(useSidebar(tabs, s => s.panes));
  const facts = useDocumentStore(
    useShallow(state => ids.flatMap(id => factsOf(state, sheetId, id)))
  );
  const of = (id: string) => {
    const at = ids.indexOf(id) * FACTS;
    const [kind = '', title = '', wired = '', node = '', output = ''] =
      at < 0 ? [] : facts.slice(at, at + FACTS);
    return { kind: kind as MonitorKind | '', title, wired: wired !== '', node, output };
  };

  return {
    tabs,
    colors: COLORS,
    tabOf(id) {
      const { kind, title } = of(id);
      const Icon = kind && MONITOR_ICONS[kind];
      return { title, icon: Icon && <Icon aria-hidden /> };
    },
    sourceOf(id) {
      const { node, output } = of(id);
      return node ? { node, output } : null;
    },
    view(id, keys) {
      const { kind, wired } = of(id);
      return (
        kind && (
          <MonitorViewBox id={id} kind={kind} wired={wired}>
            {box => (
              <MonitorView
                sheetId={sheetId}
                id={id}
                kind={kind}
                width={box.width}
                scrolled={scrolled}
                viewKey={keys.view}
              />
            )}
          </MonitorViewBox>
        )
      );
    },
    onOpenTabs(isOpen) {
      for (const key of [...scrolled.keys()]) if (!isOpen(key)) scrolled.delete(key);
    },
  };
}

/**
 * Without props, and out of the sheet's renders: a node dragged, a pan or another node's value draws
 * nothing here
 */
export const CalculatorMonitorSidebar = memo(function CalculatorMonitorSidebar() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const settings = useWordsSettingsStore(s => s.sheets.calculator.sidebar);
  // A closed operations sidebar takes no width
  const beside = useWordsSettingsStore(({ sheets: { calculator } }) =>
    calculator.picker.open ? calculator.picker.width : 0
  );
  const focusAsk = useFocusAsks(ask => ask);
  const windowItem = useSidebarWindowItem(sidebarWindow);
  const parts = useParts(monitorTabs);
  useEffect(() => startMonitorTabs(), []);

  return (
    <MonitorSidebarPanel
      {...parts}
      place="panel"
      empty={t('ui.monitorSidebar.empty')}
      onReveal={id => reveal.onCanvas(engine, id)}
      menuItems={windowItem}
      settings={settings}
      onWidthChange={width => setMonitorsSetting('width', width)}
      beside={beside}
      focusAsk={focusAsk}
      dataName={MONITOR_PANEL}
    />
  );
});

/** The sidebar as its own window draws it, over the window's tabs */
export function CalculatorMonitorColumn() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const navigate = useNavigate();
  const parts = useParts(windowTabs);
  const sheetId = useSidebar(windowTabs, s => s.shown?.sheet ?? '');
  return (
    <MonitorSidebarColumn
      {...parts}
      place="window"
      empty={t(`tools.words.sidebar.window.${sheetId ? 'empty' : 'noSheet'}`)}
      onReveal={id => {
        // Behind a number sheet the canvas has its size, and only the sheet has to come back
        if (useViewStateStore.getState().activeSheetId !== sheetId) setActiveSheet(sheetId);
        reveal.fromWindow(engine, id, () => void navigate(TOOL_ROUTES.words));
      }}
      className={styles.column}
    />
  );
}
