import Button from '@mui/joy/Button';
import ToggleButtonGroup from '@mui/joy/ToggleButtonGroup';
import { themeCssColor } from '@shared/theme/theme';

export interface SettingChoiceProps<V extends string> {
  options: readonly { value: V; text: string }[];
  value: V;
  /** The control's accessible name */
  label: string;
  onChange: (value: V) => void;
}

/** One of a few values: Joy's toggle buttons at the rows' size, the chosen one filled on any surface */
export function SettingChoice<V extends string>({
  options,
  value,
  label,
  onChange,
  ...data
}: SettingChoiceProps<V> & Partial<Record<`data-${string}`, string>>) {
  return (
    <ToggleButtonGroup
      size="md"
      variant="outlined"
      color="neutral"
      aria-label={label}
      value={value}
      // A press on the chosen one gives null
      onChange={(_, pressed) => {
        const option = options.find(one => one.value === pressed);
        if (option) onChange(option.value);
      }}
      sx={{
        flexShrink: 0,
        '& button': { fontWeight: 'md', minWidth: 48 },
        '& button[aria-pressed="true"], & button[aria-pressed="true"]:hover': {
          bgcolor: themeCssColor('app.settings.chosen'),
          color: themeCssColor('app.settings.chosenText'),
          fontWeight: 'lg',
        },
      }}
      {...data}
    >
      {options.map(option => (
        <Button key={option.value} value={option.value}>
          {option.text}
        </Button>
      ))}
    </ToggleButtonGroup>
  );
}
