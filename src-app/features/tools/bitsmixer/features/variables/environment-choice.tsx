/**
 * The environment of a group of variables, with what can be done with its environments. On a node
 * that always shows one of them it is the node's, with a pin that takes that off, elsewhere the
 * document's.
 */
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { VariableGroup, VariableEnvironment } from '@shared/format/bitsmixer/variables';
import type { VariablesNode } from '@shared/tools/bitsmixer/projection/sheet';
import { PinnedIcon } from '@features/node-canvas/picker/ops-sidebar-parts';
import { RowButton, RowChoice } from '@/bitsmixer/features/tree/row-parts';
import { fixNode } from '@/bitsmixer/stores/variables';
import {
  askNewEnvironment,
  askEnvironmentName,
  askRemoveEnvironment,
  chooseEnvironment,
} from './variables-actions';
import styles from './variables.module.scss';

const K = 'tools.bitsmixer.nodes.variables';

/** No environment's id can have a space */
const ACTIONS = { add: ' new', name: ' rename', remove: ' remove', always: ' always' };

export function EnvironmentChoice({
  group,
  shown,
  node,
}: {
  group: VariableGroup;
  shown: VariableEnvironment;
  node?: VariablesNode;
}) {
  const { t } = useTranslation();
  const anchor = useRef<HTMLSpanElement>(null);
  const isFixed = node?.environment !== undefined;
  const isLast = group.environments.length === 1;
  const pick = (value: string) => {
    const from = anchor.current;
    // The menu gives the focus back to its chip as it closes: a field to type in comes after
    const then = (open: (at: HTMLElement) => void) =>
      requestAnimationFrame(() => from?.isConnected && open(from));
    if (value === ACTIONS.add) then(at => askNewEnvironment(group, shown, at, node));
    else if (value === ACTIONS.name) then(at => askEnvironmentName(group, shown, at));
    else if (value === ACTIONS.remove) void askRemoveEnvironment(group, shown, from);
    else if (value === ACTIONS.always) {
      if (node) fixNode(node.id, isFixed ? null : shown.id);
    } else chooseEnvironment(group, value, node);
  };
  return (
    <span ref={anchor} className={styles.environment}>
      <RowChoice
        label={shown.name}
        ariaLabel={`${t(`${K}.environment`)}: ${shown.name}`}
        choices={[
          ...group.environments.map(({ id, name }) => ({ value: id, label: name })),
          { value: ACTIONS.add, label: t(`${K}.newEnvironment`), dividerBefore: true },
          { value: ACTIONS.name, label: t(`${K}.renameEnvironment`) },
          {
            value: ACTIONS.remove,
            label: t(`${K}.removeEnvironment`),
            disabled: isLast,
            hint: isLast ? t(`${K}.refused.last`) : undefined,
          },
          ...(node
            ? [
                {
                  value: ACTIONS.always,
                  label: t(`${K}.${isFixed ? 'unpin' : 'always'}`),
                  dividerBefore: true,
                },
              ]
            : []),
        ]}
        current={shown.id}
        inWords
        data="variables-environment"
        onPick={pick}
      />
      {node && isFixed && (
        <RowButton
          label={`${t(`${K}.alwaysShows`, { environment: shown.name })}\n${t(`${K}.unpin`)}`}
          data-bm-variables-fixed={shown.id}
          onClick={() => fixNode(node.id, null)}
        >
          <PinnedIcon />
        </RowButton>
      )}
    </span>
  );
}
