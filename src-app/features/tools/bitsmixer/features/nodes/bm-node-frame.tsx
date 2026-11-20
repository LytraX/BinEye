/**
 * The frame every BitsMixer node is drawn in: the node canvas library's chrome (`NodeShell`,
 * `NodeHeader`, `BaseNode`, the frame's styles), the header in the node's colour with the status
 * icon right of the title (4.4) and the progress bar along its bottom edge (4.5).
 */
import React, { ReactNode } from 'react';
import { themeColor } from '@shared/theme/theme';
import { NodeShell } from '@features/node-canvas/nodes/node-shell';
import { NodeHeader } from '@features/node-canvas/nodes/node-header';
import { BaseNode } from '@features/node-canvas/nodes/base-node';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import type { NodeProps } from '@features/node-canvas/nodes/types';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import type { BmUiNode } from '@/bitsmixer/stores/types';
import { NodeStatus, ProgressBar } from './status/node-status';
import { SourceStatus } from './status/source-status';

const NODE_BACKGROUND = themeColor('tools.bitsmixer.nodes.background');
const NODE_TEXT = themeColor('tools.bitsmixer.nodes.text');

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
  /** A fixed width (the hex monitor, resizable); otherwise the content's */
  width?: number;
  /** The width it doesn't go under */
  minWidth?: number;
  connectionDefinitions: ConnectionPointDefinition[];
  anchorRefs?: Map<string, React.RefObject<HTMLElement | null>>;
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
  children,
}: BmNodeFrameProps) {
  return (
    <NodeShell
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={
        {
          '--node-background-color': NODE_BACKGROUND,
          '--node-accent-color': accent,
          '--node-text-color': textColor,
          ...(width !== undefined ? { width: `${width}px` } : {}),
          ...(minWidth !== undefined ? { minWidth: `${minWidth}px` } : {}),
        } as React.CSSProperties
      }
    >
      <NodeHeader
        nodeId={node.id}
        backgroundColor="var(--node-accent-color)"
        textColor="var(--node-text-color)"
        spacePressed={spacePressed}
        onDragStart={onDragStart}
        onDeletePress={onDelete}
      >
        {icon}
        {title}
        {sourceId !== undefined && <SourceStatus sourceId={sourceId} variant="header" />}
        <NodeStatus nodeId={node.id} opId={opId} title={title} />
        <ProgressBar nodeId={node.id} />
      </NodeHeader>
      <BaseNode
        nodeId={node.id}
        spacePressed={spacePressed}
        connectionDefinitions={connectionDefinitions}
        anchorRefs={anchorRefs}
        hoveredPointId={hoveredPointId}
        activePortKey={activePortKey}
        invalidPorts={invalidPorts}
        dotRadius={dotRadius}
        onDragStart={onDragStart}
        onConnectionMouseDown={onConnectionMouseDown}
      >
        <div className={nodesStyles.container}>{children}</div>
      </BaseNode>
    </NodeShell>
  );
}
