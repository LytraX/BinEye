import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PortRef } from '@shared/format/words';
import { ContextMenu } from '@ui/menu';
import { canConnect, outputTypeOf, portsOf } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { editTreeRows } from '@/bitsmixer/stores/tree-edits';
import { nodeTitle, outputLabel } from '../nodes/node-look';
import styles from './tree-node.module.scss';

interface WireOption {
  from: PortRef;
  title: string;
  label: string;
  type: string;
}

export function treeWireOptions(id: string, row: string, cell: 'name' | 'value'): WireOption[] {
  const state = useSheetStore.getState();
  const tree = state.nodes.find(node => node.id === id);
  if (tree?.kind !== 'tree') return [];
  const edited = editTreeRows(tree.rows, { action: 'wireTreeCell', row, cell });
  if (!edited) return [];
  const nodes = state.nodes.map(node => (node === tree ? { ...tree, rows: edited.rows } : node));
  const to = { node: id, port: row + ':' + cell };
  return nodes
    .flatMap(node =>
      portsOf(node).flatMap(port => {
        const from = { node: node.id, port: port.id };
        if (port.direction !== 'out' || !canConnect({ ...state, nodes }, from, to)) return [];
        return [
          {
            from,
            title: nodeTitle(node),
            label: outputLabel(node, port.id),
            type: outputTypeOf(state, from),
          },
        ];
      })
    )
    .sort((a, b) => a.title.localeCompare(b.title) || a.label.localeCompare(b.label));
}

export function TreeWirePicker({
  anchor,
  title,
  options,
  onDismiss,
  onPick,
}: {
  anchor: HTMLElement;
  title: string;
  options: WireOption[];
  onDismiss: () => void;
  onPick: (from: PortRef) => boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const focusSearch = useCallback((element: HTMLInputElement | null) => element?.focus(), []);
  const [refused, setRefused] = useState(false);
  const terms = query.toLocaleLowerCase().trim().split(/\s+/);
  const visible = options.filter(({ title, label, type }) => {
    const text = (title + ' ' + label + ' ' + type).toLocaleLowerCase();
    return terms.every(term => text.includes(term));
  });
  const pick = (option: WireOption) => {
    if (onPick(option.from)) onDismiss();
    else setRefused(true);
  };
  return (
    <ContextMenu anchorEl={anchor} open onClose={onDismiss}>
      <ContextMenu.Surface>
        <div
          className={styles.picker}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === 'Escape') {
              event.preventDefault();
              onDismiss();
              return;
            }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
            event.preventDefault();
            const items = [...event.currentTarget.querySelectorAll<HTMLElement>('input,button')];
            const index = items.indexOf(document.activeElement as HTMLElement);
            items[
              Math.max(0, Math.min(items.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))
            ]?.focus();
          }}
        >
          <label>
            {title}
            <input
              ref={focusSearch}
              placeholder={t('tools.bitsmixer.nodes.treeBuilder.searchOutputs')}
              value={query}
              onChange={event => {
                setRefused(false);
                setQuery(event.target.value);
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' && visible[0]) {
                  event.preventDefault();
                  pick(visible[0]);
                }
              }}
            />
          </label>
          <div className={styles.outputs}>
            {visible.map(option => (
              <button
                type="button"
                key={option.from.node + ':' + option.from.port}
                onClick={() => pick(option)}
              >
                <span>
                  {option.title}
                  {option.label === option.title ? '' : ' · ' + option.label}
                </span>
                <small>{option.type}</small>
              </button>
            ))}
          </div>
          {!visible.length && (
            <span role="status">{t('tools.bitsmixer.nodes.treeBuilder.noOutputs')}</span>
          )}
          {refused && (
            <span role="alert">{t('tools.bitsmixer.nodes.treeBuilder.wireRefused')}</span>
          )}
        </div>
      </ContextMenu.Surface>
    </ContextMenu>
  );
}
