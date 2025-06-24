import { BitIntAvailableResolutions, BitIntResolution } from '@domain/types';
import { Sheet, Select, Option, Chip } from '@mui/joy';
import { useBitsStore } from '../bits-store';

interface SheetToolbarProps {
  sheetId: string;
}

export function SheetToolbar({ sheetId }: SheetToolbarProps) {
  const intResolution = useBitsStore(state => state.intResolution);
  const setIntResolution = useBitsStore(state => state.setIntResolution);

  const handleChange = (
    event: React.SyntheticEvent | null,
    intRes: string | null
  ) => {
    console.log(`Sheet ${sheetId} resolution change event:`, intRes);

    if (!intRes) {
      return;
    }

    setIntResolution(Number(intRes) as BitIntResolution);
  };

  console.log(`Sheet ${sheetId} resolution: ${intResolution}`);

  return (
    <Sheet
      // variant="outlined"
      variant="plain"
      sx={{
        borderRadius: 'md',
        display: 'inline-flex',
        gap: 2,
        // p: 0.5,
        mb: 1,
        backgroundColor: 'transparent',
      }}
    >
      <Select
        value={intResolution.toString()}
        size="sm"
        sx={{ '--Select-minHeight': '1.6rem' }}
        onChange={handleChange}
      >
        {BitIntAvailableResolutions.map(resolution => (
          <Option
            key={`sheet-${sheetId}-option-resolution-${resolution}`}
            value={resolution.toString()}
            label={
              <>
                <Chip size="sm" sx={{ mr: 0.5 }}>
                  Res
                </Chip>
                {resolution}
              </>
            }
          >
            {resolution}
          </Option>
        ))}
      </Select>
    </Sheet>
  );
}
