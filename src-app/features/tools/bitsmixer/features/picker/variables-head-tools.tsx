/** What the title of the picker's *Variables* has: a new group, and where all of them are edited */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuEllipsis, LuPlus } from 'react-icons/lu';
import { hasSidebarWindow } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { GroupTool } from '@features/node-canvas/picker/ops-sidebar-parts';
import { ContextMenu } from '@ui/menu';
import { toDocument } from '@/bitsmixer/features/sheets/bitsmixer-sheet/to-document';
import { editVariables } from '@/bitsmixer/features/sidebar/edit-input';
import { addNamedGroup } from '@/bitsmixer/features/variables/new-group';

const K = 'tools.bitsmixer';

export function VariablesHeadTools() {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const edit = (place: 'panel' | 'window') => () => {
    setAnchor(null);
    editVariables(place);
  };
  const add = () => {
    if (addNamedGroup()) editVariables('panel');
  };
  return (
    <>
      <GroupTool
        label={t(`${K}.nodes.variables.newGroup`)}
        data-bm-variables-add
        onClick={() => void toDocument(add)}
      >
        <LuPlus aria-hidden />
      </GroupTool>
      <GroupTool
        label={t(`${K}.nodes.variables.menu`)}
        hint=""
        aria-expanded={anchor !== null}
        data-bm-variables-open
        onClick={e => setAnchor(e.currentTarget)}
      >
        <LuEllipsis aria-hidden />
      </GroupTool>
      {anchor && (
        <ContextMenu
          open
          anchorEl={anchor}
          placement="bottom-start"
          onClose={() => setAnchor(null)}
        >
          <ContextMenu.Item label={t(`${K}.sidebar.edit`)} onAction={edit('panel')} />
          {hasSidebarWindow && (
            <ContextMenu.Item label={t(`${K}.sidebar.editInWindow`)} onAction={edit('window')} />
          )}
        </ContextMenu>
      )}
    </>
  );
}
