import { useTranslation } from 'react-i18next';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import { bytesToHex } from '@shared/utils/hex';
import { focusForReplacement } from '@ui/controls/field-replacement';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { rangeOf, toStored } from '@shared/tools/bitsmixer/number-param';
import { actionReplacesField } from '@/bitsmixer/stores/param-action-edit';
import { discardHistoryTypingDraft } from '@/bitsmixer/stores/history';

function now(): string {
  return new Date().toISOString();
}

function seed(param: OpParam): BmParam {
  if (param.actionBytes === undefined) throw new Error('Generate needs a byte count');
  const hex = bytesToHex(crypto.getRandomValues(new Uint8Array(param.actionBytes)));
  if (param.control === 'bytes') return { hex };
  if (param.control === 'number') return toStored(BigInt(`0x${hex}`), rangeOf(param));
  return hex;
}

/** Read the page's clock or random source only when the user asks for a stored value. */
export function ParamAction({
  param,
  id,
  disabled,
  onFill,
}: {
  param: OpParam;
  id: string;
  disabled: boolean;
  onFill: (values: Record<string, BmParam>) => void;
}) {
  const { t } = useTranslation();
  const { action } = param;
  if (!action) return null;

  const fills = Object.keys(param.actionFills ?? {});
  function run(e: React.MouseEvent<HTMLButtonElement>) {
    const active = document.activeElement;
    if (active instanceof HTMLElement && actionReplacesField(e.currentTarget, active)) {
      discardHistoryTypingDraft(active);
      focusForReplacement(e.currentTarget, active);
    }
    const values: Record<string, BmParam> = {
      [id]: action === 'now' ? now() : seed(param),
    };
    if (fills.length) {
      const time = now();
      for (const id of fills) values[id] = time;
    }
    onFill(values);
  }

  return (
    <EdgeChip
      verbatim
      disabled={disabled}
      onMouseDown={e => {
        if (e.button === 0 && actionReplacesField(e.currentTarget, document.activeElement))
          e.preventDefault();
      }}
      onClick={run}
      data-bm-action={action}
      data-bm-action-fields={[id, ...fills].join(' ')}
    >
      {t(`tools.bitsmixer.paramActions.${action}`)}
    </EdgeChip>
  );
}
