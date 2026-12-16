/**
 * *Documentation* for a node's menu, in both tools: the page of what the node is. The tools stay as
 * they are while another page shows, so coming back finds the sheet, its place and its selection. In
 * VS Code the page opens in the documentation's panel.
 */
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import type { MenuItemProps } from '@ui/menu/types';
import { openDocsPanel } from '@services/vscode/documentation';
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
        if (isVSCode) openDocsPanel(address);
        else void navigate(address);
      }}
    />
  );
}

/** Nothing for a node without a page */
export function documentationItem(address: string | null, close: () => void) {
  if (!address) return null;
  return <DocumentationItem key="documentation" address={address} close={close} />;
}
