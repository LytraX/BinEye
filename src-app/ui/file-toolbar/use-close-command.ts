/** The Mac app's menu item *Close*: what the row's close button does, with what is being typed */
import { useEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useMenuCommand } from '@ui/app-menu';
import { commitTypedInPlace } from '@ui/controls/uncommitted';
import { modalOpen } from '@ui/modal-open';
import { isHTMLElement } from '@ui/owner-window';

export function useCloseCommand(
  row: RefObject<HTMLElement | null>,
  close: { onClick: () => void; disabled?: boolean }
): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  const run = () => {
    const { activeElement } = document;
    // What was typed can be the first change, which the row knows of once it's drawn again: at once,
    // for React puts off what an event of the host's changes
    flushSync(() => commitTypedInPlace(isHTMLElement(activeElement) ? activeElement : null));
    setTimeout(() => {
      if (!latest.current.disabled && !modalOpen()) latest.current.onClick();
    });
  };
  useMenuCommand('close', run, { disabled: close.disabled, where: row });
}
