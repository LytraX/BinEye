import { hintProps } from '@ui/controls/hint-tooltip';
import React from 'react';
import { Button, IconButton } from '@mui/joy';
import { LuPlus as AddIcon, LuX as RemoveIcon } from 'react-icons/lu';
import { useTranslation } from '@i18n';
import { BIT_RANGE_MAX_END, type BitRange } from '@shared/format/words';
import { CompactNumberInput } from '../compact-number/compact-number-input';
import styles from './bit-range-selector.module.scss';

/** What a row edits: its start or its length */
export type BitRangeEdit = Partial<Pick<BitRange, 'start' | 'length'>>;

/** An element per range, for its output dot to anchor to; keyed by range id */
export type RangeAnchors = ReadonlyMap<string, React.RefObject<HTMLDivElement | null>>;

interface BitRangeSelectorProps {
  ranges: readonly BitRange[];
  /** Whether the input has a value; without one the rows stay editable, with a hint below */
  hasInput: boolean;
  /** Each range's anchor, placed at the right edge at its row's height */
  rangeAnchors: RangeAnchors;
  /** Space on the right for the output labels (px) */
  paddingRight?: number;
  onChange: (rangeId: string, edit: BitRangeEdit) => void;
  onRemove: (rangeId: string) => void;
  onAdd: () => void;
}

interface RangeRowProps {
  range: BitRange;
  anchorRef?: React.RefObject<HTMLDivElement | null>;
  removeLabel: string;
  onChange: (rangeId: string, edit: BitRangeEdit) => void;
  onRemove: (rangeId: string) => void;
}

// Start and length are below 1024 + 1, so a 16-bit unsigned input holds them; the store clamps
// what is typed to the limits
const FIELD_BITS = 16;

function RangeRow({ range, anchorRef, removeLabel, onChange, onRemove }: RangeRowProps) {
  return (
    <div className={styles.row}>
      <div className={styles.field}>
        <CompactNumberInput
          type="integer"
          base={10}
          bits={FIELD_BITS}
          signed={false}
          intValue={BigInt(range.start)}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth="100%"
          // Spin: Up/Down, Shift by 8, and the wheel while it's typed; within the
          // limits the store clamps to (clampBitRange)
          spin={{ min: 0, max: BIT_RANGE_MAX_END - 1, bigStep: 8 }}
          onChange={value => onChange(range.id, { start: Number(value) })}
        />
      </div>
      <div className={styles.field}>
        <CompactNumberInput
          type="integer"
          base={10}
          bits={FIELD_BITS}
          signed={false}
          intValue={BigInt(range.length)}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth="100%"
          spin={{ min: 1, max: BIT_RANGE_MAX_END - range.start, bigStep: 8 }}
          onChange={value => onChange(range.id, { length: Number(value) })}
        />
      </div>
      <IconButton
        size="sm"
        variant="plain"
        color="neutral"
        aria-label={removeLabel}
        {...hintProps({ help: removeLabel })}
        data-export="skip"
        onClick={() => onRemove(range.id)}
      >
        <RemoveIcon />
      </IconButton>
      {/* Where the range's output dot goes: the row's vertical centre */}
      <div ref={anchorRef} className={styles.dotAnchor} />
    </div>
  );
}

function BitRangeSelectorComponent({
  ranges,
  hasInput,
  rangeAnchors,
  paddingRight,
  onChange,
  onRemove,
  onAdd,
}: BitRangeSelectorProps) {
  const { t } = useTranslation();
  const removeLabel = t('controls.bitRange.removeRange');

  return (
    <div className={styles.container} style={{ paddingRight }}>
      {ranges.length > 0 && (
        <div className={styles.columns}>
          <span className={styles.columnTitle}>{t('controls.bitRange.start')}</span>
          <span className={styles.columnTitle}>{t('controls.bitRange.length')}</span>
        </div>
      )}
      {ranges.map(range => (
        <RangeRow
          key={range.id}
          range={range}
          anchorRef={rangeAnchors.get(range.id)}
          removeLabel={removeLabel}
          onChange={onChange}
          onRemove={onRemove}
        />
      ))}
      <div className={styles.actions}>
        <Button
          size="sm"
          variant="soft"
          color="neutral"
          startDecorator={<AddIcon />}
          data-export="skip"
          onClick={onAdd}
        >
          {t('controls.bitRange.addRange')}
        </Button>
      </div>
      {!hasInput && (
        <div className={styles.emptyState}>
          <span className={styles.emptyText}>{t('controls.bitRange.noInput')}</span>
        </div>
      )}
    </div>
  );
}

export const BitRangeSelector = React.memo(BitRangeSelectorComponent);
