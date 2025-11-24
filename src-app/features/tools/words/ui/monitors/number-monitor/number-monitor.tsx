import React, { useMemo } from 'react';
import { BitInt } from '@shared/data-access/bitint';
import { CompactNumberView } from '@/words/ui/compact-number/compact-number-view';
import { expandConverterOption } from '@utils/integer/convert';

export interface NumberMonitorProps {
  value: BitInt | null;
  converters: string[];
  signed: boolean;
  onSignChange?: (signed: boolean) => void;
}

export const NumberMonitor: React.FC<NumberMonitorProps> = ({
  value,
  converters,
  signed,
  onSignChange,
}) => {
  // Default to 0 if no value is provided
  const displayValue = useMemo(() => {
    return value ?? new BitInt(0, 32);
  }, [value]);

  return (
    <>
      {/* Base 10 (Decimal) */}
      <CompactNumberView
        type="integer"
        base={10}
        intValue={displayValue.getValue()}
        bits={displayValue.getResolution()}
        signed={signed}
        onSignChange={onSignChange}
      />

      {/* Converters */}
      {converters?.map(converter => {
        const opts = expandConverterOption(converter);

        if (!opts || opts.alphabet.name === 'custom') return null;

        return (
          <CompactNumberView
            key={converter}
            type={opts.type}
            base={opts.alphabet.base}
            intValue={displayValue.getValue()}
            bits={displayValue.getResolution()}
            showBits={false}
            showBase={true}
            showSign={false}
            signed={false}
          />
        );
      })}
    </>
  );
};
