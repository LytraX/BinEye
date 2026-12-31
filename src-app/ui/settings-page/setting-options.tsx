import Box from '@mui/joy/Box';
import Radio from '@mui/joy/Radio';
import RadioGroup from '@mui/joy/RadioGroup';
import Typography from '@mui/joy/Typography';

export interface SettingOption<V extends string> {
  value: V;
  text: string;
  /** What choosing it means, or why it can't be chosen */
  hint: string;
  disabled?: boolean;
}

/** One of a few ways that each need a line of words, under one another */
export function SettingOptions<V extends string>({
  options,
  value,
  label,
  onChange,
}: {
  options: readonly SettingOption<V>[];
  /** Null while none is chosen */
  value: V | null;
  /** The control's accessible name */
  label: string;
  onChange: (value: V) => void;
}) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onChange={event => {
        const option = options.find(one => one.value === event.target.value);
        if (option) onChange(option.value);
      }}
      sx={{ gap: 2, m: 0 }}
    >
      {options.map(option => (
        <Box key={option.value} data-setting-option={option.value}>
          <Radio
            value={option.value}
            disabled={option.disabled}
            color={option.value === value ? 'success' : 'neutral'}
            variant={option.value === value ? 'solid' : 'outlined'}
            label={
              <>
                <Typography
                  level="title-sm"
                  textColor={option.disabled ? 'text.tertiary' : undefined}
                >
                  {option.text}
                </Typography>
                <Typography level="body-sm" textColor="text.tertiary" sx={{ display: 'block' }}>
                  {option.hint}
                </Typography>
              </>
            }
            // The focus ring, clear of the last line's end
            slotProps={{ action: { sx: { inset: '-4px -10px -4px -4px', borderRadius: 'sm' } } }}
            sx={{ alignItems: 'flex-start' }}
          />
        </Box>
      ))}
    </RadioGroup>
  );
}
