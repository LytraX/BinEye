import React, { useMemo } from 'react';
import { BitInt } from '@shared/data-access/bitint';
import { CompactNumberView } from '@/words/ui/compact-number/compact-number-view';
import { numberMonitorRows } from './number-monitor-rows';

export interface NumberMonitorProps {
  value: BitInt;
  converters: readonly string[];
  signed: boolean;
  onSignChange?: (signed: boolean) => void;
}

export const NumberMonitor: React.FC<NumberMonitorProps> = ({
  value,
  converters,
  signed,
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
          onSignChange={row.decimal ? onSignChange : undefined}
        />
      ))}
    </>
  );
};
