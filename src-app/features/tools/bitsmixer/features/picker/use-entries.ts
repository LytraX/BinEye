/**
 * Every entry the picker can offer, each with its words, its colour and its signature: the nodes of
 * node-entries.ts, the chains and the ops.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { chainsGroup, useChainEntries, withBuiltInChains } from './chain-entries';
import { parserTitles } from '@shared/tools/bitsmixer/ops';
import { opEntries } from '@shared/tools/bitsmixer/op-entries';
import { categoryColor, nodeCategoryColor } from '@/bitsmixer/features/nodes/category-colour';
import { NODE_ENTRIES, type EntryKind } from '@/bitsmixer/features/nodes/node-entries';
import { entrySignature, opSignature } from '@/bitsmixer/features/nodes/port-hover';
import type { Entry } from './entry';

/** The Tree view's line under its title, and its hover: the parsers it goes after */
function treeNote(t: ReturnType<typeof useTranslation>['t']): Pick<Entry, 'note' | 'noteHint'> {
  const parsers = parserTitles();
  return {
    note: t('tools.bitsmixer.nodes.tree.pickerNote'),
    noteHint: t('tools.bitsmixer.nodes.tree.pickerParsers', {
      count: parsers.length,
      parsers: parsers.join(', '),
    }),
  };
}

export function useEntries(): Entry[] {
  const { t } = useTranslation();
  // Inside a chain's definition: its ports are offered, and File isn't (a definition holds none)
  const inDefinition = useOpenChain(s => s.levels.length > 0);
  const openIds = useOpenChain(s => s.levels.map(l => l.chain.id).join(' '));
  const { entries: chains } = useChainEntries();
  return useMemo(() => {
    const own = (kind: EntryKind): Entry => {
      const entry = NODE_ENTRIES[kind];
      return {
        key: kind,
        title: t(entry.titleKey),
        aliases: [...entry.aliases],
        description: t(entry.descriptionKey),
        ...(kind === 'monitor.tree' ? treeNote(t) : {}),
        node: { kind },
        group: entry.group,
        color: nodeCategoryColor(entry.category),
        inputs: entry.inputs.map(port => entrySignature('in', port)),
        outputs: entry.outputs.map(port => entrySignature('out', port)),
      };
    };
    const place = inDefinition ? 'definition' : 'sheet';
    const offered = (Object.keys(NODE_ENTRIES) as EntryKind[]).filter(
      kind => (NODE_ENTRIES[kind].only ?? place) === place
    );
    // Save to file comes last of all, and the Tree among the ops, with the other records
    const isApart = (kind: EntryKind) => kind === 'monitor.save' || kind === 'tree';
    // An op whose operation is a choice (the Math ops, Reduce) has an entry per operation too,
    // shown while searching; picking one adds the op set to it
    const [ops, picks] = [false, true].map(searchOnly =>
      opEntries()
        .filter(entry => !!entry.searchOnly === searchOnly)
        .map(
          ({ spec, params, ...entry }): Entry => ({
            ...entry,
            node: { kind: 'op', op: spec.id, ...(params ? { params } : {}) },
            color: categoryColor(spec.category),
            ...opSignature(spec),
          })
        )
    );
    ops.push(own('tree'));
    // A chain open here, or one holding it, can't go inside it: not offered while it's open
    const open = new Set(openIds.split(' ').filter(Boolean));
    const listed = chains.filter(
      e => !!e.chain && !open.has(e.chain.id) && !e.chain.uses.some(u => open.has(u.id))
    );
    const builtIn = listed.filter(e => e.group !== 'chains');
    const ownChains = chainsGroup(listed.filter(e => e.group === 'chains'));
    return [
      ...offered.filter(kind => !isApart(kind)).map(own),
      ...ownChains,
      ...withBuiltInChains(ops, builtIn),
      ...picks,
      ...offered.filter(kind => kind === 'monitor.save').map(own),
    ];
  }, [t, inDefinition, chains, openIds]);
}
