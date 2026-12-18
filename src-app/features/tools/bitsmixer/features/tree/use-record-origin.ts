/**
 * A Tree view's facts about a built record (`record-origin.ts`): the op that built it,
 * its input's size and format, and the record's JSON size (the number its port shows). Nothing is
 * asked for a parser's record.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { archiveDetectId, recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { ARCHIVE_FOUND } from '@/bitsmixer/features/nodes/archive-note';
import { useRecordJson } from '@/bitsmixer/features/nodes/record-json';
import { usePortHead } from '@/bitsmixer/features/nodes/use-wired-source';
import { outputTypeOf } from '@shared/tools/bitsmixer/edit/wires';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  ARCHIVE_LIST_OP,
  archiveFormatName,
  MEDIA_OP,
  mediaFormatName,
  PQ_KEY_OP,
  pqKindName,
  recordOrigin,
  type RecordOrigin,
} from './record-origin';

export interface BuiltFacts {
  /** The op that built it (null: the walk found none, a pin of a pin of nothing) */
  op: string | null;
  /** The input's size, when it's known */
  inputSize: number | null;
  /** The input's format, as the op names it (JPEG, ZIP); null when the op names none */
  format: string | null;
  /** The input is text (Find all on a text), else bytes */
  inputText: boolean;
  /** The source text of an XML property list. The record's value block follows it. */
  parsedDocument?: { length: number; encoding: string };
  plistPending: boolean;
  /** The engine's JSON output, also used to show the record's size. */
  json?: { node: string; size: number | null; known: number };
}

const decoder = new TextDecoder();

/**
 * `from`: what's wired into the Tree view; `end`: its engine end (the record read). `built`: the
 * trailer says so; nothing is asked otherwise
 */
export function useBuiltFacts(
  from: { node: string; port: string } | null,
  end: { node: string; port: string } | null,
  built: boolean
): BuiltFacts | null {
  const { t } = useTranslation();
  const key = useSheetStore(s => {
    if (!built || !from) return '';
    const o = recordOrigin(s, from, f => outputTypeOf(s, f));
    if (!o) return '';
    const n = s.nodes.find(x => x.id === o.node);
    // The format it names: Parse media's and List archive's Format, Read PQ key's Kind
    const format = n?.kind === 'op' ? (n.params.format ?? n.params.kind) : undefined;
    return JSON.stringify({ o, format: typeof format === 'string' ? format : undefined });
  });
  const parsed = useMemo(
    () => (key ? (JSON.parse(key) as { o: RecordOrigin; format?: string }) : null),
    [key]
  );
  const origin = parsed?.o ?? null;
  const input = usePortHead(origin?.input?.node ?? null, origin?.input?.port ?? null);
  const media = usePortHead(
    origin?.op === MEDIA_OP ? origin.node : null,
    origin?.op === MEDIA_OP ? 'formatName' : null
  );
  const archiveDetect = origin?.op === ARCHIVE_LIST_OP && !archiveFormatName(parsed?.format);
  const found = usePortHead(
    archiveDetect && origin ? archiveDetectId(origin.node) : null,
    archiveDetect ? 'out' : null
  );
  const json = useRecordJson(
    built ? (end?.node ?? null) : null,
    built ? (end?.port ?? null) : null
  );
  if (!built) return null;

  let format: string | null = null;
  if (origin?.op === MEDIA_OP && media) format = mediaFormatName(decoder.decode(media.head));
  else if (origin?.op === ARCHIVE_LIST_OP) {
    format = archiveFormatName(parsed?.format);
    const word = found ? decoder.decode(found.head) : '';
    if (!format && (ARCHIVE_FOUND as readonly string[]).includes(word))
      format = t(`tools.bitsmixer.nodes.archive.formats.${word as (typeof ARCHIVE_FOUND)[number]}`);
  } else if (origin?.op === PQ_KEY_OP) format = pqKindName(parsed?.format);
  let parsedDocument: BuiltFacts['parsedDocument'];
  if (origin?.op === 'parse.plist.parse' && input && input.size !== null) {
    const head = input.head;
    if (head.length >= 6 && decoder.decode(head.subarray(0, 6)) !== 'bplist') {
      const encoding =
        head[0] === 0xff && head[1] === 0xfe
          ? 'utf-16le'
          : head[0] === 0xfe && head[1] === 0xff
            ? 'utf-16be'
            : 'utf-8';
      parsedDocument = { length: input.size, encoding };
    }
  }
  return {
    op: origin?.op ?? null,
    inputSize: input?.size ?? null,
    format,
    inputText: origin?.inputText ?? false,
    parsedDocument,
    plistPending: origin?.op === 'parse.plist.parse' && input?.size == null,
    json:
      json.state === 'value' && end?.port
        ? { node: recordJsonId(end.node, end.port), size: json.size, known: json.known }
        : undefined,
  };
}
