/**
 * The frame every BitsMixer node is drawn in: the node canvas library's chrome (`NodeShell`,
 * `NodeHeader`, `BaseNode`, the frame's styles), the header in the node's colour with the status
 * icon right of the title (4.4) and the progress bar along its bottom edge (4.5).
 *
 * A selected node has a quiet outline; every node has a menu (its header's More button, a
 * right-click on the header), and one with a name is named over its title (a double-click on the
 * header, its menu's *Rename…*, F2); a bypassed node is dimmed, its header muted, with what the node
 * draws across itself (the pass-through line) under its rows.
 */
import React, { ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { lineOfColour } from '@shared/theme/node-lines';
import { themeCssColor } from '@shared/theme/theme';
import { NodeShell } from '@features/node-canvas/nodes/node-shell';
import { selectedOutline } from '@features/node-canvas/nodes/selected-outline';
import { LuEllipsisVertical, LuX } from 'react-icons/lu';
import { CopyIndicator } from '@ui/copy-feedback';
import { CutHint } from '@ui/controls/hint-tooltip';
import { NodeHeader, type NodeHeaderActions } from '@features/node-canvas/nodes/node-header';
import { HeaderMark } from '@features/node-canvas/nodes/header-mark';
import { openNameEditor } from '@features/node-canvas/nodes/name-editor';
import { BaseNode } from '@features/node-canvas/nodes/base-node';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import { wiredPortsKey, wiredPortsOf } from '@features/node-canvas/graph/wired-ports';
import type { NodeBodyOptions } from '@features/node-canvas/engine/node-canvas-engine';
import type { NodeProps } from '@features/node-canvas/nodes/types';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { isNameable } from '@shared/tools/bitsmixer/projection/node-names';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { nameNode } from '@/bitsmixer/stores/node-name';
import { canRename, editedName } from '@shared/tools/bitsmixer/edit/node-name';
import { refuse, shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useRenameAsked } from '@/bitsmixer/stores/rename-request';
import { hasTwinSockets } from '@shared/tools/bitsmixer/edit/wires';
import { nameGroup } from '@/bitsmixer/features/variables/variables-actions';
import { unnamedTitle } from './node-look';
import { nodePortHover } from './port-hover';
import { NodeStatus } from './status/node-status';
import { ProgressBar } from './status/progress-bar';
import { SourceStatus } from './status/source-status';
import {
  NodeMenu,
  type NodeMenuItem,
  type ImageCopyActions,
  type NodeMenuAt,
  type SaveDestinationActions,
} from './node-menu';
import { RepeatPopover } from './repeat-popover';
import styles from './bm-node.module.scss';

const NODE_BACKGROUND = themeCssColor('tools.bitsmixer.nodes.background');
const NODE_TEXT = themeCssColor('tools.bitsmixer.nodes.text');
const SELECTED = themeCssColor('tools.bitsmixer.nodes.selected');
const BYPASSED_HEADER = themeCssColor('tools.bitsmixer.nodes.bypassedHeader');
const BYPASSED_TEXT = themeCssColor('tools.bitsmixer.nodes.bypassedText');

export type BmNodeProps<N extends BmUiNode = BmUiNode> = NodeProps<N>;

interface BmNodeFrameProps extends Omit<BmNodeProps, 'node'> {
  node: BmUiNode;
  title: string;
  /** The header's colour: the op's category, or the kind's */
  accent: string;
  /** The header's text colour (the monitors' dark header has light text); the nodes' by default */
  textColor?: string;
  /** A glyph before the title (the monitors' eye: a view, not an input) */
  icon?: ReactNode;
  /** The node's op, for its status (an op node) */
  opId?: string;
  /** The node's source, for its state's glyph (a file or input node) */
  sourceId?: string | null;
  /** A mark of its own in the header (a linked Number's) */
  mark?: ReactNode;
  /** A fixed width (the hex monitor, resizable); otherwise the content's */
  width?: number;
  /** The width it doesn't go under */
  minWidth?: number;
  connectionDefinitions: ConnectionPointDefinition[];
  anchorRefs?: Map<string, React.RefObject<HTMLElement | null>>;
  layoutPorts?: NodeBodyOptions['layoutPorts'];
  /** What its menu has besides what every node's has */
  menuItems?: readonly NodeMenuItem[];
  imageCopy?: ImageCopyActions;
  saveDestination?: SaveDestinationActions;
  /** Bypassed: dimmed, the header muted */
  bypassed?: boolean;
  /** Drawn across the node under its rows (a bypassed node's pass-through line) */
  underlay?: ReactNode;
  /** A double-click on the header of a node without a name (a chain instance opens) */
  onHeaderDoubleClick?: (e: React.MouseEvent) => void;
  actions?: NodeHeaderActions;
  statusRows?: readonly { id: string; label: string }[];
  children: ReactNode;
}

export function BmNodeFrame({
  node,
  title,
  accent,
  textColor = NODE_TEXT,
  icon,
  opId,
  sourceId,
  mark,
  width,
  minWidth,
  zIndex,
  spacePressed,
  hoveredPointId,
  activePortKey,
  invalidPorts,
  dotRadius,
  onDragStart,
  onConnectionMouseDown,
  onDelete,
  onClick,
  connectionDefinitions,
  anchorRefs,
  layoutPorts,
  menuItems,
  imageCopy,
  saveDestination,
  bypassed = false,
  underlay,
  onHeaderDoubleClick,
  actions,
  statusRows,
  children,
}: BmNodeFrameProps) {
  const selected = useSheetStore(s => s.selected.includes(node.id));
  const [menuAt, setMenuAt] = useState<NodeMenuAt | null>(null);
  // The Repeat popover: the nodes it changes, by this node's header
  const [repeatFor, setRepeatFor] = useState<{ ids: string[]; skipped: number } | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const named = canRename(node);
  const rename = () => {
    if (!named) return;
    if (shownReadOnly()) {
      refuse();
      return;
    }
    openNameEditor(node.id, {
      value: editedName(node),
      placeholder: isNameable(node) ? unnamedTitle(node) : undefined,
      onName: text =>
        node.kind === 'variables' ? nameGroup(node.group, text) : nameNode(node.id, text),
    });
  };
  useRenameAsked(node.id, rename);
  const onTitleOpen = named ? rename : onHeaderDoubleClick;
  // Its ports' strength: full where a wire is, faded where none is, read from the edges
  // here for every node kind (UI.md "Ports")
  const wiredKey = useSheetStore(s => wiredPortsKey(s.edges, node.id));
  const wiredPorts = useMemo(() => wiredPortsOf(wiredKey).ports, [wiredKey]);
  // Nodes with twins use a second socket (UI.md "Twin sockets"); a twin with a wire always shows
  const twinsKey = useSheetStore(s => wiredPortsKey(s.edges, node.id, 'twin'));
  const twinSockets = useMemo(
    () => ({ wired: wiredPortsOf(twinsKey).ports, titleRef }),
    [twinsKey]
  );
  // A port's hover, in words from the sheet when the pointer reaches it, then the port's own
  const { t } = useTranslation();
  const portHover = useCallback(
    (def: ConnectionPointDefinition, stateOnly = false) => {
      const words = nodePortHover(useSheetStore.getState(), node.id, def.id, stateOnly);
      if (stateOnly) return words;
      const own = def.description ? t(def.description.key, def.description.values ?? {}) : '';
      return [words, own].filter(Boolean).join('\n') || undefined;
    },
    [node.id, t]
  );
  const header = bypassed ? BYPASSED_HEADER : accent;
  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={
        {
          '--node-background-color': NODE_BACKGROUND,
          '--node-header-color': header,
          '--node-accent-color': lineOfColour(header),
          '--node-text-color': bypassed ? BYPASSED_TEXT : textColor,
          ...(width !== undefined ? { width: `${width}px` } : {}),
          ...(minWidth !== undefined ? { minWidth: `${minWidth}px` } : {}),
          ...(selected ? selectedOutline(SELECTED) : {}),
        } as React.CSSProperties
      }
    >
      {/* A right-click on the header opens the node's menu (contents: no box of its own) */}
      <div
        ref={headerRef}
        className={styles.headerHit}
        data-bm-node-header={node.id}
        data-bm-header-actions={actions ? '' : undefined}
        onDoubleClick={
          onTitleOpen
            ? e => {
                // A popover's of the header: its events come here too, as its portal's parent
                if (!e.currentTarget.contains(e.target as Node)) return;
                // The header's status and actions handle their own clicks.
                if ((e.target as Element).closest('button, [role="button"], [data-export="skip"]'))
                  return;
                e.stopPropagation();
                onTitleOpen(e);
              }
            : undefined
        }
        onContextMenu={e => {
          // In a popover, the browser's own menu copies the text selected there
          if (!e.currentTarget.contains(e.target as Node)) return;
          e.preventDefault();
          setMenuAt({ anchor: { x: e.clientX, y: e.clientY } });
        }}
      >
        <NodeHeader
          nodeId={node.id}
          textColor="var(--node-text-color)"
          spacePressed={spacePressed}
          onDragStart={onDragStart}
          actions={{
            left: [
              {
                id: 'more',
                icon: (
                  <CopyIndicator>
                    <LuEllipsisVertical />
                  </CopyIndicator>
                ),
                hint: t('tools.bitsmixer.nodes.header.more'),
                menuExpanded: menuAt !== null,
                onClick: e => setMenuAt({ anchor: e.currentTarget }),
              },
              ...(actions?.left ?? []),
            ],
            right: [
              ...(actions?.right ?? []),
              ...(onDelete
                ? [
                    {
                      id: 'close',
                      icon: <LuX />,
                      hint: t('tools.bitsmixer.nodes.header.close'),
                      onClick: (e: React.MouseEvent<HTMLButtonElement>) => onDelete(e, node.id),
                    },
                  ]
                : []),
            ],
          }}
        >
          {icon && <HeaderMark>{icon}</HeaderMark>}
          <span
            ref={titleRef}
            className={cc([styles.headerTitle, named && styles.headerName])}
            data-node-canvas-title
          >
            {title}
            {named && <CutHint text={() => title} />}
          </span>
          {sourceId !== undefined && <SourceStatus sourceId={sourceId} variant="header" />}
          {mark}
          <NodeStatus nodeId={node.id} opId={opId} title={title} rows={statusRows} />
          <ProgressBar nodeId={node.id} />
        </NodeHeader>
      </div>
      <NodeMenu
        nodeId={node.id}
        at={menuAt}
        ownItems={menuItems}
        imageCopy={imageCopy}
        saveDestination={saveDestination}
        onClose={() => setMenuAt(null)}
        onRepeat={(ids, skipped) => setRepeatFor(ids.includes(node.id) ? { ids, skipped } : null)}
      />
      {repeatFor && (
        <RepeatPopover
          nodeId={node.id}
          ids={repeatFor.ids}
          skipped={repeatFor.skipped}
          anchorEl={(headerRef.current?.firstElementChild as HTMLElement | null) ?? null}
          onClose={() => setRepeatFor(null)}
        />
      )}
      <BaseNode
        nodeId={node.id}
        spacePressed={spacePressed}
        connectionDefinitions={connectionDefinitions}
        anchorRefs={anchorRefs}
        layoutPorts={layoutPorts}
        hoveredPointId={hoveredPointId}
        activePortKey={activePortKey}
        invalidPorts={invalidPorts}
        wiredPorts={wiredPorts}
        portGround={NODE_BACKGROUND}
        portHover={portHover}
        twinSockets={hasTwinSockets(node.kind) ? twinSockets : undefined}
        dotRadius={dotRadius}
        onDragStart={onDragStart}
        onConnectionMouseDown={onConnectionMouseDown}
      >
        <div
          className={cc([nodesStyles.container, bypassed && styles.bypassed])}
          data-bm-bypassed={bypassed ? '' : undefined}
        >
          {underlay}
          {children}
        </div>
      </BaseNode>
    </NodeShell>
  );
}
