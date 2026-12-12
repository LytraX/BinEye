/**
 * The operations sidebar's toggle and its search, a sheet toolbar's first controls. The same button
 * opens and closes the panel, its icon and hover text saying which; Search opens it with its search
 * box focused (again when the panel is open already): the tool counts the asks and hands the count
 * to the sidebar (`searchAsk`).
 */
import { ButtonGroup } from '@mui/joy';
import { useTranslation } from 'react-i18next';
import { LuPanelLeftClose, LuPanelLeftOpen, LuSearch } from 'react-icons/lu';
import { ToolbarIcon } from '../ui/toolbar-icon';

export function OpsSidebarToggles({
  open,
  onOpenChange,
  onSearch,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSearch: () => void;
}) {
  const { t } = useTranslation();
  return (
    <ButtonGroup size="sm" variant="outlined" color="primary" data-picker-toggles>
      <ToolbarIcon
        label={t(open ? 'ui.opsSidebar.close' : 'ui.opsSidebar.open')}
        shown={open}
        aria-expanded={open}
        data-keep-value-popover
        data-picker-panel-toggle={open ? 'close' : 'open'}
        onClick={() => onOpenChange(!open)}
      >
        {open ? <LuPanelLeftClose /> : <LuPanelLeftOpen />}
      </ToolbarIcon>
      <ToolbarIcon label={t('ui.opsSidebar.search')} data-picker-search-button onClick={onSearch}>
        <LuSearch />
      </ToolbarIcon>
    </ButtonGroup>
  );
}
