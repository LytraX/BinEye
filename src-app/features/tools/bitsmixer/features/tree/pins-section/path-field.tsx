/**
 * A pin's path, edited in place and checked by the engine's parser as it's typed; on a list, the
 * item's index.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPencil } from 'react-icons/lu';
import cc from 'classcat';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { TreePin } from '@shared/tools/bitsmixer/projection/sheet';
import { listIndexOf } from '@shared/tools/bitsmixer/projection/list-index';
import { usePathCheck } from '../use-path-check';
import styles from '../pins.module.scss';
import { useUncommitted } from '@ui/controls/uncommitted';

/**
 * The path, edited in place; red with its bad character marked while the engine refuses it. A
 * small pencil on hover says it's editable; a click anywhere on the path edits it
 */
export function PathField({ tree, pin, xml }: { tree: string; pin: TreePin; xml?: boolean }) {
  const { t } = useTranslation();
  const draft = usePinDrafts(s => (s.drafts[tree]?.pin === pin.id ? s.drafts[tree].text : null));
  const check = usePathCheck(tree, pin.id);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const text = draft ?? pin.path;
  useUncommitted(editing && draft !== null && draft !== pin.path);

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  // A valid draft goes in at once: the pin keeps its last good path only while it's refused
  useEffect(() => {
    if (check.state === 'valid' && draft !== null && check.text === draft && draft !== pin.path) {
      useSheetStore.getState().updatePin(tree, pin.id, { path: draft });
    }
  }, [check, draft, pin.path, pin.id, tree]);

  const setDraft = (v: string | null) =>
    usePinDrafts
      .getState()
      .setDraft(
        tree,
        v === null ? null : { pin: pin.id, text: v, language: xml ? 'xpath' : 'jsonpath' }
      );
  const done = () => {
    setEditing(false);
    // A refused draft stays (red) until it's fixed or Escape drops it
    if (draft !== null && (draft === pin.path || check.state === 'valid')) setDraft(null);
  };

  const invalid = check.state === 'invalid' && check.text === text;
  const at = invalid ? Math.max(0, check.position - 1) : -1;
  const chars = [...text];
  const hint = () =>
    check.state === 'invalid' ? errorText({ key: check.key, values: check.values }) : null;
  return (
    <span
      data-node-control
      className={cc([styles.path, invalid && styles.pathBad, editing && styles.pathEditing])}
      data-bm-pin-path={pin.id}
      aria-invalid={invalid}
      onMouseDown={e => e.stopPropagation()}
      onClick={() => setEditing(true)}
    >
      {editing ? (
        <input
          ref={input}
          data-while-editing
          className={styles.pathInput}
          value={text}
          spellCheck={false}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter') done();
            if (e.key === 'Escape') {
              setDraft(null);
              setEditing(false);
            }
          }}
          onBlur={done}
        />
      ) : (
        <span className={styles.pathText}>
          {invalid ? (
            <>
              {chars.slice(0, at).join('')}
              <span className={styles.pathMark} data-bm-pin-mark>
                {chars[at] ?? ' '}
              </span>
              {chars.slice(at + 1).join('')}
            </>
          ) : (
            text
          )}
        </span>
      )}
      {!editing && <LuPencil className={styles.pathPencil} aria-hidden data-bm-pin-pencil />}
      {invalid && <HoverHint kind="state" hint={hint} />}
      {!invalid && !editing && (
        <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.tree.pins.pathHint')} />
      )}
    </span>
  );
}

/**
 * A list pin's path: the item's index in brackets, `[8]`, edited in place as a
 * record pin's path is (the pencil on hover, a click to edit). Checked here, not by the engine: an
 * index or nothing. A good one goes in at once; a bad one stays red until it's fixed or Escape
 * drops it
 */
export function IndexField({ tree, pin }: { tree: string; pin: TreePin }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const text = draft ?? pin.path;
  useUncommitted(editing && draft !== null && draft !== pin.path);
  const invalid = listIndexOf(text) === null;

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  const change = (v: string) => {
    setDraft(v);
    if (listIndexOf(v) !== null && v.trim() !== pin.path) {
      useSheetStore.getState().updatePin(tree, pin.id, { path: v.trim() });
    }
  };
  const done = () => {
    setEditing(false);
    if (draft !== null && listIndexOf(draft) !== null) setDraft(null);
  };
  const indexHint = () =>
    invalid
      ? t('tools.bitsmixer.nodes.tree.pins.indexBad')
      : t('tools.bitsmixer.nodes.tree.pins.indexHint');
  return (
    <span
      data-node-control
      className={cc([styles.path, invalid && styles.pathBad, editing && styles.pathEditing])}
      data-bm-pin-path={pin.id}
      aria-invalid={invalid}
      onMouseDown={e => e.stopPropagation()}
      onClick={() => setEditing(true)}
    >
      {editing ? (
        <input
          ref={input}
          data-while-editing
          className={styles.pathInput}
          value={text}
          spellCheck={false}
          onChange={e => change(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter') done();
            if (e.key === 'Escape') {
              setDraft(null);
              setEditing(false);
            }
          }}
          onBlur={done}
        />
      ) : (
        <span className={styles.pathText}>{text}</span>
      )}
      {!editing && <LuPencil className={styles.pathPencil} aria-hidden data-bm-pin-pencil />}
      {!editing && (
        <HoverHint kind="both" stateHint={() => (invalid ? indexHint() : null)} hint={indexHint} />
      )}
    </span>
  );
}
