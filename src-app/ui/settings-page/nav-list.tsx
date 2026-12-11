import React, { useRef, type ReactNode } from 'react';
import cc from 'classcat';
import styles from './settings-page.module.scss';

export interface NavItem {
  id: string;
  label: string;
  icon?: ReactNode;
}

export interface NavGroup {
  /** The group's header (App, Tools); none for a single group */
  label?: string;
  items: readonly NavItem[];
}

/**
 * The settings page's section list: groups under small headers, each section an icon and a label;
 * the chosen one is filled, as a chosen segment is. A tab list: the arrow keys move the choice,
 * across the groups.
 */
export function NavList({
  groups,
  selected,
  onSelect,
}: {
  groups: readonly NavGroup[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const ids = groups.flatMap(g => g.items.map(i => i.id));

  const onKeyDown = (e: React.KeyboardEvent) => {
    const delta = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    const at = ids.indexOf(selected);
    let next: string | undefined;
    if (delta) next = ids[Math.min(Math.max(at + delta, 0), ids.length - 1)];
    else if (e.key === 'Home') next = ids[0];
    else if (e.key === 'End') next = ids[ids.length - 1];
    if (!next) return;
    e.preventDefault();
    if (next !== selected) onSelect(next);
    refs.current.get(next)?.focus();
  };

  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      className={styles.navList}
      onKeyDown={onKeyDown}
    >
      {groups.map((group, g) => (
        <div key={group.label ?? g} className={styles.navGroup} role="presentation">
          {group.label && (
            <div className={styles.navGroupLabel} role="presentation">
              {group.label}
            </div>
          )}
          {group.items.map(item => {
            const on = item.id === selected;
            return (
              <button
                key={item.id}
                ref={el => {
                  if (el) refs.current.set(item.id, el);
                  else refs.current.delete(item.id);
                }}
                type="button"
                role="tab"
                aria-selected={on}
                tabIndex={on ? 0 : -1}
                className={cc([styles.navItem, on && styles.navItemOn])}
                onClick={() => !on && onSelect(item.id)}
                data-settings-section={item.id}
              >
                {item.icon && <span className={styles.navItemIcon}>{item.icon}</span>}
                <span className={styles.navItemLabel}>{item.label}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
