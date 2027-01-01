/**
 * An output's menu (UI.md, "Show in sidebar"): right-click (or Shift+F10) on an output's port, its
 * twin socket or its result strip. *Show in sidebar* opens the value in its view; *Show in sidebar
 * as…* lists the other views that take it.
 */
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import type { PortRef } from '@shared/domain/edges';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { keepCookies } from '@/bitsmixer/features/request/keep-cookies';
import { useShownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useRequestFacts } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { firstOutputPort } from '@shared/tools/bitsmixer/edit/wires';
import { outputViews, showOutput, type SidebarView } from './show-in-sidebar';
import { isElement } from '@ui/owner-window';

export interface OutputMenuAt {
  from: PortRef;
  /** Opened on the port's twin socket: a new monitor is wired from it */
  twin: boolean;
  at: { x: number; y: number };
}

interface OutputMenuProps {
  menu: OutputMenuAt;
  engine: NodeCanvasEngine | null;
  onClose: () => void;
}

export function OutputMenu({ menu, engine, onClose }: OutputMenuProps) {
  const { t } = useTranslation();
  const nodes = useSheetStore(s => s.nodes);
  const edges = useSheetStore(s => s.edges);
  const views = useMemo(() => outputViews({ nodes, edges }, menu.from), [nodes, edges, menu.from]);
  const viewName = (kind: SidebarView) => t(`tools.bitsmixer.sidebar.views.${kind}`);
  const show = (kind: SidebarView) => {
    onClose();
    showOutput(engine, menu.from, kind, menu.twin);
  };
  const { view, others } = views;
  const request = nodes.find(n => n.id === menu.from.node);
  const { kept } = useRequestFacts(menu.from.node);
  const readOnly = useShownReadOnly();
  if (!view) return null;
  return (
    <ContextMenu open anchorEl={virtualAnchor(menu.at)} placement="bottom-start" onClose={onClose}>
      <ContextMenu.Item
        label={t('tools.bitsmixer.sidebar.show')}
        detail={viewName(view)}
        hint={t('tools.bitsmixer.sidebar.showHint', { view: viewName(view) })}
        onAction={() => show(view)}
      />
      {others.length > 0 && (
        <ContextMenu.Item label={t('tools.bitsmixer.sidebar.showAs')}>
          {others.map(kind => (
            <ContextMenu.Item key={kind} label={viewName(kind)} onAction={() => show(kind)} />
          ))}
        </ContextMenu.Item>
      )}
      {isRequestNode(request) &&
        menu.from.port === 'replyCookies' &&
        !readOnly &&
        kept?.cookies.length && (
          <ContextMenu.Item
            label={t('tools.bitsmixer.nodes.request.keepCookies.open')}
            onAction={() => {
              onClose();
              void keepCookies(request);
            }}
          />
        )}
    </ContextMenu>
  );
}

/**
 * The output a right-click landed on: an output port's dot (its side socket or its twin) or a
 * result strip. Null elsewhere, and for an input's dot
 */
export function outputAt(target: EventTarget | null): { from: PortRef; twin: boolean } | null {
  if (!isElement(target)) return null;
  const dot = target.closest<HTMLElement>('[data-point-id]');
  if (dot?.dataset.nodeId && dot.dataset.pointId) {
    const from = { node: dot.dataset.nodeId, port: dot.dataset.pointId };
    if (outputViews(useSheetStore.getState(), from).view === null) return null;
    return { from, twin: dot.dataset.socket === 'twin' };
  }
  const strip = target.closest<HTMLElement>('[data-bm-result-node]');
  const node = strip?.dataset.bmResultNode;
  if (!strip || !node) return null;
  const state = useSheetStore.getState();
  const owner = state.nodes.find(n => n.id === node);
  const port = strip.dataset.bmResultPort || firstOutputPort(owner);
  if (!port) return null;
  const from = { node, port };
  return outputViews(state, from).view === null ? null : { from, twin: false };
}
