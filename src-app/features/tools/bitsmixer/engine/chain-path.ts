import i18n from 'i18next';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import type { BmSheet } from '@/bitsmixer/stores/types';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { errorText, opTitle } from './ops';

/** The definition and inner node to focus when opening an instance's error. */
export function chainErrorTarget(instance: string, path: string | undefined) {
  const parts = path?.split('/');
  if (!parts || parts.length < 2 || parts[0] !== instance || parts.some(id => !id)) return null;
  return { instance, path: parts.slice(0, -1).join('/'), node: parts[parts.length - 1] };
}

export function chainPath(sheet: BmSheet, instance: string, path?: string, innerOp?: string) {
  const root = sheet.nodes.find(n => n.id === instance);
  const target = chainErrorTarget(instance, path);
  if (!target || root?.kind !== 'chain') return null;
  const graph = sheet.chains?.graph;
  const names = sheet.chains?.names;
  const titles = [chainTitle(root.definition)];
  let hash = root.definition.hash;
  let op: string | undefined;
  for (const id of [...target.path.split('/').slice(1), target.node]) {
    const node = graph?.[hash]?.nodes[id];
    if (node?.type === 'chain') {
      hash = node.chain;
      titles.push(names?.[hash] ?? id);
    } else {
      op = node?.type === 'op' ? node.op : id === target.node ? innerOp : undefined;
      titles.push(op ? opTitle(op) : id);
    }
  }
  return { titles, op, target };
}

export function chainErrorText(
  sheet: BmSheet,
  instance: string,
  error: BmErrorInfo,
  innerOp?: string
): string {
  const values = { ...error.values };
  for (const field of ['chain', 'through', 'in']) {
    const name = sheet.chains?.names[values[field]];
    if (name) values[field] = name;
  }
  const path = chainPath(sheet, instance, error.node, innerOp);
  if (!path) return errorText({ ...error, values });
  const { item, items, ...detail } = values;
  const text = `${path.titles.join(' › ')}: ${errorText({ ...error, values: detail }, path.op)}`;
  return item === undefined || items === undefined
    ? text
    : i18n.t('tools.bitsmixer.list.itemError' as never, {
        item: Number(item).toLocaleString('en-US'),
        items: Number(items).toLocaleString('en-US'),
        text,
      });
}
