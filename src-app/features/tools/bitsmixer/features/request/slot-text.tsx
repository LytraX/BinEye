/**
 * A text of a Request with `{{name}}` in it, typed in the edge's frame as a Template's is
 * (nodes/template-editor.tsx), or `fills`, on the face an Input has in the sidebar: the names coloured, a pause in typing sends the text, and a text that
 * would take a wired name away waits until the field is left.
 */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import cc from 'classcat';
import { requestSlots } from '@shared/tools/bitsmixer/projection/request-slots';
import { defaultEnter, joinLineEnds, splitLineEnds } from '@shared/tools/bitsmixer/line-ends';
import { boundedHint, HoverHint } from '@ui/controls/hint-tooltip';
import { EdgeFrame } from '@ui/controls/edge-frame/edge-frame';
import { useUncommitted } from '@ui/controls/uncommitted';
import { useNameOffers } from '@/bitsmixer/features/completion/use-name-offers';
import { EditorTextArea } from '@/bitsmixer/features/input-editor/text-area';
import { useLineEndsEdit } from '@/bitsmixer/features/input-editor/use-line-ends-edit';
import editorStyles from '@/bitsmixer/features/input-editor/input-editor.module.scss';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import { HEX_COLORS } from '@/bitsmixer/features/hex/hex-render';
import { finishHistoryTyping, historyTyping } from '@/bitsmixer/stores/history';
import styles from './request.module.scss';

/** The text with its names in the colour of a value that goes in */
export function slotMarks(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { start, end } of requestSlots(text)) {
    parts.push(text.slice(at, start));
    parts.push(
      <span key={start} className={nodeStyles.templateSlot}>
        {text.slice(start, end)}
      </span>
    );
    at = end;
  }
  return parts.length ? [...parts, text.slice(at)] : text;
}

const LINE = 17;
const PAD = 8;

export interface SlotTextProps {
  text: string;
  label: string;
  placeholder?: string;
  /** Line breaks are part of the text; without it a pasted one is left out and Enter ends typing */
  lines?: boolean;
  /** How many rows it grows to with its text, then it scrolls */
  most?: number;
  /** As high as its place, and drawn as an Input's text */
  fills?: boolean;
  /** Its place's width: another one wraps the text anew */
  width?: number;
  /** The box's hover while it isn't typed in: the text with its names filled in */
  filled?: string | null;
  /** Whether a text takes away a name that has a wire */
  dropsWire: (text: string) => boolean;
  onChange: (text: string) => void;
  areaRef?: React.RefObject<HTMLTextAreaElement | null>;
  data: Record<`data-${string}`, string | boolean>;
}

export function SlotText({
  text,
  label,
  placeholder,
  lines = false,
  most = 1,
  fills = false,
  width,
  filled,
  dropsWire,
  onChange,
  areaRef,
  data,
}: SlotTextProps) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = areaRef ?? own;
  const [isEditing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [over, setOver] = useState(text);
  // Changed from elsewhere, by an undo or the table: what was typed over the old one goes
  if (over !== text) {
    setOver(text);
    if (draft !== null && draft !== text) setDraft(null);
  }
  const shown = draft ?? text;
  useUncommitted(isEditing && shown !== text);
  const names = useNameOffers();
  const split = useMemo(() => splitLineEnds(shown), [shown]);
  const editEnds = useLineEndsEdit(ref, split.text, split.ends);
  const [grown, setGrown] = useState(LINE + PAD);

  useLayoutEffect(() => {
    const area = ref.current;
    if (fills || !area) return;
    const was = area.style.height;
    area.style.height = '0';
    const needed = area.scrollHeight;
    area.style.height = was;
    setGrown(Math.min(Math.max(needed, LINE + PAD), most * LINE + PAD));
  }, [ref, fills, most, width, split.text]);

  const rows: CSSProperties & Record<'--rows', number> = { '--rows': most };

  const change = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const ends = editEnds(split.text, split.ends, e, defaultEnter(split.ends));
    const typed = joinLineEnds(e.target.value, ends);
    const next = lines ? typed : typed.replace(/\s*[\r\n]+\s*/g, '');
    setDraft(next);
    historyTyping(e.target, () => {
      if (!dropsWire(next)) onChange(next);
    });
    names.onText(e.target);
  };
  const leave = () => {
    names.close();
    const area = ref.current;
    if (draft !== null) {
      if (draft !== text) onChange(draft);
      setDraft(null);
    }
    if (area) {
      finishHistoryTyping(area);
      area.scrollTop = 0;
    }
    setEditing(false);
  };

  const area = (
    <EditorTextArea
      areaRef={ref}
      data={data}
      style={{ height: fills ? '100%' : grown }}
      text={split.text}
      placeholder={placeholder}
      ariaLabel={label}
      layer={slotMarks(split.text)}
      onChange={change}
      onKeyDown={e => {
        if (names.onKey(e)) return;
        if (lines || e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        ref.current?.blur();
      }}
      onEscape={() => ref.current?.blur()}
      onFocus={() => setEditing(true)}
      onBlur={leave}
    />
  );
  if (fills)
    return (
      <div
        className={cc([
          styles.face,
          editorStyles.face,
          editorStyles.textEditor,
          isEditing && editorStyles.faceEditing,
        ])}
        style={{ backgroundColor: HEX_COLORS.view }}
      >
        {area}
        {names.menu}
      </div>
    );
  return (
    <div className={styles.slotText} style={rows} onMouseDown={e => e.stopPropagation()}>
      <EdgeFrame editing={isEditing} hoverable className={isEditing ? undefined : styles.resting}>
        {area}
      </EdgeFrame>
      {filled && !isEditing && <HoverHint kind="state" hint={() => boundedHint(filled)} />}
      {names.menu}
    </div>
  );
}
