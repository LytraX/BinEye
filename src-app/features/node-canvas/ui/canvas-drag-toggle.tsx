/** What a drag on the empty canvas does: *Move* pans the sheet, *Select* draws a selection box */
import type { Ref } from 'react';
import { ButtonGroup } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { LuHand, LuSquareDashed } from 'react-icons/lu';
import { shortcutKeys, type ShortcutId } from '@shared/shortcuts/shortcuts';
import { formatShortcut } from '@ui/menu/utils';
import { ToolbarIcon } from './toolbar-icon';

/** The key held for a drag */
const heldKey = (id: ShortcutId) => formatShortcut(shortcutKeys(id).slice(0, -1), key => key);

const CHOICES = [
  { name: 'move', pans: true, Icon: LuHand, other: 'selection.box' },
  { name: 'select', pans: false, Icon: LuSquareDashed, other: 'canvas.pan' },
] as const;

/** The two choices with their texts, for the buttons and for the "⋯" menu */
export function useCanvasDrags() {
  const { t } = useTranslation();
  return CHOICES.map(({ name, other, ...choice }) => ({
    ...choice,
    label: t(`ui.canvasDrag.${name}`),
    hint: t(`ui.canvasDrag.${name}Hint`, { key: heldKey(other) }),
  }));
}

export function CanvasDragToggle({
  pans,
  onPansChange,
  ref,
  hidden = false,
}: {
  pans: boolean;
  onPansChange: (pans: boolean) => void;
  ref?: Ref<HTMLDivElement>;
  /** Out of sight and of the row's flow, but as wide as when shown (`useFit`) */
  hidden?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <ButtonGroup
      ref={ref}
      size="sm"
      variant="outlined"
      color="primary"
      aria-label={t('ui.canvasDrag.label')}
      sx={{ flex: 'none', ...(hidden && { position: 'absolute', visibility: 'hidden' }) }}
      data-canvas-drag-toggle
    >
      {useCanvasDrags().map(({ pans: value, Icon, label, hint }) => (
        <ToolbarIcon
          key={label}
          label={label}
          hint={hint}
          shown={pans === value}
          aria-pressed={pans === value}
          onClick={() => {
            if (pans !== value) onPansChange(value);
          }}
        >
          <Icon />
        </ToolbarIcon>
      ))}
    </ButtonGroup>
  );
}
