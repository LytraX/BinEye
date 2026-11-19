/**
 * A node sheet's view controls (task 114 fix 1), taken out of Words' calculator toolbar so every
 * sheet has them: Reset Zoom, Center & Fit, the Drag Lock toggle (the caller keeps it, in its
 * tool's settings), and the zoom chip (the sheet's settled zoom, in %). Both act on the sheet's
 * canvas engine (`useNodeCanvasEngine`). Two pieces, so a toolbar can put its own controls between
 * them (Words' Export).
 */
import React from 'react';
import { Button, Chip, ToggleButtonGroup } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { useNodeCanvasEngine } from '../engine/engine-context';

export interface ViewControlsProps {
  /** Drag Lock is on: dragging the sheet's empty ground pans it (off: only with Space held) */
  dragLock: boolean;
  onDragLockChange: (on: boolean) => void;
}

export function ViewControls({ dragLock, onDragLockChange }: ViewControlsProps) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();

  const handle = (_event: React.MouseEvent<HTMLElement>, value: string[]) => {
    if (value.includes('action:center-fit')) {
      engine.fitToContent();
      return;
    }
    if (value.includes('action:reset-zoom')) {
      engine.resetViewport();
      return;
    }
    onDragLockChange(value.includes('drag-lock'));
  };

  return (
    <ToggleButtonGroup
      size="sm"
      variant="outlined"
      color="primary"
      value={dragLock ? ['drag-lock'] : []}
      onChange={handle}
      data-view-controls
    >
      <Button value="action:reset-zoom">{t('ui.viewControls.resetZoom')}</Button>
      <Button value="action:center-fit">{t('ui.viewControls.centerFit')}</Button>
      <Button value="drag-lock">{t('ui.viewControls.dragLock')}</Button>
    </ToggleButtonGroup>
  );
}

/** The sheet's zoom, in % (its settled zoom: it changes once a pan or zoom settles) */
export function ZoomChip({ zoom }: { zoom: number }) {
  return (
    <Chip size="sm" variant="outlined" color="neutral" data-view-zoom>
      {Math.round(zoom * 100)}%
    </Chip>
  );
}
