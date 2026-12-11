import Switch, { switchClasses } from '@mui/joy/Switch';
import { MdCheck, MdClear } from 'react-icons/md';

export interface SettingSwitchProps {
  checked: boolean;
  /** The control's name, for its accessible label (the row's label) */
  label: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

/**
 * The settings screen's on/off switch: Joy's large switch, green with a check on the thumb when on,
 * neutral with a cross when off, the thumb sliding and widening as it moves. Every toggle on the
 * screen is this one. Inside a row's `FormControl` its label is the row's, so a click on the label
 * flips it too.
 */
export function SettingSwitch({ checked, label, disabled = false, onChange }: SettingSwitchProps) {
  return (
    <Switch
      checked={checked}
      disabled={disabled}
      onChange={event => onChange(event.target.checked)}
      color={checked ? 'success' : 'neutral'}
      size="lg"
      slotProps={{
        input: { 'aria-label': label, role: 'switch' },
        thumb: { children: checked ? <MdCheck /> : <MdClear /> },
      }}
      sx={{
        flexShrink: 0,
        [`& .${switchClasses.thumb}`]: {
          transition: 'width 0.2s, left 0.2s',
        },
      }}
      data-setting-switch=""
    />
  );
}
