import { createRef, useMemo } from 'react';
import type {
  ConnectionPointDefinition,
  PortDescription,
  PortGlyph,
} from '@features/node-canvas/geometry/ports';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { hidingLocks, rowsShown } from '@/bitsmixer/stores/param-rows';
import { converterOf, flowOf, outputTypeOf } from '@/bitsmixer/stores/ports';
import { convertedType, passesThrough } from '@/bitsmixer/stores/converters';

/**
 * A value type's glyph in its port's dot (4.1): `bytes` a filled square, `text` a hollow one (a ring
 * in the port's colour, the node's ground inside), `record` the ring with a filled square inside
 * (a box of fields), `bool` a diamond
 */
export function glyphOf(type: string): PortGlyph | undefined {
  // A list: its item type's glyph, stacked (portGlyph)
  const item = itemOf(type);
  if (item) return glyphOf(item);
  if (type === 'bytes') return 'square';
  if (type === 'text') return 'hollowSquare';
  if (type === 'record') return 'framedSquare';
  if (type === 'bool') return 'diamond';
  return undefined;
}

/**
 * A port's glyph and whether it's stacked: a list wire's or a list port's (Join's,
 * Count's: its item type's glyph, a circle when it takes any), else its type's
 */
export function portGlyph(type: string, wholeList = false, items?: readonly string[]) {
  if (wholeList) {
    return { glyph: items?.length === 1 ? glyphOf(items[0]) : undefined, stacked: true };
  }
  return { glyph: glyphOf(type), stacked: itemOf(type) !== null };
}

/** The wired parameters' sources: `param → node`, as a stable string for the selector */
function wiredParams(edges: ReturnType<typeof useSheetStore.getState>['edges'], nodeId: string) {
  return edges
    .filter(e => e.to.node === nodeId)
    .map(e => `${e.to.port}=${e.from.node}`)
    .sort()
    .join('|');
}

export function useNodePortWiring(nodeId: string) {
  const wiredKey = useSheetStore(s => wiredParams(s.edges, nodeId));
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
    const outs = Object.entries(flow.outputs).map(([k, v]) => `${k}=${v}`);
    return `${ins.join(',')}|${outs.join(',')}`;
  });
  const types = useMemo(() => {
    const [ins, outs] = typesKey.split('|');
    const parse = (x: string) =>
      new Map(x ? x.split(',').map(p => p.split('=') as [string, string]) : []);
    return { ins: parse(ins), outs: parse(outs) };
  }, [typesKey]);
  const wired = useMemo(
    () => new Map(wiredKey ? wiredKey.split('|').map(p => p.split('=') as [string, string]) : []),
    [wiredKey]
  );

  const wiredOutsKey = useSheetStore(s =>
    [...new Set(s.edges.filter(e => e.from.node === nodeId).map(e => e.from.port))].sort().join('|')
  );
  const wiredOuts = useMemo(() => new Set(wiredOutsKey.split('|')), [wiredOutsKey]);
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
