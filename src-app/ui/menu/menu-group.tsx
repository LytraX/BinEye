import { MenuGroupProps } from './types';

export function MenuGroup({ show = true, children }: MenuGroupProps) {
  // This component is never actually rendered - it's unwrapped by the parent menu
  if (!show) return null;
  return <>{children}</>;
}
