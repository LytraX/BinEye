export interface NumConverterPickerProps {
  value: readonly string[];
  /** The float formats offered (default `FLOAT` alone) */
  floatOptions?: readonly string[];
  onChange?: (options: string[]) => void;
  onReset?: () => void;
  onClear?: () => void;
}
