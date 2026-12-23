/** What a drag on the empty canvas does: *Move* pans the sheet, *Select* draws a selection box */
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

export function CanvasDragToggle({
  pans,
  onPansChange,
}: {
  pans: boolean;
  onPansChange: (pans: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <ButtonGroup
      size="sm"
      variant="outlined"
      color="primary"
      aria-label={t('ui.canvasDrag.label')}
      sx={{ flex: 'none' }}
      data-canvas-drag-toggle
    >
      {CHOICES.map(({ name, pans: value, Icon, other }) => (
        <ToolbarIcon
          key={name}
          label={t(`ui.canvasDrag.${name}`)}
          hint={t(`ui.canvasDrag.${name}Hint`, { key: heldKey(other) })}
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
