/**
 * The option of a group of variables, with what can be done with its options. On a node that always
 * shows one of them it is the node's, elsewhere the document's.
 */
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { VariableGroup, VariableOption } from '@shared/format/bitsmixer/variables';
import type { VariablesNode } from '@shared/tools/bitsmixer/projection/sheet';
import { RowChoice } from '@/bitsmixer/features/tree/row-parts';
import { fixNode } from '@/bitsmixer/stores/variables';
import { askNewOption, askOptionName, askRemoveOption, chooseOption } from './variables-actions';
import styles from './variables.module.scss';

const K = 'tools.bitsmixer.nodes.variables';

/** No option's id can have a space */
const ACTIONS = { add: ' new', name: ' rename', remove: ' remove', always: ' always' };

export function OptionChoice({
  group,
  shown,
  node,
}: {
  group: VariableGroup;
  shown: VariableOption;
  node?: VariablesNode;
}) {
  const { t } = useTranslation();
  const anchor = useRef<HTMLSpanElement>(null);
  const isFixed = node?.option !== undefined;
  const isLast = group.options.length === 1;
  const pick = (value: string) => {
    const from = anchor.current;
    // The menu gives the focus back to its chip as it closes: a field to type in comes after
    const then = (open: (at: HTMLElement) => void) =>
      requestAnimationFrame(() => from?.isConnected && open(from));
    if (value === ACTIONS.add) then(at => askNewOption(group, shown, at, node));
    else if (value === ACTIONS.name) then(at => askOptionName(group, shown, at));
    else if (value === ACTIONS.remove) void askRemoveOption(group, shown, from);
    else if (value === ACTIONS.always) {
      if (node) fixNode(node.id, isFixed ? null : shown.id);
    } else chooseOption(group, value, node);
  };
  return (
    <span ref={anchor} className={styles.option}>
      <RowChoice
        label={shown.name}
        ariaLabel={`${t(`${K}.option`)}: ${shown.name}`}
        choices={[
          ...group.options.map(({ id, name }) => ({ value: id, label: name })),
          { value: ACTIONS.add, label: t(`${K}.newOption`), dividerBefore: true },
          { value: ACTIONS.name, label: t(`${K}.renameOption`) },
          {
            value: ACTIONS.remove,
            label: t(`${K}.removeOption`),
            disabled: isLast,
            hint: isLast ? t(`${K}.refused.last`) : undefined,
          },
          ...(node
            ? [
                {
                  value: ACTIONS.always,
                  label: t(`${K}.always`),
                  checked: isFixed,
                  dividerBefore: true,
                },
              ]
            : []),
        ]}
        current={shown.id}
        inWords
        data="variables-option"
        onPick={pick}
      />
    </span>
  );
}
