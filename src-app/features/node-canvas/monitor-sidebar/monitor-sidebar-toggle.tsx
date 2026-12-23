/**
 * The monitor sidebar's toggle, a sheet toolbar's last control. The same button opens and closes the
 * panel, its icon and hover text saying which. Opened from the keys it asks for the focus in the
 * panel; closed, the focus stays on the toggle. Other props are the button's: a `ButtonGroup` marks
 * its ends so.
 */
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPanelRightClose, LuPanelRightOpen } from 'react-icons/lu';
import { ToolbarIcon } from '../ui/toolbar-icon';

export function MonitorSidebarToggle({
  open,
  onOpenChange,
  onFocusAsk,
  ...rest
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opened from the keys: the panel takes the focus (its active tab, or its empty text) */
  onFocusAsk: () => void;
} & Omit<ComponentProps<typeof ToolbarIcon>, 'label' | 'children'>) {
  const { t } = useTranslation();
  return (
    <ToolbarIcon
      size="sm"
      variant="outlined"
      color="primary"
      {...rest}
      label={t(open ? 'ui.monitorSidebar.close' : 'ui.monitorSidebar.open')}
      shown={open}
      aria-expanded={open}
      data-keep-value-popover
      data-monitor-sidebar-toggle={open ? 'close' : 'open'}
      onClick={e => {
        onOpenChange(!open);
        // A click from the keys (Enter or Space) has no pointer position
        if (!open && e.detail === 0) onFocusAsk();
      }}
    >
      {open ? <LuPanelRightClose /> : <LuPanelRightOpen />}
    </ToolbarIcon>
  );
}
