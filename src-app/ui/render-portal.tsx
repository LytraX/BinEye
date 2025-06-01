import { PropsWithChildren } from 'react';
import { createPortal } from 'react-dom';

interface RenderPortalProps {
  portalRef?: React.RefObject<HTMLDivElement | null>;
}

export function RenderPortal({
  portalRef,
  children,
}: PropsWithChildren<RenderPortalProps>) {
  if (portalRef && portalRef.current) {
    return createPortal(children, portalRef.current);
  }

  return children;
}
