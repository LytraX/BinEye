/**
 * An input row's words: its port's type, and the size, the value or the items of what's wired in.
 */
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSecrets } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import { boundedHint, HoverHint, isCut } from '@ui/controls/hint-tooltip';
import type { NamedValue } from '@shared/tools/bitsmixer/projection/variables';
import { fromText, useNamedValue, valueText } from '@/bitsmixer/features/variables/named-values';
import { useWiredSource } from '../use-wired-source';
import { formatSize } from '@shared/utils/format-size';
import { isList } from '@shared/tools/bitsmixer/list-types';
import { useListFacts } from '@/bitsmixer/features/lists/use-list';
import { itemPreview, itemsWord } from '@/bitsmixer/features/lists/list-strip';
import { isScalar } from '@shared/tools/bitsmixer/value-text';
import { ScalarSummary } from '../scalar-value';
import { QUERY_OP } from '@shared/tools/bitsmixer/record/record-facts';
import { useRecordFacts } from '../record-facts';
import { imageText } from '@shared/tools/bitsmixer/image-text';
import { useImageFacts } from '@/bitsmixer/features/image/use-image-facts';
import { RecordChip } from '../record-in-view';
import { typeWords } from '@shared/tools/bitsmixer/type-words';
import styles from '../bm-node.module.scss';

function CoveredSize() {
  const { t } = useTranslation();
  return <span className={styles.inputSize}>{` · ${t('tools.bitsmixer.covered.word')}`}</span>;
}

/**
 * What's wired into an input, on its row after the port's type (from the wire's source: a pin's is
 * its hidden op's, `useWiredSource`): a record's format and items, an image's size and
 * format, a number's or a bool's value, else the value's size. A list says its count in place of the
 * type's words ("list · 12 numbers", `InputType`). Each reads the wired output itself: another
 * output than the source's first (Query's Values, its Count) by its own window.
 */
function InputSize({ nodeId, port }: { nodeId: string; port: string }) {
  const { source, result, value } = useWiredSource(nodeId, port);
  // A record: its format and items, the sizes on hover
  const isRecord = source?.type === 'record';
  const isQuery = useSheetStore(s => {
    const n = source ? s.nodes.find(x => x.id === source.resultId) : undefined;
    return n?.kind === 'op' && n.op === QUERY_OP;
  });
  const facts = useRecordFacts(
    isRecord ? source.resultId : null,
    isRecord,
    isQuery,
    // Its own output (Detect encoding's Candidates is its second)
    source && !source.first ? source.port : undefined
  );
  const isImage = source?.type === 'image';
  const image = useImageFacts(
    isImage ? source.resultId : null,
    source && !source.first ? source.port : undefined,
    isImage
  );
  if (source && result?.error && errorKind(result.error.key) === 'covered') return <CoveredSize />;
  if (!source || !result || result.error) return null;
  if (isRecord) {
    return facts ? (
      <>
        <span className={styles.inputSize}>{' · '}</span>
        <RecordChip facts={facts} className={styles.inputSize} />
      </>
    ) : null;
  }
  if (isImage) {
    return image ? <span className={styles.inputSize}>{` · ${imageText(image)}`}</span> : null;
  }
  if (!value) return null;
  if (isScalar(source.type)) {
    return value.head.length > 0 ? (
      <>
        <span className={styles.inputSize}>{' · '}</span>
        <ScalarSummary type={source.type} bytes={value.head} className={styles.inputScalar} />
      </>
    ) : null;
  }
  return (
    <span className={styles.inputSize}>
      {' · '}
      {value.size !== null ? formatSize(value.size) : `≥ ${formatSize(value.known)}`}
    </span>
  );
}

/** The variable that the port takes by name: its value, and where it's from */
function NamedText({ named }: { named: NamedValue }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { value } = named;
  const text = useSecrets(() => valueText(value));
  const hover = () => {
    const from = fromText(named);
    return ref.current && isCut(ref.current) ? `${boundedHint(text)}\n${from}` : from;
  };
  const hasText = !!value && 'text' in value && !!value.text;
  return (
    <span
      ref={ref}
      className={hasText ? styles.namedValue : styles.namedNone}
      data-bm-named-value={named.variable.name}
    >
      {text}
      <HoverHint kind="state" hint={hover} />
    </span>
  );
}

/**
 * An input row's type: the port's words ("text", "list of numbers"), or, with a list wired in, its
 * summary ("list · 12 numbers": the count, never bytes) as the list's strip says
 */
export function InputType({ nodeId, port, type }: { nodeId: string; port: string; type: string }) {
  const { t } = useTranslation();
  const { source, result } = useWiredSource(nodeId, port);
  const named = useNamedValue(nodeId, port);
  const old = result?.isOld ? styles.old : undefined;
  const wiredList = !!source && isList(source.type) && !!result && !result.error;
  const list = useListFacts(
    source?.resultId ?? '',
    source && !source.first ? source.port : undefined,
    wiredList
  );
  if (named) return <NamedText named={named} />;
  if (wiredList && list.state === 'value') {
    const { info, first } = list.facts;
    const words = t('tools.bitsmixer.list.summary', {
      items: itemsWord(t, info.item, info.count),
    });
    return (
      <span data-bm-input-list={info.count} className={old}>
        {first && info.item === 'image' ? `${words} · ${itemPreview(t, info.item, first)}` : words}
      </span>
    );
  }
  return (
    <>
      {typeWords(t as never, type)}
      {!isList(type) && (
        <span className={old}>
          <InputSize nodeId={nodeId} port={port} />
        </span>
      )}
    </>
  );
}
