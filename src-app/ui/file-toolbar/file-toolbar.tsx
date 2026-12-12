/**
 * The file row: New, Open, Save, ... on the left, the document's name at the right
 * (a star while it has changes, its path on hover), and room for a tool's own marks before the name
 * and its own lines under the row. Words' main toolbar and BitsMixer's document bar are this row.
 *
 * The separators between the buttons are set here, one colour in every state. Joy's ButtonGroup
 * takes them from the theme's outlined border (#32383E) and gives a disabled button the outlined
 * disabled one (#171A1C); an enabled neighbour is drawn over it, so the dark one showed only
 * between two disabled buttons: in BitsMixer while a save runs or while the host doesn't match the
 * page (everything off), never in Words. The dark one is the row's colour now, in both tools.
 */
import React from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  IconButton,
  LinearProgress,
  Tooltip,
  Typography,
} from '@mui/joy';
import { useTranslation } from 'react-i18next';
import styles from './file-toolbar.module.scss';

/** The separators' colour, in every state of every button: the theme's dark outline */
const SEPARATOR = 'var(--joy-palette-neutral-outlinedDisabledBorder)';

export interface FileToolbarButton {
  key: string;
  label: string;
  onClick: () => void;
  icon?: React.ReactNode;
  hint?: string;
  disabled?: boolean;
  /** `data-*` attributes for the button (the e2e checks find them) */
  data?: Record<`data-${string}`, string>;
}

export interface FileToolbarProps {
  buttons: FileToolbarButton[];
  /** The document's name; nothing at the right without one */
  name?: string | null;
  /** The document has changes: a star after its name */
  dirty?: boolean;
  /** The name's hover: its path, or why it has none */
  nameHint?: React.ReactNode;
  /** `data-*` attributes for the name */
  nameData?: Record<`data-${string}`, string>;
  /** A tool's marks before the name (BitsMixer: busy, saved in the browser) */
  marks?: React.ReactNode;
  /** Lines under the row (a progress bar, a message) */
  children?: React.ReactNode;
  className?: string;
  /** `data-*` attributes for the row's root */
  data?: Record<`data-${string}`, string>;
}

export function FileToolbar({
  buttons,
  name,
  dirty = false,
  nameHint,
  nameData,
  marks,
  children,
  className,
  data,
}: FileToolbarProps) {
  return (
    <div className={className} {...data}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <ButtonGroup
          variant="plain"
          size="sm"
          sx={{
            m: '1px',
            '--joy-fontWeight-lg': 'normal',
            '--ButtonGroup-radius': 0,
            '--ButtonGroup-separatorColor': SEPARATOR,
            '& .MuiButton-root:disabled': { '--ButtonGroup-separatorColor': SEPARATOR },
          }}
        >
          {buttons.map(b =>
            b.icon ? (
              <Tooltip key={b.key} title={b.hint ?? b.label} variant="plain">
                <span style={{ display: 'inline-flex' }}>
                  <IconButton
                    disabled={b.disabled}
                    onClick={b.onClick}
                    aria-label={b.label}
                    {...b.data}
                  >
                    {b.icon}
                  </IconButton>
                </span>
              </Tooltip>
            ) : (
              <Button key={b.key} disabled={b.disabled} onClick={b.onClick} {...b.data}>
                {b.label}
              </Button>
            )
          )}
        </ButtonGroup>
        <Box sx={{ mr: 1, display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0 }}>
          {marks}
          {name != null && (
            <Tooltip variant="plain" title={nameHint ?? name}>
              <Typography level="title-sm" sx={{ color: 'text.tertiary' }} noWrap {...nameData}>
                {name}
                {dirty ? '*' : ''}
              </Typography>
            </Tooltip>
          )}
        </Box>
      </Box>
      {children}
    </div>
  );
}

/** A long task's progress, under the row */
export function FileToolbarProgress({ done, total }: { done: number; total: number }) {
  return (
    <LinearProgress
      determinate
      size="sm"
      value={(done / Math.max(1, total)) * 100}
      sx={{ '--LinearProgress-radius': 0 }}
    />
  );
}

/** One line under the row, dismissed with its × */
export function FileToolbarMessage({
  kind,
  text,
  onClose,
  data,
}: {
  kind: 'error' | 'info';
  text: string;
  onClose: () => void;
  data?: Record<`data-${string}`, string>;
}) {
  const { t } = useTranslation();
  return (
    <div className={kind === 'error' ? styles.error : styles.info} {...data}>
      <span>{text}</span>
      <IconButton
        size="sm"
        variant="plain"
        color="neutral"
        aria-label={t('ui.close')}
        onClick={onClose}
      >
        ×
      </IconButton>
    </div>
  );
}
