import { EdgeField, type EdgeFieldProps } from '../edge-field/edge-field';
import styles from './exact-number-field.module.scss';

type Props = Pick<
  EdgeFieldProps,
  | 'text'
  | 'label'
  | 'placeholder'
  | 'check'
  | 'disabled'
  | 'onConfirm'
  | 'onTyping'
  | 'onDraft'
  | 'editRequest'
>;

/** A numeric field for protocols that store the exact spelling of the number. */
export function ExactNumberField(props: Props) {
  return (
    <div className={styles.number}>
      <EdgeField
        {...props}
        lines={false}
        className={styles.digits}
        chips={() => null}
        frameProps={{ 'data-exact-number': true }}
      />
    </div>
  );
}
