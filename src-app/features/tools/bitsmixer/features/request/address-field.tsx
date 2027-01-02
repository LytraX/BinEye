/** A Request's method and its address, on the node and in the sidebar alike */
import { type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { REQUEST_METHODS, type RequestFields } from '@shared/tools/bitsmixer/projection/request';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { RowChoice } from '@/bitsmixer/features/tree/row-parts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useFilledAddress } from '@/bitsmixer/features/variables/named-values';
import { dropsWire } from './drops-wire';
import { SlotText } from './slot-text';
import styles from './request.module.scss';

const K = 'tools.bitsmixer.nodes.request';

interface AddressFieldProps {
  node: RequestNode;
  isWired: boolean;
  /** Its height at most, in rows */
  most: number;
  width: number;
  areaRef?: React.RefObject<HTMLTextAreaElement | null>;
  methodRef?: Ref<HTMLSpanElement>;
}

export function AddressField({
  node,
  isWired,
  most,
  width,
  areaRef,
  methodRef,
}: AddressFieldProps) {
  const { t } = useTranslation();
  const { id, method, address } = node;
  const filled = useFilledAddress(node);
  const change = (fields: Partial<RequestFields>) =>
    useSheetStore.getState().editRequest(id, fields);
  return (
    <div className={styles.address}>
      <span ref={methodRef} className={styles.method}>
        <RowChoice
          label={method}
          choices={REQUEST_METHODS.map(value => ({ value, label: value }))}
          current={REQUEST_METHODS.find(known => known === method) ?? null}
          ariaLabel={`${t(`${K}.method`)}: ${method}`}
          data="request-method"
          onPick={value => change({ method: value })}
        />
      </span>
      {isWired ? (
        <span className={styles.addressWired}>{t(`${K}.addressWired`)}</span>
      ) : (
        <SlotText
          areaRef={areaRef}
          data={{ 'data-bm-request-address': id }}
          text={address}
          label={t(`${K}.address`)}
          placeholder={t(`${K}.addressPlaceholder`)}
          most={most}
          width={width}
          filled={filled}
          dropsWire={text => dropsWire(id, () => ({ address: text }))}
          onChange={text => change({ address: text })}
        />
      )}
    </div>
  );
}
