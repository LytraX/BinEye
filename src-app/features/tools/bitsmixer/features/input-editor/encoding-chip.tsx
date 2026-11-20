/**
 * The Input field's encoding chip (Text mode): a chip of the edge's pill that opens a menu of the
 * encodings, the way the app's other menus open (Joy's `Dropdown`, the trigger from Base's
 * `useMenuButton`, as Joy's `MenuButton` has it). It closes on a pick, on Escape (the focus back on
 * the chip), and on a press anywhere outside it: the sheet keeps the focus where it was when it's
 * pressed, so the menu's own close on blur alone would leave it open over the sheet.
 */
import React, { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMenuButton } from '@mui/base/useMenuButton';
import Dropdown from '@mui/joy/Dropdown';
import Menu from '@mui/joy/Menu';
import MenuItem from '@mui/joy/MenuItem';
import {
  ENCODINGS,
  encodingOrDefault,
  type EncodingId,
} from '@shared/bitsmixer/encodings/encodings';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import styles from './input-editor.module.scss';

function Trigger({ label, children }: { label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null);
  const { getRootProps } = useMenuButton({ rootRef: ref });
  return (
    <EdgeChip {...getRootProps()} aria-label={label} data-bm-input-encoding>
      {children}
    </EdgeChip>
  );
}

export interface EncodingChipProps {
  encoding: EncodingId;
  onPick: (id: EncodingId) => void;
}

function EncodingChipComponent({ encoding, onPick }: EncodingChipProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const current = encodingOrDefault(encoding);

  // A press outside the menu and its chip closes it
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || menuRef.current?.contains(target)) return;
      if ((target as Element).closest?.('[data-bm-input-encoding]')) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  return (
    <Dropdown open={open} onOpenChange={(_e, next) => setOpen(next)}>
      <Trigger label={t('tools.bitsmixer.nodes.input.encoding')}>
        {current.short}
        <span className={styles.caretDown} aria-hidden>
          ▾
        </span>
      </Trigger>
      <Menu
        ref={menuRef}
        size="sm"
        placement="bottom"
        className={styles.menu}
        data-bm-input-encoding-menu
      >
        {ENCODINGS.map(e => (
          <MenuItem key={e.id} selected={e.id === current.id} onClick={() => onPick(e.id)}>
            {e.name}
          </MenuItem>
        ))}
      </Menu>
    </Dropdown>
  );
}

export const EncodingChip = memo(EncodingChipComponent);
