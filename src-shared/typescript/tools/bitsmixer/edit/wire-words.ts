/** Why a wire can't go into a port, in the words the canvas shows beside it */
import { kindTitle, unnamedNodeTitle } from '@shared/tools/bitsmixer/node-titles';
import { opTitle } from '@shared/tools/bitsmixer/ops';
import { portNameOf } from '@shared/tools/bitsmixer/port-names';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { DropRefusal } from './wires';

/** The app's or the program's translation function */
export type Say = (key: string, values?: Record<string, unknown>) => string;

function carried(t: Say, type: string): string {
  return t(`tools.bitsmixer.sheet.carries.${type}`, { defaultValue: type });
}

/** What takes no such wire, in the hint's words: a Tree view, or the port */
export function dropTarget(node: BmUiNode, port: string): string {
  return node.kind === 'monitor.tree'
    ? kindTitle('monitor.tree')
    : (portNameOf(node, port) ?? unnamedNodeTitle(node, undefined));
}

/** The hint's words for a refusal; `target`: `dropTarget`'s */
export function dropHintText(t: Say, refusal: DropRefusal, target: string): string {
  const base = 'tools.bitsmixer.sheet.drop';
  switch (refusal.kind) {
    case 'parseJson':
      return t(`${base}.parseJson`, { target });
    case 'tree':
      return t(`${base}.tree`, { target, carries: carried(t, refusal.carries) });
    case 'decode':
      return t(`${base}.decode`);
    case 'formatJson':
    case 'recordListJson':
    case 'pixels':
    case 'requestList':
      return t(`${base}.${refusal.kind}`);
    case 'toNumber':
      return t(`${base}.toNumber`);
    case 'perItem':
      return t(`${base}.${refusal.bools ? 'perItemBool' : 'perItem'}`, { target });
    case 'listOfLists':
    case 'listOfRecords':
      return t(
        `${base}.${refusal.kind}${refusal.kind === 'listOfRecords' && refusal.name ? 'Chain' : ''}`,
        {
          op: refusal.name ?? (refusal.op ? opTitle(refusal.op) : ''),
        }
      );
    case 'treeSlots':
      return t('tools.bitsmixer.nodes.treeBuilder.limits.slots');
    case 'treeKeyList':
      return t('tools.bitsmixer.nodes.treeBuilder.wireKeyType');
    case 'loop':
      return t(`${base}.loop`);
    case 'items': {
      const items = refusal.takes.map(item => t(`tools.bitsmixer.types.plural.${item}`));
      const last = items.pop();
      const takes = items.length ? t(`${base}.or`, { a: items.join(', '), b: last }) : last;
      return t(`${base}.items`, { items: takes, carries: carried(t, refusal.carries) });
    }
    case 'types': {
      const takes = refusal.takes
        .map(type => carried(t, type))
        .reduce((a, b) => t(`${base}.or`, { a, b }));
      return t(`${base}.types`, { takes, carries: carried(t, refusal.carries) });
    }
  }
}
