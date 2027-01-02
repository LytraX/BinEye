/** A name or a value in a row of a table, with what is offered for it */
import { useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import cc from 'classcat';
import { LuChevronDown } from 'react-icons/lu';
import { InlineField, type InlineFieldHandle } from '@ui/controls/inline-field/inline-field';
import { CompletionMenu } from '@/bitsmixer/features/completion/completion-menu';
import { useNameOffers } from '@/bitsmixer/features/completion/use-name-offers';
import { useSuggestions } from '@/bitsmixer/features/completion/use-suggestions';
import { historyTyping } from '@/bitsmixer/stores/history';
import styles from './rows.module.scss';

const NOTHING = (): readonly string[] => [];

interface TableCellProps {
  value: string;
  label: string;
  placeholder?: string;
  isValue?: boolean;
  /** Read and not typed in */
  locked?: boolean;
  multiline?: boolean;
  view?: (line: string) => ReactNode;
  offers?: (typed: string) => readonly string[];
  marksFirst?: boolean;
  /** A text that takes the document's variables by name */
  takesNames?: boolean;
  check?: (text: string) => string | null;
  onDraft?: (problem: string | null) => void;
  onText?: (text: string) => void;
  /** Asked after the lists: true when the key was for something beside the field */
  onKey?: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  onLeave?: () => void;
  /** What is typed is sent at a pause; without it only once the field is left */
  sendsTyping?: boolean;
  fieldRef?: Ref<InlineFieldHandle>;
  editRequest?: number;
  onChange: (text: string) => void;
}

export function TableCell({
  value,
  label,
  placeholder = label,
  isValue = false,
  locked,
  multiline,
  view,
  offers = NOTHING,
  marksFirst = false,
  takesNames = false,
  check,
  onDraft,
  onText,
  onKey,
  onLeave,
  sendsTyping = true,
  fieldRef,
  editRequest,
  onChange,
}: TableCellProps) {
  const own = useRef<InlineFieldHandle>(null);
  const list = useSuggestions(offers, text => own.current?.take(text), { marksFirst });
  const names = useNameOffers();
  const anchor = own.current?.area;
  const hasOffers = offers('').length > 0;
  return (
    <div
      className={cc([styles.cell, isValue && styles.valueCell, hasOffers && styles.offering])}
      data-row-cell={isValue ? 'value' : 'name'}
    >
      <InlineField
        handleRef={handle => {
          own.current = handle;
          if (typeof fieldRef === 'function') fieldRef(handle);
          else if (fieldRef) fieldRef.current = handle;
        }}
        value={value}
        label={label}
        placeholder={placeholder}
        disabled={locked}
        multiline={multiline}
        view={view}
        check={check}
        onDraft={onDraft}
        editRequest={editRequest}
        onText={text => {
          onText?.(text);
          const area = own.current?.area;
          if (takesNames && area && names.onText(area)) list.close();
          else list.onText(text);
        }}
        onKey={event => names.onKey(event) || list.onKey(event) || !!onKey?.(event)}
        onLeave={() => {
          list.close();
          names.close();
          onLeave?.();
        }}
        onTyping={sendsTyping ? historyTyping : undefined}
        onChange={onChange}
      />
      {hasOffers && (
        // The keys have Arrow down for it
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          className={styles.offersButton}
          data-bm-request-offer
          // The focus is the field's: the list closes once it goes
          onMouseDown={e => {
            e.preventDefault();
            own.current?.area?.focus({ preventScroll: true });
          }}
          onClick={list.toggleAll}
        >
          <LuChevronDown aria-hidden />
        </button>
      )}
      {list.isOpen && anchor && (
        <CompletionMenu
          options={list.options.map(text => ({ label: text, insert: text }))}
          active={list.active}
          typed={list.typed.trim()}
          anchor={anchor}
          data={{ 'data-bm-request-offers': true }}
          setActive={list.setActive}
          onPick={list.pick}
          onClose={list.close}
        />
      )}
      {names.menu}
    </div>
  );
}
