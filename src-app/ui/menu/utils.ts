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
    control: 'Ctrl',
  },
  linux: {
    ctrl: 'Ctrl',
    alt: 'Alt',
    shift: 'Shift',
    control: 'Ctrl',
  },
};

const { os } = detectPlatform();

/** Whether shortcuts are written with a Mac's keys */
export const shownOnMac = os === 'macos';

/**
 * A shortcut as the system writes it: "Ctrl+Shift+Z", "⌘⇧Z", or modifiers alone: "Shift", "⇧".
 * `nameOf`: how a key is written; `system`: another one than the reader's
 */
export function formatShortcut(
  shortcut: readonly string[],
  nameOf = (key: string) => key.toUpperCase(),
  system: OsPlatform = os
): string {
  // A phone's or an unknown system's keys have the names most keyboards have
  const symbols = keySymbols[system] ?? keySymbols.linux;
  const parts: string[] = [];
  let currentGroup: string[] = [];
  const endGroup = () => {
    parts.push(currentGroup.join(system === 'macos' ? '' : '+'));
    currentGroup = [];
  };

  for (const part of shortcut) {
    const key = part.toLowerCase();

    if (['ctrl', 'cmd', 'alt', 'shift', 'control'].includes(key)) {
      currentGroup.push(symbols?.[key] || key);
    } else {
      currentGroup.push(nameOf(part));
      endGroup();
    }
  }
  if (currentGroup.length > 0) endGroup();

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
 * group then reserves the tick column, so its labels line up */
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
