import { useLocation, Outlet } from 'react-router';
import { AnimatePresence } from 'framer-motion';
import { Root } from './root';
import { SideBar } from '@features/side-bar';

export function AppLayout() {
  const location = useLocation();

  return (
    <AnimatePresence initial={false}>
      <Root>
        <SideBar />
        <Outlet key={location.key} />
      </Root>
    </AnimatePresence>
  );
}
