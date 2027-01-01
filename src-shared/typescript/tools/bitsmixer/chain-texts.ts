import i18n from 'i18next';
import type { TranslationKey } from '@shared/i18n/keys';
import { nestedRefs } from '../../format/bitsmixer/chains';
import type { ChainDoc } from '../../format/bitsmixer/schema';
import { promotedParams as promotions } from './projection/chain-interface';
import type { BmUiNode } from './projection/sheet';
import { specOf } from './ops';

export function chainText(
  definition: Pick<ChainDoc, 'id'>,
  field: string,
  fallback: string,
  lng?: string
): string {
  const key = `tools.bitsmixer.chains.${definition.id}.${field}` as TranslationKey;
  return i18n.exists(key, { lng }) ? i18n.t(key, { lng }) : fallback;
}

export function chainTitle(definition: { id: string; card: { name: string } }): string {
  return chainText(definition, 'title', definition.card.name);
}

/**
 * How many references a chain has, and where: on the sheets, in the other chains, and in the
 * entries this BinEye can't read, which are written back with what they name. While there is one,
 * the chain can't leave the document
 */
export function chainUses(
  id: string,
  held: {
    sheets: readonly { place: string; nodes: readonly BmUiNode[] }[];
    versions: readonly ChainDoc[];
    unreadable: readonly unknown[];
  },
  unreadablePlace: string
): { count: number; places: string[] } {
  // An instance drawn opaque (its definition unreadable here) names the chain all the same
  const names = (node: BmUiNode) =>
    node.kind === 'chain'
      ? node.definition.id === id
      : node.kind === 'opaque' && node.raw.type === 'chain' && node.raw.chain === id;
  const others = held.versions.filter(v => v.id !== id);
  const unread = held.unreadable.filter(raw => (raw as { id?: unknown } | null)?.id !== id);
  const inside = (raw: unknown) => nestedRefs(raw).filter(ref => ref.chain === id).length;
  const uses = [
    ...held.sheets.map(s => ({ place: s.place, count: s.nodes.filter(names).length })),
    ...others.map(v => ({ place: chainTitle(v), count: inside(v) })),
    ...unread.map(raw => ({ place: unreadablePlace, count: inside(raw) })),
  ].filter(({ count }) => count);
  return {
    count: uses.reduce((sum, { count }) => sum + count, 0),
    places: [...new Set(uses.map(({ place }) => place))],
  };
}

export function promotedParams(definition: ChainDoc) {
  return promotions(definition, specOf);
}

export function chainPortLabel(
  definition: ChainDoc,
  port: { port: string; name: string; param?: boolean },
  lng?: string
): string {
  return chainText(
    definition,
    `${port.param ? 'params' : 'ports'}.${port.port}.label`,
    port.name,
    lng
  );
}
