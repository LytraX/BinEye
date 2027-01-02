/** All the document's variables in the sidebar, one group after another, as their nodes show them */
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlus } from 'react-icons/lu';
import { canEditVariables, type VariableGroup } from '@shared/format/bitsmixer/variables';
import { optionOf } from '@shared/tools/bitsmixer/projection/variables';
import { CutHint } from '@ui/controls/hint-tooltip';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { rowClasses, useRowMenu } from '@/bitsmixer/features/tree/row-parts';
import { newGroup, useVariables } from '@/bitsmixer/stores/variables';
import { OptionChoice } from './option-choice';
import { VariableRows } from './variable-rows';
import { askDeleteGroup, askGroupName, askNewOption } from './variables-actions';
import styles from './variables.module.scss';

const K = 'tools.bitsmixer.nodes.variables';

function Group({ group }: { group: VariableGroup }) {
  const { t } = useTranslation();
  const name = useRef<HTMLSpanElement>(null);
  const shown = optionOf(group);
  const named = (act: (at: HTMLElement) => void) => () => name.current && act(name.current);
  const rename = named(at => askGroupName(group, at));
  const menu = useRowMenu(
    [
      { label: t(`${K}.renameGroup`), action: rename },
      { label: t(`${K}.newOption`), action: named(at => shown && askNewOption(group, shown, at)) },
      { label: t(`${K}.deleteGroup`), action: () => void askDeleteGroup(group, name.current) },
    ],
    t(`${K}.menu`)
  );
  if (!shown) return null;
  return (
    <section className={styles.group} data-bm-variables-group={group.id} aria-label={group.name}>
      <div className={styles.groupHead}>
        <span ref={name} className={styles.groupName} onDoubleClick={rename}>
          {group.name}
          <CutHint text={() => group.name} />
        </span>
        {group.options.length > 1 && <OptionChoice group={group} shown={shown} />}
        <div className={rowClasses.actions} data-open>
          {menu.menuButton({ 'data-bm-variables-menu': true })}
        </div>
      </div>
      <VariableRows group={group} option={shown} />
      {menu.menu}
    </section>
  );
}

export function VariablesTab() {
  const { t } = useTranslation();
  const read = useVariables(s => s.read);
  const { state, groups, unreadable } = read;
  if (state === 'newer' || state === 'damaged')
    return <p className={styles.note}>{t(`${K}.${state}`)}</p>;
  return (
    <div className={styles.tab} tabIndex={-1} data-side-panel-focus data-bm-variables-tab>
      {groups.map(group => (
        <Group key={group.id} group={group} />
      ))}
      {!groups.length && !unreadable && <p className={styles.note}>{t(`${K}.empty`)}</p>}
      {unreadable > 0 && (
        <p className={styles.note}>{t(`${K}.unreadable`, { count: unreadable })}</p>
      )}
      {canEditVariables(read) && (
        <NodeActionButton
          className={styles.newGroup}
          data-bm-variables-new-group
          onClick={() => newGroup()}
        >
          <LuPlus aria-hidden />
          {t(`${K}.newGroup`)}
        </NodeActionButton>
      )}
    </div>
  );
}
