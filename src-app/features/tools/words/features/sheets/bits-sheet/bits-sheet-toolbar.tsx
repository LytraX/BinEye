import { forwardRef, SyntheticEvent } from 'react';
import { SxProps } from '@mui/joy/styles/types';
import {
  Sheet,
  Select,
  Option,
  Autocomplete,
  Box,
  Typography,
  TypographyProps,
  ToggleButtonGroup,
  Button,
} from '@mui/joy';
import {
  BitIntAvailableResolutions,
  BitIntResolution,
  FlagOption,
  FlagOptions,
  NumberDefinition,
} from '@shared/tools/words/domain/blocks';
import { useBitsStore, useNumberConverters, useNumberDefinitions } from '@/words/stores/bits-store';
import { NumConverterPicker } from '@/words/ui/num-converter-picker';
import { blockTypeCaption } from '@utils/string';

interface SheetToolbarProps {
  sheetId: string;
  sx?: SxProps;
}

const ToolLabel = forwardRef<HTMLDivElement, TypographyProps>(function ToolLabel(props, ref) {
  return (
    <Typography
      ref={ref}
      sx={{ fontSize: '0.775rem', gap: 0.5, mr: 0.5, opacity: 0.7, userSelect: 'none' }}
      {...props}
    />
  );
});

export function BitsSheetToolbar({ sheetId, sx }: SheetToolbarProps) {
  const intResolution = useBitsStore(state => state.intResolution);
  const numberDefinitions = useNumberDefinitions();
  const converters = useNumberConverters();
  const setNumberVisibility = useBitsStore(state => state.setNumberVisibility);
  const setConverters = useBitsStore(state => state.setConverters);
  const setIntResolution = useBitsStore(state => state.setIntResolution);
  const flagOptions = useBitsStore(state => state.flagOptions);
  const setFlagOptions = useBitsStore(state => state.setFlagOptions);
  const hasHorizontalScroll = useBitsStore(state => state.hasHorizontalScroll);

  const handleResolutionChange = (event: React.SyntheticEvent | null, intRes: string | null) => {
    if (!intRes) {
      return;
    }

    setIntResolution(Number(intRes) as BitIntResolution);
  };

  const handleNumDefVisibilityChange = (e: SyntheticEvent, value: NumberDefinition[]) => {
    numberDefinitions?.definitionsBaseExcluded.forEach(def => {
      const current = value.findIndex(v => v.type === def.type && v.bits === def.bits);

      setNumberVisibility(def, current !== -1);
    });
  };

  const handleOptionsChange = (event: React.SyntheticEvent | null, value: FlagOption[]) => {
    setFlagOptions(value);
  };

  const handleConvertersReset = () => {
    setConverters(undefined);
  };

  const handleConvertersClear = () => {
    setConverters([]);
  };

  return (
    <Sheet
      variant="plain"
      sx={{
        borderRadius: 'md',
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        backgroundColor: 'transparent',
        gap: 1,
        p: 1,
        ...sx,
      }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}>
        <ToolLabel>Resolution</ToolLabel>
        <Select value={intResolution.toString()} size="sm" onChange={handleResolutionChange}>
          {BitIntAvailableResolutions.map(resolution => (
            <Option
              key={`sheet-${sheetId}-option-resolution-${resolution}`}
              value={resolution.toString()}
              label={resolution.toString()}
            >
              {resolution}
            </Option>
          ))}
        </Select>
        {hasHorizontalScroll && (
          <ToggleButtonGroup
            size="sm"
            color="primary"
            sx={{ ml: 2 }}
            value={flagOptions}
            onChange={handleOptionsChange}
          >
            <Button value={FlagOptions.ScrollLockHorizontal}>ScrLock</Button>
          </ToggleButtonGroup>
        )}
      </Box>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 1,
        }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}>
          <ToolLabel>Converters</ToolLabel>
          <NumConverterPicker
            value={converters}
            onChange={setConverters}
            onClear={handleConvertersClear}
            onReset={handleConvertersReset}
          />
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}>
          <ToolLabel>Formats</ToolLabel>
          <Autocomplete
            multiple
            options={numberDefinitions?.definitionsBaseExcluded ?? []}
            value={numberDefinitions?.definitionsBaseExcluded.filter(def => def.visible) ?? []}
            getOptionLabel={option => blockTypeCaption(option.type, option.bits)}
            isOptionEqualToValue={(option, value) =>
              option.type === value.type && option.bits === value.bits
            }
            slotProps={{
              input: {
                sx: { display: 'none' },
              },
            }}
            size="sm"
            disableListWrap
            disableClearable
            onChange={handleNumDefVisibilityChange}
          />
        </Box>
      </Box>
    </Sheet>
  );
}
