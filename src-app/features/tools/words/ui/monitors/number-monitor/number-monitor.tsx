import React, { useMemo } from 'react';
import { BitInt } from '@shared/tools/words/bitint';
import type { FloatFormatName } from '@shared/utils/float/formats';
import { CompactNumberView } from '@ui/controls/compact-number/compact-number-view';
import { numberMonitorRows } from '@shared/tools/words/node-types/monitor-number/number-monitor-rows';

export interface NumberMonitorProps {
  value: BitInt;
  converters: readonly string[];
  signed: boolean;
  /**
   * The value's float format tag (a float result's, FLOAT_OPERATION.md "The format tag"): the
   * FLOAT row reads in it, so a bfloat16 sum reads as bfloat16 and its chip says `BF16`
   */
  floatFormat?: FloatFormatName;
  /** The rows' width, in CSS px, in place of the one the value's bits have */
  rowWidth?: number;
  onSignChange?: (signed: boolean) => void;
}

export const NumberMonitor: React.FC<NumberMonitorProps> = ({
  value,
  converters,
  signed,
  floatFormat,
  rowWidth,
  onSignChange,
}) => {
  // The decimal row, then the formats
  const rows = useMemo(() => numberMonitorRows(converters, signed), [converters, signed]);

  return (
    <>
      {rows.map(row => (
        <CompactNumberView
          key={row.key}
          type={row.type}
          base={row.base}
          intValue={value.getValue()}
          bits={value.getResolution()}
          showBits={row.showBits}
          showBase={row.showBase}
          showSign={row.showSign}
          signed={row.signed}
          floatFormat={row.type === 'float' ? floatFormat : undefined}
          rowWidth={rowWidth}
          onSignChange={row.decimal ? onSignChange : undefined}
        />
      ))}
    </>
  );
};
