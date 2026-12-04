import { useTranslation } from 'react-i18next';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import { bytesToHex } from '@ui/controls/bytes-field/bytes-value';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { rangeOf, toStored } from './number-param';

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

  function run() {
    const values: Record<string, BmParam> = {
      [id]: action === 'now' ? now() : seed(param),
    };
    const fills = Object.keys(param.actionFills ?? {});
    if (fills.length) {
      const time = now();
      for (const id of fills) values[id] = time;
    }
    onFill(values);
  }

  return (
    <EdgeChip verbatim disabled={disabled} onClick={run} data-bm-action={action}>
      {t(`tools.bitsmixer.paramActions.${action}`)}
    </EdgeChip>
  );
}
