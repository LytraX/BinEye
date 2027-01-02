/** The Variables node: a group of the document's variables, edited in its rows, each an output */
import { memo, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { portsOf } from '@shared/tools/bitsmixer/edit/wires';
import { environmentOf } from '@shared/tools/bitsmixer/projection/variables';
import type { VariablesNode as VariablesNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import { VARIABLES_WIDTH } from '@shared/tools/bitsmixer/edit/node-sizes';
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
import { requestRename } from '@/bitsmixer/stores/rename-request';
import { fixNode, useVariables } from '@/bitsmixer/stores/variables';
import { hasSidebarWindow } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { editVariables } from '@/bitsmixer/features/sidebar/edit-input';
import { EnvironmentChoice } from './environment-choice';
import { VariableRows } from './variable-rows';
import { askDeleteGroup, askNewEnvironment } from './variables-actions';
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
  const shown = group && environmentOf(group, node.environment);
  const isFixed = node.environment !== undefined;
  const isMany = !!group && group.environments.length > 1;
  const menuItems = group && [
    {
      label: t(`${K}.renameGroup`),
      keys: shortcutKeys('node.rename'),
      onAction: () => requestRename(id),
    },
    ...(shown
      ? [
          {
            label: t(`${K}.newEnvironment`),
            onAction: () => {
              const at = titleOf(body.current);
              if (at) askNewEnvironment(group, shown, at, node);
            },
          },
        ]
      : []),
    ...(shown && isMany && !isFixed
      ? [{ label: t(`${K}.always`), onAction: () => fixNode(id, shown.id) }]
      : []),
    ...(isFixed ? [{ label: t(`${K}.unpin`), onAction: () => fixNode(id, null) }] : []),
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
  ];
  let missing = t(`${K}.missing`);
  if (state === 'newer' || state === 'damaged') missing = t(`${K}.${state}`);
  else if (group) missing = t(`${K}.environmentGone`);
  return (
    <BmNodeFrame
      {...props}
      {...inputHeader(node)}
      width={VARIABLES_WIDTH}
      menuItems={menuItems}
      connectionDefinitions={definitions}
      anchorRefs={anchors}
    >
      <div ref={body}>
        {group && shown ? (
          <div className={styles.node}>
            {(isMany || isFixed) && (
              <div className={styles.environmentRow}>
                <EnvironmentChoice group={group} shown={shown} node={node} />
              </div>
            )}
            <VariableRows
              group={group}
              environment={shown}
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
