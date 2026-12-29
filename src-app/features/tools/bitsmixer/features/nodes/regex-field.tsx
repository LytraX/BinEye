/**
 * A regex op's pattern (UI.md, "The regex ops"): the `regex` control. One line of
 * monospace in the edge's frame, as the Query node's field (query-field.tsx), typed live.
 *
 * - **Typed live:** a text becomes the parameter a moment after the last key (COMMIT_MS), Enter
 *   at once; Escape puts the parameter's text back. The sheet's keys never see what's typed.
 * - **A pattern RE2 refuses** is the node's error. Its character (the error's `at`) is underlined
 *   in the field, as the Query field underlines a syntax error, and the message is under it.
 * - **Templates:** a quiet button opens the menu of templates (src-shared/regex/templates.json),
 *   grouped (comments, data); a click fills in the pattern and the op's flags (Ignore case,
 *   Multi-line, Dot matches newline), which the user sees and can edit. Each template's hover says
 *   what it finds and where it's simpler than its format's spec.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuWand } from 'react-icons/lu';
import cc from 'classcat';
import { Popover } from '@ui/popover/popover';
import { EdgeFrame } from '@ui/controls/edge-frame/edge-frame';
import { HoverHint } from '@ui/controls/hint-tooltip';
import {
  REGEX_FLAGS,
  templatesFor,
  type RegexTemplate,
} from '@shared/tools/bitsmixer/regex-templates';
import { errorText, specOf } from '@shared/tools/bitsmixer/ops';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import styles from './regex-field.module.scss';
import { ownerDocumentOf } from '@ui/owner-window';
import { useUncommitted } from '@ui/controls/uncommitted';

/** How long after the last key the text becomes the parameter */
const COMMIT_MS = 160;

/** The errors that point at a character of the pattern (text/regex.h's names) */
const POINTED = new Set([
  'backreference',
  'lookaround',
  'badEscape',
  'badCharClass',
  'badCharRange',
  'missingBracket',
  'missingParen',
  'unexpectedParen',
  'trailingBackslash',
  'repeatArgument',
  'repeatSize',
  'repeatOp',
  'badPerlOp',
  'badNamedCapture',
  'byteChar',
]);

/** The pattern's error, when the node has one about it: its message and its character (0-based) */
function usePatternError(nodeId: string, opId: string, param: string) {
  // The node's error: its status's, or its result's (a run that ended in it)
  const error = useEngineStore(s => {
    const st = s.status[nodeId];
    return st?.state === 'error' ? st.error : s.results[nodeId]?.error;
  });
  if (!error || param !== 'pattern') return null;
  const prefix = `${opId}.errors.`;
  if (!error.key.startsWith(prefix)) return null;
  const name = error.key.slice(prefix.length);
  if (!POINTED.has(name) && name !== 'patternEmpty' && name !== 'patternTooLarge') return null;
  const at = Number(error.values.at);
  return {
    message: errorText(error),
    at: POINTED.has(name) && Number.isInteger(at) && at > 0 ? at - 1 : null,
  };
}

/**
 * A pattern that isn't an op node's parameter (a Check row's *matches regex*): where it's
 * stored, how a text and a template's flags are put there, and the hidden op whose error it shows
 */
export interface RegexBinding {
  commit(text: string): void;
  flags(flags: Record<string, boolean>): void;
  /** The engine node that runs the pattern (its error marks the field) */
  errorNode: string;
}

export function RegexField({
  nodeId,
  opId,
  param,
  value,
  label,
  bind,
  disabled = false,
}: {
  nodeId: string;
  opId: string;
  param: string;
  value: string;
  label: string;
  bind?: RegexBinding;
  /** Shown, not edited: the pattern is set elsewhere; nothing commits, the templates are off */
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(value);
  const [edited, setEdited] = useState(false);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const escaping = useRef(false);
  const error = usePatternError(bind?.errorNode ?? nodeId, opId, param);
  // The node runs on bytes: each byte a character, the text-only templates left out
  const bytesIn = useSheetStore(s => {
    if (bind) return false;
    const e = s.edges.find(x => x.to.node === nodeId && x.to.port === 'in');
    if (!e) return false;
    const type = outputTypeOf(s, e.from);
    return (itemOf(type) ?? type) === 'bytes';
  });

  // The parameter changed elsewhere (a template, undo, another view): the field follows it
  useEffect(() => {
    if (!edited) setText(value);
  }, [value, edited]);
  // Written: from here on it follows again, also what another writes while the focus stays
  useEffect(() => {
    if (edited && text === value) setEdited(false);
  }, [edited, text, value]);

  const [committed, setCommitted] = useState<string | null>(null);
  useUncommitted(focused && edited && text !== committed);
  const commit = (next: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (disabled) return;
    setCommitted(next);
    if (bind) {
      if (next !== value) bind.commit(next);
      return;
    }
    if (next !== storedParam(nodeId, param)) useSheetStore.getState().setParam(nodeId, param, next);
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  const syncScroll = () => {
    if (mirrorRef.current && inputRef.current) {
      mirrorRef.current.scrollLeft = inputRef.current.scrollLeft;
    }
  };
  useLayoutEffect(syncScroll);

  const pick = (tp: RegexTemplate) => {
    if (disabled) return;
    if (bind) {
      bind.flags(Object.fromEntries(REGEX_FLAGS.map(f => [f, !!tp.flags[f]])));
      setEdited(false);
      setText(tp.pattern);
      bind.commit(tp.pattern);
      return;
    }
    const store = useSheetStore.getState();
    // The op's own flags: each one the template's, or off
    const spec = specOf(opId);
    for (const flag of REGEX_FLAGS) {
      if (spec?.params.some(p => p.id === flag)) store.setParam(nodeId, flag, !!tp.flags[flag]);
    }
    setEdited(false);
    setText(tp.pattern);
    store.setParam(nodeId, param, tp.pattern);
  };

  // The error's character is marked while the field shows the text the engine refused
  const marked = error && error.at !== null && text === value ? error.at : null;
  const chars = [...text];

  return (
    <div className={styles.root} data-bm-regex-field={nodeId}>
      <EdgeFrame
        className={styles.frame}
        editing={focused}
        hoverable
        error={error !== null && text === value}
        data-bm-regex-frame
      >
        <div className={styles.box}>
          <div ref={mirrorRef} className={styles.mirror} aria-hidden>
            {marked !== null ? (
              <>
                {chars.slice(0, marked).join('')}
                <span className={styles.mark} data-bm-regex-mark={marked + 1}>
                  {chars[marked] ?? ' '}
                </span>
                {chars.slice(marked + 1).join('')}
              </>
            ) : (
              text
            )}
          </div>
          <input
            ref={inputRef}
            className={styles.input}
            value={text}
            spellCheck={false}
            autoComplete="off"
            aria-label={label}
            aria-invalid={error !== null}
            readOnly={disabled}
            aria-disabled={disabled || undefined}
            placeholder={t('tools.bitsmixer.nodes.regex.placeholder')}
            data-bm-regex-input={nodeId}
            onMouseDown={e => e.stopPropagation()}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              // Only what was typed since: the value may have changed under the rest
              if (!escaping.current && edited && text !== committed) commit(text);
              setEdited(false);
            }}
            onScroll={syncScroll}
            onChange={e => {
              const next = e.target.value;
              setText(next);
              setEdited(true);
              setCommitted(null);
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => commit(next), COMMIT_MS);
            }}
            onKeyDown={e => {
              e.stopPropagation();
              if (e.key === 'Escape') {
                e.preventDefault();
                escaping.current = true;
                if (timer.current) clearTimeout(timer.current);
                setEdited(false);
                setText(value);
                inputRef.current?.blur();
                escaping.current = false;
              } else if (e.key === 'Enter') {
                e.preventDefault();
                inputRef.current?.blur();
              }
            }}
            onKeyUp={syncScroll}
          />
        </div>
        <RegexTemplates onPick={pick} bytes={bytesIn} disabled={disabled} />
      </EdgeFrame>
      {error && text === value && (
        <div className={styles.status} data-bm-regex-status>
          {error.message}
        </div>
      )}
    </div>
  );
}

function storedParam(nodeId: string, param: string): unknown {
  const n = useSheetStore.getState().nodes.find(x => x.id === nodeId);
  return n?.kind === 'op' || n?.kind === 'chain' ? n.params[param] : undefined;
}

/** The templates' menu: a quiet button at the field's end, a popover above the canvas */
function RegexTemplates({
  onPick,
  bytes,
  disabled = false,
}: {
  onPick: (tp: RegexTemplate) => void;
  bytes: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  // On bytes, not the text-only ones
  const all = templatesFor(bytes);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target || panelRef.current?.contains(target) || buttonRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    // The document the button is in: drawn in another window, the presses are there
    const doc = ownerDocumentOf(buttonRef.current);
    doc.addEventListener('pointerdown', onDown, true);
    return () => doc.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const pick = (i: number) => {
    setOpen(false);
    onPick(all[i]);
  };

  const flagWords = (tp: RegexTemplate) => {
    const on = REGEX_FLAGS.filter(f => tp.flags[f]);
    return on.length
      ? t('tools.bitsmixer.nodes.regex.templates.flags', {
          flags: on.map(f => t(`tools.bitsmixer.nodes.regex.templates.flag.${f}`)).join(', '),
        })
      : '';
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={cc([styles.templatesButton, open && styles.templatesButtonOpen])}
        aria-label={t('tools.bitsmixer.nodes.regex.templates.button')}
        aria-expanded={open}
        disabled={disabled}
        data-bm-regex-templates-button
        onMouseDown={e => e.stopPropagation()}
        onClick={() => {
          setActive(0);
          setOpen(o => !o);
        }}
      >
        <LuWand />
        {!open && (
          <HoverHint kind="help" hint={() => t('tools.bitsmixer.nodes.regex.templates.button')} />
        )}
      </button>
      <Popover
        onDismiss={() => setOpen(false)}
        open={open}
        anchorEl={buttonRef.current}
        placement="bottom-end"
        className={styles.popper}
        modifiers={[
          { name: 'offset', options: { offset: [0, 4] } },
          {
            name: 'flip',
            options: { fallbackPlacements: ['top-end', 'bottom-start', 'top-start'] },
          },
        ]}
      >
        <div
          ref={el => {
            if (el && panelRef.current !== el) el.focus({ preventScroll: true });
            panelRef.current = el;
          }}
          className={styles.menu}
          role="listbox"
          tabIndex={-1}
          aria-label={t('tools.bitsmixer.nodes.regex.templates.title')}
          data-bm-regex-templates
          onMouseDown={e => e.stopPropagation()}
          onWheel={e => e.stopPropagation()}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Escape') {
              e.preventDefault();
              setOpen(false);
              buttonRef.current?.focus();
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const by = e.key === 'ArrowDown' ? 1 : -1;
              setActive(i => (i + by + all.length) % all.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pick(active);
            }
          }}
        >
          <div className={styles.menuTitle}>{t('tools.bitsmixer.nodes.regex.templates.title')}</div>
          {all.map((tp, i) => (
            <React.Fragment key={tp.id}>
              {(i === 0 || all[i - 1].group !== tp.group) && (
                <div className={styles.group}>
                  {t(`tools.bitsmixer.nodes.regex.templates.groups.${tp.group}`)}
                </div>
              )}
              <div
                role="option"
                aria-selected={i === active}
                className={cc([styles.option, i === active && styles.optionActive])}
                data-bm-regex-template={tp.id}
                onPointerMove={() => i !== active && setActive(i)}
                onClick={() => pick(i)}
              >
                <span className={styles.optionTitle}>{tp.title}</span>
                <code className={styles.optionPattern}>{tp.pattern}</code>
                {flagWords(tp) && <span className={styles.optionFlags}>{flagWords(tp)}</span>}
                <HoverHint kind="help" hint={() => tp.hover} placement="right" />
              </div>
            </React.Fragment>
          ))}
        </div>
      </Popover>
    </>
  );
}
