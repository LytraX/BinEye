/**
 * The document's variables, offered in a text where a name begins: after a request's `{{`, or the
 * opening mark of a Template's syntax. The keys are the Query field's (completion-keys.ts); what is
 * picked goes in as if it was typed, so the field's own undo and its sending go on as they are.
 */
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { PopperProps } from '@mui/base/Popper';
import { environmentOf, valueIn } from '@shared/tools/bitsmixer/projection/variables';
import {
  slotMarks,
  slotWord,
  type SlotSyntax,
} from '@shared/tools/bitsmixer/projection/text-slots';
import { variablesNow } from '@/bitsmixer/stores/variables';
import { completionKeyAction } from './completion-keys';
import { CompletionMenu } from './completion-menu';

interface NamePlace {
  /** From the opening mark to the end of the name and of its closing mark, where it has one */
  start: number;
  end: number;
  typed: string;
}

const openersOf = (syntax: SlotSyntax): readonly string[] =>
  syntax === 'shell' ? ['${', '$'] : [slotMarks(syntax).open];

/** The name that the caret is in, after its opening mark; a mark of one letter needs one typed after it */
export function namePlaceAt(text: string, caret: number, syntax: SlotSyntax): NamePlace | null {
  const before = text.slice(0, caret);
  const typed = /\w*$/.exec(before)?.[0] ?? '';
  const upTo = before.slice(0, before.length - typed.length);
  const opener = openersOf(syntax).find(mark => upTo.endsWith(mark));
  if (!opener || (opener.length === 1 && !typed)) return null;
  const rest = /^\w*/.exec(text.slice(caret))?.[0].length ?? 0;
  const { close } = slotMarks(syntax);
  const hasClose = text.startsWith(close, caret + rest);
  const end = caret + rest + (hasClose ? close.length : 0);
  return { start: upTo.length - opener.length, end, typed };
}

/** Each name once: the variable it stands for, with what it gives now */
function offersFor(typed: string): { name: string; value: string | null }[] {
  const names = new Map<string, string | null>();
  for (const group of variablesNow().groups) {
    const environment = environmentOf(group);
    for (const { id, name } of group.variables) {
      const value = valueIn(environment, id);
      if (!names.has(name)) names.set(name, value && 'text' in value ? value.text : null);
    }
  }
  const part = typed.toLowerCase();
  const at = (name: string) => name.toLowerCase().indexOf(part);
  return [...names]
    .filter(([name]) => at(name) >= 0)
    .sort(([a], [b]) => Math.min(at(a), 1) - Math.min(at(b), 1))
    .map(([name, value]) => ({ name, value }));
}

function typeInto(area: HTMLTextAreaElement, { start, end }: NamePlace, text: string): void {
  area.focus({ preventScroll: true });
  area.setSelectionRange(start, end);
  const doc = area.ownerDocument;
  // The field's own undo has it then
  if (typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, text)) return;
  area.setRangeText(text, start, end, 'end');
  area.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
}

/** Where a place of the area's text is drawn, in the layer under it; the area itself without one */
function anchorAt(area: HTMLTextAreaElement, offset: number): PopperProps['anchorEl'] {
  const layer = area.parentElement?.querySelector('[data-bm-text-layer]');
  if (!layer) return area;
  return {
    contextElement: area,
    getBoundingClientRect: () => {
      const texts = area.ownerDocument.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      let left = offset;
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const length = node.nodeValue?.length ?? 0;
        if (left <= length) {
          const range = area.ownerDocument.createRange();
          range.setStart(node, left);
          range.collapse(true);
          const [box] = range.getClientRects();
          return box ?? area.getBoundingClientRect();
        }
        left -= length;
      }
      return area.getBoundingClientRect();
    },
  };
}

export interface NameOffers {
  /** After each change of the text; true while it offers something */
  onText: (area: HTMLTextAreaElement) => boolean;
  /** True when the key was the list's */
  onKey: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  close: () => void;
  menu: ReactNode;
}

export function useNameOffers(syntax: SlotSyntax = 'mustache'): NameOffers {
  const { t } = useTranslation();
  const [list, setList] = useState<{
    area: HTMLTextAreaElement;
    place: NamePlace;
    active: number;
  } | null>(null);
  const options = list ? offersFor(list.place.typed) : [];
  const close = () => setList(null);
  const pick = (at: number) => {
    close();
    if (list) typeInto(list.area, list.place, slotWord(options[at].name, syntax));
  };
  const isOpen = options.length > 0;
  return {
    onText: area => {
      const caret = area.selectionEnd;
      const place = area.selectionStart === caret ? namePlaceAt(area.value, caret, syntax) : null;
      const offers = !!place && offersFor(place.typed).length > 0;
      setList(offers ? { area, place, active: 0 } : null);
      return offers;
    },
    onKey: event => {
      const action = completionKeyAction(event.key, isOpen);
      if (!action || !list) return false;
      event.preventDefault();
      event.stopPropagation();
      if (action === 'close') close();
      else if (action === 'accept') pick(list.active);
      else {
        const by = action === 'down' ? 1 : -1;
        setList({ ...list, active: (list.active + by + options.length) % options.length });
      }
      return true;
    },
    close,
    menu: list && isOpen && (
      <CompletionMenu
        options={options.map(({ name, value }) => ({
          label: name,
          insert: name,
          note: value ?? t('tools.bitsmixer.nodes.variables.noValue'),
        }))}
        active={list.active}
        typed={list.place.typed}
        anchor={anchorAt(list.area, list.place.start)}
        data={{ 'data-bm-name-offers': true }}
        setActive={active => setList({ ...list, active })}
        onPick={pick}
        onClose={close}
      />
    ),
  };
}
