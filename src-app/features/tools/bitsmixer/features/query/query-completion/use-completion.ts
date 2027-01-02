/**
 * The Query field's completion: what it offers at the caret (completion-model.ts: after `.` or `['` the
 * member names at that point, after `[` the selectors), whether it's open, and its keys. Up and Down
 * move, Tab or Enter put the option in, Escape closes; typing goes on in the field.
 */
import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RecordEnd } from '@/bitsmixer/features/tree/use-record';
import { completeNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import {
  applyOption,
  completionOptions,
  completionQuery,
  contextAt,
  type CompletionContext,
  type CompletionOption,
} from '../completion-model';
import {
  applyXPathOption,
  xpathCompletionOptions,
  xpathContextAt,
  type XPathCompletionContext,
} from '../xpath-completion';
import {
  applyCssOption,
  cssCompletionOptions,
  cssContextAt,
  type CssCompletionContext,
} from '../css-completion';
import { useCompletionData } from './use-completion-data';
import {
  completionKeyAction,
  reopensAfterAccept,
} from '@/bitsmixer/features/completion/completion-keys';

/** How long after the last key the prefix is asked */
const ASK_MS = 80;

export interface CompletionState {
  open: boolean;
  options: CompletionOption[];
  active: number;
  partial: string;
  setActive(i: number): void;
  close(): void;
  typed(text: string, caret: number): void;
  /** True when the key was the completion's (the field does nothing more with it) */
  onKeyDown(e: React.KeyboardEvent, apply: (text: string, caret: number) => void): boolean;
  pick(i: number, apply: (text: string, caret: number) => void): void;
}

export function useCompletion({
  nodeId,
  text,
  input,
  enabled,
  xml = false,
  css: cssOf = false,
}: {
  nodeId: string;
  text: string;
  input: React.RefObject<HTMLInputElement | null>;
  enabled: boolean;
  /** The record is XML: XPath's completion; HTML with an XPath too */
  xml?: boolean;
  /**
   * The record is HTML and the text a CSS selector: CSS's completion. A function decides
   * per text, so a key that changes the language completes in the new one
   */
  css?: boolean | ((text: string) => boolean);
}): CompletionState {
  const cssFor = (t: string) => (typeof cssOf === 'function' ? cssOf(t) : cssOf);
  const css = cssFor(text);
  const [ctx, setCtx] = useState<CompletionContext | null>(null);
  const [xctx, setXctx] = useState<XPathCompletionContext | null>(null);
  const [cctx, setCctx] = useState<CssCompletionContext | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const query = css
    ? cctx?.query || null
    : xml
      ? (xctx?.query ?? null)
      : ctx
        ? completionQuery(ctx)
        : null;
  const asked = usePinDrafts(s => s.completes[nodeId] ?? null);
  const end = useMemo<RecordEnd | null>(
    () => (open && asked !== null && asked === query ? { node: completeNodeId(nodeId) } : null),
    [open, asked, query, nodeId]
  );
  const values = css && (cctx?.kind === 'class' || cctx?.kind === 'id') ? cctx.kind : null;
  const data = useCompletionData(end, values);
  const options = useMemo(
    () =>
      css
        ? cctx && (end || cctx.kind === 'pseudo')
          ? cssCompletionOptions(cctx, data)
          : []
        : xml
          ? xctx && end
            ? xpathCompletionOptions(xctx, data)
            : []
          : ctx && data && end
            ? completionOptions(ctx, data)
            : [],
    [ctx, xctx, cctx, data, end, xml, css]
  );

  // The prefix asked a moment after the last key; nothing while closed
  useEffect(() => {
    if (!open || !query) {
      usePinDrafts.getState().setComplete(nodeId, null);
      return;
    }
    const timer = setTimeout(() => usePinDrafts.getState().setComplete(nodeId, query), ASK_MS);
    return () => clearTimeout(timer);
  }, [open, query, nodeId]);
  useEffect(() => () => usePinDrafts.getState().setComplete(nodeId, null), [nodeId]);
  useEffect(() => {
    if (!enabled) setOpen(false);
  }, [enabled]);
  useEffect(() => setActive(0), [options.length, ctx?.partial, xctx?.partial, cctx?.partial]);

  const close = useCallback(() => setOpen(false), []);
  /**
   * The context at the caret, set; whether it's one to open the list on. `fresh`: only a new
   * context starting at the caret, nothing typed in it yet (after an accepted option)
   */
  const contextFor = (next: string, caret: number, fresh: boolean): boolean => {
    const textIsCss = cssFor(next);
    const opens = (c: { partial: string } | null) => (fresh ? reopensAfterAccept(c) : !!c);
    if (textIsCss) {
      const c = enabled ? cssContextAt(next, caret) : null;
      setCctx(c);
      return opens(c);
    }
    if (xml) {
      const x = enabled ? xpathContextAt(next, caret) : null;
      setXctx(x);
      return opens(x);
    }
    const c = enabled ? contextAt(next, caret) : null;
    setCtx(c);
    return !!c && !!completionQuery(c) && opens(c);
  };
  const typed = (next: string, caret: number) => setOpen(contextFor(next, caret, false));
  const pick = (i: number, apply: (text: string, caret: number) => void) => {
    const el = input.current;
    const o = options[i];
    if (!o || !el) return;
    const caret = el.selectionStart ?? text.length;
    let r: { text: string; caret: number };
    if (css) {
      if (!cctx) return;
      r = applyCssOption(text, caret, cctx, o);
    } else if (xml) {
      if (!xctx) return;
      r = applyXPathOption(text, caret, xctx, o);
    } else {
      if (!ctx) return;
      r = applyOption(text, caret, ctx, o);
    }
    apply(r.text, r.caret);
    // Accepted: the list closes (open on the name just put in, the next Enter or click would
    // take that name again and the field would look as if nothing happened). It opens
    // again only when the option ends where a new name starts (`[?@.` then a member)
    setOpen(contextFor(r.text, r.caret, true));
  };
  const onKeyDown = (e: React.KeyboardEvent, apply: (text: string, caret: number) => void) => {
    const action = completionKeyAction(e.key, open && options.length > 0);
    if (action === null) {
      // No list shown: an Escape is the field's (the value back), and nothing waits to open
      if (e.key === 'Escape') setOpen(false);
      return false;
    }
    e.preventDefault();
    if (action === 'down' || action === 'up') {
      const by = action === 'down' ? 1 : -1;
      setActive(i => (i + by + options.length) % options.length);
    } else if (action === 'accept') {
      pick(active, apply);
    } else {
      setOpen(false);
    }
    return true;
  };

  return {
    open: open && options.length > 0,
    options,
    active,
    partial: (css ? cctx?.partial : xml ? xctx?.partial : ctx?.partial) ?? '',
    setActive,
    close,
    typed,
    onKeyDown,
    pick,
  };
}
