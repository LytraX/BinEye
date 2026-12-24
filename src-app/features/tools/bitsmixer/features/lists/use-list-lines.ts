/** A List's lines as its field edits them, in the node and in the sidebar */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ListInputNode } from '@shared/tools/bitsmixer/projection/sheet';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useSourceReason } from '@/bitsmixer/features/nodes/status/use-source-reason';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { readWords } from '@/bitsmixer/features/input-editor/use-input-bytes';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { rewrittenRef } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  captureSource,
  emptyInlineSource,
  useSourceStore,
  type SourceRuntime,
} from '@/bitsmixer/stores/source-store';
import type { ListLinesFieldProps } from './list-lines-field';

function hexOfText(text: string): string {
  return Array.from(new TextEncoder().encode(text), b => b.toString(16).padStart(2, '0')).join('');
}

function textOfHex(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return new TextDecoder().decode(bytes);
}

/** The text as its bytes give it back: a lone half of a character is another one there */
const throughBytes = (text: string) => new TextDecoder().decode(new TextEncoder().encode(text));

/**
 * The text a source holds, null while it's read: the document moves a long one into an entry, whose
 * bytes only the engine has. `failure`: why it couldn't be read, till it can: it's read again at the
 * engine's next sync (it's back after a failure), and by `retry`
 */
function useStoredText(src: SourceRuntime | undefined): {
  text: string | null;
  failure: string | null;
  retry: () => void;
} {
  const { t } = useTranslation();
  const last = useRef<{ ref: SourceDoc; text: string } | null>(null);
  const [read, setRead] = useState<{ ref: SourceDoc; text?: string; failure?: string }>();
  const [tries, again] = useReducer((n: number) => n + 1, 0);
  const value = src?.value ?? null;
  const known = (() => {
    if (!src || !value) return '';
    if (last.current?.ref === src.ref) return last.current.text;
    if ('hex' in value) return textOfHex(value.hex);
    // The document's own move of the text into an entry
    if (last.current && rewrittenRef(last.current.ref) === src.ref) return last.current.text;
    return read?.ref === src.ref ? (read.text ?? null) : null;
  })();
  if (src && value && known !== null) last.current = { ref: src.ref, text: known };
  const failure = (read && read.ref === src?.ref && read.failure) || null;
  const wanted = known === null ? src : undefined;
  useEffect(() => {
    if (!wanted) return;
    const { ref, size } = wanted;
    const stop = new AbortController();
    const done = (result: { text: string } | { failure: string }) => {
      if (!stop.signal.aborted) setRead({ ref, ...result });
    };
    runtime
      .ensureClient()
      .then(client => captureSource(client, wanted, size ?? 0, stop.signal))
      .then(
        bytes =>
          done(
            bytes
              ? { text: new TextDecoder().decode(bytes) }
              : { failure: t('tools.bitsmixer.nodes.listInput.unread') }
          ),
        (error: unknown) => done({ failure: readWords(error) })
      );
    return () => stop.abort();
  }, [wanted, tries, t]);
  const failed = failure !== null;
  useEffect(() => (failed ? runtime.onSyncChange(again) : undefined), [failed]);
  const retry = useCallback(() => {
    setRead(undefined);
    again();
  }, []);
  return { text: known, failure, retry };
}

export interface ListLines {
  /** `readOnly`: its lines aren't here yet, and typing would replace them unseen */
  field: Pick<
    ListLinesFieldProps,
    'value' | 'badLine' | 'label' | 'onChange' | 'onBlur' | 'readOnly' | 'data'
  >;
  /** Why its lines aren't there, said under the field */
  problem: string | null;
  /** Reads them again, when they couldn't be read */
  onRetry?: () => void;
}

export function useListLines(node: ListInputNode): ListLines {
  const { t } = useTranslation();
  const src = useSourceStore(s => s.sources[node.source]);
  // Its source isn't in the document: said, and typing gives it a new one
  const absent = !src;
  const reason = useSourceReason(src && !src.value ? node.source : null);
  const { text: known, failure, retry } = useStoredText(src);
  // While another text is read, the one shown stays
  const stored = known ?? (failure ? '' : undefined);
  const last = useRef('');
  if (stored !== undefined) last.current = stored;
  // The field's own text while typing; the source follows it
  const [typed, setTypedText] = useState<string | null>(null);
  useEffect(() => {
    if (stored === undefined) return;
    // Written elsewhere meanwhile (undo, an agent's edit): typing on over the old text would undo it
    setTypedText(own => (own === stored || (own && throughBytes(own) === stored) ? own : null));
  }, [stored]);
  const status = useEngineStore(s => s.status[node.id]);
  const result = useEngineStore(s => s.results[node.id]);
  const error = status?.state === 'error' ? status.error : result?.error;
  return {
    field: {
      value: typed ?? last.current,
      // The line the engine refused: its error names it
      badLine: Number(error?.values?.line ?? 0) || null,
      label: t('tools.bitsmixer.nodes.listInput.title'),
      readOnly: known === null,
      data: { 'data-bm-list-field': node.id },
      onBlur: () => {
        if (stored !== undefined) setTypedText(null);
      },
      onChange: value => {
        setTypedText(value);
        let source = node.source;
        if (!useSourceStore.getState().sources[source]) {
          source = emptyInlineSource('text');
          useSheetStore.getState().setSource(node.id, source);
        }
        setTyped(source, hexOfText(value), 'text');
      },
    },
    problem: absent ? t('tools.bitsmixer.nodes.listInput.absent') : (reason ?? failure),
    onRetry: !absent && reason === null && failure !== null ? retry : undefined,
  };
}
