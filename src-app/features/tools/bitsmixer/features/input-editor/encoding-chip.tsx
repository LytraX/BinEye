/**
 * The Input field's encoding (Text mode): the encoding control (`encoding-picker/`) in the bar, as
 * the Text view has it, so the Input offers every encoding of the table, as an op's encoding
 * parameter does. It closes on a pick, on Escape and on a press outside.
 */
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { EncodingId } from '@shared/tools/bitsmixer/encodings/encodings';
import { EncodingPicker } from '@/bitsmixer/features/encoding-picker/encoding-picker';

export interface EncodingChipProps {
  encoding: EncodingId;
  onPick: (id: EncodingId) => void;
}

const TRIGGER = { 'data-bm-input-encoding': true };
const PANEL = { 'data-bm-input-encoding-menu': true };

function EncodingChipComponent({ encoding, onPick }: EncodingChipProps) {
  const { t } = useTranslation();
  return (
    <EncodingPicker
      value={encoding}
      onPick={onPick}
      label={t('tools.bitsmixer.nodes.input.encoding')}
      triggerAttrs={TRIGGER}
      panelAttrs={PANEL}
    />
  );
}

export const EncodingChip = memo(EncodingChipComponent);
