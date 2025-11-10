import { ButtonGroup, IconButton } from '@mui/joy';
import { CgMathPlus, CgMathMinus } from 'react-icons/cg';
import styles from './dynamic-connection-spinner.module.scss';

interface DynamicConnectionSpinnerProps {
  onIncrease?: () => void;
  onDecrease?: () => void;
}

export function DynamicConnectionSpinner({
  onIncrease,
  onDecrease,
}: DynamicConnectionSpinnerProps) {
  return (
    <div className={styles.root}>
      <ButtonGroup
        variant="soft"
        size="sm"
        color="primary"
        sx={{
          borderColor: 'var(--calculator-node-accent-color)',
          borderWidth: '1px',
          borderStyle: 'solid',
          borderRadius: 4,
          '& button': {
            '--IconButton-size': '16px',
            '--ButtonGroup-separatorColor': 'transparent',
            fontSize: '0.75rem',
            backgroundColor: 'var(--calculator-node-background-color)',
          },
        }}
      >
        <IconButton size="sm" onClick={onDecrease}>
          <CgMathMinus />
        </IconButton>
        <IconButton size="sm" onClick={onIncrease}>
          <CgMathPlus />
        </IconButton>
      </ButtonGroup>
    </div>
  );
}
