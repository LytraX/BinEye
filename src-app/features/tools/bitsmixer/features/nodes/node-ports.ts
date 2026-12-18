import { createRef, useMemo } from 'react';
import type {
  ConnectionPointDefinition,
  PortDescription,
} from '@features/node-canvas/geometry/ports';
import { wiredPortsKey, wiredPortsOf } from '@features/node-canvas/graph/wired-ports';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { hidingLocks, rowsShown } from '@/bitsmixer/stores/param-rows';
import { converterOf, flowOf, outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { convertedType, passesThrough } from '@shared/tools/bitsmixer/projection/converters';
import { portGlyph } from './port-glyph';

export function useNodePortWiring(nodeId: string) {
  const wiredKey = useSheetStore(s => wiredPortsKey(s.edges, nodeId, 'either'));
  const { inputs: wired, outputs: wiredOuts } = useMemo(() => wiredPortsOf(wiredKey), [wiredKey]);
  // The types its wires carry and its outputs give in this sheet: a list's glyph is
  // stacked; a list where it runs per item
  const typesKey = useSheetStore(s => {
    const flow = flowOf(s, nodeId);
    const ins = s.edges
      .filter(e => e.to.node === nodeId)
      .map(e => {
        // A wire's converter that runs: the port gets what it gives
        const carried = outputTypeOf(s, e.from);
        const conv = converterOf(s, e);
        return `${e.to.port}=${conv && !passesThrough(conv) ? convertedType(carried, conv.op) : carried}`;
      })
      .sort();
    const node = s.nodes.find(n => n.id === nodeId);
    const outs = Object.entries(
      node?.kind === 'opaque' ? (node.chainOutputs ?? {}) : flow.outputs
    ).map(([k, v]) => `${k}=${v}`);
    return `${ins.join(',')}|${outs.join(',')}`;
  });
  const types = useMemo(() => {
    const [ins, outs] = typesKey.split('|');
    const parse = (x: string) =>
      new Map(x ? x.split(',').map(p => p.split('=') as [string, string]) : []);
    return { ins: parse(ins), outs: parse(outs) };
  }, [typesKey]);
  return { wired, wiredOuts, types };
}

export function useVisiblePortRows(
  spec: Parameters<typeof hidingLocks>[0],
  values: Readonly<Record<string, BmParam>>,
  wired: ReadonlyMap<string, string>,
  wiredOuts: ReadonlySet<string>,
  label?: (field: string) => string
) {
  // The rows shown: a wired parameter's row always, whatever hides it; and the
  // settings that would hide one, or a wired output, locked with their labels
  const shownKey = rowsShown(spec, values, wired).join('|');
  const shownIds = useMemo(() => new Set(shownKey.split('|')), [shownKey]);
  const locks = useMemo(
    () => hidingLocks(spec, wired, wiredOuts, label),
    [spec, wired, wiredOuts, label]
  );

  return { shownIds, locks };
}

export function usePortAnchors(ports: readonly string[]) {
  return useMemo(
    () =>
      new Map<string, React.RefObject<HTMLElement | null>>(
        ports.map(port => [port, createRef<HTMLElement>()])
      ),
    [ports]
  );
}

export function nodePoint(
  id: string,
  type: 'receiver' | 'transmitter',
  y: number,
  valueType: string | undefined,
  wiredType: string | undefined,
  description: PortDescription,
  anchored = true,
  wholeList = false,
  items?: readonly string[]
): ConnectionPointDefinition {
  return {
    id,
    type,
    x: type === 'receiver' ? 0 : 1,
    y,
    dataType: valueType,
    ...portGlyph(wiredType ?? valueType ?? 'any', wholeList, items),
    description,
    ...(anchored ? { positionMode: 'anchor', anchorId: id, anchorVerticalAlign: 'center' } : {}),
  };
}

/** Tooltip text read from a document, or localized before it is attached to the port. */
export function portDescription(name: string): PortDescription {
  return { key: 'tools.bitsmixer.ports.description', values: { name } };
}
