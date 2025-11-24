export interface NumConverterPickerProps {
  value: string[];
  onChange?: (options: string[]) => void;
  onReset?: () => void;
  onClear?: () => void;
}
