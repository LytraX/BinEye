import { PropsWithChildren } from 'react';
// import { IoMdEye } from 'react-icons/io';
import {
  ButtonGroup,
  // Dropdown,
  // Input,
  // Menu,
  // MenuButton,
  // MenuItem
} from '@mui/joy';
import styles from './num-toolbar.module.scss';

interface NumToolbarProps {
  focused: boolean;
}

export function NumToolbar({ focused, children }: PropsWithChildren<NumToolbarProps>) {
  // const handlePointerDownPropagation = (e: React.PointerEvent) => {
  //   e.preventDefault();
  //   e.stopPropagation();
  // };

  return (
    <div className={styles.container}>
      <ButtonGroup
        sx={{ visibility: focused ? 'visible' : 'hidden' }}
        className={styles.operationalButtons}
      >
        {children}
      </ButtonGroup>
      {/* <Dropdown>
        <MenuButton
          sx={{
            color: '#b4b4b4',
          }}
          onPointerDown={handlePointerDownPropagation}
        >
          <IoMdEye />
        </MenuButton>
        <Menu size="sm">
          <MenuItem sx={{ py: 0, minHeight: 'auto' }} onPointerDown={handlePointerDownPropagation}>
            Add item
          </MenuItem>
        </Menu>
      </Dropdown> */}
    </div>
  );
}
