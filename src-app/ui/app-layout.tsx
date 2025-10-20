import { useLocation, Outlet } from 'react-router';
import { AnimatePresence } from 'framer-motion';
import { isVSCode } from '@utils/system';
import { SideBar } from '@features/side-bar';
import { Root } from './root';

export function AppLayout() {
  const location = useLocation();

  return (
    <AnimatePresence initial={false}>
      <Root>
        {!isVSCode && <SideBar />}
        <Outlet key={location.key} />
      </Root>
    </AnimatePresence>
  );
}
