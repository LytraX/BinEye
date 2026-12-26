import { SyntheticEvent, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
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
  FlagOption,
  FlagOptions,
  NumberDefinition,
} from '@shared/domain/blocks';
import { Resolution } from '@shared/format/words';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { useBitsStore } from '@/words/stores/bits-store';
import { selectNumberSheet, useDocumentStore } from '@/words/stores/document-store';
import { selectSheetView, useViewStateStore } from '@/words/stores/view-state-store';
import { useConverters } from '@/words/stores/number-sheet-hooks';
import { setNumberResolution } from '@/words/stores/sheet-actions';
import { NumConverterPicker } from '@/words/ui/num-converter-picker';
import { FLOAT_VARIANTS } from '@shared/utils/float/formats';
import { blockTypeCaption } from '@utils/string';
import { themeCssColor } from '@shared/theme/theme';

const FLAGS: readonly string[] = Object.values(FlagOptions);

/**
 * The look of this toolbar's three controls (Resolution, Formats, Rows): no shadow, and a background
 * a shade darker than the toolbar's own instead of Joy's near-black surface. Scoped to this toolbar.
 */
const CONTROL_SX = {
  backgroundColor: 'var(--BitsToolbar-controlBg)',
  boxShadow: 'none',
} as const;
const CONTROL_BG = themeCssColor('tools.words.toolbarControl');
const NO_DEFINITIONS: NumberDefinition[] = [];

interface SheetToolbarProps {
  sheetId: SheetId;
  sx?: SxProps;
}

function ToolLabel(props: TypographyProps) {
  return (
    <Typography
      sx={{ fontSize: '0.775rem', gap: 0.5, mr: 0.5, opacity: 0.7, userSelect: 'none' }}
      {...props}
    />
  );
}

export function BitsSheetToolbar({ sheetId, sx }: SheetToolbarProps) {
  const { t } = useTranslation();
  const intResolution = useDocumentStore(
    state => selectNumberSheet(state, sheetId)?.intResolution ?? 64
  );
  const numberDefinitions = useDocumentStore(
    state => selectNumberSheet(state, sheetId)?.numberDefinitions ?? NO_DEFINITIONS
  );
  // Every row but the resolution's own (always shown); the rows are normalized, largest first
  const definitionsBaseExcluded = useMemo(() => numberDefinitions.slice(1), [numberDefinitions]);
  const converters = useConverters(sheetId);
  const flags = useViewStateStore(state => selectSheetView(state, sheetId).flags);
  const flagOptions = useMemo(
    () => flags.filter((flag): flag is FlagOption => FLAGS.includes(flag)),
    [flags]
  );
  const hasHorizontalScroll = useBitsStore(state => state.hasHorizontalScroll);

  const handleResolutionChange = (event: React.SyntheticEvent | null, intRes: string | null) => {
    if (!intRes) {
      return;
    }

    setNumberResolution(sheetId, Number(intRes) as Resolution);
  };

  const handleNumDefVisibilityChange = (e: SyntheticEvent, value: NumberDefinition[]) => {
    // Only the row whose chip changed differs: one document change
    const changed = definitionsBaseExcluded.find(
      def => value.some(v => v.type === def.type && v.bits === def.bits) !== def.visible
    );

    if (changed) {
      useDocumentStore
        .getState()
        .setNumberDefinitionVisible(sheetId, changed.type, changed.bits, !changed.visible);
    }
  };

  const handleOptionsChange = (event: React.SyntheticEvent | null, value: FlagOption[]) => {
    useViewStateStore.getState().setFlags(sheetId, value);
  };

  const setConverters = (value: string[] | undefined) => {
    // `undefined` removes the formats (the defaults apply)
    useDocumentStore.getState().setNumberFormats(sheetId, value);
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
        '--BitsToolbar-controlBg': CONTROL_BG,
        gap: 1,
        p: 1,
        ...sx,
      }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}>
        <ToolLabel>Resolution</ToolLabel>
        <Select
          value={intResolution.toString()}
          size="sm"
          sx={CONTROL_SX}
          onChange={handleResolutionChange}
        >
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
          <ToolLabel>{t('tools.words.converters.many')}</ToolLabel>
          <NumConverterPicker
            value={converters}
            floatOptions={FLOAT_VARIANTS}
            onChange={setConverters}
            onClear={handleConvertersClear}
            onReset={handleConvertersReset}
            sx={CONTROL_SX}
          />
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'row', alignItems: 'center' }}>
          <ToolLabel>{t('tools.words.numberRows')}</ToolLabel>
          <Autocomplete
            multiple
            options={definitionsBaseExcluded}
            value={definitionsBaseExcluded.filter(def => def.visible)}
            getOptionLabel={option => blockTypeCaption(option.type, option.bits)}
            isOptionEqualToValue={(option, value) =>
              option.type === value.type && option.bits === value.bits
            }
            slotProps={{
              input: {
                // Out of sight, but able to take the focus: the list closes by the input's blur and
                // its Escape key, so a `display: none` input leaves it open
                sx: { position: 'absolute', width: 0, minWidth: 0, p: 0, opacity: 0 },
                readOnly: true,
                'aria-label': t('tools.words.numberRows'),
              },
            }}
            size="sm"
            sx={CONTROL_SX}
            disableListWrap
            disableClearable
            onChange={handleNumDefVisibilityChange}
          />
        </Box>
      </Box>
    </Sheet>
  );
}
