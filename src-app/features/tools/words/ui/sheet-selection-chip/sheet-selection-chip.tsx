import { Chip } from '@mui/joy';

interface SheetSelectionChipProps {
  sheet: { id: string; displayName: string };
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
