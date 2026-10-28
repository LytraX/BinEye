export interface NumConverterPickerProps {
  value: readonly string[];
  onChange?: (options: string[]) => void;
  onReset?: () => void;
  onClear?: () => void;
}
