/** The Variables node: a group of the document's variables, edited in its rows, each an output */
import { memo, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPin } from 'react-icons/lu';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { optionOf } from '@shared/tools/bitsmixer/projection/variables';
import type { VariablesNode as VariablesNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import { VARIABLES_WIDTH } from '@shared/tools/bitsmixer/edit/node-sizes';
import { HeaderIcon } from '@features/node-canvas/nodes/header-mark';
import type { InlineFieldHandle } from '@ui/controls/inline-field/inline-field';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { useEditorFocus } from '@/bitsmixer/features/input-editor/editor-place';
import { inputHeader } from '@/bitsmixer/features/nodes/input-header';
import {
  nodePoint,
  portDescription,
  useNodePortWiring,
  usePortAnchors,
} from '@/bitsmixer/features/nodes/node-ports';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { fixNode, useVariables } from '@/bitsmixer/stores/variables';
import { hasSidebarWindow } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { editVariables } from '@/bitsmixer/features/sidebar/edit-input';
import { OptionChoice } from './option-choice';
import { VariableRows } from './variable-rows';
import { askDeleteGroup, askNewOption } from './variables-actions';
import styles from './variables.module.scss';

const K = 'tools.bitsmixer.nodes.variables';

const titleOf = (body: HTMLElement | null): HTMLElement | null =>
  body
    ?.closest('[data-node-canvas-node]')
    ?.querySelector<HTMLElement>('[data-node-canvas-title]') ?? body;

function VariablesNodeComponent(props: BmNodeProps<VariablesNodeModel>) {
  const { node } = props;
  const { id, definition: group } = node;
  const { t } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  const newName = useRef<InlineFieldHandle>(null);
  const state = useVariables(s => s.read.state);
  const ports = useMemo(() => portsOf(node), [node]);
  const { types } = useNodePortWiring(id);
  const anchors = usePortAnchors(useMemo(() => ports.map(port => port.id), [ports]));
  const definitions = useMemo(
    () =>
      ports.map(({ id, type, label = id }) =>
        nodePoint(id, 'transmitter', 0.5, type, types.outs.get(id), portDescription(label))
      ),
    [ports, types]
  );
  useEditorFocus(id, 'node', () => newName.current?.area);
  const shown = group && optionOf(group, node.option);
  const isFixed = node.option !== undefined;
  const isMany = !!group && group.options.length > 1;
  const menuItems =
    group && shown
      ? [
          {
            label: t(`${K}.newOption`),
            onAction: () => {
              const at = titleOf(body.current);
              if (at) askNewOption(group, shown, at, node);
            },
          },
          ...(isMany && !isFixed
            ? [{ label: t(`${K}.always`), onAction: () => fixNode(id, shown.id) }]
            : []),
          { label: t('tools.bitsmixer.sidebar.edit'), onAction: () => editVariables('panel') },
          ...(hasSidebarWindow
            ? [
                {
                  label: t('tools.bitsmixer.sidebar.editInWindow'),
                  onAction: () => editVariables('window'),
                },
              ]
            : []),
          {
            label: t(`${K}.deleteGroup`),
            onAction: () => void askDeleteGroup(group, body.current),
          },
        ]
      : undefined;
  let missing = t(`${K}.missing`);
  if (state === 'newer' || state === 'damaged') missing = t(`${K}.${state}`);
  else if (group) missing = t(`${K}.optionGone`);
  const header = inputHeader(node);
  const pin = isFixed && shown && (
    <HeaderIcon
      state={t(`${K}.alwaysShows`, { option: shown.name })}
      data-bm-variables-fixed={shown.id}
    >
      <LuPin aria-hidden />
    </HeaderIcon>
  );
  return (
    <BmNodeFrame
      {...props}
      {...header}
      icon={
        (header.icon || pin) && (
          <>
            {header.icon}
            {pin}
          </>
        )
      }
      width={VARIABLES_WIDTH}
      menuItems={menuItems}
      connectionDefinitions={definitions}
      anchorRefs={anchors}
    >
      <div ref={body}>
        {group && shown ? (
          <div className={styles.node}>
            {(isMany || isFixed) && (
              <div className={styles.optionRow}>
                <OptionChoice group={group} shown={shown} node={node} />
              </div>
            )}
            <VariableRows
              group={group}
              option={shown}
              ports={{ node: id, anchors }}
              nameRef={newName}
            />
          </div>
        ) : (
          <div className={nodeStyles.emptyChain}>{missing}</div>
        )}
      </div>
    </BmNodeFrame>
  );
}

export const VariablesNode = memo(VariablesNodeComponent);
