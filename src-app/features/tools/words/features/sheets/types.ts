export interface SheetRef {
  reset: () => void;
}

export interface SheetProps {
  ref?: React.Ref<SheetRef>;
}
