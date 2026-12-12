import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import type { CompactNumberInputProps } from '@ui/controls/compact-number/compact-number-input/types';
import {
  adaptedInteger,
  INPUT_BITS,
  type InputBits,
  type IntegerReading,
} from '@shared/tools/bitsmixer/projection/number-input';

type Props = Pick<CompactNumberInputProps, 'fixedWidth' | 'clippedAction' | 'onTyping'> & {
  value: bigint;
  reading?: IntegerReading;
  base: number;
  onBaseChange: (base: number) => void;
  onCommit: (value: bigint, reading: IntegerReading) => void;
};

function readPattern(value: bigint, bits: number, signed: boolean): bigint {
  return signed ? BigInt.asIntN(bits, value) : BigInt.asUintN(bits, value);
}

export function IntegerInput({ value, reading, base, onBaseChange, onCommit, ...props }: Props) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [widthFocused, setWidthFocused] = useState(false);
  const chosen = reading?.widthChosen === true;
  const { bits, signed } = chosen ? reading : adaptedInteger(value);
  const auto = t('tools.bitsmixer.nodes.numberInput.autoWidth');
  const label = (bits: InputBits) => t('tools.bitsmixer.nodes.numberInput.widthBits', { bits });

  return (
    <>
      <CompactNumberInput
        {...props}
        type="integer"
        intValue={value}
        base={base}
        bits={chosen ? bits : undefined}
        displayBits={bits}
        displaySigned={signed}
        fullIntegerEntry
        exactIntegerDisplay={!chosen}
        showBase
        showBits={chosen}
        showSign={chosen}
        keepPillOnBitHover={widthFocused || !!anchor}
        noWrap
        onBaseChange={onBaseChange}
        onSignChange={next =>
          onCommit(readPattern(value, bits, next), { bits, signed: next, widthChosen: true })
        }
        onChange={(pattern, meta) => {
          const width = meta?.bits ?? bits;
          const sign = meta?.signed ?? signed;
          const next = readPattern(pattern, width, sign);
          onCommit(next, chosen ? { bits, signed: sign, widthChosen: true } : adaptedInteger(next));
        }}
        widthChip={
          <EdgeChip
            dropdown
            aria-label={t('tools.bitsmixer.nodes.numberInput.width')}
            aria-haspopup="menu"
            aria-expanded={!!anchor}
            onFocus={() => setWidthFocused(true)}
            onBlur={() => setWidthFocused(false)}
            onClick={e => setAnchor(e.currentTarget)}
          >
            {chosen ? label(bits) : auto}
          </EdgeChip>
        }
      />
      {anchor && (
        <ContextMenu anchorEl={anchor} triggerEl={anchor} open onClose={() => setAnchor(null)}>
          <ContextMenu.Item
            label={auto}
            checked={!chosen}
            onAction={() => onCommit(value, adaptedInteger(value))}
          />
          {INPUT_BITS.map(width => (
            <ContextMenu.Item
              key={width}
              label={label(width)}
              checked={chosen && bits === width}
              onAction={() =>
                onCommit(readPattern(value, width, signed), {
                  bits: width,
                  signed,
                  widthChosen: true,
                })
              }
            />
          ))}
        </ContextMenu>
      )}
    </>
  );
}
