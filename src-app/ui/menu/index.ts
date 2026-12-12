import { ContextMenu as ContextMenuComponent } from './context-menu';
import { AppMenu as AppMenuComponent } from './app-menu';
import { MenuItem } from './menu-item';
import { MenuDivider } from './menu-divider';
import { MenuSurface } from './menu-surface';
import { MenuGroup } from './menu-group';

export { MenuTheme } from './menu-theme';

export const AppMenu = Object.assign(AppMenuComponent, {
  Item: MenuItem,
  Divider: MenuDivider,
  Surface: MenuSurface,
  Group: MenuGroup,
});

export const ContextMenu = Object.assign(ContextMenuComponent, {
  Item: MenuItem,
  Divider: MenuDivider,
  Surface: MenuSurface,
  Group: MenuGroup,
});
