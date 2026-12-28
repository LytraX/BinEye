import { createRef, useMemo } from 'react';
import type { ConnectionPointDefinition, PortDescription } from '@shared/domain/ports';
import { wiredPortsKey, wiredPortsOf } from '@features/node-canvas/graph/wired-ports';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { hidingLocks, paramRows } from '@shared/tools/bitsmixer/param-rows';
import { converterOf, flowOf, outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { typeGiven } from '@shared/tools/bitsmixer/projection/converters';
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
        return `${e.to.port}=${typeGiven(outputTypeOf(s, e.from), converterOf(s, e))}`;
      })
      .sort();
    const node = s.nodes.find(n => n.id === nodeId);
    const outs = Object.entries(
      node?.kind === 'opaque' ? (node.chainOutputs ?? {}) : flow.outputs
    ).map(([k, v]) => `${k}=${v}`);
    const { typing } = flow;
    const each = typing?.ok && typing.lifted ? 'each' : '';
    const leftOut = typing?.ok ? Object.keys(typing.leftOut ?? {}) : [];
    return [ins.join(','), outs.join(','), each, leftOut.join(',')].join('|');
  });
  const { types, perItem, leftOut } = useMemo(() => {
    const [ins, outs, each, left] = typesKey.split('|');
    const parse = (x: string) =>
      new Map(x ? x.split(',').map(p => p.split('=') as [string, string]) : []);
    return {
      types: { ins: parse(ins), outs: parse(outs) },
      perItem: each !== '',
      leftOut: new Set(left ? left.split(',') : []),
    };
  }, [typesKey]);
  return { wired, wiredOuts, types, perItem, leftOut };
}

export function useVisiblePortRows(
  spec: Parameters<typeof hidingLocks>[0],
  values: Readonly<Record<string, BmParam>>,
  wired: ReadonlyMap<string, string>,
  wiredOuts: ReadonlySet<string>,
  {
    label,
    open = true,
    many = false,
  }: {
    label?: (field: string) => string;
    /** More options is open; a node without it draws every row it shows */
    open?: boolean;
    /** Its file has more than one picture (Decode image) */
    many?: boolean;
  } = {}
) {
  // The rows drawn: a wired parameter's row always, whatever hides it or folds it away; and the
  // settings that would hide one, or a wired output, locked with their labels
  const rows = paramRows(spec, values, wired, open, many);
  const drawnKey = [...rows.basic, ...rows.options].map(p => p.id).join('|');
  const drawnIds = useMemo(() => new Set(drawnKey.split('|')), [drawnKey]);
  const locks = useMemo(
    () => hidingLocks(spec, wired, wiredOuts, label),
    [spec, wired, wiredOuts, label]
  );

  return { rows, drawnIds, locks };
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
