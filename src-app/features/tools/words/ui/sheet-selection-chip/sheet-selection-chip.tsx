import { Chip } from '@mui/joy';
import { WordsSheet } from '@data-access/types';

interface SheetSelectionChipProps {
  sheet: WordsSheet;
  selected?: boolean;
  onClick?: () => void;
}

export function SheetSelectionChip({ sheet, selected = false, onClick }: SheetSelectionChipProps) {
  return (
    <Chip
      key={`number-node-more-menu-number-reference-${sheet.id}`}
      size="sm"
      color={selected ? 'success' : 'neutral'}
      onClick={onClick}
    >
      {sheet.displayName}
    </Chip>
  );
}
