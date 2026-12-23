import React, { useMemo, useRef } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuToggleLeft } from 'react-icons/lu';
import Switch, { switchClasses } from '@mui/joy/Switch';
import { CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { switchModel } from '@shared/tools/words/node-types/switch/model';
import { nodeTitle } from '@shared/tools/words/node-titles';
import type { KindNodeProps } from '../../node-types/types';
import { useNodeColors } from '../use-node-colors';
import { NodeBody } from '../base/node-body';
import { InputKind } from '../base/input-kind';
import { NodeHeader } from '../base/node-header';
import { NodeFrame } from '../base/node-frame';
import nodesStyles from '@features/node-canvas/nodes/nodes.module.scss';
import styles from './switch-node.module.scss';

/**
 * Joy's switch scaled up to read at node size (its own CSS variables). On, its track is the blue of
 * a node's other controls that are on: the node's own light colour would hide the white thumb
 */
const SWITCH_SX = {
  '--Switch-trackWidth': '52px',
  '--Switch-trackHeight': '28px',
  '--Switch-thumbSize': '22px',
  [`&.${switchClasses.checked}`]: {
    '--Switch-trackBackground': 'var(--joy-palette-primary-solidBg)',
    '&:hover': { '--Switch-trackBackground': 'var(--joy-palette-primary-solidBg)' },
  },
} as const;

const SwitchNodeComponent: React.FC<KindNodeProps> = ({
  node,
  colorToken,
  zIndex,
  onMoreMenu,
  onDelete,
  onClick,
  ...baseProps
}) => {
  if (node.type !== CalculatorNodeTypes.Switch) {
    throw new Error('SwitchNode can only render nodes of type "switch"');
  }

  const { t } = useTranslation();
  const colors = useNodeColors(colorToken);
  const connectionDefinitions = useMemo(() => switchModel.ports(node), [node]);
  const updateSwitchNodeOn = useCalculatorStore(state => state.updateSwitchNodeOn);
  const { spacePressed } = baseProps;

  // A click while space is held is the start of a pan, not a toggle
  const toggle = () => {
    if (!spacePressed) updateSwitchNodeOn(node.id, !node.on);
  };

  const word = (on: boolean, label: string) => (
    <span
      className={cc([styles.word, node.on === on ? styles.wordCurrent : styles.wordOther])}
      // The word is a second way to the same toggle; the input carries the keyboard and the name
      data-node-control
      onClick={toggle}
      aria-hidden
    >
      {label}
    </span>
  );

  const titleRef = useRef<HTMLSpanElement>(null);
  return (
    <NodeFrame
      node={node}
      zIndex={zIndex}
      onClick={onClick}
      style={{ ...colors.var.definitions, minWidth: 200 } as React.CSSProperties}
    >
      <NodeHeader
        titleRef={titleRef}
        nodeId={node.id}
        backgroundColor={colors.var.use.accent}
        textColor={colors.var.use.text}
        spacePressed={spacePressed}
        onDragStart={baseProps.onDragStart}
        onMorePress={onMoreMenu}
        onDeletePress={onDelete}
      >
        <InputKind node={node} icon={LuToggleLeft} />
        {nodeTitle(node)}
      </NodeHeader>

      <NodeBody
        {...baseProps}
        node={node}
        titleRef={titleRef}
        connectionDefinitions={connectionDefinitions}
      >
        <div className={cc([nodesStyles.container, styles.container])}>
          <div
            className={styles.control}
            // With Space held it is a pan and passes through
            onMouseDown={e => {
              if (!spacePressed) e.stopPropagation();
            }}
          >
            <Switch
              checked={node.on}
              onChange={toggle}
              startDecorator={word(false, t('tools.words.nodes.switchOff'))}
              endDecorator={word(true, t('tools.words.nodes.switchOn'))}
              slotProps={{ input: { 'aria-label': t('tools.words.nodes.switchToggle') } }}
              sx={SWITCH_SX}
            />
          </div>
        </div>
      </NodeBody>
    </NodeFrame>
  );
};

export const SwitchNode = React.memo(SwitchNodeComponent);
