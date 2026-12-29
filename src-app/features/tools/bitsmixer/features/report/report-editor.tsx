import { useMemo, useState, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LuBold,
  LuCode,
  LuHeading,
  LuImage,
  LuItalic,
  LuLink,
  LuList,
  LuListChecks,
  LuListOrdered,
  LuPlug,
  LuQuote,
  LuStrikethrough,
  LuTable,
} from 'react-icons/lu';
import { type Token, type Tokens } from 'marked';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { EdgeFrame } from '@ui/controls/edge-frame/edge-frame';
import { warningAt, HoverHint } from '@ui/controls/hint-tooltip';
import { TextField } from '@ui/controls/text-field/text-field';
import { Segmented } from '@ui/controls/segmented/segmented';
import selectStyles from '@ui/controls/borderless-select/borderless-select.module.scss';
import Select from '@mui/joy/Select';
import Option from '@mui/joy/Option';
import { ContextMenu } from '@ui/menu';
import { showSnack } from '@shared/ui/snack';
import { wouldCreateLoop, type PortRef } from '@shared/domain/edges';
import {
  reportMarkdown,
  reportPortId,
  type ReportSlotToken,
} from '@shared/tools/bitsmixer/projection/report-markdown';
import { slotMarks, slotWord } from '@shared/tools/bitsmixer/projection/text-slots';
import { reportHeight } from '@shared/tools/bitsmixer/projection/report-view-options';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { flushHistory } from '@/bitsmixer/stores/history';
import { portsOf, wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { EditorTextArea } from '../input-editor/text-area';
import {
  defaultEnter,
  editLineEnds,
  joinLineEnds,
  splitLineEnds,
} from '@shared/tools/bitsmixer/line-ends';
import { useLineEndsEdit } from '../input-editor/use-line-ends-edit';
import { nodeTitle } from '../nodes/node-look';
import nodeStyles from '../nodes/bm-node.module.scss';
import { reportCommand, type ReportCommand } from './report-commands';
import {
  reportOptions,
  reportWarningText,
  writeOption,
} from '@shared/tools/bitsmixer/report/options';
import {
  reportValueType,
  type ReportValue,
  type ReportValues,
} from '@shared/tools/bitsmixer/report/render';
import { ValuePopover } from '@ui/popover/value-popover';
import styles from './report.module.scss';
import { ownerWindowOf, useOwnerDocument } from '@ui/owner-window';

const K = 'tools.bitsmixer.nodes.report';
const buttons = {
  bold: LuBold,
  italic: LuItalic,
  strike: LuStrikethrough,
  heading: LuHeading,
  link: LuLink,
  quote: LuQuote,
  code: LuCode,
  image: LuImage,
  table: LuTable,
  bullet: LuList,
  numbered: LuListOrdered,
  task: LuListChecks,
};
const commands = Object.keys(buttons) as ReportCommand[];
const markdown = new Set([
  'heading',
  'blockquote',
  'strong',
  'em',
  'del',
  'link',
  'image',
  'list',
  'table',
  'hr',
]);
interface Mark {
  start: number;
  end: number;
  kind: string;
  slot?: ReportSlotToken;
}

function marksOf(node: ReportNode) {
  const marks: Mark[] = [];
  function walk(tokens: Token[], cursor: number, limit: number): number {
    for (const token of tokens) {
      if (!token.raw) continue;
      const index = node.text.indexOf(token.raw, cursor);
      const found = index >= 0 && index + token.raw.length <= limit;
      const start = found ? index : cursor;
      const end = found ? start + token.raw.length : limit;
      if (found) {
        const kind =
          token.type === 'reportSlot'
            ? 'slot'
            : token.type === 'reportEscape'
              ? 'escape'
              : token.type === 'codespan' || token.type === 'code'
                ? 'code'
                : markdown.has(token.type)
                  ? 'markdown'
                  : null;
        if (kind)
          marks.push({
            start,
            end,
            kind,
            slot: token.type === 'reportSlot' ? (token as ReportSlotToken) : undefined,
          });
      }
      if (token.type === 'list') {
        let next = start;
        for (const item of (token as Tokens.List).items) next = walk(item.tokens, next, end);
        cursor = found ? end : next;
      } else if (token.type === 'table') {
        const { header, rows } = token as Tokens.Table;
        let next = start;
        for (const cell of [header, ...rows].flat()) next = walk(cell.tokens, next, end);
        cursor = found ? end : next;
      } else {
        const children = 'tokens' in token ? token.tokens : undefined;
        const next = children ? walk(children, start, end) : start;
        cursor = found ? end : next;
      }
    }
    return cursor;
  }
  walk(reportMarkdown(node).tokens, 0, node.text.length);
  return marks;
}

/**
 * The node as its text area holds it: a textarea holds LF alone, so a text with CR LF or CR line
 * ends is shown, marked and edited with each an LF, and its places are the area's (line-ends.ts)
 */
function areaView(node: ReportNode): ReportNode {
  return node.text.includes('\r') ? { ...node, text: splitLineEnds(node.text).text } : node;
}

export function jumpToReportSlot(node: ReportNode, area: HTMLTextAreaElement, name: string) {
  const mark = marksOf(areaView(node)).find(mark => mark.slot?.name === name);
  if (!mark) return;
  area.focus({ preventScroll: true });
  area.setSelectionRange(mark.start, mark.end);
  const span = area.parentElement?.querySelector<HTMLElement>(
    `[data-report-slot-start="${mark.start}"]`
  );
  if (span) area.scrollTop = Math.max(0, span.offsetTop - area.clientHeight / 3);
}

export function setReportOption(id: string, slot: ReportSlotToken, key: string, value: string) {
  const sheet = useSheetStore.getState();
  const node = sheet.nodes.find(node => node.id === id);
  if (node?.kind !== 'monitor.report' || slot.bare) return;
  const mark = marksOf(node).find(
    mark =>
      mark.slot?.name === slot.name &&
      mark.slot.occurrence === slot.occurrence &&
      mark.slot.raw === slot.raw
  );
  if (!mark?.slot) return;
  const word = writeOption(mark.slot, slotMarks(node.syntax).close, key, value);
  if (word === slot.raw) return;
  flushHistory();
  if (
    sheet.editReport(id, {
      text: node.text.slice(0, mark.start) + word + node.text.slice(mark.end),
    })
  )
    flushHistory();
}

function highlights(node: ReportNode, marks: Mark[], values: ReportValues) {
  const boundaries = new Map<number, { open: Mark[]; close: Mark[] }>();
  const at = (index: number) => {
    let boundary = boundaries.get(index);
    if (!boundary) boundaries.set(index, (boundary = { open: [], close: [] }));
    return boundary;
  };
  for (const mark of marks) {
    at(mark.start).open.push(mark);
    at(mark.end).close.push(mark);
  }
  at(node.text.length);
  const active = new Set<Mark>();
  let start = 0;
  return [...boundaries]
    .sort(([a], [b]) => a - b)
    .map(([end, { open, close }]) => {
      const key = start;
      const text = node.text.slice(start, end);
      const mark = [...active].at(-1);
      const current = mark?.kind;
      for (const mark of close) active.delete(mark);
      for (const mark of open) active.add(mark);
      start = end;
      if (!text.length) return null;
      const className =
        current === 'slot'
          ? `${nodeStyles.templateSlot} ${styles.slotMark}`
          : current === 'escape'
            ? nodeStyles.templateEscape
            : current === 'code'
              ? styles.codeMark
              : current === 'markdown'
                ? styles.markdownMark
                : undefined;
      const value = mark?.slot && values.get(mark.slot.name);
      const type = reportValueType(value);
      const warning =
        type && mark?.slot
          ? reportOptions(type, mark.slot.options).warnings.map(reportWarningText).join('\n')
          : undefined;
      return (
        <span
          key={key}
          className={className}
          data-bm-report-mark={current}
          data-report-slot-start={mark?.slot ? mark.start : undefined}
          data-warning={warning || undefined}
        >
          {text}
        </span>
      );
    });
}

interface Output {
  from: PortRef;
  label: string;
  name: string;
}

function availableOutputs(id: string): Output[] {
  const sheet = useSheetStore.getState();
  return sheet.nodes.flatMap(node => {
    if (
      node.id === id ||
      wouldCreateLoop(sheet.edges, { node: node.id, port: '' }, { node: id, port: '' })
    )
      return [];
    const title = nodeTitle(node);
    const outputs = portsOf(node).filter(port => port.direction === 'out');
    return outputs.map(port => ({
      from: { node: node.id, port: port.id },
      label: `${title} · ${port.label ?? port.id}`,
      name: (outputs.length === 1 ? title : `${title}_${port.label ?? port.id}`)
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_')
        .replace(/^_+|_+$/g, ''),
    }));
  });
}

export function ReportEditor({
  node,
  area,
  preview,
  readOnly,
  values,
}: {
  node: ReportNode;
  area: RefObject<HTMLTextAreaElement | null>;
  preview: RefObject<HTMLDivElement | null>;
  readOnly: boolean;
  values: ReportValues;
}) {
  const { t } = useTranslation();
  const ownerBody = useOwnerDocument().body;
  const [focus, setFocus] = useState(false);
  const [menu, setMenu] = useState<{ anchor: HTMLButtonElement; outputs: Output[] }>();
  const [picked, setPicked] = useState<{ start: number; anchor: HTMLElement }>();
  // The text as the area holds it (LF alone), its line ends' kinds, and the kind Enter types
  const split = useMemo(() => splitLineEnds(node.text), [node.text]);
  const view = useMemo(
    () => (split.text === node.text ? node : { ...node, text: split.text }),
    [node, split]
  );
  const enter = defaultEnter(split.ends);
  const editEnds = useLineEndsEdit(area, split.text, split.ends);
  /** A text of the area's as the node's: the line ends the change didn't touch keep their kinds */
  const toNode = (next: string) =>
    view === node
      ? next
      : joinLineEnds(next, editLineEnds(split.text, split.ends, next, enter), enter);
  const marks = useMemo(() => marksOf(view), [view]);
  const layer = useMemo(() => highlights(view, marks, values), [view, marks, values]);
  const occurrence = picked && marks.find(mark => mark.start === picked.start)?.slot;
  const resolved: ReportValue | undefined = occurrence && values.get(occurrence.name);
  const type = reportValueType(resolved);
  // Only the picked occurrence's wired type: a drag elsewhere on the sheet draws nothing here
  const wiredType = useSheetStore(s =>
    occurrence
      ? wiredSource(s, { node: node.id, port: reportPortId(occurrence.name) })?.type
      : undefined
  );
  const settings = reportOptions(type ?? wiredType, occurrence?.options);
  const fields = occurrence ? settings.fields : [];
  function change(
    text: string,
    start: number,
    end: number,
    insert?: { name: string; from: PortRef },
    focusArea = true
  ) {
    flushHistory();
    const changed = useSheetStore.getState().editReport(node.id, { text: toNode(text) }, insert);
    if (changed) {
      flushHistory();
      if (focusArea)
        ownerWindowOf(area.current).requestAnimationFrame(() => {
          area.current?.focus({ preventScroll: true });
          area.current?.setSelectionRange(start, end);
        });
    }
    return changed;
  }
  const applyCommand = (command: ReportCommand) => {
    const start = area.current?.selectionStart ?? view.text.length;
    const end = area.current?.selectionEnd ?? start;
    const result = reportCommand(command, view.text, start, end);
    change(result.text, result.start, result.end);
  };
  function setOption(key: string, value: string) {
    if (!occurrence || occurrence.bare || readOnly) return;
    if (value === (settings.entries.get(key) ?? '')) return;
    setReportOption(node.id, occurrence, key, value);
  }
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) return;
    const command = (['bold', 'italic', 'link'] as const).find(name =>
      isShortcut(event, `report.${name}`)
    );
    if (!command) return;
    event.preventDefault();
    event.stopPropagation();
    applyCommand(command);
  };
  function chooseOccurrence(area: HTMLTextAreaElement) {
    const mark =
      area.selectionStart === area.selectionEnd &&
      marks.find(
        mark => mark.slot && mark.start <= area.selectionStart && area.selectionStart <= mark.end
      );
    const anchor =
      mark &&
      area.parentElement?.querySelector<HTMLElement>(`[data-report-slot-start="${mark.start}"]`);
    setPicked(
      anchor && mark && picked?.start !== mark.start ? { start: mark.start, anchor } : undefined
    );
  }
  function insert(output: Output) {
    setMenu(undefined);
    const used = new Set(reportMarkdown(node).names);
    const base = output.name ? output.name.replace(/^\d/, '_$&') : 'slot';
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    const word = slotWord(name, node.syntax);
    const start = area.current?.selectionStart ?? view.text.length;
    const end = area.current?.selectionEnd ?? start;
    if (
      !change(
        view.text.slice(0, start) + word + view.text.slice(end),
        start + word.length,
        start + word.length,
        { name, from: output.from }
      )
    )
      showSnack(t(`${K}.insertFailed`), { variant: 'error' });
  }
  return (
    <div className={styles.editPane}>
      <div className={styles.toolbar} role="toolbar" aria-label={t(`${K}.formatting`)}>
        {commands.map(command => {
          const Icon = buttons[command];
          return (
            <button
              type="button"
              className={nodeStyles.monitorIcon}
              key={command}
              aria-label={t(`${K}.commands.${command}`)}
              disabled={readOnly}
              data-bm-report-command={command}
              onMouseDown={event => event.preventDefault()}
              onClick={() => applyCommand(command)}
            >
              <Icon />
            </button>
          );
        })}
        <button
          type="button"
          className={nodeStyles.monitorIcon}
          disabled={readOnly}
          aria-label={t(`${K}.insert`)}
          aria-haspopup="menu"
          aria-expanded={!!menu}
          data-bm-report-insert
          onClick={event =>
            setMenu({ anchor: event.currentTarget, outputs: availableOutputs(node.id) })
          }
        >
          <LuPlug />
          <HoverHint kind="help" hint={() => t(`${K}.insert`)} />
        </button>
      </div>
      {menu && (
        <ContextMenu
          anchorEl={menu.anchor}
          triggerEl={menu.anchor}
          open
          onClose={() => setMenu(undefined)}
        >
          {menu.outputs.length ? (
            menu.outputs.map(output => (
              <ContextMenu.Item
                key={`${output.from.node}/${output.from.port}`}
                label={output.label}
                onAction={() => insert(output)}
              />
            ))
          ) : (
            <ContextMenu.Item label={t(`${K}.noOutputs`)} disabled />
          )}
        </ContextMenu>
      )}
      {picked && occurrence && (
        <ValuePopover
          anchor={picked.anchor}
          title={t(`${K}.slotOptions.title`, { slot: occurrence.name })}
          closeLabel={t(`${K}.slotOptions.close`)}
          onClose={() => setPicked(undefined)}
          className={styles.slotOptionsSurface}
          placement="bottom-start"
        >
          <div className={styles.slotOptions}>
            {occurrence.bare && <p>{t(`${K}.slotOptions.bare`)}</p>}
            {!fields.length && !occurrence.bare && <p>{t(`${K}.slotOptions.none`)}</p>}
            {fields.map(field => {
              const storedDisplay = settings.entries.get('as');
              if (
                field.key === 'lang' &&
                storedDisplay !== 'code' &&
                !(
                  (!storedDisplay || storedDisplay === 'auto') &&
                  resolved?.kind === 'code' &&
                  resolved.language !== 'hex'
                )
              )
                return null;
              const isDisplay = field.key === 'as';
              const stored = settings.entries.get(field.key);
              const value = isDisplay && stored === 'auto' ? '' : (stored ?? '');
              const disabled = readOnly || occurrence.bare;
              const options = field.choices
                ?.filter(choice => !isDisplay || choice !== 'auto')
                .map(choice => ({ value: choice, label: choice }));
              const automatic = {
                value: '',
                label: isDisplay
                  ? 'auto'
                  : t(`${K}.slotOptions.${field.key === 'view' ? 'noView' : 'automatic'}`),
              };
              const label = t(`${K}.options.${field.key}`);
              const onChange = (next: string) => setOption(field.key, next);
              return (
                <div className={styles.slotOptionRow} key={field.key}>
                  <span>{label}</span>
                  {options && options.length <= 3 ? (
                    <Segmented
                      options={[automatic, ...options]}
                      value={value}
                      disabled={disabled}
                      label={label}
                      onChange={onChange}
                    />
                  ) : options ? (
                    <Select<string>
                      size="sm"
                      className={selectStyles.select}
                      aria-label={label}
                      disabled={disabled}
                      value={value}
                      slotProps={{ listbox: { container: ownerBody } }}
                      onChange={(_event, next) => next !== null && onChange(next)}
                    >
                      {[automatic, ...options].map(option => (
                        <Option key={option.value} value={option.value}>
                          {option.label}
                        </Option>
                      ))}
                    </Select>
                  ) : (
                    <TextField
                      value={value}
                      label={label}
                      placeholder={t(
                        `${K}.slotOptions.${
                          field.key === 'lang'
                            ? 'language'
                            : field.key === 'block'
                              ? 'bytes'
                              : field === reportHeight
                                ? 'pixels'
                                : 'dimension'
                        }`
                      )}
                      disabled={disabled}
                      lines={false}
                      trim
                      compact
                      check={next =>
                        next && !field.accepts(next) ? t(`${K}.slotOptions.invalid`) : null
                      }
                      onChange={onChange}
                    />
                  )}
                </div>
              );
            })}
            {type &&
              settings.warnings.map((warning, index) => (
                <p key={index}>{reportWarningText(warning)}</p>
              ))}
          </div>
        </ValuePopover>
      )}
      <EdgeFrame className={styles.editorFrame} editing={focus} hoverable>
        <EditorTextArea
          areaRef={area}
          text={view.text}
          ariaLabel={t(`${K}.editor`)}
          placeholder={t(`${K}.placeholder`)}
          readOnly={readOnly}
          layer={layer}
          style={{ height: '100%' }}
          data={{ 'data-bm-report-text': true, 'data-bm-input-keys': true }}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          onEscape={() => area.current?.blur()}
          onChange={event => {
            setPicked(undefined);
            // The line ends the edit didn't touch keep their kinds; Enter types the text's own
            const ends = editEnds(split.text, split.ends, event, enter);
            useSheetStore
              .getState()
              .editReport(node.id, { text: joinLineEnds(event.currentTarget.value, ends, enter) });
          }}
          onClick={event => chooseOccurrence(event.currentTarget)}
          onMouseMove={event => {
            const area = event.currentTarget;
            const { clientX, clientY } = event;
            const marks = [
              ...(area.parentElement?.querySelectorAll<HTMLElement>('[data-warning]') ?? []),
            ];
            const mark = marks.find(span =>
              [...span.getClientRects()].some(
                rect =>
                  clientX >= rect.left &&
                  clientX <= rect.right &&
                  clientY >= rect.top &&
                  clientY <= rect.bottom
              )
            );
            warningAt(mark);
          }}
          onMouseLeave={() => warningAt(undefined)}
          onKeyDown={event => {
            if (isShortcut(event, 'report.slot')) {
              event.preventDefault();
              chooseOccurrence(event.currentTarget);
            } else keys(event);
          }}
          onScroll={from => {
            const to = preview.current;
            if (!to) return;
            const travel = from.scrollHeight - from.clientHeight;
            if (travel > 0)
              to.scrollTop = (from.scrollTop / travel) * (to.scrollHeight - to.clientHeight);
          }}
        />
      </EdgeFrame>
    </div>
  );
}
