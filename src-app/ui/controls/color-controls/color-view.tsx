import { Box, BoxProps } from '@mui/joy';
import cc from 'classcat';
import { RGBAColor } from '@shared/domain/colors';
import styles from './color-view.module.scss';

interface ColorViewProps extends Omit<BoxProps, 'color'> {
  color: Omit<RGBAColor, 'alpha'>;
}

export function ColorView({ color, ...rest }: ColorViewProps) {
  return (
    <Box {...rest} className={styles.container}>
      <div
        className={styles.color}
        style={{ backgroundColor: `rgb(${color.r}, ${color.g}, ${color.b})` }}
      />
      <div className={cc([styles.color, styles.rgba])} data-export="checkerboard">
        <div
          style={{ backgroundColor: `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a / 255})` }}
        />
      </div>
    </Box>
  );
}
