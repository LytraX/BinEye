/**
 * Every entry the picker can offer: the inputs, the wiring, the monitors, the chains and the ops, each
 * with its words, its colour and its signature.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { chainsGroup, useChainEntries, withBuiltInChains } from './chain-entries';
import { chainColor } from '@/bitsmixer/features/nodes/node-look';
import { allOps, opText, opTitle, parserTitles } from '@/bitsmixer/engine/ops';
import { categoryColor } from '@/bitsmixer/features/nodes/category-colour';
import {
  checkOutputName,
  diffPortName,
  kindSignature,
  opSignature,
} from '@/bitsmixer/features/nodes/port-hover';
import { CHECK_FAILURES, CHECK_PASSED } from '@shared/tools/bitsmixer/projection/check';
import { DIFF_A, DIFF_B, DIFF_CHANGES, DIFF_SAME } from '@shared/tools/bitsmixer/projection/sheet';
import type { Entry } from './entry';

export function useEntries(): Entry[] {
  const { t } = useTranslation();
  // Inside a chain's definition: its ports are offered, and File isn't (a definition holds none)
  const inDefinition = useOpenChain(s => s.levels.length > 0);
  const openIds = useOpenChain(s => s.levels.map(l => l.chain.id).join(' '));
  const { entries: chains } = useChainEntries();
  return useMemo(() => {
    const parsers = parserTitles();
    const ports: Entry[] = inDefinition
      ? [
          {
            key: 'chainInput',
            title: t('tools.bitsmixer.chainEdit.port.input'),
            aliases: ['port', 'parameter', 'argument', 'chain', 'in'],
            description: t('tools.bitsmixer.chainEdit.port.inputDescription'),
            node: { kind: 'chainInput' },
            group: 'inputs',
            color: chainColor({}),
            inputs: [],
            outputs: [kindSignature('out', 'bytes')],
          },
          {
            key: 'chainOutput',
            title: t('tools.bitsmixer.chainEdit.port.output'),
            aliases: ['port', 'result', 'return', 'chain', 'out'],
            description: t('tools.bitsmixer.chainEdit.port.outputDescription'),
            node: { kind: 'chainOutput' },
            group: 'inputs',
            color: chainColor({}),
            inputs: [kindSignature('in', 'bytes')],
            outputs: [],
          },
        ]
      : [];
    const sources: Entry[] = [
      {
        key: 'file',
        title: t('tools.bitsmixer.nodes.file.title'),
        aliases: ['input', 'open', 'load', 'source'],
        description: t('tools.bitsmixer.nodes.file.description'),
        node: { kind: 'file' },
        group: 'inputs',
        color: categoryColor('input'),
        inputs: [],
        outputs: [kindSignature('out', 'bytes')],
      },
      {
        key: 'input',
        title: t('tools.bitsmixer.nodes.input.title'),
        aliases: ['bytes', 'text', 'type', 'paste', 'value', 'key', 'iv'],
        description: t('tools.bitsmixer.nodes.input.description'),
        node: { kind: 'input' },
        group: 'inputs',
        color: categoryColor('input'),
        inputs: [],
        outputs: [kindSignature('out', 'bytes')],
      },
      {
        key: 'input.number',
        title: t('tools.bitsmixer.nodes.numberInput.title'),
        aliases: ['number', 'integer', 'float', 'constant', 'value', 'typed number', 'int'],
        description: t('tools.bitsmixer.nodes.numberInput.description'),
        node: { kind: 'input.number' },
        group: 'inputs',
        color: categoryColor('input'),
        inputs: [],
        outputs: [kindSignature('out', 'number')],
      },
      {
        key: 'input.list',
        title: t('tools.bitsmixer.nodes.listInput.title'),
        aliases: ['list', 'items', 'array', 'lines', 'values', 'paste list'],
        description: t('tools.bitsmixer.nodes.listInput.description'),
        node: { kind: 'input.list' },
        group: 'inputs',
        color: categoryColor('input'),
        inputs: [],
        outputs: [kindSignature('out', 'list<text>')],
      },
      {
        // The Reroute: a wire's dot, its own group beside the inputs
        key: 'reroute',
        title: t('tools.bitsmixer.nodes.reroute.title'),
        aliases: ['junction', 'dot', 'bend', 'split wire', 'fan out', 'turn'],
        description: t('tools.bitsmixer.nodes.reroute.description'),
        node: { kind: 'reroute' },
        group: 'wiring',
        color: categoryColor('input'),
        inputs: [kindSignature('in', 'any')],
        outputs: [kindSignature('out', 'any')],
      },
      {
        key: 'monitor.hex',
        title: t('tools.bitsmixer.nodes.hex.title'),
        aliases: ['monitor', 'view', 'dump', 'hexdump'],
        description: t('tools.bitsmixer.nodes.hex.description'),
        node: { kind: 'monitor.hex' },
        group: 'monitors',
        color: categoryColor('monitor'),
        // A view takes any value; its port's shape is what it shows, as on its node
        inputs: [kindSignature('in', 'bytes', ['any'])],
        outputs: [],
      },
      {
        key: 'monitor.text',
        title: t('tools.bitsmixer.nodes.text.title'),
        aliases: ['monitor', 'view', 'text', 'lines', 'cat', 'less', 'decode'],
        description: t('tools.bitsmixer.nodes.text.description'),
        node: { kind: 'monitor.text' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'text', ['any'])],
        outputs: [],
      },
      {
        key: 'monitor.tree',
        title: t('tools.bitsmixer.nodes.tree.title'),
        aliases: ['monitor', 'view', 'tree', 'json', 'record', 'pin', 'select', 'path'],
        description: t('tools.bitsmixer.nodes.tree.description'),
        note: t('tools.bitsmixer.nodes.tree.pickerNote'),
        noteHint: t('tools.bitsmixer.nodes.tree.pickerParsers', {
          count: parsers.length,
          parsers: parsers.join(', '),
        }),
        node: { kind: 'monitor.tree' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'record', ['record', 'list'])],
        outputs: [],
      },
      {
        // The Entropy view
        key: 'monitor.entropy',
        title: t('tools.bitsmixer.nodes.entropy.title'),
        aliases: [
          'entropy',
          'byte frequency',
          'histogram',
          'graph',
          'packed',
          'encrypted',
          'compressed',
          'forensics',
          'malware',
        ],
        description: t('tools.bitsmixer.nodes.entropy.description'),
        node: { kind: 'monitor.entropy' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'bytes')],
        outputs: [],
      },
      {
        // The Image view
        key: 'monitor.image',
        title: t('tools.bitsmixer.nodes.image.title'),
        aliases: [
          'image',
          'picture',
          'png',
          'jpeg',
          'jpg',
          'gif',
          'webp',
          'bmp',
          'ico',
          'icon',
          'svg',
          'qr',
          'preview',
        ],
        description: t('tools.bitsmixer.nodes.image.description'),
        node: { kind: 'monitor.image' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'bytes')],
        outputs: [],
      },
      {
        // The Check monitor
        key: 'monitor.check',
        title: t('tools.bitsmixer.nodes.check.title'),
        aliases: ['check', 'assert', 'validate', 'test', 'verify', 'expect', 'rules', 'passed'],
        description: t('tools.bitsmixer.nodes.check.description'),
        node: { kind: 'monitor.check' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [kindSignature('in', 'any')],
        outputs: [
          kindSignature('out', 'bool', ['bool'], checkOutputName(CHECK_PASSED)),
          kindSignature('out', 'number', ['number'], checkOutputName(CHECK_FAILURES)),
        ],
      },
      {
        // The Diff monitor
        key: 'monitor.diff',
        title: t('tools.bitsmixer.nodes.diff.title'),
        aliases: ['diff', 'compare', 'difference', 'changes', 'delta', 'patch', 'same', 'equal'],
        description: t('tools.bitsmixer.nodes.diff.description'),
        node: { kind: 'monitor.diff' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [
          kindSignature('in', 'any', undefined, diffPortName(DIFF_A)),
          kindSignature('in', 'any', undefined, diffPortName(DIFF_B)),
        ],
        outputs: [
          kindSignature('out', 'bool', ['bool'], diffPortName(DIFF_SAME)),
          kindSignature('out', 'number', ['number'], diffPortName(DIFF_CHANGES)),
        ],
      },
      {
        key: 'monitor.report',
        title: t('tools.bitsmixer.nodes.report.title'),
        aliases: ['markdown', 'report', 'document', 'slots', 'html'],
        description: t('tools.bitsmixer.nodes.report.description'),
        node: { kind: 'monitor.report' },
        group: 'monitors',
        color: categoryColor('monitor'),
        inputs: [],
        outputs: [kindSignature('out', 'text', ['text'], 'html')],
      },
    ];
    const ops: Entry[] = allOps()
      .filter(spec => !spec.internal)
      .map(spec => ({
        key: spec.id,
        title: opTitle(spec.id),
        aliases: spec.aliases ?? [],
        description: opText(spec.id, 'description'),
        node: { kind: 'op', op: spec.id },
        group: spec.category,
        color: categoryColor(spec.category),
        ...opSignature(spec),
      }));
    ops.push({
      key: 'tree',
      title: t('tools.bitsmixer.nodes.treeBuilder.title'),
      aliases: ['json', 'record', 'object', 'array', 'build record', 'compose'],
      description: t('tools.bitsmixer.nodes.treeBuilder.description'),
      node: { kind: 'tree' },
      group: 'record',
      color: categoryColor('record'),
      inputs: [],
      outputs: [kindSignature('out', 'record')],
    });
    // An op whose operation is a choice (the Math ops, Reduce): an entry per operation,
    // found by its own names ("add", "xor", "shl") and shown while searching; picking one adds the
    // op set to it
    const picks: Entry[] = allOps()
      .filter(spec => !spec.internal)
      .flatMap(spec =>
        spec.params
          .filter(p => p.picks)
          .flatMap(p =>
            Object.entries(p.picks ?? {}).map(([value, names]) => ({
              key: `${spec.id}#${value}`,
              title: t('tools.bitsmixer.picker.pick', {
                operation: opText(spec.id, `params.${p.id}.values.${value}`),
                op: opTitle(spec.id),
              }),
              aliases: names,
              description: opText(spec.id, `params.${p.id}.tooltip`),
              node: { kind: 'op' as const, op: spec.id, params: { [p.id]: value } },
              group: spec.category,
              color: categoryColor(spec.category),
              ...opSignature(spec),
              searchOnly: true,
            }))
          )
      );
    const shown = inDefinition ? sources.filter(e => e.node.kind !== 'file') : sources;
    const monitors = inDefinition
      ? picks
      : [
          ...picks,
          {
            key: 'monitor.save',
            title: t('tools.bitsmixer.nodes.save.title'),
            description: t('tools.bitsmixer.nodes.save.description'),
            aliases: ['save', 'write', 'file', 'export'],
            node: { kind: 'monitor.save' },
            group: 'monitors',
            color: categoryColor('monitor'),
            inputs: [kindSignature('in', 'bytes')],
            outputs: [],
          } satisfies Entry,
        ];
    // A chain open here, or one holding it, can't go inside it: not offered while it's open
    const open = new Set(openIds.split(' ').filter(Boolean));
    const listed = chains.filter(
      e => !!e.chain && !open.has(e.chain.id) && !e.chain.uses.some(u => open.has(u.id))
    );
    const builtIn = listed.filter(e => e.group !== 'chains');
    const own = chainsGroup(listed.filter(e => e.group === 'chains'));
    return [...shown, ...ports, ...own, ...withBuiltInChains(ops, builtIn), ...monitors];
  }, [t, inDefinition, chains, openIds]);
}
