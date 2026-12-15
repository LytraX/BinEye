/**
 * *Documentation* for a node's menu, in both tools: the page of what the node is. The tools stay as
 * they are while another page shows, so coming back finds the sheet, its place and its selection.
 */
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import type { MenuItemProps } from '@ui/menu/types';
import { isVSCode } from '@utils/system';

interface DocumentationItemProps {
  address: string;
  close: () => void;
}

/** `menu` is what the menu gives each of its items */
function DocumentationItem({
  address,
  close,
  ...menu
}: DocumentationItemProps & Partial<MenuItemProps>) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <ContextMenu.Item
      {...menu}
      label={t('ui.help.open')}
      data={{ 'data-node-documentation': address }}
      onAction={() => {
        close();
        void navigate(address);
      }}
    />
  );
}

/** Nothing for a node without a page, and in VS Code, which has no documentation to open */
export function documentationItem(address: string | null, close: () => void) {
  if (!address || isVSCode) return null;
  return <DocumentationItem key="documentation" address={address} close={close} />;
}
