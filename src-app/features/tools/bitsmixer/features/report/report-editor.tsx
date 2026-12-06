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
import { EdgeFrame } from '@ui/controls/edge-frame/edge-frame';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { ContextMenu } from '@ui/menu';
import { showSnack } from '@shared/ui/snack';
import { wouldCreateLoop, type PortRef } from '@features/node-canvas/graph/edges';
import { reportMarkdown } from '@shared/tools/bitsmixer/projection/report-markdown';
import { slotWord } from '@shared/tools/bitsmixer/projection/text-slots';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { flushHistory } from '@/bitsmixer/stores/history';
import { portsOf } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { EditorTextArea } from '../input-editor/text-area';
import { nodeTitle } from '../nodes/node-look';
import nodeStyles from '../nodes/bm-node.module.scss';
import { reportCommand, type ReportCommand } from './report-commands';
import styles from './report.module.scss';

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
}

function highlights(node: ReportNode) {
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
        if (kind) marks.push({ start, end, kind });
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
      const text = node.text.slice(start, end);
      const current = [...active].at(-1)?.kind;
      for (const mark of close) active.delete(mark);
      for (const mark of open) active.add(mark);
      start = end;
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
      return (
        <span key={end} className={className} data-bm-report-mark={current}>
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
}: {
  node: ReportNode;
  area: RefObject<HTMLTextAreaElement | null>;
  preview: RefObject<HTMLDivElement | null>;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const [focus, setFocus] = useState(false);
  const [menu, setMenu] = useState<{ anchor: HTMLButtonElement; outputs: Output[] }>();
  const layer = useMemo(() => highlights(node), [node]);
  function change(
    text: string,
    start: number,
    end: number,
    insert?: { name: string; from: PortRef }
  ) {
    flushHistory();
    const changed = useSheetStore.getState().editReport(node.id, { text }, insert);
    if (changed) {
      flushHistory();
      requestAnimationFrame(() => {
        area.current?.focus({ preventScroll: true });
        area.current?.setSelectionRange(start, end);
      });
    }
    return changed;
  }
  const applyCommand = (command: ReportCommand) => {
    const start = area.current?.selectionStart ?? node.text.length;
    const end = area.current?.selectionEnd ?? start;
    const result = reportCommand(command, node.text, start, end);
    change(result.text, result.start, result.end);
  };
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const command = ({ b: 'bold', i: 'italic', k: 'link' } as const)[
      event.key.toLowerCase() as 'b' | 'i' | 'k'
    ];
    if (!command) return;
    event.preventDefault();
    event.stopPropagation();
    applyCommand(command);
  };
  function insert(output: Output) {
    setMenu(undefined);
    const used = new Set(reportMarkdown(node).names);
    const base = output.name ? output.name.replace(/^\d/, '_$&') : 'slot';
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    const word = slotWord(name, node.syntax);
    const start = area.current?.selectionStart ?? node.text.length;
    const end = area.current?.selectionEnd ?? start;
    if (
      !change(
        node.text.slice(0, start) + word + node.text.slice(end),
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
          <HoverHint hint={() => t(`${K}.insert`)} />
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
      <EdgeFrame className={styles.editorFrame} editing={focus} hoverable>
        <EditorTextArea
          areaRef={area}
          text={node.text}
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
            useSheetStore.getState().editReport(node.id, { text: event.currentTarget.value });
          }}
          onKeyDown={keys}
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
