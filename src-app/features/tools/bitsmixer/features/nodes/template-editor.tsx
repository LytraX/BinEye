/**
 * The Template node's editor (UI.md, "The Template node"): the node's content, under its slot rows,
 * the full width of the node and the rest of its height (the node's corner sets both). It's the
 * Input node's text area (input-editor/text-area.tsx) in the edge's frame, with no label:
 *
 * - **Highlighted as typed:** the slots in the syntax's own marks, their escapes quieter, and a
 *   slot the syntax refuses marked where it is, its words under the editor in red (the op's own
 *   error words). A refused text is kept here and not sent: the template keeps its last good text.
 * - **Typing commits by the fields' rules:** a pause sends the text, one undo step for the typing,
 *   but never a text that would take a wired slot away; that waits for the editor to be left
 *   (a click outside, Escape), and the node then says how many wires went (Ctrl+Z brings them back).
 * - **Line ends kept:** the area holds LF alone, so a template's CR LF or CR line ends are kept by
 *   their places through an edit (tools/bitsmixer/line-ends.ts); Enter types the template's own kind
 *   (LF when it has none, the most common one when it has several). The field's own undo and
 *   redo, and a text copied in it and pasted back, keep their kinds (use-line-ends-edit.ts).
 * - **On the bottom edge:** the Syntax chip (`${name}`, `$name`, `{name}`, `{{name}}`, `%name%`).
 *   A syntax that refuses the template is greyed, its words saying what it refuses and where.
 * - **Inside a chain's definition:** a right-click opens the row menu with *Show on the chain*
 *   greyed, its words saying why: an instance's own template would bypass the slots its ports are.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { EdgeFrame, EdgePill, EdgeStrip, edgeClasses } from '@ui/controls/edge-frame/edge-frame';
import { opText } from '@shared/tools/bitsmixer/ops';
import { finishHistoryTyping, historyTyping } from '@/bitsmixer/stores/history';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useNameOffers } from '@/bitsmixer/features/completion/use-name-offers';
import { EditorTextArea } from '@/bitsmixer/features/input-editor/text-area';
import { defaultEnter, joinLineEnds, splitLineEnds } from '@shared/tools/bitsmixer/line-ends';
import { useLineEndsEdit } from '@/bitsmixer/features/input-editor/use-line-ends-edit';
import inputStyles from '@/bitsmixer/features/input-editor/input-editor.module.scss';
import {
  TEMPLATE_OP,
  templateEdit,
  templateProblem,
  templatePortId,
  templateReading,
} from '@shared/tools/bitsmixer/projection/template';
import {
  SLOT_SYNTAXES,
  slotMarks,
  slotWord,
  type SlotSyntax,
  type TextSlotToken,
} from '@shared/tools/bitsmixer/projection/text-slots';
import type { OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { ChoiceChip } from '../check/choice-chip';
import { PromoteMenu } from './promote-menu';
import styles from './bm-node.module.scss';
import { useUncommitted } from '@ui/controls/uncommitted';

const K = 'tools.bitsmixer.nodes.template';

/** Whether a text would take away a slot that has a wire */
function dropsWire(nodeId: string, text: string, syntax?: SlotSyntax): boolean {
  const { nodes, edges } = useSheetStore.getState();
  const node = nodes.find(n => n.id === nodeId);
  if (node?.kind !== 'op') return false;
  const edit = templateEdit(node.params, text, syntax);
  return !!edit?.removed.some(name =>
    edges.some(e => e.to.node === nodeId && e.to.port === templatePortId(name))
  );
}

/** A refused template in the op's own words */
function problemWords(text: string, syntax: SlotSyntax): string | null {
  const p = templateProblem(text, syntax);
  return p ? opText(TEMPLATE_OP, `errors.${p.error}`, p.values) : null;
}

/** The text's pieces drawn under the area: slots coloured, escapes quieter, a refusal marked */
function Highlight({ text, syntax }: { text: string; syntax: SlotSyntax }) {
  const read = useMemo(() => templateReading(text, syntax), [text, syntax]);
  const tokens: readonly TextSlotToken[] = 'error' in read ? (read.tokens ?? []) : read.tokens;
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const tk of tokens) {
    if (tk.start > at) parts.push(text.slice(at, tk.start));
    const piece = text.slice(tk.start, tk.end);
    parts.push(
      tk.kind === 'slot' ? (
        <span key={tk.start} className={styles.templateSlot} data-bm-template-mark="slot">
          {piece}
        </span>
      ) : tk.kind === 'escape' ? (
        <span key={tk.start} className={styles.templateEscape} data-bm-template-mark="escape">
          {piece}
        </span>
      ) : (
        piece
      )
    );
    at = tk.end;
  }
  if ('error' in read) {
    if (read.start > at) parts.push(text.slice(at, read.start));
    parts.push(
      <span key="problem" className={styles.templateProblem} data-bm-template-mark="problem">
        {text.slice(read.start, read.end)}
      </span>
    );
    at = read.end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

export interface TemplateFieldProps {
  nodeId: string;
  /** The template the node holds */
  value: string;
  syntax: SlotSyntax;
  /** The editor's height, in CSS px (the node's corner) */
  height: number;
  readOnly?: boolean;
  /** Inside a chain's definition: the node, for the row menu (promote-menu.tsx) */
  promotable?: OpNode;
}

function TemplateFieldComponent({
  nodeId,
  value,
  syntax,
  height,
  readOnly = false,
  promotable,
}: TemplateFieldProps) {
  const { t } = useTranslation();
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState(false);
  /** The text editing began with, or the last one sent: nothing to write for it */
  const [settled, setSettled] = useState<string | null>(null);
  // The text typed in place of the value: while typing, and a refused text kept after
  const [draft, setDraftState] = useState<string | null>(
    () => useParamDrafts.getState().texts[nodeId]?.template ?? null
  );
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; param: string } | null>(null);
  const loads = useSheetStore(s => s.loads);
  const text = draft ?? value;
  const problem = useMemo(() => problemWords(text, syntax), [text, syntax]);
  useUncommitted(editing && draft !== null && draft !== value && draft !== settled);
  const names = useNameOffers(syntax);
  // The text as the area holds it (LF alone), and its line ends' kinds
  const split = useMemo(() => splitLineEnds(text), [text]);
  const editEnds = useLineEndsEdit(areaRef, split.text, split.ends);

  const setDraft = useCallback(
    (next: string | null) => {
      setDraftState(next);
      if (useSheetStore.getState().loads !== loads) return;
      useParamDrafts
        .getState()
        .setDraft(
          nodeId,
          'template',
          next === null ? null : problemWords(next, syntax),
          next === null || next === value ? null : next
        );
    },
    [loads, nodeId, syntax, value]
  );

  // The value changed under a draft that matches it (a commit, an undo to it): nothing to hold
  useEffect(() => {
    if (draft !== null && draft === value && !editing) setDraft(null);
  }, [draft, value, editing, setDraft]);

  /** Sends a text the template takes; a refused one stays here, red */
  const commit = useCallback(
    (next: string) => {
      if (problemWords(next, syntax)) return;
      setSettled(next);
      useSheetStore.getState().editTemplate(nodeId, next);
    },
    [nodeId, syntax]
  );

  // Another syntax picked here: a kept text it takes goes with the switch (as leaving the editor
  // sends it), one change and one undo step
  const pickSyntax = (next: SlotSyntax) => {
    const send =
      draft !== null && !editing && !problemWords(draft, next) && !dropsWire(nodeId, draft, next);
    if (useSheetStore.getState().setTemplateSyntax(nodeId, next, send ? draft : undefined) && send)
      setDraft(null);
  };

  // Another syntax (picked here or set elsewhere) reads a kept text again: its words are the new
  // syntax's, and a text the new syntax takes is sent as leaving the editor sends it
  const syntaxRead = useRef(syntax);
  useEffect(() => {
    if (syntaxRead.current === syntax) return;
    syntaxRead.current = syntax;
    if (draft === null) return;
    if (!editing && !problemWords(draft, syntax) && !dropsWire(nodeId, draft)) {
      commit(draft);
      setDraft(null);
    } else setDraft(draft);
  }, [syntax, draft, editing, nodeId, commit, setDraft]);

  // Each syntax's choice; one that refuses the template (what a switch keeps) is greyed, with the
  // words the editor would show under it
  const syntaxChoices = useMemo(
    () =>
      SLOT_SYNTAXES.map(s => {
        const refused = s === syntax ? null : problemWords(value, s);
        return {
          value: s,
          label: slotWord('…', s) + (s === 'shell' ? ' $…' : ''),
          // i18next reads a doubled brace as its own mark, so the braces' literals are values
          detail: refused ?? t(`${K}.syntax.details.${s}`, { ...slotMarks(s), closeEscape: '}}' }),
          disabled: refused !== null,
        };
      }),
    [syntax, value, t]
  );

  const onChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    // The line ends the edit didn't touch keep their kinds; Enter types the template's own
    const ends = editEnds(split.text, split.ends, e, defaultEnter(split.ends));
    const next = joinLineEnds(e.target.value, ends);
    setDraft(next);
    historyTyping(e.target, () => {
      if (!dropsWire(nodeId, next)) commit(next);
    });
    names.onText(e.target);
  };

  const leave = () => {
    names.close();
    const area = areaRef.current;
    if (draft !== null) {
      if (draft !== settled) commit(draft);
      if (!problemWords(draft, syntax)) setDraft(null);
    }
    if (area) finishHistoryTyping(area);
    setEditing(false);
  };

  const openMenu = (param: string) => (e: React.MouseEvent) => {
    if (!promotable) return;
    e.preventDefault();
    e.stopPropagation();
    setMenuAt({ x: e.clientX, y: e.clientY, param });
  };

  const placeholder = t(`${K}.editor.placeholder`, { slot: slotWord('name', syntax) });

  return (
    <div
      className={cc([inputStyles.field, styles.templateField])}
      data-bm-param="template"
      data-bm-template-field={nodeId}
      data-bm-template-state={editing ? 'editing' : 'view'}
      onMouseDown={e => e.stopPropagation()}
    >
      <div className={cc([edgeClasses.host, styles.templateHost])}>
        <EdgeFrame editing={editing} hoverable error={problem !== null}>
          <EditorTextArea
            areaRef={areaRef}
            data={{ 'data-bm-template-text': true }}
            style={{ height }}
            text={split.text}
            placeholder={placeholder}
            readOnly={readOnly}
            ariaLabel={t(`${K}.editor.label`)}
            layer={<Highlight text={split.text} syntax={syntax} />}
            onChange={onChange}
            onKeyDown={names.onKey}
            onEscape={() => areaRef.current?.blur()}
            onFocus={() => {
              setSettled(problem ? null : draft);
              setEditing(true);
            }}
            onBlur={leave}
            onContextMenu={promotable ? openMenu('template') : undefined}
          />
        </EdgeFrame>
        {names.menu}
        <EdgeStrip editing={editing} onMouseDown={e => e.stopPropagation()}>
          <EdgePill onContextMenu={promotable ? openMenu('syntax') : undefined}>
            <ChoiceChip
              inPill
              verbatim
              label={slotWord('…', syntax)}
              choices={syntaxChoices}
              current={syntax}
              data="template-syntax"
              tone="quiet"
              disabled={readOnly}
              hint={t(`${K}.syntax.hint`)}
              onPick={pickSyntax}
            />
          </EdgePill>
        </EdgeStrip>
      </div>
      {problem && (
        <div className={cc([inputStyles.line, inputStyles.lineProblem])} data-bm-template-problem>
          {problem}
        </div>
      )}
      {promotable && menuAt && (
        <PromoteMenu
          node={promotable}
          param={menuAt.param}
          label={opText(TEMPLATE_OP, `params.${menuAt.param}.label`)}
          wired={false}
          blocked={t('tools.bitsmixer.promote.templateInside')}
          at={menuAt}
          onClose={() => setMenuAt(null)}
        />
      )}
    </div>
  );
}

export const TemplateField = memo(TemplateFieldComponent);
