import { useEditPopper } from '@ui/edit-popper';
import { useSheetsStore } from '@/words/stores';

export function useWordsHandler() {
  const sheets = useSheetsStore(state => state.sheets);
  const activeSheetKey = useSheetsStore(state => state.activeSheetKey);
  const addSheet = useSheetsStore(state => state.addSheet);
  const removeSheet = useSheetsStore(state => state.removeSheet);
  const updateSheet = useSheetsStore(state => state.updateSheet);
  const setActiveSheet = useSheetsStore(state => state.setActiveSheet);
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const sheetsArray = Array.from(sheets.entries());
  const activeIndex = activeSheetKey ? sheetsArray.findIndex(([key]) => key === activeSheetKey) : 0;
  const hasSheets = sheetsArray.length > 0;

  const handleTabChange = (_event: React.SyntheticEvent | null, value: string | number | null) => {
    if (typeof value === 'number') {
      const selectedKey = sheetsArray[value]?.[0] || null;
      setActiveSheet(selectedKey);
    }
  };

  const handleAddSheet = () => {
    addSheet();
  };

  const handleRemoveSheet = (sheetId: string) => (event: React.MouseEvent) => {
    event.stopPropagation();
    removeSheet(sheetId);
  };

  const handleSheetRename = (sheetId: string, currentName: string) => (event: React.MouseEvent) => {
    event.stopPropagation();

    openEditPopper({
      anchorEl: event.currentTarget as HTMLElement,
      defaultValue: currentName,
      onConfirm: value => {
        const newName = value.trim();

        if (!newName) {
          return {
            valid: false,
            error: 'Sheet name cannot be empty.',
          };
        }

        if (newName === currentName) {
          return;
        }

        updateSheet(sheetId, { displayName: newName });
      },
      onClose: () => {
        closeEditPopper();
      },
    });
  };

  return {
    sheets,
    activeSheetKey,
    sheetsArray,
    activeIndex,
    hasSheets,
    handleTabChange,
    handleAddSheet,
    handleRemoveSheet,
    handleSheetRename,
  };
}
