/** What a node's ports are called: "Items", "Passed", "Key" */
import i18n from 'i18next';
import type { TranslationKey } from '@shared/i18n/keys';
import { sentence } from '../../utils/sentence';
import { portsOf } from './edit/wires';
import { opText } from './ops';
import { CHECK_FAILURES, CHECK_PASSED } from './projection/check';
import type { BmPort } from './projection/ports';
import {
  DIFF_A,
  DIFF_B,
  DIFF_CHANGES,
  DIFF_PATCH,
  DIFF_SAME,
  MONITOR_IN,
  type BmUiNode,
} from './projection/sheet';

/** The Diff's port's name, as on its node ("A", "Same") */
export function diffPortName(id: string): string | undefined {
  if (id === DIFF_A || id === DIFF_B)
    return i18n.t(`tools.bitsmixer.nodes.diff.inputs.${id}` as TranslationKey);
  if (id === DIFF_SAME || id === DIFF_CHANGES || id === DIFF_PATCH)
    return sentence(i18n.t(`tools.bitsmixer.nodes.diff.outputs.${id}` as TranslationKey));
  return undefined;
}

/** The Check's output's name, as on its node ("Passed") */
export function checkOutputName(id: string): string {
  return sentence(i18n.t(`tools.bitsmixer.nodes.check.outputs.${id}` as TranslationKey));
}

/** A port's name on its node; undefined for one that the node's title says enough of */
export function portLabel(node: BmUiNode, port: BmPort): string | undefined {
  if (node.kind === 'tree') {
    if (port.direction === 'out') return i18n.t('tools.bitsmixer.nodes.treeBuilder.record');
    return i18n.t(
      port.id.endsWith(':name')
        ? 'tools.bitsmixer.nodes.treeBuilder.name'
        : 'tools.bitsmixer.nodes.treeBuilder.value'
    );
  }
  if (port.label) return port.label;
  if (node.kind === 'op') {
    return opText(node.op, port.param ? `params.${port.id}.label` : `ports.${port.id}.label`);
  }
  if (node.kind === 'request.http') {
    const side = port.direction === 'in' ? 'inputs' : 'outputs';
    return i18n.t(`tools.bitsmixer.nodes.request.${side}.${port.id}` as TranslationKey);
  }
  if (node.kind === 'monitor.check') {
    if (port.id === CHECK_PASSED || port.id === CHECK_FAILURES) return checkOutputName(port.id);
    return port.id;
  }
  if (node.kind === 'monitor.diff') return diffPortName(port.id);
  if (node.kind === 'monitor.tree' && port.id !== MONITOR_IN)
    return node.pins.find(p => p.id === port.id)?.name;
  return undefined;
}

/** A port's name by its id, as `portLabel` */
export function portNameOf(node: BmUiNode, id: string): string | undefined {
  const port = portsOf(node).find(p => p.id === id);
  return port && portLabel(node, port);
}
