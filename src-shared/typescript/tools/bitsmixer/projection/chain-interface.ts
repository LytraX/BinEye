import type {
  ChainDoc,
  ChainInputNodeDoc,
  ChainOutputNodeDoc,
} from '../../../format/bitsmixer/schema';
import type { BmChain } from '../client/types';
import { paramShown, sizedParam, type OpParam } from '../op-spec';
import { defaultParam } from './op-defaults';
import type { OpLookup } from './ports';

/**
 * Bypass's and Repeat's pair on a chain (bitsmixer-chains.md 3.3), the engine's rule
 * (`finishChain`): the definition's `pair` when its two ports have one type, else its one Chain
 * input and its one Chain output when they have the same type; null when there's none
 */
export function chainPair(
  definition: ChainDoc
): { from: string; to: string; declared: boolean } | null {
  const { inputs, outputs } = chainPorts(definition);
  if (definition.pair) {
    const from = inputs.find(p => p.port === definition.pair?.from);
    const to = outputs.find(p => p.port === definition.pair?.to);
    return from && to && from.valueType === to.valueType
      ? { from: from.port, to: to.port, declared: true }
      : null;
  }
  if (inputs.length !== 1 || outputs.length !== 1) return null;
  const [from] = inputs;
  const [to] = outputs;
  return from.valueType === to.valueType ? { from: from.port, to: to.port, declared: false } : null;
}

/** The same pair, of a definition in the engine's graph */
export function enginePair(chain: BmChain): { from: string; to: string } | null {
  const inputs = Object.values(chain.nodes).flatMap(n => (n.type === 'chainInput' ? [n] : []));
  const from = chain.pair ? inputs.find(p => p.port === chain.pair?.from) : inputs[0];
  const to = chain.pair ? chain.outputs.find(p => p.port === chain.pair?.to) : chain.outputs[0];
  if (!chain.pair && (inputs.length !== 1 || chain.outputs.length !== 1)) return null;
  return from && to && from.valueType === to.valueType ? { from: from.port, to: to.port } : null;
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

export function promotedParams(definition: ChainDoc, specOf: OpLookup) {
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
      const values = first.node.params as Record<string, OpParam['default']> | undefined;
      const port = first.param.port;
      const inner = specOf(first.op);
      let param: OpParam = { ...first.param };
      if (!port || !targets.every(target => target?.param.port?.type === port.type))
        delete param.port;
      const promotionOf = (id: string) =>
        definition.params.find(p =>
          p.targets.some(t => t.node === first.node.id && t.param === id)
        );
      const condition = param.visibleWhen;
      const dependsOn = condition && promotionOf(condition.param);
      if (condition && dependsOn) param.visibleWhen = { ...condition, param: dependsOn.id };
      else delete param.visibleWhen;
      if (param.lenBy) {
        // The enum it follows is the chain's too, or stays as the definition has it
        const follows = promotionOf(param.lenBy.param);
        if (follows) param.lenBy = { ...param.lenBy, param: follows.id };
        else if (inner) {
          param = sizedParam(inner, param, values ?? {});
          delete param.lenBy;
        }
      }
      if (param.actionFills) {
        param.actionFills = Object.fromEntries(
          Object.entries(param.actionFills).flatMap(([id, action]) => {
            const target = promotionOf(id);
            const field = inner?.params.find(p => p.id === id);
            if (!target || !inner || !field) return [];
            if (
              field.visibleWhen &&
              !promotionOf(field.visibleWhen.param) &&
              !paramShown(inner, field, values ?? {})
            )
              return [];
            return [[target.id, action]];
          })
        );
      }
      return [
        {
          id: promotion.id,
          name: promotion.name,
          order: promotion.order ?? index,
          op: first.op,
          param,
          value: values?.[param.id] ?? defaultParam(param),
        },
      ];
    })
    .sort((a, b) => a.order - b.order);
}
