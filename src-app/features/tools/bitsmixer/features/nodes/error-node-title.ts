/** Whose failure a node or a view says it waits on: "Base64 decode failed" */
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import { converterOpAt } from '@shared/tools/bitsmixer/edit/wires';
import { errorText, opTitle } from '@shared/tools/bitsmixer/ops';
import { converterReceiver } from '@shared/tools/bitsmixer/projection/converters';
import { hiddenOwner } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { engineScope, nodeOfEnginePath } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { nodeTitle } from './node-look';

type ErrorAt = Pick<BmErrorInfo, 'node'> | null | undefined;

/** The title of the node an error comes from; '' for one without a node, and for `nodeId`'s own */
export function useErrorNodeTitle(error: ErrorAt, nodeId?: string): string {
  return useSheetStore(s => {
    const at = error?.node;
    if (!at || at === nodeId) return '';
    // A wire's converter: its op, on the wire
    if (converterReceiver(at)) {
      const op = converterOpAt(s, at);
      return i18n.t('tools.bitsmixer.sheet.converter.upstream', { op: op ? opTitle(op) : '' });
    }
    const id = hiddenOwner(at) || at;
    const shown = s.nodes.find(n => n.id === id);
    if (shown) return nodeTitle(shown);
    // Inside an instance: a node outside it (`/` and its engine path), or inside an inner instance
    // (`part/dec`), named from the level that holds it
    const path = id.startsWith('/') ? id.slice(1) : engineScope().prefix + id;
    const named = nodeOfEnginePath(path);
    return named ? nodeTitle(named) : path;
  });
}

/**
 * What a view says of an error of its input: the words of `endNode`'s own (the engine's node it
 * reads), else which node failed
 */
export function useInputErrorText(error: BmErrorInfo | null, endNode: string | null): string {
  const { t } = useTranslation();
  const isOwn = !!error?.node && hiddenOwner(error.node) === endNode;
  const title = useErrorNodeTitle(isOwn ? null : error, endNode ?? undefined);
  if (!error) return '';
  return title ? t('tools.bitsmixer.strip.upstream', { node: title }) : errorText(error);
}

/** What failed before a view: the error's own node, else the one wired into it */
export function useFailedTitle(error: ErrorAt, source: string | null): string {
  const title = useErrorNodeTitle(error);
  const wired = useSheetStore(s => (source ? nodeTitle(s.nodes.find(n => n.id === source)) : ''));
  return title || wired;
}
