import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import type {
  ChainDoc,
  ChainInputNodeDoc,
  ChainOutputNodeDoc,
} from '@shared/format/bitsmixer/schema';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { defaultParam, specOf } from '@/bitsmixer/engine/ops';

export function chainText(definition: ChainDoc, field: string, fallback: string): string {
  const key = `tools.bitsmixer.chains.${definition.id}.${field}` as TranslationKey;
  return i18n.exists(key) ? i18n.t(key) : fallback;
}

export function chainTitle(definition: ChainDoc): string {
  return chainText(definition, 'title', definition.card.name);
}

export function chainPorts(definition: ChainDoc) {
  return {
    inputs: definition.sheet.nodes
      .filter((n): n is ChainInputNodeDoc => n.type === 'chainInput')
      .sort((a, b) => a.order - b.order),
    outputs: definition.sheet.nodes
      .filter((n): n is ChainOutputNodeDoc => n.type === 'chainOutput')
      .sort((a, b) => a.order - b.order),
  };
}

export function promotedParams(definition: ChainDoc) {
  return definition.params
    .flatMap((promotion, index) => {
      const targets = promotion.targets.map(target => {
        const node = definition.sheet.nodes.find(n => n.id === target.node);
        if (node?.type !== 'op' || typeof node.op !== 'string') return null;
        const param = specOf(node.op)?.params.find(p => p.id === target.param);
        return param ? { node, op: node.op, param } : null;
      });
      const first = targets[0];
      if (!first) return [];
      const port = first.param.port;
      const param: OpParam = { ...first.param };
      if (!port || !targets.every(target => target?.param.port?.type === port.type))
        delete param.port;
      const condition = param.visibleWhen;
      const dependsOn =
        condition &&
        definition.params.find(p =>
          p.targets.some(t => t.node === first.node.id && t.param === condition.param)
        );
      if (condition && dependsOn) param.visibleWhen = { ...condition, param: dependsOn.id };
      else delete param.visibleWhen;
      return [
        {
          id: promotion.id,
          name: promotion.name,
          order: promotion.order ?? index,
          op: first.op,
          param,
          value:
            (first.node.params as Record<string, OpParam['default']> | undefined)?.[param.id] ??
            defaultParam(param),
        },
      ];
    })
    .sort((a, b) => a.order - b.order);
}
