import { DefaultIntConverters } from '@shared/domain/blocks';
import type { CalculatorNodeId } from '@shared/tools/words/domain/nodes';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { ConverterPicker } from '@/words/ui/num-converter-picker';

/** A Number monitor's formats, in its node's menu and in its bar's in the monitor sidebar */
export function MonitorFormats({
  id,
  converters = DefaultIntConverters,
}: {
  id: CalculatorNodeId;
  converters?: readonly string[];
}) {
  const update = useCalculatorStore(state => state.updateMonitorNodeConverters);
  return (
    <ConverterPicker
      inline
      itemsPerRow={8}
      maxWidth={300}
      value={converters}
      onChange={next => update(id, next)}
      onReset={() => update(id, DefaultIntConverters)}
      onClear={() => update(id, [])}
    />
  );
}
