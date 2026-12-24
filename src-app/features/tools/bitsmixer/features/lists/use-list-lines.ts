/** A List's lines as its field edits them, in the node and in the sidebar */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ListInputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useSourceReason } from '@/bitsmixer/features/nodes/status/use-source-reason';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { emptyInlineSource, useSourceStore } from '@/bitsmixer/stores/source-store';
import type { ListLinesFieldProps } from './list-lines-field';

function hexOfText(text: string): string {
  return Array.from(new TextEncoder().encode(text), b => b.toString(16).padStart(2, '0')).join('');
}

function textOfHex(hex: string): string {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return new TextDecoder().decode(bytes);
}

export interface ListLines {
  field: Pick<
    ListLinesFieldProps,
    'value' | 'badLine' | 'label' | 'onChange' | 'onFocus' | 'onBlur' | 'data'
  >;
  /** Why its lines aren't there, said under the field */
  problem: string | null;
}

export function useListLines(node: ListInputNode): ListLines {
  const { t } = useTranslation();
  const src = useSourceStore(s => s.sources[node.source]);
  // Its source isn't in the document: said, and typing gives it a new one
  const absent = !src;
  const reason = useSourceReason(src && !src.value ? node.source : null);
  const stored = src?.value && 'hex' in src.value ? textOfHex(src.value.hex) : '';
  // The field's own text while typing; the source follows it
  const [text, setText] = useState(stored);
  const typing = useRef(false);
  useEffect(() => {
    if (!typing.current) setText(stored);
  }, [stored]);
  const status = useEngineStore(s => s.status[node.id]);
  const result = useEngineStore(s => s.results[node.id]);
  const error = status?.state === 'error' ? status.error : result?.error;
  return {
    field: {
      value: text,
      // The line the engine refused: its error names it
      badLine: Number(error?.values?.line ?? 0) || null,
      label: t('tools.bitsmixer.nodes.listInput.title'),
      data: { 'data-bm-list-field': node.id },
      onFocus: () => (typing.current = true),
      onBlur: () => {
        typing.current = false;
        // Another may have written it meanwhile
        setText(stored);
      },
      onChange: value => {
        setText(value);
        let source = node.source;
        if (!useSourceStore.getState().sources[source]) {
          source = emptyInlineSource('text');
          useSheetStore.getState().setSource(node.id, source);
        }
        setTyped(source, hexOfText(value), 'text');
      },
    },
    problem: absent ? t('tools.bitsmixer.nodes.listInput.absent') : reason,
  };
}
