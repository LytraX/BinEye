import { SheetId } from '@shared/tools/words/domain/sheet';

export interface SheetRef {
  reset: () => void;
}

export interface SheetProps {
  ref?: React.Ref<SheetRef>;
  sheetId: SheetId;
}
