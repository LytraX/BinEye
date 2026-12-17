/** The values of a document's sources, as the engine takes them */
import {
  isEmbedded,
  isKnownSourceDoc,
  type LinkedFileDoc,
  type SourceDoc,
} from '../../format/bitsmixer/schema';
import type { BmInputValue } from '../../tools/bitsmixer/client/types';
import { encodingOf, loadEncoding } from '../../tools/bitsmixer/encodings/encodings';
import {
  Approvals,
  candidates,
  classify,
  normcase,
  resolveLink,
  type LinkRefInput,
} from '../../tools/bitsmixer/links/rules';
import {
  sourceName,
  unreadDataReason,
  unreadSourceLine,
  type UnreadSource,
} from '../../tools/bitsmixer/links/unread-source';
import { embeddedValue } from '../../tools/bitsmixer/projection/embedded-data';
import { inlineBytes } from '../../tools/bitsmixer/projection/inline-data';
import { bytesToHex } from '../../utils/hex';
import type { RunError } from '../output';
import { DOC } from './specs';

const SOURCE_TEXTS = 'tools.bitsmixer.sources';

/** Why a source has no value, in the app's words */
function unreadError(source: UnreadSource): RunError {
  const { key, values } = unreadSourceLine(source);
  const said = Object.entries(values).flatMap(([name, value]) =>
    value === '' ? [] : [[name, String(value)]]
  );
  return {
    key: `${SOURCE_TEXTS}.${key}`,
    ...(said.length ? { values: Object.fromEntries(said) as Record<string, string> } : {}),
  };
}

/**
 * The paths a link names, approved: whoever ran the program chose the document. A file of the same
 * name beside the document isn't one, so it's never taken by itself, as in the app
 */
function namedPaths(link: LinkRefInput, document: string): Approvals {
  const { platform } = bineyeHost;
  const approvals = new Approvals();
  const local = (path: string) => {
    const found = classify(path, platform, remoteDrive);
    if (found.kind !== 'local') return null;
    approvals.add(DOC, [normcase(found.path, platform)]);
    return found.path;
  };
  for (const { path, tag } of candidates(link, document, platform).list) {
    const named = tag === 'name' ? null : local(path);
    const real = named && bineyeHost.realPath(named);
    if (real) local(real);
  }
  return approvals;
}

const remoteDrive = (letter: string) => bineyeHost.remoteDrive(letter);

async function linkedValue(ref: LinkedFileDoc, document: string): Promise<BmInputValue | RunError> {
  const { relative, absolute, platform } = ref.path ?? {};
  const link: LinkRefInput = {
    name: ref.name,
    path: {
      relative: relative ?? undefined,
      absolute: absolute ?? undefined,
      platform: platform ?? undefined,
    },
  };
  const found = await resolveLink<string>(
    link,
    document,
    {
      platform: bineyeHost.platform,
      owner: DOC,
      approvals: namedPaths(link, document),
      networkAllowed: new Set(),
      trusted: true,
      remoteDrive,
    },
    {
      realPath: path => Promise.resolve(bineyeHost.realPath(path)),
      open: real => {
        const opened = bineyeHost.openFile(real);
        return Promise.resolve(
          'file' in opened
            ? { ok: true, file: opened.file }
            : { ok: false, why: opened.error, reason: opened.error }
        );
      },
    }
  );
  switch (found.state) {
    case 'ready':
      return { file: found.file };
    case 'awaiting-approval': {
      const { path, real } = found;
      const led = classify(real ?? path, bineyeHost.platform, remoteDrive);
      // A link on disk that leads to a device or a system folder
      if (led.kind === 'refused')
        return unreadError({ ref, state: 'unsupported-here', why: led.reason, path });
      // Opening a network path signs in to its server: the app asks first, and here nobody can
      return { key: 'cli.source.network', values: { name: sourceName(ref), path } };
    }
    case 'missing':
      return unreadError({ ref, state: found.state });
    case 'blocked':
    case 'unsupported-here':
      return unreadError({ ref, state: found.state, why: found.why, path: found.path });
  }
}

/** A source's value for the engine, or why it has none */
export async function sourceValue(
  ref: SourceDoc,
  document: string,
  entries: ReadonlySet<string>
): Promise<BmInputValue | RunError> {
  if (!isKnownSourceDoc(ref)) return unreadError({ ref, state: 'unsupported-here', why: 'newer' });
  if (isEmbedded(ref))
    return entries.has(ref.entry)
      ? embeddedValue(ref, DOC)
      : unreadError({ ref, state: 'entryMissing' });
  if (ref.kind === 'data') {
    if (ref.form === 'text' && encodingOf(ref.encoding)) await loadEncoding(ref.encoding);
    const bytes = inlineBytes(ref);
    return bytes
      ? { hex: bytesToHex(bytes) }
      : unreadError({ ref, state: 'unsupported-here', why: unreadDataReason(ref) });
  }
  return linkedValue(ref, document);
}

/** The document's sources: the values of those that have one, and why the others have none */
export interface Sources {
  values: ReadonlyMap<string, BmInputValue>;
  unread: ReadonlyMap<string, RunError>;
}
