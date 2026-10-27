import { memo, useCallback } from 'react';
import { SxProps } from '@mui/joy/styles/types';
import { ListOption } from './list-option';

interface OptionItemProps {
  option: string;
  selected: boolean;
  onToggle: (option: string) => void;
  sx?: SxProps;
}

export const OptionItem = memo<OptionItemProps>(function OptionItem({
  option,
  selected,
  onToggle,
  sx,
}) {
  const handleClick = useCallback(() => onToggle(option), [option, onToggle]);

  return (
    <ListOption
      sx={sx}
      variant={selected ? 'soft' : 'outlined'}
      color={selected ? 'success' : 'neutral'}
      onClick={handleClick}
    >
      {option}
    </ListOption>
  );
});
