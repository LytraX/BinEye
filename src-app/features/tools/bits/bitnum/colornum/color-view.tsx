import { RGBA } from '@domain/types';
import styles from './color-view.module.scss';
import cc from 'classcat';
import { Box, BoxProps } from '@mui/joy';

interface ColorRGBProps extends Omit<BoxProps, 'color'> {
  color: RGBA;
}

export function ColorView({ color, ...rest }: ColorRGBProps) {
  return (
    <Box {...rest} className={styles.container}>
      <div
        className={styles.color}
        style={{ backgroundColor: `rgb(${color.r}, ${color.g}, ${color.b})` }}
      />
      <div className={cc([styles.color, styles.rgba])}>
        <div
          style={{ backgroundColor: `rgba(${color.r}, ${color.g}, ${color.b}, ${color.a / 255})` }}
        />
      </div>
    </Box>
  );
}
