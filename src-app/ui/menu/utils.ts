import { Children, ReactElement, ReactNode } from 'react';
import { detectPlatform } from '@utils/system';
import { OsPlatform } from '@utils/types';
import { KeySymbols, MenuItemProps, MenuGroupProps } from './types';
import { MenuGroup } from './menu-group';
import { MenuItem } from './menu-item';

export function getOS(): OsPlatform {
  const platform = navigator.platform.toLowerCase();
  if (platform.includes('mac')) return 'macos';
  if (platform.includes('win')) return 'windows';
  return 'linux';
}

const keySymbols: KeySymbols = {
  macos: {
    ctrl: '⌘',
    cmd: '⌘',
    alt: '⌥',
    shift: '⇧',
    control: '⌃',
  },
  windows: {
    ctrl: 'Ctrl',
    alt: 'Alt',
    shift: 'Shift',
  },
  linux: {
    ctrl: 'Ctrl',
    alt: 'Alt',
    shift: 'Shift',
  },
};

const { os } = detectPlatform();

// Format shortcut for display
export function formatShortcut(shortcut: string[]): string {
  const symbols = keySymbols[os];
  const parts: string[] = [];
  let currentGroup: string[] = [];

  for (const part of shortcut) {
    const key = part.toLowerCase();

    if (['ctrl', 'cmd', 'alt', 'shift', 'control'].includes(key)) {
      currentGroup.push(symbols?.[key] || key);
    } else {
      currentGroup.push(key.toUpperCase());
      parts.push(currentGroup.join(os === 'macos' ? '' : '+'));
      currentGroup = [];
    }
  }

  return parts.join(' ');
}

export function hasShortcutsInChildren(children: ReactNode): boolean {
  let hasShortcuts = false;
  Children.forEach(children, child => {
    const element = child as ReactElement<MenuItemProps> | null;
    // A `cond && <Item />` that's false comes as null
    if (element?.type === MenuItem && element.props.shortcut) {
      hasShortcuts = true;
    }
  });
  return hasShortcuts;
}

/** Whether any item of this group can be ticked (`checked` given, true or false): the whole
 * group then reserves the tick column, so its labels line up (task 160 fix 1) */
export function hasTickedInChildren(children: ReactNode): boolean {
  let hasTicked = false;
  Children.forEach(children, child => {
    const element = child as ReactElement<MenuItemProps> | null;
    if (element?.type === MenuItem && element.props.checked !== undefined) {
      hasTicked = true;
    }
  });
  return hasTicked;
}

// Flatten MenuGroup children - unwrap MenuGroup components and return their children
export function flattenMenuChildren(children: ReactNode): ReactNode[] {
  const result: ReactNode[] = [];

  Children.forEach(children, child => {
    const element = child as ReactElement;

    // If it's a MenuGroup, unwrap its children based on the show prop
    if (element?.type === MenuGroup) {
      const props = element.props as MenuGroupProps;
      const show = props.show ?? true;

      if (show && props.children) {
        // Recursively flatten in case there are nested MenuGroups
        const groupChildren = flattenMenuChildren(props.children);
        result.push(...groupChildren);
      }
    } else if (element) {
      // Not a MenuGroup, just add it to the result (a false `cond && <Item />` is left out)
      result.push(child);
    }
  });

  return result;
}
