import { isValidElement, type ReactNode } from 'react';
import Box from '@mui/joy/Box';
import Divider from '@mui/joy/Divider';
import FormControl from '@mui/joy/FormControl';
import FormHelperText from '@mui/joy/FormHelperText';
import FormLabel from '@mui/joy/FormLabel';
import Typography from '@mui/joy/Typography';
import { styled } from '@mui/joy/styles';
import { SettingSwitch } from './setting-switch';

/** A section's title, at the top of its page */
export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Typography level="h4" component="h2" sx={{ mb: 2 }}>
      {children}
    </Typography>
  );
}

/**
 * A group of rows in a section (Calculator, Sheet, Files): a title over them; a group after
 * another starts with a divider, as between two rows
 */
export function SettingGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <Box
      component="section"
      sx={{
        '& + &': { mt: 3, pt: 3, borderTop: '1px solid', borderColor: 'divider' },
      }}
    >
      {title && (
        <Typography level="title-md" component="h3" textColor="text.secondary" sx={{ mb: 2 }}>
          {title}
        </Typography>
      )}
      {children}
    </Box>
  );
}

/**
 * One setting: its label, a hint under it where it needs words, the control at the right;
 * `note`: a line under the whole row (what the setting implies elsewhere)
 */
export function SettingRow({
  label,
  hint,
  control,
  note,
  id,
}: {
  label: string;
  hint?: string;
  control: ReactNode;
  note?: ReactNode;
  /** `data-setting`, the e2e checks' way in */
  id?: string;
}) {
  // A switch takes a click on the label; another control doesn't
  const flips = isValidElement(control) && control.type === SettingSwitch;
  return (
    <Box data-setting={id}>
      <FormControl
        orientation="horizontal"
        sx={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}
      >
        {/* Where the longest word and the control don't fit side by side, the control wraps under */}
        <Box sx={{ flex: '1 1 0', minWidth: 'min-content' }}>
          <FormLabel sx={flips ? { cursor: 'pointer' } : undefined}>{label}</FormLabel>
          {hint && <FormHelperText sx={{ mt: 0 }}>{hint}</FormHelperText>}
        </Box>
        {control}
      </FormControl>
      {note && (
        <Typography level="body-sm" textColor="text.tertiary" sx={{ mt: 1 }}>
          {note}
        </Typography>
      )}
    </Box>
  );
}

/** The line between two rows */
export const OptionDivider = styled(Divider)(({ theme }) => ({
  marginBlock: theme.spacing(3),
}));

/** One quiet line: a section with nothing to set, a status */
export function QuietLine({ children }: { children: ReactNode }) {
  return (
    <Typography level="body-sm" textColor="text.tertiary">
      {children}
    </Typography>
  );
}
