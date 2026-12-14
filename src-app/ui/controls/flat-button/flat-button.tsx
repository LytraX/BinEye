/** A bar's button without a box: text, an icon, or both (the file row's) */
import type { ComponentPropsWithRef } from 'react';
import cc from 'classcat';
import styles from './flat-button.module.scss';

export type FlatButtonProps = Omit<ComponentPropsWithRef<'button'>, 'type'>;

export function FlatButton({ className, ...rest }: FlatButtonProps) {
  return <button type="button" className={cc([styles.button, className])} {...rest} />;
}
