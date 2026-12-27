/**
 * The values that go into a new chain with its nodes: a long one is in the document, and is read
 * from there only once nothing else stops the chain
 */
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { REPORT_IMAGE_MAX, sourceReferences } from '@shared/format/bitsmixer/source-references';
import { encodingOf, loadEncoding } from '@shared/tools/bitsmixer/encodings/encodings';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { chainSource, type HeldSource, type measuredSources } from './collapse-env';

/** The sources as the chain keeps them, by the sheet's ids: those that had to be read for it */
export type ChainValues = ReadonlyMap<string, SourceDoc>;

type Measures = ReturnType<typeof measuredSources>;
/** The values, or only their sizes */
export type Values = ChainValues | Measures;

/** A source of the document, whether its value is at hand or not */
export interface ValueSource {
  held: HeldSource;
  /** Its bytes, where that is known */
  size: number | null;
  /** The value has to be read from the document */
  isUnread: boolean;
}

/** How the nodes that go into a chain see the document's sources */
export function chainSources(
  nodes: readonly BmUiNode[],
  sourceOf: (id: string) => ValueSource | undefined,
  values: Values
): (id: string) => HeldSource | undefined {
  const pictures = new Set<string>();
  const others = new Set<string>();
  // Whether a list can be an instance's own value depends on its lines
  const lists = new Set<string>();
  for (const node of nodes) {
    for (const { kind, source } of sourceReferences(node))
      (kind === 'monitor.report' ? pictures : others).add(source);
    if (node.kind === 'input.list' && node.source !== null) lists.add(node.source);
  }
  return id => {
    const source = sourceOf(id);
    if (!source) return undefined;
    const { held, size, isUnread } = source;
    if (!('measured' in values)) {
      const read = values.get(id);
      return read ? { ref: read } : held;
    }
    if (lists.has(id) && !isUnread) return held;
    const max = pictures.has(id) && !others.has(id) ? REPORT_IMAGE_MAX : undefined;
    return values.measured(held, size, max);
  };
}

/** An embedded value of these bytes as a chain keeps it, a text as that text */
export async function sourceInChain(ref: SourceDoc, captured: Uint8Array): Promise<SourceDoc> {
  const { mode, encoding } = lookOf(ref);
  // Without its table the text would be kept as hex
  if (mode === 'text' && encodingOf(encoding)?.ready === false)
    await loadEncoding(encoding).catch(() => undefined);
  return chainSource({ ref, captured });
}
