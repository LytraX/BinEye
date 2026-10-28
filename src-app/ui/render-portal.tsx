import { PropsWithChildren } from 'react';
import { createPortal } from 'react-dom';

interface RenderPortalProps {
  /**
   * Where the children go: `undefined` renders them in place; `null` is a portal target not
   * attached yet, and renders nothing until it is (so they never mount in place, then move)
   */
  target?: HTMLElement | null;
}

export function RenderPortal({ target, children }: PropsWithChildren<RenderPortalProps>) {
  if (target === undefined) {
    return children;
  }

  return target ? createPortal(children, target) : null;
}
