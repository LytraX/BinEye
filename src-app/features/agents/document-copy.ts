/**
 * A document open here as an agent's server reads it (docs/en/architecture/MCP.md, "An open
 * document"): its copy, and the revision that says which content it was
 */
import type { DocumentAnswer } from '@shared/mcp/app/messages';
import { documentCalled, type LiveDocument } from './open-documents';

/** What was last told of one document */
interface Told {
  content: unknown;
  revision: string;
  text: string;
  stamp: string;
}

const told = new Map<string, Told>();
/** Never the same for two contents, nor, with the document's id before it, for two documents */
let count = 0;

/** The revision of what the document holds now: another once anything but its view changed */
export function revisionOf(id: string, live: LiveDocument): string {
  const content = live.content();
  const last = told.get(id);
  if (last && live.same(last.content, content)) {
    last.content = content;
    return last.revision;
  }
  const revision = `${id}-${++count}`;
  told.set(id, { text: '', stamp: '', ...last, content, revision });
  return revision;
}

/** The copy a server asked for; `have` is the stamp of the text it has already */
export function documentCopy(
  id: string,
  have: string | undefined
): { answer: DocumentAnswer; files: string[] } {
  const called = documentCalled(id);
  const live = called?.source.live;
  for (const known of told.keys()) if (!documentCalled(known)) told.delete(known);
  if (!called || !live) return { answer: { gone: true }, files: [] };
  const revision = revisionOf(id, live);
  const { content, files, ...places } = live.copy();
  const last = told.get(id) as Told;
  if (last.text !== content) {
    last.text = content;
    last.stamp = String(++count);
  }
  const { stamp } = last;
  // What waited in its fields is in it now
  const { name, path, unsaved, shown, sheets } = called.source.read() ?? called.now;
  const front = sheets.find(sheet => sheet.id === shown);
  return {
    answer: {
      name,
      tool: called.tool === 'words' ? 'words' : 'bitsmixer',
      ...(path === null ? {} : { path }),
      unsaved,
      ...(front ? { shown: { id: front.id, name: front.name } } : {}),
      revision,
      stamp,
      ...(have === stamp ? {} : { content }),
      ...places,
    },
    files,
  };
}
