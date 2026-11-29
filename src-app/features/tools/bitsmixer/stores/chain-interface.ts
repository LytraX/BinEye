import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { promotedParams as promotions } from '@shared/tools/bitsmixer/projection/chain-interface';
import { specOf } from '@/bitsmixer/engine/ops';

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

export function chainPerItemError(port: string, node?: string): BmErrorInfo {
  return { key: 'engine.errors.chainPerItem', values: { port }, ...(node ? { node } : {}) };
}
